#!/usr/bin/env python3
"""Move a project's `.pm/` between its checkout and the hosted web desk: the plugin's copy of p2kit-web's cutover.

    python3 desk_transfer.py mirror <checkout> [--home H]
    python3 desk_transfer.py push <checkout> [--home H] [--replace]
    python3 desk_transfer.py pull <checkout> [--home H]

`mirror` sends `.pm/` to the desk as a read-only copy and touches nothing in the checkout. `push` sends it, then leaves in
`.pm/` only `project.yaml` (and dot files), its text kept and the marker `hosted: {desk, code, since}` appended. `pull` asks
the desk for the project the marker names, unpacks it beside `.pm/` first, then writes it back: the marker is gone. Nothing
is committed. Prints one JSON line: the result, or `{"error", "needsReplace"}` with exit code 1.

The desks and the user's `gak_` key for each are in ~/.config/p2kit/desks.json, readable by the user alone:
`{"desks": [{"url": "https://desk.example.com", "key": "gak_..."}]}`. `mirror` and `push` go to the first desk; `pull`
to the one the marker names. The key goes only to its desk, never to the output. Standard library only.
"""
import argparse
import io
import json
import os
import re
import secrets
import stat
import subprocess
import sys
import tarfile
import tempfile
import urllib.error
import urllib.request
from datetime import date
from pathlib import Path, PurePosixPath

CONFIG = '.config/p2kit/desks.json'
ARCHIVE_CAP = 20 * 1024 * 1024
UNPACKED_CAP = 100 * 1024 * 1024
TIMEOUT = 120
# The forges the desk knows (p2kit-web kajenn_p2kit/forge.py FORGES) and a git remote on one of them.
FORGES = ('github.com', 'hub.genro.com')
REMOTE = re.compile(r'^(?:[a-z+]+://)?(?:[^@/]+@)?(' + '|'.join(re.escape(host) for host in FORGES)
                    + r')(?::\d+)?[:/]([\w.-]+)/([\w.-]+?)(?:\.git)?/?$')
PLAIN = re.compile(r'^[A-Za-z0-9][A-Za-z0-9 _.,()/&+-]*$')
SPECIAL = re.compile(r'^([-+.\d]+|true|false|null|yes|no)$', re.I)
OPS = ('mirror', 'push', 'pull')


class TransferError(Exception):
    """A refused move: the message says why. `needs_replace` when the desk holds the project already."""

    def __init__(self, message, needs_replace=False):
        super().__init__(message)
        self.needs_replace = needs_replace


# ---------------------------------------------------------------- desks

def read_desks(home):
    """The desks of ~/.config/p2kit/desks.json, each {url, key}; [] when the file is missing. Refused when others can read it."""
    path = os.path.join(home, CONFIG)
    if not os.path.exists(path):
        return []
    if os.stat(path).st_mode & (stat.S_IRWXG | stat.S_IRWXO):
        raise TransferError(f'~/{CONFIG} holds keys: make it readable by you alone (chmod 600)')
    try:
        with open(path, encoding='utf-8') as handle:
            data = json.load(handle)
    except ValueError as error:
        raise TransferError(f'~/{CONFIG}: not JSON ({error})') from None
    desks = data.get('desks') if isinstance(data, dict) else None
    if not isinstance(desks, list):
        raise TransferError(f'~/{CONFIG}: expected {{"desks": [{{"url": ..., "key": ...}}]}}')
    found = []
    for desk in desks:
        url = desk.get('url') if isinstance(desk, dict) else None
        key = desk.get('key') if isinstance(desk, dict) else None
        if not isinstance(url, str) or not re.match(r'^https?://', url) or not isinstance(key, str) or not key:
            raise TransferError(f'~/{CONFIG}: every desk needs an http(s) url and a key')
        found.append({'url': url.rstrip('/'), 'key': key})
    return found


def desk_for(home, url=None):
    """The desk to talk to: the first one, or the one `url` names (a URL on it, such as a project's page, counts)."""
    desks = read_desks(home)
    if not desks:
        raise TransferError(f'no web desk set up: add its url and your gak_ key to ~/{CONFIG}')
    if url is None:
        return desks[0]
    wanted = url.rstrip('/')
    for desk in desks:
        if wanted == desk['url'] or wanted.startswith(desk['url'] + '/'):
            return desk
    raise TransferError(f'{url} is not in ~/{CONFIG}: add it with your gak_ key')


def has_desk(home):
    """Whether a desk is set up; an unreadable file counts as set up, so its error shows on the first click."""
    try:
        return bool(read_desks(home))
    except TransferError:
        return True


# ---------------------------------------------------------------- archive

def pack(files):
    """The gzip tar of `files` ({path relative to `.pm/`: bytes}), members in path order."""
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode='w:gz') as tar:
        for path, data in sorted(files.items()):
            member = tarfile.TarInfo(path)
            member.size = len(data)
            member.mode = 0o644
            tar.addfile(member, io.BytesIO(data))
    return buffer.getvalue()


def unpack(content, target):
    """Write the files of the gzip tar `content` under `target`; TransferError on an archive over ARCHIVE_CAP or UNPACKED_CAP,
    one that does not read, or a member that is not a plain file or folder inside it."""
    if len(content) > ARCHIVE_CAP:
        raise TransferError(f'the archive is over {ARCHIVE_CAP // (1024 * 1024)} MiB')
    try:
        with tarfile.open(fileobj=io.BytesIO(content), mode='r:gz') as tar:
            # Member by member, so an archive bomb stops at the cap instead of being decompressed whole first.
            members, unpacked = [], 0
            while (member := tar.next()) is not None:
                parts = PurePosixPath(member.name).parts
                if member.name.startswith('/') or '..' in parts or not (member.isfile() or member.isdir()):
                    raise TransferError(f'{member.name}: not a file inside .pm/')
                unpacked += member.size
                if unpacked > UNPACKED_CAP:
                    raise TransferError(f'the archive unpacks to over {UNPACKED_CAP // (1024 * 1024)} MiB')
                members.append(member)
            # Written by hand, not extractall(filter='data'): the python3 of macOS (3.9) has no filter.
            for member in members:
                path = Path(target, *PurePosixPath(member.name).parts)
                if member.isdir():
                    path.mkdir(parents=True, exist_ok=True)
                    continue
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(tar.extractfile(member).read())
    except (tarfile.TarError, EOFError, OSError) as error:
        raise TransferError(f'not a gzip tar of .pm/: {error}') from None


# ---------------------------------------------------------------- project.yaml

def unquote(raw):
    raw = raw.strip()
    return raw[1:-1] if len(raw) >= 2 and raw[0] == raw[-1] and raw[0] in '\'"' else raw


def split_flow(body):
    """The `key: value` entries of a flow map's body, commas inside quotes kept."""
    entries, current, quote = [], '', None
    for char in body:
        if quote:
            quote = None if char == quote else quote
        elif char in '\'"' and not current.split(':', 1)[-1].strip():
            quote = char
        elif char == ',':
            entries.append(current)
            current = ''
            continue
        current += char
    entries.append(current)
    return {key.strip(): unquote(value) for key, _, value in (entry.partition(':') for entry in entries) if key.strip()}


def read_hosted(text):
    """The `hosted:` map of a project.yaml text, flow (`hosted: {desk: …}`) or block; None when it has none."""
    lines = text.splitlines()
    for index, line in enumerate(lines):
        match = re.match(r'^hosted:(.*)$', line)
        if not match:
            continue
        rest = re.sub(r'\s+#.*$', '', match.group(1)).strip()
        if rest.startswith('{') and rest.endswith('}'):
            return split_flow(rest[1:-1])
        if rest:
            return {}
        found = {}
        for inner in lines[index + 1:]:
            if inner.strip() and not inner.startswith((' ', '\t')):
                break
            entry = re.match(r'^\s+([\w-]+):(.*)$', re.sub(r'\s+#.*$', '', inner))
            if entry:
                found[entry.group(1)] = unquote(entry.group(2))
        return found
    return None


def to_scalar(value):
    """A text as a scalar of the .pm/ YAML subset: plain when safe, else quoted."""
    if PLAIN.match(value) and value.strip() == value and not SPECIAL.match(value):
        return value
    if "'" not in value:
        return "'" + value + "'"
    if '"' not in value:
        return '"' + value + '"'
    raise TransferError(f'{value}: cannot be written in project.yaml')


def with_marker(text, desk, code, since):
    """project.yaml's text with the `hosted:` marker appended in block form, as p2kit-web's cutover writes it."""
    marker = f'hosted:\n  desk: {to_scalar(desk)}\n  code: {to_scalar(code)}\n  since: {since}\n'
    return text + ('' if not text or text.endswith('\n') else '\n') + marker


# ---------------------------------------------------------------- the desk

def origin_remote(checkout):
    """`(host, owner/name)` of the checkout's origin on a forge the desk knows, else `(None, None)`."""
    result = subprocess.run(['git', '-C', str(checkout), 'remote', 'get-url', 'origin'], capture_output=True, text=True)
    match = REMOTE.search(result.stdout.strip()) if result.returncode == 0 else None
    return (match.group(1), f'{match.group(2)}/{match.group(3)}') if match else (None, None)


def multipart(fields, files):
    """The body and content type of a multipart/form-data request: `fields` {name: text}, `files` {name: (filename, bytes)}."""
    boundary = 'p2kit' + secrets.token_hex(16)
    body = io.BytesIO()
    for name, value in fields.items():
        body.write(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode('utf-8'))
    for name, (filename, data) in files.items():
        body.write(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"; filename="{filename}"\r\n'
                   f'Content-Type: application/gzip\r\n\r\n'.encode('utf-8'))
        body.write(data)
        body.write(b'\r\n')
    body.write(f'--{boundary}--\r\n'.encode('utf-8'))
    return body.getvalue(), f'multipart/form-data; boundary={boundary}'


def http_post(desk, path, body, content_type):
    """POSTs to the desk with its key; the answer's bytes, or TransferError with the desk's own error."""
    request = urllib.request.Request(desk['url'] + path, data=body, method='POST', headers={
        'Authorization': f"Bearer {desk['key']}", 'Content-Type': content_type, 'Accept': 'application/json, application/gzip'})
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
            return response.read(ARCHIVE_CAP + 1)
    except urllib.error.HTTPError as error:
        raw = error.read(64 * 1024).decode('utf-8', 'replace')
        try:
            reason = json.loads(raw).get('error') or raw
        except (ValueError, AttributeError):
            reason = raw
        reason = str(reason).strip() or error.reason
        hint = ': you are not the pm of this project there, or it does not exist' if error.code == 404 else ''
        raise TransferError(f'the desk answered {error.code}: {reason}{hint}',
                            needs_replace=error.code == 422 and 'with replace' in str(reason)) from None
    except (urllib.error.URLError, OSError) as error:
        raise TransferError(f"the desk at {desk['url']} does not answer: {getattr(error, 'reason', error)}") from None


# ---------------------------------------------------------------- the moves

def pm_files(pm_dir):
    return {path.relative_to(pm_dir).as_posix(): path.read_bytes() for path in sorted(pm_dir.rglob('*')) if path.is_file()}


def pm_dir_of(checkout):
    pm_dir = Path(checkout).expanduser().resolve() / '.pm'
    if not (pm_dir / 'project.yaml').is_file():
        raise TransferError(f'{pm_dir}/project.yaml not found')
    return pm_dir


def send(pm_dir, desk, post, *, replace=False, mirror=False):
    """Import the `.pm/` at `pm_dir` on `desk`; returns its files and the desk's answer."""
    if read_hosted((pm_dir / 'project.yaml').read_text(encoding='utf-8')) is not None:
        raise TransferError('this .pm/ is hosted on a desk already: bring it back first')
    host, repo = origin_remote(pm_dir.parent)
    if not host:
        raise TransferError(f"the origin of {pm_dir.parent} is on no forge the desk knows ({', '.join(FORGES)})")
    files = pm_files(pm_dir)
    archive = pack(files)
    if len(archive) > ARCHIVE_CAP:
        raise TransferError(f'.pm/ packs to over {ARCHIVE_CAP // (1024 * 1024)} MiB')
    fields = {'forge_host': host, 'repo': repo, **({'replace': 'true'} if replace else {}), **({'mirror': 'true'} if mirror else {})}
    body, content_type = multipart(fields, {'archive': ('pm.tar.gz', archive)})
    try:
        result = json.loads(post(desk, '/import_project', body, content_type))
    except ValueError:
        raise TransferError('the desk did not answer JSON') from None
    if not isinstance(result, dict) or not isinstance(result.get('project'), str):
        raise TransferError('the desk did not say the project code')
    return files, result


def mirror(home, checkout, post=http_post):
    """Refresh the desk's read-only copy of the checkout's `.pm/`; the checkout is not touched."""
    desk = desk_for(home)
    _files, result = send(pm_dir_of(checkout), desk, post, mirror=True)
    return {'op': 'mirror', 'desk': desk['url'], **result}


def push(home, checkout, post=http_post, replace=False, today=None):
    """Send `.pm/` to the desk, keep only project.yaml (and dot files) with the `hosted:` marker appended."""
    desk = desk_for(home)
    pm_dir = pm_dir_of(checkout)
    files, result = send(pm_dir, desk, post, replace=replace)
    # The dot files are not the desk's (its importer skips them): they stay where they are.
    removed = 0
    for path in files:
        if path != 'project.yaml' and not any(part.startswith('.') for part in path.split('/')):
            (pm_dir / path).unlink()
            removed += 1
    for folder in sorted((path for path in pm_dir.rglob('*') if path.is_dir()), reverse=True):
        if not any(folder.iterdir()):
            folder.rmdir()
    project = pm_dir / 'project.yaml'
    since = today or date.today().isoformat()
    project.write_text(with_marker(project.read_text(encoding='utf-8'), desk['url'], result['project'], since), encoding='utf-8')
    return {'op': 'push', 'desk': desk['url'], 'removed': removed, **result}


def pull(home, checkout, post=http_post):
    """Write back the `.pm/` of the hosted project the marker names; the desk keeps it read-only."""
    pm_dir = pm_dir_of(checkout)
    marker = read_hosted((pm_dir / 'project.yaml').read_text(encoding='utf-8'))
    if not marker or not marker.get('code') or not marker.get('desk'):
        raise TransferError(f'{pm_dir}/project.yaml carries no hosted: marker with desk and code')
    desk = desk_for(home, marker['desk'])
    content = post(desk, '/export_project', json.dumps({'project': marker['code'], 'release': True}).encode('utf-8'), 'application/json')
    # Unpacked beside .pm/ first: an archive that does not unpack leaves project.yaml and its marker in place.
    with tempfile.TemporaryDirectory(prefix='.pm-pull-', dir=pm_dir.parent) as folder:
        unpack(content, folder)
        written = sorted(path.relative_to(folder).as_posix() for path in Path(folder).rglob('*') if path.is_file())
        if 'project.yaml' not in written:
            raise TransferError('the desk sent no project.yaml: nothing written')
        (pm_dir / 'project.yaml').unlink()
        for path in written:
            target = pm_dir / path
            target.parent.mkdir(parents=True, exist_ok=True)
            (Path(folder) / path).replace(target)
    return {'op': 'pull', 'desk': desk['url'], 'project': marker['code'], 'written': len(written)}


def run(home, op, checkout, replace=False):
    if op == 'mirror':
        return mirror(home, checkout)
    if op == 'push':
        return push(home, checkout, replace=replace)
    if op == 'pull':
        return pull(home, checkout)
    raise TransferError(f'op must be one of {", ".join(OPS)}')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('op', choices=OPS)
    parser.add_argument('checkout')
    parser.add_argument('--home', default=os.path.expanduser('~'))
    parser.add_argument('--replace', action='store_true', help='push: replace a project the desk already holds')
    args = parser.parse_args(argv)
    try:
        print(json.dumps(run(args.home, args.op, args.checkout, args.replace)))
    except TransferError as error:
        print(json.dumps({'error': str(error), 'needsReplace': error.needs_replace}))
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
