#!/usr/bin/env python3
"""The p2kit desk helper: serves the browser desk on 127.0.0.1 and applies its actions.

Started by the mod (hooks/server.ts) for the life of the module; standard library only.
Every action is shown first (POST /action returns a preview and its hash) and applied only
when the request carries that hash and the preview, computed again, still matches it.
It edits files of the projects listed in ~/.config/p2kit/projects.yaml, commits only their .pm/ and only on POST /commit,
and writes to a forge only through the CLI or token the user has already set up.
GET /doc?path=<file> renders a project's Markdown document as an HTML page (server/doc_page.py).
POST /timesheet {op, project, date} closes a day of the PM's time as /pm-log does, through server/timesheet.py: `show` drafts
the timesheet lines, `write` writes them under the draft's hash, `push` sends the issue lines to Forgejo's tracked times.
POST /commit {op, project} commits the project's .pm/ changes alone: `show` previews the diff and a message, `commit` commits
them under the preview's hash, `push` pushes the branch on its own confirm. It never touches a file outside .pm/.
GET /catchup answers the past days of each project whose time or forge events were never logged (server/catchup.py).
GET /clock answers the desk clock and today's logged minutes per project; POST /clock starts, switches or stops it
(server/timelog.py): the PM's own time, written to the local time log, never to a project. POST /presence {project}, sent by
the page about every minute while it is seen and used on a project's board, records that time as desk presence (issue #119). --timelog-home keeps the
clock and the time log in the real home when --home is a desk of its own (the dev desk).
POST /session {op, ...} holds a live conversation with Claude for a + dialog (server/desk_session.py): a headless `claude -p`
in the project's folder following the target's skill, which proposes writes and never makes them; the page writes a proposal
through /action or /timesheet on the user's Yes. Its model is --draft-model, else $P2KIT_DRAFT_MODEL, else sonnet. It signs in
with the Claude token of the desk, else whatever the CLI itself holds.
GET /claude-token answers whether a Claude token is set; POST /claude-token {op: set|clear, token} keeps it in the macOS
Keychain (generic password `p2kit-claude-token`), handed to `security` on stdin and to `claude -p` only, never to the page.
GET /desks answers whether a web desk is set up; POST /transfer {project, op, replace} moves the project's .pm/ to or from it
(server/desk_transfer.py): `mirror` refreshes the desk's read-only copy, `push` moves the project there, `pull` brings it back.
The desks and their gak_ keys stay in ~/.config/p2kit/desks.json of the --timelog-home: no key ever reaches the page.

stdout, read by the mod: `listening <port>` once, then `changed <scope> <project path>` per write, the scope `pm` when
only .pm/ files changed and `forge` when the forge was written too: the mod reads the forge again only for the latter.
Each write also stamps ~/.claude/p2kit/desk-changed.json, so every other session does the same.
"""

import argparse
import getpass
import hashlib
import json
import math
import os
import re
import secrets
import shutil
import signal
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from desk_session import MAX_TEXT, ProposalRefused, Session, SessionError, Sessions, inside, session_command, session_env
from doc_page import document_page
import catchup
import desk_transfer
import timelog

DESK_DIR = '.claude/p2kit'
INFO_FILE = 'desk-server.json'
CHANGED_FILE = 'desk-changed.json'
REGISTRY = '.config/p2kit/projects.yaml'
FJ_KEYS = 'Library/Application Support/forgejo-cli.forgejo-cli/keys.json'
TOKEN_HEADER = 'X-P2kit-Token'
MAX_BODY = 64 * 1024
FORGE_TIMEOUT = 30
NO_FORGE = 'the project has no forge origin'
MAX_TITLE = 200
MAX_ISSUE_BODY = 20000
MAX_ASSIGN_MANY = 50
MAX_DOCUMENT = 2 * 1024 * 1024
# A rendered document loads no script and no frame: only its own inline style and images from the web.
DOC_POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src http: https: data:; frame-ancestors 'none'; base-uri 'none'"

WP_ID = re.compile(r'^WP-\d{2,}$')
BRANCH = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$')
SHA = re.compile(r'^[0-9a-fA-F]{7,40}$')
PLAIN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _.,()/&+-]*$")
SPECIAL = re.compile(r'^([-+.\d]+|true|false|null|yes|no)$', re.I)
REF = re.compile(r'^(PR )?#(\d+)$')
# An item of a cross-repo project: `genropy#12`, `PR genropy#12`; `#12` on a project reading its origin.
ITEM = re.compile(r'^(PR )?([\w./-]+)?#(\d+)$')
REPO_ENTRY = re.compile(r'^\s*-\s*\{(.*)\}\s*(#.*)?$')
# A status moves only along these edges: completing is the PM stating the Board's decision.
STATUS_FROM = {'completed': ('authorized', 'in-progress'), 'archived': ('completed',)}
HORIZON_LABEL = {'now': 'Now', 'next': 'Next', 'later': 'Later'}
CLOSED = ('completed', 'archived', 'cancelled')
RANK = re.compile(r'^\d+(\.\d+)?$')
MAX_RANK = 999
NOTE_STATUS = ('open', 'closed')
LINK_KEYS = ('issue', 'milestone', 'branch')
ENTRY_ID = re.compile(r'^[A-Za-z0-9][A-Za-z0-9_.-]{0,49}$')
FLOW_LINE = re.compile(r'^(\s*-\s*\{)(.*)(\}\s*)$')
# A trailing note in brackets is no part of a person's name: `Finizio (Secretary)` is owner `Finizio`.
NAME_NOTE = re.compile(r'\s*\([^()]*\)\s*$')
MAX_LOG_OWNER = 50
# A new entry of a register, from the desk's contextual dialogs: Log, + problem, + risk.
LOG_KINDS = ('decision', 'action', 'problem', 'event', 'note')
PROBLEM_TYPES = ('request-for-change', 'off-specification', 'problem')
LEVELS = ('low', 'medium', 'high')
RISK_CATEGORIES = ('threat', 'opportunity')
RISK_RESPONSES = ('avoid', 'reduce', 'fallback', 'transfer', 'accept', 'share', 'exploit', 'enhance')
DAY = re.compile(r'^\d{4}-\d{2}-\d{2}$')
MAX_LINE = 500
# A live session with Claude (issue #104) follows the target's skill, read from this plugin; it proposes only these writes.
SESSION_SKILLS = {'issue': 'pm-issue', 'risk': 'pm-risk', 'problem': 'pm-problem', 'log': 'pm-log'}
SESSION_WRITES = ('log-add', 'risk-add', 'problem-add', 'issue-create')
DRAFT_MODEL = 'sonnet'
PLUGIN_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# The Claude token of the desk (`claude setup-token`, valid a year), in the login Keychain; the variable `claude -p` reads it from.
TOKEN_SERVICE = 'p2kit-claude-token'
TOKEN_VARIABLE = 'CLAUDE_CODE_OAUTH_TOKEN'
TOKEN_TEXT = re.compile(r'^[A-Za-z0-9._~+/=-]{20,400}$')


class ActionError(Exception):
    """A refused action: the message is shown to the user as it is."""


# ---------------------------------------------------------------- YAML subset

def to_scalar(value):
    """A text as a scalar of the .pm/ YAML subset: plain when safe, else quoted; the subset has no escapes."""
    if '\n' in value or '\r' in value:
        raise ActionError('a value cannot span lines')
    # A plain scalar the reader would take for a number, a boolean or null is quoted.
    if PLAIN.match(value) and value.strip() == value and not SPECIAL.match(value):
        return value
    if "'" not in value:
        return "'" + value + "'"
    if '"' not in value:
        return '"' + value + '"'
    raise ActionError('a value cannot hold both kinds of quote')


def to_flow_scalar(value):
    """A text as a scalar inside a flow map or list: as to_scalar, and quoted when it holds a comma."""
    rendered = to_scalar(value)
    # A plain scalar never holds a quote (PLAIN), so a comma in it is quoted as it is.
    return "'" + rendered + "'" if ',' in rendered and rendered[0] not in '\'"' else rendered


def from_scalar(raw):
    raw = raw.strip()
    if len(raw) >= 2 and raw[0] == raw[-1] and raw[0] in '\'"':
        return raw[1:-1]
    return raw


def frontmatter_end(lines):
    """The index of the closing `---` of the frontmatter; the file must open with one."""
    if not lines or lines[0].rstrip('\n') != '---':
        raise ActionError('the file has no frontmatter')
    for index in range(1, len(lines)):
        if lines[index].rstrip('\n') == '---':
            return index
    raise ActionError('the frontmatter is not closed')


def key_lines(lines, end, key):
    pattern = re.compile(r'^' + re.escape(key) + r':(\s|$)')
    return [index for index in range(1, end) if pattern.match(lines[index])]


def read_key(text, key):
    lines = text.splitlines(keepends=True)
    found = key_lines(lines, frontmatter_end(lines), key)
    if len(found) > 1:
        raise ActionError(f'{key}: appears more than once')
    return from_scalar(lines[found[0]].split(':', 1)[1].split(' #', 1)[0]) if found else None


def set_key(text, key, rendered):
    """Sets one frontmatter key to an already rendered scalar, or removes it when `rendered` is None.

    Returns (new text, change) where change is {line, before, after}; refuses when the key is
    there more than once. A missing key is added just before the closing `---`.
    """
    lines = text.splitlines(keepends=True)
    end = frontmatter_end(lines)
    found = key_lines(lines, end, key)
    if len(found) > 1:
        raise ActionError(f'{key}: appears more than once')
    after = None if rendered is None else f'{key}: {rendered}\n'
    if found:
        index = found[0]
        before = lines[index]
        if after == before:
            raise ActionError(f'{key} is already {rendered}')
        if after is None:
            del lines[index]
        else:
            lines[index] = after
        return ''.join(lines), {'line': index + 1, 'before': before.rstrip('\n'), 'after': (after or '').rstrip('\n')}
    if after is None:
        raise ActionError(f'{key} is not set')
    lines.insert(end, after)
    return ''.join(lines), {'line': end + 1, 'before': '', 'after': after.rstrip('\n')}


def set_wp_status(text, wp, value):
    """Sets a work package `completed` or `archived`, refused off its edges."""
    status = read_key(text, 'status')
    if status not in STATUS_FROM[value]:
        raise ActionError(f'{wp} is {status}: only {" or ".join(STATUS_FROM[value])} becomes {value}')
    return set_key(text, 'status', value)


def note_field(line, key):
    """The value of `key` in a flow-map line, quotes dropped; None when absent."""
    match = re.search(r'\b' + re.escape(key) + r""":\s*('[^']*'|"[^"]*"|[^,}]*)""", line)
    return from_scalar(match.group(1)) if match else None


def set_note_status(text, sha, note_text, status):
    """Sets `status:` of the one note (a flow map line) whose sha and text are the given ones."""
    lines = text.splitlines(keepends=True)
    sha_field = re.compile(r'\bsha:\s*' + re.escape(sha) + r'\s*[,}]')
    found = [index for index, line in enumerate(lines) if sha_field.search(line) and note_field(line, 'text') == note_text]
    if not found:
        raise ActionError('note not found')
    if len(found) > 1:
        raise ActionError('more than one note matches')
    index = found[0]
    line = lines[index]
    fields = re.findall(r'\bstatus:\s*(open|closed)\b', line)
    if len(fields) != 1:
        raise ActionError('the note has no single status')
    if fields[0] == status:
        raise ActionError(f'the note is already {status}')
    after = re.sub(r'\bstatus:\s*(open|closed)\b', 'status: ' + status, line, count=1)
    lines[index] = after
    return ''.join(lines), {'line': index + 1, 'before': line.rstrip('\n'), 'after': after.rstrip('\n')}


def flow_items(body, keyed):
    """The items of a flow map's or flow list's body, commas inside quotes kept: [{key, start, end, value}] where start and end
    span the whole item and value is its scalar, quotes dropped. A quote opens a quoted scalar only where the scalar starts."""
    items, index, size = [], 0, len(body)
    while index < size:
        while index < size and body[index] == ' ':
            index += 1
        start, key = index, None
        if keyed:
            colon = body.find(':', index)
            if colon < 0:
                raise ActionError('not a flow map')
            key = body[index:colon].strip()
            index = colon + 1
            while index < size and body[index] == ' ':
                index += 1
        value_start = index
        if index < size and body[index] in '\'"':
            close = body.find(body[index], index + 1)
            if close < 0:
                raise ActionError('a quote is not closed')
            index = close + 1
        comma = body.find(',', index)
        index = size if comma < 0 else comma
        end = len(body[:index].rstrip())
        items.append({'key': key, 'start': start, 'end': end, 'value': from_scalar(body[value_start:end])})
        index += 1
    return items


def person_name(person):
    """A person of the roles as an owner names them: a trailing note in brackets dropped."""
    return NAME_NOTE.sub('', person).strip()


def log_line(text, entry_id):
    """The one flow-map line of the Daily Log whose id is entry_id: (its index, its FLOW_LINE match, its fields)."""
    lines = text.splitlines(keepends=True)
    found = []
    for index, line in enumerate(lines):
        match = FLOW_LINE.match(line.rstrip('\n'))
        if match and re.search(r'\bid:\s*' + re.escape(entry_id) + r'\s*[,}]', line):
            fields = flow_items(match.group(2), True)
            if any(f['key'] == 'id' and f['value'] == entry_id for f in fields):
                found.append((index, match, fields))
    if not found:
        if re.search(r'^\s*-?\s*id:\s*' + re.escape(entry_id) + r'\s*$', text, re.M):
            raise ActionError(f'{entry_id} is not a one-line entry')
        raise ActionError(f'{entry_id} not found')
    if len(found) > 1:
        raise ActionError(f'more than one entry is {entry_id}')
    return found[0]


def set_log_owner(text, entry_id, owner):
    """Sets `owner:` of the one open action of the Daily Log (a flow-map line) whose id is entry_id, or removes it when owner
    is ''; every other field of the line stays as it is. A new owner goes before `due:` or `status:`, else last."""
    lines = text.splitlines(keepends=True)
    index, match, fields = log_line(text, entry_id)
    value = {f['key']: f['value'] for f in fields}
    if value.get('kind') != 'action':
        raise ActionError(f'{entry_id} is not an action: only an action has an owner')
    status = value.get('status') or 'open'
    if status != 'open':
        raise ActionError(f'{entry_id} is {status}: only an open action is assigned')
    current = next((f for f in fields if f['key'] == 'owner'), None)
    held = current['value'] if current else ''
    if not owner and not held:
        raise ActionError(f'{entry_id} has no owner')
    if owner and person_name(held).lower() == owner.lower():
        raise ActionError(f'{entry_id} is already owned by {held}')
    body = match.group(2)
    if not owner:
        position = fields.index(current)
        cut_from = fields[position - 1]['end'] if position else current['start']
        cut_to = current['end'] if position else fields[1]['start'] if len(fields) > 1 else current['end']
        body = body[:cut_from] + body[cut_to:]
    elif current:
        body = body[:current['start']] + 'owner: ' + to_flow_scalar(owner) + body[current['end']:]
    else:
        before = next((f for f in fields if f['key'] in ('due', 'status')), None)
        if before:
            body = body[:before['start']] + 'owner: ' + to_flow_scalar(owner) + ', ' + body[before['start']:]
        else:
            body = body[:fields[-1]['end']] + ', owner: ' + to_flow_scalar(owner) + body[fields[-1]['end']:]
    line = lines[index]
    after = match.group(1) + body + match.group(3) + ('\n' if line.endswith('\n') else '')
    lines[index] = after
    return ''.join(lines), {'line': index + 1, 'before': line.rstrip('\n'), 'after': after.rstrip('\n')}


def place_fields(text):
    """Status, horizon and rank of a work package as the desk reads them: a horizon or a rank it does not take reads as none."""
    horizon = read_key(text, 'horizon') or ''
    rank = read_key(text, 'rank')
    return read_key(text, 'status') or 'draft', horizon if horizon in HORIZON_LABEL else '', float(rank) if rank and RANK.match(rank) else None


def place_wp(files, target, horizon, beside=None, side=None):
    """Places an open work package in a horizon, above or below `beside` or last; horizon '' takes it off the roadmap.

    files: {id: text} of every work package. The target keeps its rank when it fits between its new neighbours, else takes
    the first free one between them; a group with no room, a tie or a work package with no rank is renumbered 1..n.
    Returns {summary, files: [{id, text, changes}]}, the target first; refuses a move that changes nothing.
    """
    if not isinstance(horizon, str) or horizon not in HORIZON_LABEL and horizon != '':
        raise ActionError('horizon is now, next or later')
    if target not in files:
        raise ActionError(f'{target} not found')
    fields = {}
    for wp, text in files.items():
        try:
            fields[wp] = place_fields(text)
        except ActionError:
            if wp == target:
                raise
    status, current, rank = fields[target]
    if status in CLOSED:
        raise ActionError(f'{target} is {status}: only an open work package is placed')
    edits = {target: []}
    if not horizon:
        edits[target] = [(key, None) for key in ('horizon', 'rank') if read_key(files[target], key) is not None]
        if not edits[target]:
            raise ActionError(f'{target} is not placed')
        summary = f'Take {target} off the roadmap'
    else:
        label = HORIZON_LABEL[horizon]
        group = sorted((wp for wp, (s, h, _) in fields.items() if wp != target and s not in CLOSED and h == horizon),
                       key=lambda wp: (math.inf if fields[wp][2] is None else fields[wp][2], wp))
        if beside is None:
            index = len(group)
        elif beside == target:
            raise ActionError('a work package is not placed beside itself')
        elif beside not in group:
            raise ActionError(f'{beside} is not in {label}')
        elif side not in ('above', 'below'):
            raise ActionError('a work package goes above or below another one')
        else:
            index = group.index(beside) + (side == 'below')
        ranks = [fields[wp][2] for wp in group]
        low = ranks[index - 1] if index else 0
        high = ranks[index] if index < len(group) else MAX_RANK + 1
        ranked = None not in ranks and all(a < b for a, b in zip(ranks, ranks[1:]))
        if ranked and rank is not None and low < rank < high:
            ranking = {target: rank}
        elif ranked and math.floor(low) + 1 < high:
            ranking = {target: math.floor(low) + 1}
        else:
            ranking = {wp: n for n, wp in enumerate(group[:index] + [target] + group[index:], 1)}
        if current != horizon:
            edits[target].append(('horizon', horizon))
        if ranking[target] != rank:
            edits[target].append(('rank', str(ranking[target])))
        for wp in group:
            if wp in ranking and ranking[wp] != fields[wp][2]:
                edits[wp] = [('rank', str(ranking[wp]))]
        more = len(edits) - 1
        shown = int(ranking[target]) if ranking[target] == int(ranking[target]) else ranking[target]
        summary = f'Place {target} in {label} at rank {shown}' + (f', renumbering {more} more' if more else '')
    if not any(edits.values()):
        raise ActionError(f'{target} is already there')
    out = []
    for wp, keys in edits.items():
        text, changes = files[wp], []
        for key, rendered in keys:
            text, change = set_key(text, key, rendered)
            changes.append(change)
        out.append({'id': wp, 'text': text, 'changes': changes})
    return {'summary': summary, 'files': out}


# ---------------------------------------------------------------- projects

def registered_projects(home):
    path = os.path.join(home, REGISTRY)
    if not os.path.exists(path):
        return []
    found = []
    with open(path, encoding='utf-8') as handle:
        for line in handle:
            match = re.match(r'^\s*-\s*path:\s*(.+?)\s*$', line)
            if match:
                value = from_scalar(match.group(1))
                if value == '~' or value.startswith('~/'):
                    value = home + value[1:]
                found.append(os.path.realpath(value))
    return found


def project_root(home, path):
    """The project folder, only when the registry lists it: a request never names a folder of its own."""
    if not isinstance(path, str) or not path:
        raise ActionError('no project')
    real = os.path.realpath(path)
    if real not in registered_projects(home):
        raise ActionError('the project is not in projects.yaml')
    return real


def openable_path(home, path):
    """A file or folder inside a registered project, the only paths the desk opens; never a path of its own."""
    if not isinstance(path, str) or not path:
        raise ActionError('no path')
    real = os.path.realpath(path)
    if not any(real == root or real.startswith(root + os.sep) for root in registered_projects(home)):
        raise ActionError('the path is not inside a project of projects.yaml')
    if not os.path.exists(real):
        raise ActionError(f'{path} not found')
    return real


def open_path(home, path):
    """Opens a project's file or folder in its default application: a page served over http cannot follow a file:// link."""
    real = openable_path(home, path)
    command = 'open' if sys.platform == 'darwin' else 'xdg-open'
    subprocess.run([command, real], check=True, timeout=FORGE_TIMEOUT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return {'opened': real}


class DocumentRefused(ActionError):
    def __init__(self, status, reason):
        super().__init__(reason)
        self.status = status


def readable_document(home, path):
    """A Markdown file inside a registered project, the only file /doc renders: 403 for any other path, 404 when missing."""
    if not isinstance(path, str) or not path or not os.path.isabs(path):
        raise DocumentRefused(403, 'not an absolute path')
    real = os.path.realpath(path)
    if not any(real.startswith(root + os.sep) for root in registered_projects(home)):
        raise DocumentRefused(403, 'the path is not inside a project of projects.yaml')
    if not real.lower().endswith('.md'):
        raise DocumentRefused(403, 'only Markdown documents are rendered')
    if not os.path.isfile(real):
        raise DocumentRefused(404, f'{path} not found')
    if os.path.getsize(real) > MAX_DOCUMENT:
        raise DocumentRefused(403, 'the document is too large to render')
    return real


def render_document(home, path):
    """The HTML page of a project's Markdown document."""
    real = readable_document(home, path)
    return document_page(real, read_text(real))


def quoted(value, prefer):
    """A text in quotes, `prefer` (' or ") unless it holds that quote: the subset has no escapes."""
    other = '"' if prefer == "'" else "'"
    if prefer not in value:
        return prefer + value + prefer
    if other not in value:
        return other + value + other
    raise ActionError('a value cannot hold both kinds of quote')


def one_line(value, limit, message):
    """A text field of a new entry: trimmed, one line, up to `limit` characters; '' when absent."""
    value = value.strip() if isinstance(value, str) else ''
    if '\n' in value or '\r' in value or len(value) > limit:
        raise ActionError(message)
    return value


def next_entry_id(text, prefix):
    """The id after the highest `<prefix>-<n>` of the file, three digits at least: D-001, I-004, R-012."""
    found = [int(n) for n in re.findall(r'\bid:\s*[\'"]?' + re.escape(prefix) + r'-(\d+)', text or '')]
    return f'{prefix}-{max(found, default=0) + 1:03d}'


def append_entry(text, key, block):
    """Appends the lines of one entry to the list `key:` of a register, the last top-level key of the file; a missing file or
    an empty `key: []` becomes `key:`. Returns the new text and the changes: the `[]` line when replaced, then the entry."""
    changes = []
    lines = (text or '').splitlines(keepends=True)
    if lines and not lines[-1].endswith('\n'):
        lines[-1] += '\n'
    if not any(line.strip() and not line.lstrip().startswith('#') for line in lines):
        lines.append(key + ':\n')
        changes.append({'line': len(lines), 'before': '', 'after': key + ':'})
    else:
        head = [index for index, line in enumerate(lines) if re.match(r'^' + re.escape(key) + r':(\s|$)', line)]
        if len(head) != 1:
            raise ActionError(f'the file has no single {key}: list')
        index = head[0]
        rest = lines[index][len(key) + 1:].split(' #', 1)[0].strip()
        if rest == '[]':
            changes.append({'line': index + 1, 'before': lines[index].rstrip('\n'), 'after': key + ':'})
            lines[index] = key + ':\n'
        elif rest:
            raise ActionError(f'{key}: is not a block list')
        if any(re.match(r'^[^\s#-]', line) for line in lines[index + 1:]):
            raise ActionError(f'{key}: is not the last list of the file')
    changes.append({'line': len(lines) + 1, 'before': '', 'after': '\n'.join(block)})
    return ''.join(lines) + ''.join(line + '\n' for line in block), changes


def add_log_entry(text, day, kind, entry_text, owner='', due=''):
    """A new one-line entry of the Daily Log, `source: manual`, as /pm-log writes it: an action carries status open, and
    optionally its owner and due day. Returns the new text, the entry's id and the changes."""
    if kind not in LOG_KINDS:
        raise ActionError('a log entry is a decision, an action, a problem, an event or a note')
    entry_text = one_line(entry_text, MAX_LINE, f'a log entry needs a text of one line, up to {MAX_LINE} characters')
    if not entry_text:
        raise ActionError(f'a log entry needs a text of one line, up to {MAX_LINE} characters')
    owner = one_line(owner, 100, 'an owner is a name')
    due = due.strip() if isinstance(due, str) else ''
    if kind != 'action' and (owner or due):
        raise ActionError('only an action has an owner and a due date')
    if due and not DAY.match(due):
        raise ActionError('a due date is yyyy-mm-dd')
    entry_id = next_entry_id(text, 'D')
    fields = [f'id: {entry_id}', f'date: {day}', f'kind: {kind}', 'source: manual', 'text: ' + quoted(entry_text, "'")]
    fields += ['owner: ' + to_flow_scalar(owner)] if owner else []
    fields += [f'due: {due}'] if due else []
    fields += ['status: open'] if kind == 'action' else []
    new_text, changes = append_entry(text, 'entries', ['  - { ' + ', '.join(fields) + ' }'])
    return new_text, entry_id, changes


def add_problem(text, day, title, kind, priority):
    """A new entry of the Problems register (issues.yaml), open and raised today, as /pm-problem raises it."""
    title = one_line(title, MAX_TITLE, f'a problem needs a title of one line, up to {MAX_TITLE} characters')
    if not title:
        raise ActionError(f'a problem needs a title of one line, up to {MAX_TITLE} characters')
    if kind not in PROBLEM_TYPES:
        raise ActionError('a problem is a request-for-change, an off-specification or a problem')
    if priority not in LEVELS:
        raise ActionError('a priority is low, medium or high')
    entry_id = next_entry_id(text, 'I')
    block = [f'  - id: {entry_id}', '    title: ' + to_scalar(title), f'    type: {kind}', f'    priority: {priority}', '    status: open', f'    raised: {day}']
    new_text, changes = append_entry(text, 'issues', block)
    return new_text, entry_id, changes


def add_risk(text, risk):
    """A new open risk of the Risk Register, as /pm-risk adds it: no verdict, which /pm-risk writes once it has assessed the
    response. risk: title, cause, category, probability, impact, owner, response, actions — cause, owner, response and
    actions optional."""
    title = one_line(risk.get('title'), MAX_TITLE, f'a risk needs a title of one line, up to {MAX_TITLE} characters')
    if not title:
        raise ActionError(f'a risk needs a title of one line, up to {MAX_TITLE} characters')
    cause = one_line(risk.get('cause'), MAX_LINE, f'the cause is one line, up to {MAX_LINE} characters')
    if risk.get('category') not in RISK_CATEGORIES:
        raise ActionError('a risk is a threat or an opportunity')
    if risk.get('probability') not in LEVELS or risk.get('impact') not in LEVELS:
        raise ActionError('probability and impact are low, medium or high')
    owner = one_line(risk.get('owner'), 100, 'an owner is a name')
    response = risk.get('response') or ''
    if response and response not in RISK_RESPONSES:
        raise ActionError('a response is avoid, reduce, fallback, transfer, accept, share, exploit or enhance')
    actions = one_line(risk.get('actions'), MAX_LINE, f'the response actions are one line, up to {MAX_LINE} characters')
    entry_id = next_entry_id(text, 'R')
    block = [f'  - id: {entry_id}', '    title: ' + to_scalar(title)]
    block += ['    cause: ' + quoted(cause, '"')] if cause else []
    block += [f"    category: {risk['category']}", f"    probability: {risk['probability']}", f"    impact: {risk['impact']}"]
    block += ['    owner: ' + to_scalar(owner)] if owner else []
    block += ['    status: open']
    block += [f'    response: {response}'] if response else []
    block += ['    response_actions: ' + quoted(actions, '"')] if actions else []
    new_text, changes = append_entry(text, 'risks', block)
    return new_text, entry_id, changes


def read_text(path):
    with open(path, encoding='utf-8') as handle:
        return handle.read()


def file_hash(text):
    return hashlib.sha256(text.encode('utf-8')).hexdigest()


def wp_path(root, wp):
    if not isinstance(wp, str) or not WP_ID.match(wp):
        raise ActionError('not a work package id')
    path = os.path.join(root, '.pm', 'work-packages', wp + '.md')
    if not os.path.exists(path):
        raise ActionError(f'{wp} not found')
    return path


def current_stage(root):
    path = os.path.join(root, '.pm', 'project.yaml')
    text = read_text(path) if os.path.exists(path) else ''
    match = re.search(r'^stage:\s*\{[^}]*\bcurrent:\s*(\d+)', text, re.M) or re.search(r'^stage:\s*\n(?:\s+.*\n)*?\s+current:\s*(\d+)', text, re.M)
    return int(match.group(1)) if match else None


# ---------------------------------------------------------------- file actions

def plan_file_action(root, request):
    """The preview of a one-line edit: the file, the line before and after, the file's hash; and the new text."""
    kind = request.get('kind')
    target = request.get('target')
    value = request.get('value')
    if kind == 'note-status':
        path = os.path.join(root, '.pm', 'registers', 'commit-notes.yaml')
        if not os.path.exists(path):
            raise ActionError('no commit notes')
        if not isinstance(target, dict) or not SHA.match(str(target.get('sha', ''))) or not str(target.get('text', '')):
            raise ActionError('not a note')
        if value not in NOTE_STATUS:
            raise ActionError('a note is open or closed')
        text = read_text(path)
        new_text, change = set_note_status(text, target['sha'], target['text'], value)
        summary = f"{'Close' if value == 'closed' else 'Reopen'} the note on {target['sha'][:7]}"
    else:
        path = wp_path(root, target)
        text = read_text(path)
        if kind == 'wp-status':
            if value not in STATUS_FROM:
                raise ActionError('a work package is set completed or archived here')
            new_text, change = set_wp_status(text, target, value)
            summary = f'Set {target} {value}'
        elif kind == 'wp-link':
            field = request.get('field')
            if field not in LINK_KEYS:
                raise ActionError('a link is an issue, a milestone or a branch')
            if field == 'issue':
                if not (isinstance(value, int) and not isinstance(value, bool) and value > 0):
                    raise ActionError('an issue is a number')
                rendered = str(value)
            elif field == 'branch':
                if not isinstance(value, str) or not BRANCH.match(value) or '..' in value:
                    raise ActionError('not a branch name')
                rendered = value
            else:
                if not isinstance(value, str) or not value.strip():
                    raise ActionError('no milestone title')
                rendered = to_scalar(value.strip())
            new_text, change = set_key(text, field, rendered)
            summary = f'Link {target} to {field} {value}'
        else:
            raise ActionError('unknown action')
    preview = {
        'kind': kind, 'project': root, 'summary': summary,
        'file': os.path.relpath(path, root), 'fileHash': file_hash(text), 'changes': [change],
    }
    return preview, lambda: write_text(path, new_text)


def plan_wp_status(root, home, request, forge=None):
    """Mark completed or Archive: the `status:` line and, when the work package's `milestone:` is open on the forge, that
    milestone closed (issue #84). A cross-repo project, a work package without `milestone:` or a project with no forge origin
    writes only the line; a milestone missing on the forge or already closed is shown and left alone."""
    preview, write = plan_file_action(root, request)
    title = read_key(read_text(os.path.join(root, preview['file'])), 'milestone')
    milestone = None
    if title and project_repos(root) is None:
        try:
            forge = forge_for(root, home, '', forge)
        except ActionError as error:
            if str(error) != NO_FORGE:
                raise
            forge = None
        if forge:
            found = next((m for m in forge.milestones() if m.get('title') == title), None)
            milestone = {'title': title, 'forge': f'{forge.host}/{forge.repo}', 'key': forge.milestone_key(found) if found else None,
                         'state': found.get('state') if found else 'missing', 'open': (found or {}).get('open_issues') or 0}
            preview['milestone'] = milestone

    def apply():
        done = []
        try:
            if milestone and milestone['state'] == 'open':
                forge.call('PATCH', f"repos/{forge.repo}/milestones/{milestone['key']}", {'state': 'closed'})
                done.append(f'milestone {title} closed')
            write()
        except (ActionError, OSError) as error:
            raise ActionError(f"{error} — done before it: {', '.join(done) or 'nothing'}") from None
        return done + [f"{request['target']} {request['value']}"]
    return preview, apply


def work_package_files(root):
    """{id: (path, text)} of the project's work packages: the id is the frontmatter's, else the file name's, as the desk reads it."""
    folder = os.path.join(root, '.pm', 'work-packages')
    found = {}
    for name in sorted(os.listdir(folder)) if os.path.isdir(folder) else []:
        if not name.endswith('.md'):
            continue
        path = os.path.join(folder, name)
        text = read_text(path)
        try:
            wp = read_key(text, 'id') or name[:-3]
        except ActionError:
            wp = name[:-3]
        found.setdefault(wp, (path, text))
    return found


def plan_place(root, request):
    """The preview of a drop in the Work packages tab: every file it changes; the hash covers every work package read."""
    target = request.get('target')
    if not isinstance(target, str) or not WP_ID.match(target):
        raise ActionError('not a work package id')
    beside = request.get('beside')
    if beside is not None and (not isinstance(beside, str) or not WP_ID.match(beside)):
        raise ActionError('not a work package id')
    found = work_package_files(root)
    placed = place_wp({wp: text for wp, (_, text) in found.items()}, target, request.get('horizon'), beside, request.get('side'))
    preview = {
        'kind': 'wp-place', 'project': root, 'summary': placed['summary'],
        'roadmapHash': file_hash(''.join(wp + text for wp, (_, text) in sorted(found.items()))),
        'files': [{'file': os.path.relpath(found[f['id']][0], root), 'fileHash': file_hash(found[f['id']][1]), 'changes': f['changes']}
                  for f in placed['files']],
    }
    return preview, lambda: [write_text(found[f['id']][0], f['text']) for f in placed['files']]


def write_text(path, text):
    temp = path + '.p2kit-tmp'
    with open(temp, 'w', encoding='utf-8') as handle:
        handle.write(text)
    os.replace(temp, path)


# ---------------------------------------------------------------- forge

def detect_forge(url):
    match = re.match(r'^[\w.-]+@([\w.-]+):([\w.-]+)/([\w.-]+?)(?:\.git)?/?$', url) or \
        re.match(r'^(?:ssh|https?)://(?:[^@/]+@)?([\w.-]+)(?::\d+)?/([\w.-]+)/([\w.-]+?)(?:\.git)?/?$', url)
    if not match:
        return None
    host = match.group(1).lower()
    return {'forge': 'github' if host == 'github.com' else 'forgejo', 'host': host, 'repo': f'{match.group(2)}/{match.group(3)}'}


def project_repos(root):
    """The repos of .pm/project.yaml `repos:`, each {remote, label, name} named as the desk names it (hooks/repos.ts), label ''
    for a repo read whole; None when the project lists none and reads its origin. Only the flow-map form the schema documents is read."""
    path = os.path.join(root, '.pm', 'project.yaml')
    lines = read_text(path).splitlines() if os.path.exists(path) else []
    start = next((n for n, line in enumerate(lines) if re.match(r'^repos:[ \t]*(#.*)?$', line)), None)
    if start is None:
        return None
    found = []
    for line in lines[start + 1:]:
        if line.strip() and not line.startswith((' ', '\t', '-')):
            break
        match = REPO_ENTRY.match(line)
        if not match:
            continue
        fields = dict((k.strip(), from_scalar(v)) for k, _, v in (part.partition(':') for part in match.group(1).split(',')))
        remote, label = fields.get('remote', '').strip().rstrip('/'), fields.get('label', '').strip()
        if re.match(r'^[\w.-]+/[\w.-]+/[\w.-]+$', remote) and all(r['remote'].lower() != remote.lower() for r in found):
            found.append({'remote': remote, 'label': label})
    short = lambda remote: remote.split('/')[2].lower()
    for repo in found:
        shared = sum(short(r['remote']) == short(repo['remote']) for r in found) > 1
        repo['name'] = '/'.join(repo['remote'].split('/')[1:]) if shared else repo['remote'].split('/')[2]
    return found


def forge_for(root, home, repo, injected=None):
    """The forge of an item's repo: `injected` when given (a forge, or {repo: forge} for a cross-repo project), else Forge."""
    if isinstance(injected, dict):
        if repo not in injected:
            raise ActionError(f'{repo} is not a repo of repos: in .pm/project.yaml')
        return injected[repo]
    return injected or Forge(root, home, repo)


class Forge:
    """GitHub through `gh api`, Forgejo through its REST API with the token `fj auth` saved."""

    def __init__(self, root, home, repo=''):
        repos = project_repos(root)
        if repos is not None:
            # A cross-repo project: the item's own repo, never the origin.
            found = next((r for r in repos if r['name'] == repo), None)
            if not repo:
                raise ActionError('name the repo of the item: the project lists repos: in .pm/project.yaml')
            if not found:
                raise ActionError(f'{repo} is not a repo of repos: in .pm/project.yaml')
            target = detect_forge('https://' + found['remote'])
        else:
            if repo:
                raise ActionError(f'{repo}#…: the project lists no repos: in .pm/project.yaml')
            result = subprocess.run(['git', '-C', root, 'remote', 'get-url', 'origin'], capture_output=True, text=True, timeout=FORGE_TIMEOUT)
            target = detect_forge(result.stdout.strip()) if result.returncode == 0 else None
            if not target:
                raise ActionError(NO_FORGE)
        self.forge, self.host, self.repo, self.home = target['forge'], target['host'], target['repo'], home

    def call(self, method, path, body=None):
        if self.forge == 'github':
            argv = ['gh', 'api', '-X', method, path] + (['--input', '-'] if body is not None else [])
            result = subprocess.run(argv, input=json.dumps(body) if body is not None else None, capture_output=True, text=True, timeout=FORGE_TIMEOUT)
            if result.returncode != 0:
                raise ActionError('gh: ' + (result.stderr.strip().splitlines() or [f'exit {result.returncode}'])[0])
            return json.loads(result.stdout) if result.stdout.strip() else None
        keys_path = os.path.join(self.home, FJ_KEYS)
        token = None
        if os.path.exists(keys_path):
            token = (json.loads(read_text(keys_path)).get('hosts', {}).get(self.host) or {}).get('token')
        if not token:
            raise ActionError(f'no fj token for {self.host}')
        data = json.dumps(body).encode() if body is not None else None
        request = urllib.request.Request(f'https://{self.host}/api/v1/{path}', data=data, method=method,
                                         headers={'Authorization': f'token {token}', 'Accept': 'application/json', 'Content-Type': 'application/json'})
        try:
            with urllib.request.urlopen(request, timeout=FORGE_TIMEOUT) as response:
                raw = response.read()
        except urllib.error.HTTPError as error:
            raise ActionError(f'{self.host}: HTTP {error.code}') from None
        except urllib.error.URLError as error:
            raise ActionError(f'{self.host}: {error.reason}') from None
        return json.loads(raw) if raw.strip() else None

    def milestones(self):
        found, page, size = [], 1, 100 if self.forge == 'github' else 50
        while True:
            query = f'per_page={size}' if self.forge == 'github' else f'limit={size}'
            batch = self.call('GET', f'repos/{self.repo}/milestones?state=all&{query}&page={page}') or []
            found += batch
            if len(batch) < size or page >= 20:
                return found
            page += 1

    def milestone_key(self, milestone):
        return milestone['number'] if self.forge == 'github' else milestone['id']

    def open_items(self, milestone):
        key = self.milestone_key(milestone)
        query = f'milestone={key}&state=open&per_page=100' if self.forge == 'github' else f'milestones={key}&state=open&limit=50'
        return self.call('GET', f'repos/{self.repo}/issues?{query}') or []


def item_ref(item, repo=''):
    return ('PR ' if item.get('pull_request') is not None else '') + repo + '#' + str(item['number'])


def parse_items(raw):
    """The references of a work package's `items:` flow list as read_key returns it; [] when absent."""
    inner = (raw or '').strip()
    if inner.startswith('[') and inner.endswith(']'):
        inner = inner[1:-1]
    return [from_scalar(part) for part in inner.split(',') if part.strip()]


def render_items(refs):
    """A flow list of references; one starting with `#` is quoted, or the subset reads a comment."""
    return '[' + ', '.join(f"'{ref}'" if ref.startswith('#') else ref for ref in refs) + ']'


def to_item(entry, cross):
    """(repo, number) of an item given as a number (a project reading its origin) or a reference; refused otherwise."""
    if isinstance(entry, int) and not isinstance(entry, bool) and entry > 0 and not cross:
        return '', entry
    match = ITEM.match(entry) if isinstance(entry, str) else None
    if not match or bool(match.group(2)) != cross:
        raise ActionError('an item is repo#<n> on a cross-repo project, else a number' if cross else 'an issue or pull request is a number')
    return match.group(2) or '', int(match.group(3))


def next_wp_id(root):
    folder = os.path.join(root, '.pm', 'work-packages')
    numbers = [int(m.group(1)) for name in (os.listdir(folder) if os.path.isdir(folder) else []) for m in [re.match(r'^WP-(\d+)\.md$', name)] if m]
    return f'WP-{(max(numbers) + 1) if numbers else 1:02d}'


def wp_carrying(root, title):
    folder = os.path.join(root, '.pm', 'work-packages')
    for name in sorted(os.listdir(folder)) if os.path.isdir(folder) else []:
        if re.match(r'^WP-\d+\.md$', name):
            try:
                if read_key(read_text(os.path.join(folder, name)), 'milestone') == title:
                    return name[:-3]
            except ActionError:
                continue
    return None


def wp_text(wp_id, title, stage, items):
    lines = ['---', f'id: {wp_id}', f'title: {to_scalar(title)}', 'product: work-package']
    if stage is not None:
        lines.append(f'stage: {stage}')
    lines += ['status: draft', f'milestone: {to_scalar(title)}', '---', '', f'# {title}', '']
    if items:
        lines += ['Packaged items:', ''] + [f"- {item['ref']} {item['title']}" for item in items]
    return '\n'.join(lines) + '\n'


def plan_package(root, home, request, forge=None):
    """The plan of a package: the milestone to create or reuse, the items to assign, the work package to write."""
    title = request.get('title')
    if not isinstance(title, str) or not title.strip() or len(title) > 80:
        raise ActionError('the package needs a short title')
    title = title.strip()
    to_scalar(title)
    refs = request.get('refs') or []
    if not isinstance(refs, list) or not all(isinstance(ref, str) and REF.match(ref) for ref in refs):
        raise ActionError('references are #<n> or PR #<n>')
    forge = forge or Forge(root, home)
    milestones = forge.milestones()
    existing = next((m for m in milestones if m.get('title') == title), None)
    if request.get('fromMilestone') and not existing:
        raise ActionError(f'milestone {title} not found')
    assign, others, skipped = [], [], []
    for ref in refs:
        number = int(REF.match(ref).group(2))
        try:
            item = forge.call('GET', f'repos/{forge.repo}/issues/{number}')
        except ActionError as error:
            skipped.append({'ref': ref, 'reason': str(error)})
            continue
        if item.get('state') != 'open':
            skipped.append({'ref': ref, 'reason': 'closed'})
            continue
        current = (item.get('milestone') or {}).get('title') or ''
        entry = {'ref': item_ref(item), 'number': number, 'title': item.get('title', ''), 'milestone': current}
        if current == title:
            skipped.append({'ref': ref, 'reason': 'already in the milestone'})
        elif current:
            others.append(entry)
        else:
            assign.append(entry)
    listed = assign + others
    if request.get('fromMilestone'):
        listed = [{'ref': item_ref(i), 'number': i['number'], 'title': i.get('title', ''), 'milestone': title} for i in forge.open_items(existing)]
    if not request.get('fromMilestone') and not listed:
        raise ActionError('no open item to package')
    reused = wp_carrying(root, title)
    if request.get('fromMilestone') and reused:
        raise ActionError(f'{reused} already carries milestone {title}')
    wp = {'action': 'reuse', 'id': reused} if reused else {'action': 'create', 'id': next_wp_id(root)}
    if not reused:
        wp['file'] = os.path.join('.pm', 'work-packages', wp['id'] + '.md')
        wp['text'] = wp_text(wp['id'], title, current_stage(root), listed)
    return {
        'kind': 'package', 'project': root, 'forge': f'{forge.host}/{forge.repo}',
        'summary': f'Package {title}',
        'milestone': {'title': title, 'action': 'reuse' if existing else 'create', 'closed': bool(existing and existing.get('state') == 'closed')},
        'assign': assign, 'others': others, 'skipped': skipped, 'wp': wp,
    }, forge, existing


def team_logins(root):
    """login → person of `team.people` in .pm/project.yaml, the block form the schema documents."""
    path = os.path.join(root, '.pm', 'project.yaml')
    lines = read_text(path).splitlines() if os.path.exists(path) else []
    found, section, people_indent = {}, None, 0
    for line in lines:
        bare = line.split(' #', 1)[0].rstrip()
        if not bare.strip() or bare.lstrip().startswith('#'):
            continue
        indent = len(bare) - len(bare.lstrip())
        if indent == 0:
            section = 'team' if re.match(r'^team:\s*$', bare) else None
        elif section == 'team' and re.match(r'^\s+people:\s*$', bare):
            section, people_indent = 'people', indent
        elif section == 'people':
            if indent <= people_indent:
                section = 'team'
                continue
            match = re.match(r'^\s+(.+?):\s*\{(.*)\}\s*$', bare)
            login = note_field('{' + match.group(2) + '}', 'login') if match else None
            if login:
                found[login.strip()] = from_scalar(match.group(1))
    return found


def project_people(root):
    """The people of .pm/project.yaml as an owner names them: those of `roles` (a name, a flow list or a block list per role),
    then the keys of `team.people`; each once, case aside, a trailing note in brackets dropped."""
    path = os.path.join(root, '.pm', 'project.yaml')
    lines = read_text(path).splitlines() if os.path.exists(path) else []
    names, section, people_indent, person_indent = [], None, 0, None
    for line in lines:
        bare = line.split(' #', 1)[0].rstrip()
        if not bare.strip() or bare.lstrip().startswith('#'):
            continue
        indent = len(bare) - len(bare.lstrip())
        if indent == 0:
            section = 'roles' if re.match(r'^roles:\s*$', bare) else 'team' if re.match(r'^team:\s*$', bare) else None
        elif section == 'roles':
            match = re.match(r'^\s+[A-Za-z_]+:\s*(.*)$', bare)
            item = re.match(r'^\s+-\s+(.+)$', bare)
            if match and match.group(1).startswith('['):
                names += [one['value'] for one in flow_items(match.group(1).strip()[1:-1], False)]
            elif match and match.group(1):
                names.append(from_scalar(match.group(1)))
            elif item:
                names.append(from_scalar(item.group(1)))
        elif section == 'team' and re.match(r'^\s+people:\s*$', bare):
            section, people_indent, person_indent = 'people', indent, None
        elif section == 'people':
            if indent <= people_indent:
                section = 'team'
                continue
            person_indent = person_indent or indent
            match = re.match(r'^\s+(.+?):(\s|$)', bare)
            if indent == person_indent and match:
                names.append(from_scalar(match.group(1)))
    people, seen = [], set()
    for name in (person_name(one) for one in names):
        if name and name.lower() not in seen:
            seen.add(name.lower())
            people.append(name)
    return people


def owner_assignees(root, home, text, entry_ids, owner, forge=None):
    """The forge side of a new owner of Daily Log actions (issue #84): each open issue an action links with `issue:` loses the
    login of the action's old owner and gains the new owner's, for owners with a login in team.people. Returns the part of the
    preview ({forge, items, skipped}, None when no action links an issue) and the forges by repo."""
    logins = {person.lower(): login for login, person in team_logins(root).items()}
    new = logins.get(owner.lower()) if owner else None
    cross = project_repos(root) is not None
    forges, items, skipped = {}, {}, []
    for entry_id in entry_ids:
        value = {f['key']: f['value'] for f in log_line(text, entry_id)[2]}
        issue = (value.get('issue') or '').strip()
        if not issue:
            continue
        old = logins.get(person_name(value.get('owner') or '').lower())
        if old == new:
            skipped.append({'ref': entry_id, 'reason': f'{entry_id}: neither owner has a login in team.people, issue {issue} untouched'
                            if not new else f'{entry_id}: {new} holds it before and after'})
            continue
        try:
            repo, number = to_item(int(issue) if issue.isdigit() else issue, cross)
            if (repo, number) not in items:
                if repo not in forges:
                    forges[repo] = forge_for(root, home, repo, forge)
                item = forges[repo].call('GET', f'repos/{forges[repo].repo}/issues/{number}')
                if item.get('state') != 'open':
                    raise ActionError(f'{item_ref(item, repo)} is closed')
                before = [a['login'] for a in item.get('assignees') or [] if a.get('login')]
                items[(repo, number)] = {'ref': item_ref(item, repo), 'number': number, 'title': item.get('title', ''), 'entries': [],
                                         'before': before, 'after': list(before), **({'repo': repo} if repo else {})}
        except ActionError as error:
            skipped.append({'ref': entry_id, 'reason': f'{entry_id}: issue {issue} untouched, {error}'})
            continue
        one = items[(repo, number)]
        one['entries'].append(entry_id)
        one['after'] = [a for a in one['after'] if not old or a.lower() != old.lower()]
        one['after'] += [new] if new and new.lower() not in (a.lower() for a in one['after']) else []
    changed = [one for one in items.values() if one['after'] != one['before']]
    skipped += [{'ref': ', '.join(one['entries']), 'reason': f"{one['ref']}: its assignees stay as they are"}
                for one in items.values() if one['after'] == one['before']]
    if not changed and not skipped:
        return None, forges
    where = ', '.join(dict.fromkeys(f'{f.host}/{f.repo}' for f in forges.values()))
    return {'forge': where, 'items': changed, 'skipped': skipped}, forges


def plan_log_owner(root, request, home=None, forge=None):
    """The preview of assigning one person to open actions of the Daily Log, or of removing their owner (owner ''): the lines
    before and after, and the actions left out with the reason; with `assignees`, the forge issues the actions link and the
    assignees they get."""
    ids, owner = request.get('ids'), request.get('owner')
    if not isinstance(ids, list) or not ids or len(ids) > MAX_LOG_OWNER or not all(isinstance(one, str) and ENTRY_ID.match(one) for one in ids):
        raise ActionError(f'pick from 1 to {MAX_LOG_OWNER} actions')
    if not isinstance(owner, str):
        raise ActionError('an owner is a name')
    if owner:
        owner = next((one for one in project_people(root) if one.lower() == owner.strip().lower()), None)
        if owner is None:
            raise ActionError(f"{request.get('owner')} is no person of roles or team.people in .pm/project.yaml")
    path = os.path.join(root, '.pm', 'registers', 'daily-log.yaml')
    if not os.path.exists(path):
        raise ActionError('no daily log')
    text = read_text(path)
    new_text, changes, done, skipped = text, [], [], []
    for entry_id in dict.fromkeys(ids):
        try:
            new_text, change = set_log_owner(new_text, entry_id, owner)
            changes.append(change)
            done.append(entry_id)
        except ActionError as error:
            skipped.append({'ref': entry_id, 'reason': str(error)})
    if not changes:
        raise ActionError(f"nothing to {'assign' if owner else 'unassign'}: {'; '.join(s['reason'] for s in skipped)}")
    assignees, forges = owner_assignees(root, home, text, done, owner, forge)
    done = ', '.join(done)
    preview = {
        'kind': 'log-owner', 'project': root, 'summary': f'Assign {owner} to {done}' if owner else f'Remove the owner of {done}',
        'file': os.path.relpath(path, root), 'fileHash': file_hash(text), 'changes': changes, 'skipped': skipped,
    }
    if assignees:
        preview['assignees'] = assignees

    def apply():
        # The forge first, as the other actions: a failure there leaves the Daily Log as the preview showed it.
        patched = apply_assign_many({'items': assignees['items']}, forges) if assignees and assignees['items'] else []
        try:
            write_text(path, new_text)
        except OSError as error:
            raise ActionError(f"{error} — done before it: {', '.join(patched) or 'nothing'}") from None
        return patched + [f'{os.path.relpath(path, root)} written']
    return preview, apply


REGISTER_ADD = {'log-add': 'daily-log.yaml', 'problem-add': 'issues.yaml', 'risk-add': 'risks.yaml'}


def person_of(root, name):
    """An owner as the project names them: '' for none, else a person of the roles or team.people, case aside."""
    if name in (None, ''):
        return ''
    if not isinstance(name, str):
        raise ActionError('an owner is a name')
    found = next((one for one in project_people(root) if one.lower() == name.strip().lower()), None)
    if found is None:
        raise ActionError(f'{name} is no person of roles or team.people in .pm/project.yaml')
    return found


def register_entry(root, request, text, day):
    """A new entry of a register on its text (None for a missing file): (preview, the new text), the entry's id being the next
    after the highest."""
    kind = request.get('kind')
    path = os.path.join(root, '.pm', 'registers', REGISTER_ADD[kind])
    if kind == 'log-add':
        new_text, entry_id, changes = add_log_entry(text, day, request.get('type'), request.get('text'), person_of(root, request.get('owner')), request.get('due'))
        summary = f'Add {entry_id} to the daily log'
    elif kind == 'problem-add':
        new_text, entry_id, changes = add_problem(text, day, request.get('title'), request.get('type'), request.get('priority'))
        summary = f'Add problem {entry_id}'
    else:
        fields = {key: request.get(key) for key in ('title', 'cause', 'category', 'probability', 'impact', 'response', 'actions')}
        new_text, entry_id, changes = add_risk(text, dict(fields, owner=person_of(root, request.get('owner'))))
        summary = f'Add risk {entry_id}'
    preview = {
        'kind': kind, 'project': root, 'summary': summary, 'id': entry_id,
        'file': os.path.relpath(path, root), 'fileHash': file_hash(text or ''), 'changes': changes,
    }
    return preview, new_text


def plan_register_add(root, request, day=None):
    """The preview of a new entry of the Daily Log, the Problems or the Risk Register: the file (created when missing) and the
    lines it gains."""
    path = os.path.join(root, '.pm', 'registers', REGISTER_ADD[request.get('kind')])
    text = read_text(path) if os.path.exists(path) else None
    preview, new_text = register_entry(root, request, text, day or time.strftime('%Y-%m-%d'))

    def write():
        os.makedirs(os.path.dirname(path), exist_ok=True)
        write_text(path, new_text)
    return preview, write


def log_entries(text):
    """The one-line entries of the Daily Log as dicts of their fields; a line the subset cannot read is left out."""
    entries = []
    for line in (text or '').splitlines():
        match = FLOW_LINE.match(line)
        if match:
            try:
                entries.append({f['key']: f['value'] for f in flow_items(match.group(2), True)})
            except ActionError:
                continue
    return entries


def read_snapshot(home):
    """The desk's snapshot of the forge (desk.json, written by the mod every refresh); {} when there is none."""
    path = os.path.join(home, DESK_DIR, 'desk.json')
    try:
        return json.loads(read_text(path))
    except (OSError, ValueError):
        return {}


def event_text(event):
    """The text of a forge event entry: `<event>: <title>`, one line within MAX_LINE, never holding both kinds of quote."""
    text = ' '.join(f"{event['event']}: {event['title']}".split())[:MAX_LINE]
    return text.replace('"', "'") if '"' in text and "'" in text else text


def add_log_events(text, day, events):
    """The forge events of a day as new Daily Log entries, `source: forge` with their ref, as /pm-log writes them. Returns the new
    text, the entries' ids and the changes."""
    first = int(next_entry_id(text, 'D').split('-')[1])
    ids = [f'D-{first + n:03d}' for n in range(len(events))]
    block = ['  - { ' + ', '.join([f'id: {entry_id}', f'date: {day}', 'kind: event', 'source: forge', 'text: ' + quoted(event_text(event), "'"),
                                   'ref: ' + quoted(event['ref'], "'")]) + ' }' for entry_id, event in zip(ids, events)]
    new_text, changes = append_entry(text, 'entries', block)
    return new_text, ids, changes


def plan_log_events(root, home, request):
    """The preview of a past day's forge events missing from the Daily Log (catchup.missing_events on the desk's snapshot),
    written in one go."""
    day = request.get('date')
    if not isinstance(day, str) or not DAY.match(day):
        raise ActionError('the day is yyyy-mm-dd')
    path = os.path.join(root, '.pm', 'registers', 'daily-log.yaml')
    text = read_text(path) if os.path.exists(path) else None
    project = catchup.snapshot_project(read_snapshot(home), root)
    if project is None:
        raise ActionError('the project is not in the desk\'s snapshot yet: wait for the next refresh')
    events = catchup.missing_events(project, log_entries(text), day)
    if not events:
        raise ActionError(f'no forge event of {day} left to log')
    new_text, ids, changes = add_log_events(text, day, events)
    count = f'{len(ids)} forge event' + ('s' if len(ids) > 1 else '')
    preview = {
        'kind': 'log-events', 'project': root, 'summary': f'Add {count} of {day} to the daily log', 'ids': ids,
        'file': os.path.relpath(path, root), 'fileHash': file_hash(text or ''), 'changes': changes,
    }

    def apply():
        os.makedirs(os.path.dirname(path), exist_ok=True)
        write_text(path, new_text)
        return [', '.join(ids) + ' written']
    return preview, apply


# The login a project's timesheet is filed under, per project folder: the forge's own user, asked once. A failure is asked again
# after LOGIN_RETRY seconds.
LOGINS = {}
LOGIN_RETRY = 600


def timesheet_login(root, logs, forge=None):
    """The PM's login on the project's forge (its first repo for a cross-repo project); None when it cannot be known."""
    held = LOGINS.get(root)
    if held and (held[0] or time.time() - held[1] < LOGIN_RETRY):
        return held[0]
    login = None
    try:
        repos = project_repos(root)
        forge = forge or Forge(root, logs, repos[0]['name'] if repos else '')
        login = (forge.call('GET', 'user') or {}).get('login')
    except (ActionError, OSError, subprocess.SubprocessError, ValueError, IndexError):
        login = None
    login = login if isinstance(login, str) and re.match(r'^[A-Za-z0-9][A-Za-z0-9_.-]{0,38}$', login) else None
    LOGINS[root] = (login, time.time())
    return login


def catch_up(home, logs=None, today=None, login=None):
    """The days not logged of every registered project with a .pm/ (catchup.pending_days): {today, projects: {path: {login,
    days}}}. `logs` is the home of the time log; `login`, a function of the project folder, the login of its timesheet."""
    logs = logs or home
    today = today or timelog.now().date()
    login = login or (lambda root: timesheet_login(root, logs))
    snapshot = read_snapshot(home)
    found = {}
    for root in registered_projects(home):
        if not os.path.isdir(os.path.join(root, '.pm')):
            continue
        path = os.path.join(root, '.pm', 'registers', 'daily-log.yaml')
        entries = log_entries(read_text(path) if os.path.exists(path) else '')
        who = login(root)
        days = catchup.pending_days(logs, root, entries, catchup.snapshot_project(snapshot, root), who, today, time_remotes(root)[0])
        if days:
            found[root] = {'login': who, 'days': days}
    return {'today': today.isoformat(), 'projects': found}


def plan_assign(root, home, request, forge=None):
    """The change of the assignees of one issue or pull request: who, before and after, as the forge has it now."""
    number, login, op, repo = request.get('number'), request.get('login'), request.get('op'), request.get('repo') or ''
    if not (isinstance(number, int) and not isinstance(number, bool) and number > 0):
        raise ActionError('an issue or pull request is a number')
    if not isinstance(repo, str):
        raise ActionError('a repo is a name of repos:')
    if op not in ('add', 'remove'):
        raise ActionError('op is add or remove')
    people = team_logins(root)
    if not isinstance(login, str) or login not in people:
        raise ActionError(f'{login} is not a login of team.people in .pm/project.yaml')
    forge = forge_for(root, home, repo, forge)
    item = forge.call('GET', f'repos/{forge.repo}/issues/{number}')
    ref = item_ref(item, repo)
    if item.get('state') != 'open':
        raise ActionError(f'{ref} is closed')
    before = [a['login'] for a in item.get('assignees') or [] if a.get('login')]
    held = login.lower() in (a.lower() for a in before)
    if op == 'add' and held:
        raise ActionError(f'{login} is already assigned to {ref}')
    if op == 'remove' and not held:
        raise ActionError(f'{login} is not assigned to {ref}')
    after = before + [login] if op == 'add' else [a for a in before if a.lower() != login.lower()]
    return {
        'kind': 'assign', 'project': root, 'forge': f'{forge.host}/{forge.repo}',
        'summary': f'Assign {people[login]} to {ref}' if op == 'add' else f'Unassign {people[login]} from {ref}',
        'item': {'ref': ref, 'number': number, 'title': item.get('title', ''), 'kind': 'pr' if item.get('pull_request') is not None else 'issue'},
        'before': before, 'after': after,
    }, forge


def apply_assign(preview, forge):
    forge.call('PATCH', f"repos/{forge.repo}/issues/{preview['item']['number']}", {'assignees': preview['after']})
    return [f"{preview['item']['ref']} assignees: {', '.join(preview['after']) or 'none'}"]


def plan_assign_many(root, home, request, forge=None):
    """Assigning one team member to several issues or pull requests, or unassigning them (op add or remove, add by default):
    each item with its assignees before and after; the closed ones, and those the member already holds (add) or does not hold
    (remove), are left out, so one stale row does not block the rest."""
    numbers, login, op = request.get('numbers'), request.get('login'), request.get('op', 'add')
    if op not in ('add', 'remove'):
        raise ActionError('op is add or remove')
    if not isinstance(numbers, list) or not numbers or len(numbers) > MAX_ASSIGN_MANY:
        raise ActionError(f'pick from 1 to {MAX_ASSIGN_MANY} issues or pull requests')
    # On a cross-repo project each item is a reference, repo#<n>, read on its own repo's forge.
    cross = project_repos(root) is not None
    wanted = [to_item(entry, cross) for entry in numbers]
    people = team_logins(root)
    if not isinstance(login, str) or login not in people:
        raise ActionError(f'{login} is not a login of team.people in .pm/project.yaml')
    forges, items, skipped = {}, [], []
    for repo, number in dict.fromkeys(wanted):
        if repo not in forges:
            forges[repo] = forge_for(root, home, repo, forge)
        item = forges[repo].call('GET', f'repos/{forges[repo].repo}/issues/{number}')
        ref = item_ref(item, repo)
        before = [a['login'] for a in item.get('assignees') or [] if a.get('login')]
        if item.get('state') != 'open':
            skipped.append({'ref': ref, 'reason': 'closed'})
        elif op == 'add' and login.lower() in (a.lower() for a in before):
            skipped.append({'ref': ref, 'reason': f'{login} already assigned'})
        elif op == 'remove' and login.lower() not in (a.lower() for a in before):
            skipped.append({'ref': ref, 'reason': f'{login} not assigned'})
        else:
            after = before + [login] if op == 'add' else [a for a in before if a.lower() != login.lower()]
            items.append({'ref': ref, 'number': number, 'title': item.get('title', ''), 'before': before, 'after': after, **({'repo': repo} if repo else {})})
    if not items:
        raise ActionError(f'nothing to {"assign" if op == "add" else "unassign"}: {", ".join(s["ref"] + " " + s["reason"] for s in skipped)}')
    count = f'{len(items)} item' + ('s' if len(items) > 1 else '')
    return {
        'kind': 'assign-many', 'project': root, 'forge': ', '.join(dict.fromkeys(f'{f.host}/{f.repo}' for f in forges.values())),
        'summary': f'Assign {people[login]} to {count}' if op == 'add' else f'Unassign {people[login]} from {count}',
        'items': items, 'skipped': skipped,
    }, forges


def apply_assign_many(preview, forges):
    """Patches the items in order, each on its own repo's forge, stopping at the first failure; says what was done."""
    done = []
    try:
        for item in preview['items']:
            forge = forges[item.get('repo', '')]
            forge.call('PATCH', f"repos/{forge.repo}/issues/{item['number']}", {'assignees': item['after']})
            done.append(f"{item['ref']} assignees: {', '.join(item['after']) or 'none'}")
    except ActionError as error:
        raise ActionError(f"{error} — done before it: {', '.join(done) or 'nothing'}") from None
    return done


def plan_issue_milestone(root, home, request, forge=None):
    """Attaching one issue or pull request to the milestone of a work package: the item, its milestone now and the new one.

    A work package without `milestone:` gets one named after its title: created on the forge, or the one already carrying that
    title reused, and written in the work package's frontmatter; `link` carries that file edit, None otherwise.
    """
    number, wp = request.get('number'), request.get('wp')
    if not (isinstance(number, int) and not isinstance(number, bool) and number > 0):
        raise ActionError('an issue or pull request is a number')
    forge = forge or Forge(root, home)
    title, milestone, link = wp_milestone(root, wp, forge)
    item = forge.call('GET', f'repos/{forge.repo}/issues/{number}')
    ref = item_ref(item)
    if item.get('state') != 'open':
        raise ActionError(f'{ref} is closed')
    before = (item.get('milestone') or {}).get('title') or ''
    if before == title:
        raise ActionError(f'{ref} is already in milestone {title}' + (f': link it to {wp} with /pm-link' if link else ''))
    if link:
        summary = f"Attach {ref} to {wp} — {'reuse' if milestone else 'create'} milestone {title}"
    else:
        summary = f'Move {ref} from {before} to {title} ({wp})' if before else f'Attach {ref} to {title} ({wp})'
    return {
        'kind': 'issue-milestone', 'project': root, 'forge': f'{forge.host}/{forge.repo}', 'wp': wp, 'summary': summary,
        'item': {'ref': ref, 'number': number, 'title': item.get('title', ''), 'kind': 'pr' if item.get('pull_request') is not None else 'issue'},
        'before': before, 'milestone': milestone_plan(forge, title, milestone), 'link': link,
    }, forge


def wp_milestone(root, wp, forge):
    """The milestone of a work package: its title, the forge's milestone of that title (None when missing) and the link edit.

    A work package without `milestone:` gets one named after its title: created on the forge, or the one already carrying that
    title reused, and written in the work package's frontmatter; `link` carries that file edit, None otherwise.
    """
    path = wp_path(root, wp)
    text = read_text(path)
    title, link = read_key(text, 'milestone'), None
    if not title:
        title = (read_key(text, 'title') or '').strip()
        if not title:
            raise ActionError(f'{wp} has no milestone and no title to name one after')
        _, change = set_key(text, 'milestone', to_scalar(title))
        link = {'file': os.path.relpath(path, root), 'fileHash': file_hash(text), 'change': change}
    milestone = next((m for m in forge.milestones() if m.get('title') == title), None)
    if not milestone and not link:
        raise ActionError(f'milestone {title} of {wp} is not on {forge.host}/{forge.repo}')
    return title, milestone, link


def milestone_plan(forge, title, milestone):
    return {'title': title, 'key': forge.milestone_key(milestone) if milestone else None,
            'closed': bool(milestone) and milestone.get('state') == 'closed', 'action': 'reuse' if milestone else 'create'}


def apply_issue_milestone(root, preview, forge):
    """Creates the milestone when planned, attaches the item, writes the work package's `milestone:`; stops at the first failure."""
    return apply_milestone_items(root, preview, forge, [preview['item']])


def apply_milestone_items(root, preview, forge, items):
    """Creates the milestone when planned, puts the items in it in order, writes the work package's `milestone:`; stops at the
    first failure, saying what was done before it."""
    done, key = [], preview['milestone']['key']
    try:
        if key is None:
            created = forge.call('POST', f'repos/{forge.repo}/milestones', {'title': preview['milestone']['title']})
            key = forge.milestone_key(created)
            done.append(f"milestone {preview['milestone']['title']} created")
        for item in items:
            forge.call('PATCH', f"repos/{forge.repo}/issues/{item['number']}", {'milestone': key})
            done.append(f"{item['ref']} in milestone {preview['milestone']['title']}")
        if preview['link']:
            path = os.path.join(root, preview['link']['file'])
            text = read_text(path)
            if file_hash(text) != preview['link']['fileHash']:
                raise ActionError(f"{preview['link']['file']} changed since the preview")
            write_text(path, set_key(text, 'milestone', to_scalar(preview['milestone']['title']))[0])
            done.append(f"{preview['wp']} linked to milestone {preview['milestone']['title']}")
    except ActionError as error:
        raise ActionError(f"{error} — done before it: {', '.join(done) or 'nothing'}") from None
    return done


def plan_issue_create(root, home, request, forge=None):
    """A new issue: its title and body, the milestone of a work package and a team member to assign, all optional but the title."""
    title, body, wp, login = request.get('title'), request.get('body', ''), request.get('wp') or '', request.get('login') or ''
    repo = request.get('repo') or ''
    if not isinstance(repo, str):
        raise ActionError('a repo is a name of repos:')
    if not isinstance(title, str) or not title.strip() or len(title.strip()) > MAX_TITLE or '\n' in title:
        raise ActionError(f'the issue needs a title of one line, at most {MAX_TITLE} characters')
    if not isinstance(body, str) or len(body) > MAX_ISSUE_BODY:
        raise ActionError(f'the body is text of at most {MAX_ISSUE_BODY} characters')
    people = team_logins(root)
    if login and (not isinstance(login, str) or login not in people):
        raise ActionError(f'{login} is not a login of team.people in .pm/project.yaml')
    # On a cross-repo project the new issue joins the work package's `items:`; else its milestone.
    cross, items = project_repos(root) is not None, None
    wp_text_now = read_text(wp_path(root, wp)) if wp else None
    milestone_title = read_key(wp_text_now, 'milestone') if wp and not cross else None
    if wp and cross:
        items = {'wp': wp, 'file': os.path.relpath(wp_path(root, wp), root), 'fileHash': file_hash(wp_text_now)}
    elif wp and not milestone_title:
        raise ActionError(f'{wp} has no milestone: link one with /pm-link, or create the issue without a work package')
    forge = forge_for(root, home, repo, forge)
    milestone = None
    if milestone_title:
        found = next((m for m in forge.milestones() if m.get('title') == milestone_title), None)
        if not found:
            raise ActionError(f'milestone {milestone_title} of {wp} is not on {forge.host}/{forge.repo}')
        milestone = {'title': milestone_title, 'key': forge.milestone_key(found), 'closed': found.get('state') == 'closed'}
    return {
        'kind': 'issue-create', 'project': root, 'forge': f'{forge.host}/{forge.repo}', 'wp': wp,
        'summary': f'Create issue {title.strip()}',
        'issue': {'title': title.strip(), 'body': body.strip()}, 'milestone': milestone,
        'assignee': {'login': login, 'person': people[login]} if login else None,
        **({'repo': repo} if repo else {}), **({'items': items} if items else {}),
    }, forge


def apply_issue_create(root, preview, forge):
    payload = dict(preview['issue'])
    if preview['milestone']:
        payload['milestone'] = preview['milestone']['key']
    if preview['assignee']:
        payload['assignees'] = [preview['assignee']['login']]
    created = forge.call('POST', f'repos/{forge.repo}/issues', payload) or {}
    ref = f"{preview.get('repo', '')}#{created.get('number', '?')}"
    done = [f"{ref} created" + (f" in {preview['milestone']['title']}" if preview['milestone'] else '')
            + (f", assigned to {preview['assignee']['person']}" if preview['assignee'] else '')]
    if preview.get('items') and created.get('number'):
        path = os.path.join(root, preview['items']['file'])
        text = read_text(path)
        if file_hash(text) != preview['items']['fileHash']:
            raise ActionError(f"{preview['items']['file']} changed since the preview — {done[0]}, not added to {preview['items']['wp']}")
        write_text(path, set_key(text, 'items', render_items(parse_items(read_key(text, 'items')) + [ref]))[0])
        done.append(f"{ref} in the items of {preview['items']['wp']}")
    return done


def plan_wp_items(root, home, request, forge=None):
    """Attaching one issue or pull request to a work package's `items:`: the item as its forge has it, the line before and after.
    Only the file is written: the forge is read, never changed."""
    wp, entry = request.get('wp'), request.get('ref')
    repo, number = to_item(entry.replace('PR ', '', 1) if isinstance(entry, str) else entry, project_repos(root) is not None)
    path = wp_path(root, wp)
    text = read_text(path)
    if read_key(text, 'status') in ('archived', 'cancelled'):
        raise ActionError(f'{wp} is {read_key(text, "status")}')
    refs, key = parse_items(read_key(text, 'items')), f'{repo}#{number}'
    if key in refs:
        raise ActionError(f'{key} is already an item of {wp}')
    forge = forge_for(root, home, repo, forge)
    item = forge.call('GET', f'repos/{forge.repo}/issues/{number}')
    new_text, change = set_key(text, 'items', render_items(refs + [key]))
    ref = item_ref(item, repo)
    preview = {
        'kind': 'wp-items', 'project': root, 'forge': f'{forge.host}/{forge.repo}', 'wp': wp, 'summary': f'Attach {ref} to {wp}',
        'item': {'ref': ref, 'title': item.get('title', ''), 'state': item.get('state', '')},
        'file': os.path.relpath(path, root), 'fileHash': file_hash(text), 'changes': [change],
    }
    return preview, lambda: write_text(path, new_text)


def plan_wp_attach(root, home, request, forge=None):
    """Attaching several issues or pull requests to a work package, one preview. On a cross-repo project they join its
    `items:` (one file written, the forge only read: `wp-attach-items`); else they go into its milestone, created after its title
    when it has none (`wp-attach-milestone`). Closed items, and those already attached, are left out."""
    wp, numbers = request.get('wp'), request.get('numbers')
    if not isinstance(numbers, list) or not numbers or len(numbers) > MAX_ASSIGN_MANY:
        raise ActionError(f'pick from 1 to {MAX_ASSIGN_MANY} issues or pull requests')
    cross = project_repos(root) is not None
    wanted = list(dict.fromkeys(to_item(entry.replace('PR ', '', 1) if isinstance(entry, str) else entry, cross) for entry in numbers))
    path = wp_path(root, wp)
    text = read_text(path)
    if read_key(text, 'status') in ('completed', 'archived', 'cancelled'):
        raise ActionError(f'{wp} is {read_key(text, "status")}')
    count = lambda n: f'{n} item' + ('s' if n > 1 else '')
    if cross:
        refs, forges, items, skipped = parse_items(read_key(text, 'items')), {}, [], []
        for repo, number in wanted:
            key = f'{repo}#{number}'
            try:
                if repo not in forges:
                    forges[repo] = forge_for(root, home, repo, forge)
                item = forges[repo].call('GET', f'repos/{forges[repo].repo}/issues/{number}')
            except ActionError as error:
                skipped.append({'ref': key, 'reason': str(error)})
                continue
            ref = item_ref(item, repo)
            if key in refs:
                skipped.append({'ref': ref, 'reason': f'already an item of {wp}'})
            elif item.get('state') != 'open':
                skipped.append({'ref': ref, 'reason': 'closed'})
            else:
                items.append({'ref': ref, 'key': key, 'title': item.get('title', '')})
        if not items:
            raise ActionError(f'nothing to attach: {", ".join(s["ref"] + " " + s["reason"] for s in skipped)}')
        new_text, change = set_key(text, 'items', render_items(refs + [i['key'] for i in items]))
        preview = {
            'kind': 'wp-attach-items', 'project': root, 'forge': ', '.join(dict.fromkeys(f'{f.host}/{f.repo}' for f in forges.values())),
            'wp': wp, 'summary': f'Attach {count(len(items))} to {wp}', 'items': items, 'skipped': skipped,
            'file': os.path.relpath(path, root), 'fileHash': file_hash(text), 'changes': [change],
        }
        return preview, lambda: (write_text(path, new_text), [f"{', '.join(i['ref'] for i in items)} in the items of {wp}"])[1]
    forge = forge or Forge(root, home)
    title, milestone, link = wp_milestone(root, wp, forge)
    items, skipped = [], []
    for _, number in wanted:
        item = forge.call('GET', f'repos/{forge.repo}/issues/{number}')
        ref = item_ref(item)
        before = (item.get('milestone') or {}).get('title') or ''
        if item.get('state') != 'open':
            skipped.append({'ref': ref, 'reason': 'closed'})
        elif before == title:
            skipped.append({'ref': ref, 'reason': f'already in {title}'})
        else:
            items.append({'ref': ref, 'number': number, 'title': item.get('title', ''), 'before': before})
    if not items:
        raise ActionError(f'nothing to attach: {", ".join(s["ref"] + " " + s["reason"] for s in skipped)}')
    preview = {
        'kind': 'wp-attach-milestone', 'project': root, 'forge': f'{forge.host}/{forge.repo}', 'wp': wp,
        'summary': f'Attach {count(len(items))} to {wp} — milestone {title}', 'items': items, 'skipped': skipped,
        'milestone': milestone_plan(forge, title, milestone), 'link': link,
    }
    return preview, lambda: apply_milestone_items(root, preview, forge, items)


def plan_package_items(root, home, request, forge=None):
    """The package of a cross-repo project: a new work package naming the open items in its `items:`; nothing on the forge."""
    title = request.get('title')
    if not isinstance(title, str) or not title.strip() or len(title) > 80:
        raise ActionError('the package needs a short title')
    title = title.strip()
    to_scalar(title)
    if request.get('fromMilestone'):
        raise ActionError('a cross-repo project packages items, not a milestone')
    refs = request.get('refs') or []
    if not isinstance(refs, list) or not refs or not all(isinstance(ref, str) and ITEM.match(ref) for ref in refs):
        raise ActionError('references are repo#<n> or PR repo#<n>')
    forges, listed, skipped = {}, [], []
    for ref in refs:
        repo, number = to_item(ref, True)
        try:
            if repo not in forges:
                forges[repo] = forge_for(root, home, repo, forge)
            item = forges[repo].call('GET', f'repos/{forges[repo].repo}/issues/{number}')
        except ActionError as error:
            skipped.append({'ref': ref, 'reason': str(error)})
            continue
        if item.get('state') != 'open':
            skipped.append({'ref': ref, 'reason': 'closed'})
            continue
        listed.append({'ref': item_ref(item, repo), 'key': f'{repo}#{number}', 'title': item.get('title', '')})
    if not listed:
        raise ActionError('no open item to package')
    wp_id = next_wp_id(root)
    lines = ['---', f'id: {wp_id}', f'title: {to_scalar(title)}', 'product: work-package']
    stage = current_stage(root)
    if stage is not None:
        lines.append(f'stage: {stage}')
    lines += ['status: draft', f"items: {render_items([i['key'] for i in listed])}", '---', '', f'# {title}', '', 'Packaged items:', '']
    lines += [f"- {i['ref']} {i['title']}" for i in listed]
    wp = {'id': wp_id, 'file': os.path.join('.pm', 'work-packages', wp_id + '.md'), 'text': '\n'.join(lines) + '\n'}
    preview = {
        'kind': 'package-items', 'project': root, 'forge': ', '.join(dict.fromkeys(f'{f.host}/{f.repo}' for f in forges.values())),
        'summary': f'Package {title}', 'items': listed, 'skipped': skipped, 'wp': wp,
    }

    def write():
        path = os.path.join(root, wp['file'])
        if os.path.exists(path):
            raise ActionError(f"{wp['file']} exists already")
        write_text(path, wp['text'])
        return [f'{wp_id} written']
    return preview, write


def apply_package(root, preview, forge, existing, move):
    """Writes the plan, stopping at the first failure; says what was done."""
    done = []
    try:
        milestone = existing
        if not milestone:
            milestone = forge.call('POST', f'repos/{forge.repo}/milestones', {'title': preview['milestone']['title']})
            done.append(f"milestone {preview['milestone']['title']} created")
        key = forge.milestone_key(milestone)
        for item in preview['assign'] + [o for o in preview['others'] if o['ref'] in move]:
            forge.call('PATCH', f"repos/{forge.repo}/issues/{item['number']}", {'milestone': key})
            done.append(f"{item['ref']} assigned")
        if preview['wp']['action'] == 'create':
            path = os.path.join(root, preview['wp']['file'])
            if os.path.exists(path):
                raise ActionError(f"{preview['wp']['file']} exists already")
            write_text(path, preview['wp']['text'])
            done.append(f"{preview['wp']['id']} written")
    except ActionError as error:
        raise ActionError(f"{error} — done before it: {', '.join(done) or 'nothing'}") from None
    return done


# ---------------------------------------------------------------- actions

def preview_hash(preview):
    return hashlib.sha256(json.dumps(preview, sort_keys=True).encode()).hexdigest()


# The previews whose action writes to the forge, not only to .pm/: after them the project's forge state is read again.
FORGE_WRITES = ('assign', 'assign-many', 'issue-milestone', 'issue-create', 'package', 'wp-attach-milestone')


def writes_forge(preview):
    """Whether applying the preview writes to the forge: its kind always does, or its forge side is not empty (issue #84)."""
    if preview.get('kind') in FORGE_WRITES:
        return True
    if preview.get('kind') == 'wp-status':
        return (preview.get('milestone') or {}).get('state') == 'open'
    return bool((preview.get('assignees') or {}).get('items'))


def run_action(home, request, forge=None):
    """Preview an action; with `confirm` equal to the preview's hash, apply it.

    Returns the answer and what the write touched: '' for a preview, 'forge' when it wrote to the forge, else 'pm'.
    """
    if not isinstance(request, dict):
        raise ActionError('not an action')
    root = project_root(home, request.get('project'))
    # The desk reads .pm/ from git when the checkout has none: such a project is shown, never written.
    if not os.path.isdir(os.path.join(root, '.pm')):
        raise ActionError('the checkout has no .pm/: the project is read-only until it does')
    if request.get('kind') == 'assign':
        preview, forge = plan_assign(root, home, request, forge)
        apply = lambda: apply_assign(preview, forge)
    elif request.get('kind') == 'assign-many':
        preview, forges = plan_assign_many(root, home, request, forge)
        apply = lambda: apply_assign_many(preview, forges)
    elif request.get('kind') == 'issue-milestone' and project_repos(root) is not None:
        raise ActionError("on a cross-repo project an item joins a work package's items: drop it on the work package")
    elif request.get('kind') == 'issue-milestone':
        preview, forge = plan_issue_milestone(root, home, request, forge)
        apply = lambda: apply_issue_milestone(root, preview, forge)
    elif request.get('kind') == 'issue-create':
        preview, forge = plan_issue_create(root, home, request, forge)
        apply = lambda: apply_issue_create(root, preview, forge)
    elif request.get('kind') == 'wp-items':
        preview, write = plan_wp_items(root, home, request, forge)
        apply = lambda: (write(), ['written'])[1]
    elif request.get('kind') == 'wp-attach':
        preview, apply = plan_wp_attach(root, home, request, forge)
    elif request.get('kind') == 'package' and project_repos(root) is not None:
        preview, write = plan_package_items(root, home, request, forge)
        apply = write
    elif request.get('kind') == 'package':
        preview, forge, existing = plan_package(root, home, request, forge)
        apply = lambda: apply_package(root, preview, forge, existing, request.get('move') or [])
    elif request.get('kind') == 'wp-place':
        preview, write = plan_place(root, request)
        apply = lambda: (write(), ['written'])[1]
    elif request.get('kind') == 'log-owner':
        preview, apply = plan_log_owner(root, request, home, forge)
    elif request.get('kind') == 'wp-status':
        preview, apply = plan_wp_status(root, home, request, forge)
    elif request.get('kind') == 'log-events':
        preview, apply = plan_log_events(root, home, request)
    elif request.get('kind') in REGISTER_ADD:
        preview, write = plan_register_add(root, request)
        apply = lambda: (write(), [preview['id'] + ' written'])[1]
    else:
        preview, write = plan_file_action(root, request)
        apply = lambda: (write(), ['written'])[1]
    digest = preview_hash(preview)
    confirm = request.get('confirm')
    if confirm is None:
        return {'preview': preview, 'hash': digest}, ''
    if confirm != digest:
        raise ActionError('changed since the preview: look at it again')
    scope = 'forge' if writes_forge(preview) else 'pm'
    return {'applied': True, 'done': apply(), 'summary': preview['summary'], 'scope': scope}, scope


# ---------------------------------------------------------------- web desk

def run_transfer(home, request, logs=None):
    """`{project, op, replace}`: moves a registered project's .pm/ to or from the web desk (server/desk_transfer.py), with the desks
    of `logs` (the real home, also for the dev desk). Returns the answer and the scope: 'pm' when the checkout changed, else ''."""
    if not isinstance(request, dict) or request.get('op') not in desk_transfer.OPS:
        raise ActionError(f"op must be one of {', '.join(desk_transfer.OPS)}")
    root = project_root(home, request.get('project'))
    result = desk_transfer.run(logs or home, request['op'], root, replace=request.get('replace') is True)
    return result, ('' if request['op'] == 'mirror' else 'pm')


# ---------------------------------------------------------------- clock

def time_remotes(root):
    """The remotes whose time is the project's, and the repo name of each repo of `repos:`: ({remote}, {remote: name}). The
    origin always counts; a cross-repo project adds its repos, whose issue refs the timesheet qualifies with the name."""
    names = {timelog.normalize_remote('https://' + repo['remote']): repo['name'] for repo in project_repos(root) or []}
    return {timelog.project_remote(root), *names} - {None}, names


def project_remotes(home):
    """Each registered project's remotes (time_remotes), an empty set when it has none."""
    return {root: time_remotes(root)[0] for root in registered_projects(home)}


def clock_state(home, remotes=None, logs=None):
    """The running clock (None when stopped) and today's logged minutes per project path.

    `logs` is the home holding the clock and the time log, `home` by default: a helper serving a desk of its own (the dev
    desk) still records the PM's time where every session and /pm-log read it.
    """
    remotes = project_remotes(home) if remotes is None else remotes
    logs = logs or home
    timelog.close_stale_presence(logs)
    return {'clock': timelog.read_clock(logs), 'today': timelog.minutes_by_project(logs, timelog.now().date().isoformat(), remotes)}


def run_clock(home, request, logs=None):
    """`{op: 'start', project, ref?, kind?}` starts the clock, stopping a running one first; `{op: 'stop'}` stops it."""
    if not isinstance(request, dict):
        raise ActionError('not a clock request')
    logs = logs or home
    try:
        if request.get('op') == 'start':
            root = project_root(home, request.get('project'))
            timelog.start_clock(logs, root, request.get('ref') or None, request.get('kind') or 'desk')
        elif request.get('op') == 'stop':
            timelog.stop_clock(logs)
        else:
            raise ActionError('op must be start or stop')
    except timelog.TimelogError as error:
        raise ActionError(str(error)) from None
    return clock_state(home, logs=logs)


def run_presence(home, request, logs=None):
    """`{project}`: the page saw the PM on that project's board in the last minute (issue #119); extends its presence."""
    if not isinstance(request, dict):
        raise ActionError('not a presence request')
    timelog.record_presence(logs or home, project_root(home, request.get('project')))
    return {'ok': True}


# ---------------------------------------------------------------- close the day

TIMESHEET_SCRIPT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'timesheet.py')
TIMESHEET_TIMEOUT = 60


def run_timesheet_cli(argv):
    """Runs server/timesheet.py as /pm-log does; returns (exit code, stdout)."""
    done = subprocess.run([sys.executable, TIMESHEET_SCRIPT, *argv], capture_output=True, text=True, timeout=TIMESHEET_TIMEOUT)
    return done.returncode, done.stdout


def run_timesheet(home, request, logs=None, run=run_timesheet_cli):
    """`{op, project, date, hash?, replace?, login?}`: the day's time of a project from the time log, as /pm-log closes it.

    `show` drafts the timesheet lines with their hash and writes nothing; `write` writes them only while the draft keeps that
    hash; `push` adds the day's issue lines to their tracked times on Forgejo. The time log is read in `logs` (the real home
    of a desk of its own). Returns the answer and what changed: '' for show, 'pm' once the timesheet was written.
    """
    if not isinstance(request, dict):
        raise ActionError('not a timesheet request')
    op, day, login = request.get('op'), request.get('date'), request.get('login')
    if op not in ('show', 'write', 'push'):
        raise ActionError('op must be show, write or push')
    if not isinstance(day, str) or not DAY.match(day):
        raise ActionError('the day is yyyy-mm-dd')
    root = project_root(home, request.get('project'))
    if not os.path.isdir(os.path.join(root, '.pm')):
        raise ActionError('the checkout has no .pm/: the project is read-only until it does')
    argv = [op, '--project', root, '--date', day, '--home', logs or home]
    if login is not None:
        if not isinstance(login, str):
            raise ActionError('a login is a text')
        argv += ['--login', login]
    if op == 'write':
        digest = request.get('hash')
        if not isinstance(digest, str) or not re.match(r'^[0-9a-f]{64}$', digest):
            raise ActionError('write needs the hash of the draft shown')
        argv += ['--hash', digest] + (['--replace'] if request.get('replace') is True else [])
    code, stdout = run(argv)
    try:
        answer = json.loads(stdout)
    except ValueError:
        raise ActionError(f'the timesheet helper answered no JSON (exit {code})') from None
    if code != 0 or 'error' in answer:
        raise ActionError(answer.get('error') or f'the timesheet helper failed (exit {code})')
    return answer, '' if op == 'show' else 'pm'


# ---------------------------------------------------------------- commit .pm/

GIT_TIMEOUT = 60
MAX_DIFF = 200 * 1024
MAX_MESSAGE = 2000
# What a changed file under .pm/ is called in a generated commit message, by its path.
PM_NAMES = ((re.compile(r'^\.pm/registers/daily-log\.yaml$'), 'the daily log'), (re.compile(r'^\.pm/timesheets/'), 'the timesheet'),
            (re.compile(r'^\.pm/registers/risks\.yaml$'), 'the risk register'), (re.compile(r'^\.pm/registers/issues\.yaml$'), 'the problems'),
            (re.compile(r'^\.pm/registers/commit-notes\.yaml$'), 'the commit notes'), (re.compile(r'^\.pm/registers/'), 'the registers'),
            (re.compile(r'^\.pm/work-packages/(WP-\d+)\.md$'), None), (re.compile(r'^\.pm/reports/'), 'a report'),
            (re.compile(r'^\.pm/digests/'), 'a digest'),
            (re.compile(r'^\.pm/reviews/'), 'an objectives review'), (re.compile(r'^\.pm/brief\.md$'), 'the brief'), (re.compile(r'^\.pm/project\.yaml$'), 'project.yaml'))


def git(root, *args, timeout=GIT_TIMEOUT):
    """Runs git in the project; its stdout, or ActionError with what git said."""
    try:
        done = subprocess.run(['git', '-C', root, *args], capture_output=True, text=True, timeout=timeout)
    except (OSError, subprocess.SubprocessError) as error:
        raise ActionError(f'git {args[0]}: {error}') from None
    if done.returncode != 0:
        raise ActionError(f'git {args[0]}: ' + (done.stderr.strip() or done.stdout.strip() or f'exit {done.returncode}'))
    return done.stdout


def pm_message(files):
    """A commit message naming what changed under .pm/: `chore(pm): update the daily log, WP-05 and the timesheet`."""
    names = []
    for path in files:
        name = next((m.group(1) if label is None else label for pattern, label in PM_NAMES for m in [pattern.match(path)] if m), 'the project files')
        if name not in names:
            names.append(name)
    listed = names[0] if len(names) == 1 else ', '.join(names[:-1]) + ' and ' + names[-1]
    return f'chore(pm): update {listed}'


def default_branch(root):
    """The branch origin/HEAD names; where it is unset (a remote repointed by hand), main or master when one exists; else ''."""
    try:
        return git(root, 'rev-parse', '--abbrev-ref', 'origin/HEAD').strip().split('/', 1)[-1]
    except ActionError:
        pass
    for name in ('main', 'master'):
        for ref in (f'refs/heads/{name}', f'refs/remotes/origin/{name}'):
            try:
                git(root, 'rev-parse', '--verify', '--quiet', ref)
                return name
            except ActionError:
                continue
    return ''


def pm_changes(root):
    """The changes under .pm/ against HEAD: the files with their status, the branch, the default branch and the diff."""
    if not os.path.isdir(os.path.join(root, '.pm')):
        raise ActionError('the checkout has no .pm/: the project is read-only until it does')
    branch = git(root, 'rev-parse', '--abbrev-ref', 'HEAD').strip()
    if branch == 'HEAD':
        raise ActionError('the checkout is on no branch (detached HEAD): commit from a branch')
    default = default_branch(root)
    status = [line for line in git(root, 'status', '--porcelain', '--untracked-files=all', '--', '.pm').splitlines() if line.strip()]
    # A rename reads `R  old -> new`: the file is the new path.
    files = sorted(({'status': line[:2].strip() or '?', 'path': line[3:].split(' -> ')[-1].strip().strip('"')} for line in status), key=lambda f: f['path'])
    if not files:
        raise ActionError('nothing to commit in .pm/')
    diff = git(root, 'diff', 'HEAD', '--', '.pm')
    for f in files:
        if f['status'] == '??':
            path = os.path.join(root, f['path'])
            text = read_text(path) if os.path.getsize(path) <= MAX_DIFF else ''
            diff += f"--- /dev/null\n+++ b/{f['path']}\n" + ''.join('+' + line for line in text.splitlines(keepends=True))
    if diff and not diff.endswith('\n'):
        diff += '\n'
    return {'branch': branch, 'default': default, 'files': files, 'diff': diff[:MAX_DIFF], 'isCut': len(diff) > MAX_DIFF}


def run_commit(home, request):
    """`{op, project, hash?, message?}`: commit the project's .pm/ changes, and only those, from the desk.

    `show` previews the branch, the files and the diff with a generated message and the preview's hash; `commit` stages and
    commits .pm/ alone (other staged changes stay staged) only while the changes keep that hash; `push` pushes the branch,
    on its own confirm. Returns the answer and '' (a commit changes no file the desk reads).
    """
    if not isinstance(request, dict):
        raise ActionError('not a commit request')
    op = request.get('op')
    if op not in ('show', 'commit', 'push'):
        raise ActionError('op must be show, commit or push')
    root = project_root(home, request.get('project'))
    if op == 'push':
        branch = git(root, 'rev-parse', '--abbrev-ref', 'HEAD').strip()
        if branch == 'HEAD':
            raise ActionError('the checkout is on no branch (detached HEAD)')
        try:
            git(root, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}')
            git(root, 'push')
        except ActionError as error:
            if 'no upstream' not in str(error):
                raise
            git(root, 'push', '-u', 'origin', branch)
        return {'pushed': branch}, ''
    changes = pm_changes(root)
    digest = preview_hash(changes)
    if op == 'show':
        return {**changes, 'message': pm_message([f['path'] for f in changes['files']]), 'hash': digest}, ''
    if request.get('hash') != digest:
        raise ActionError('.pm/ changed since the preview: look at it again')
    message = request.get('message')
    if not isinstance(message, str) or not message.strip() or len(message) > MAX_MESSAGE:
        raise ActionError(f'the commit needs a message of at most {MAX_MESSAGE} characters')
    git(root, 'add', '-A', '--', '.pm')
    git(root, 'commit', '--only', '-m', message.strip(), '--', '.pm')
    sha = git(root, 'rev-parse', '--short', 'HEAD').strip()
    return {'sha': sha, 'branch': changes['branch'], 'files': len(changes['files'])}, ''


# ---------------------------------------------------------------- live sessions with Claude

def claude_path():
    """The claude CLI: on PATH, else where its installers put it; None when missing."""
    found = shutil.which('claude')
    if found:
        return found
    for path in ('~/.local/bin/claude', '~/.claude/local/claude', '/opt/homebrew/bin/claude', '/usr/local/bin/claude'):
        path = os.path.expanduser(path)
        if os.access(path, os.X_OK):
            return path
    return None


def keychain(arguments, stdin=None):
    """Runs `security`; (exit code, stdout), or None where there is no `security` (not macOS)."""
    try:
        done = subprocess.run(['security', *arguments], input=stdin, capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return None
    return done.returncode, done.stdout


def stored_token(run=keychain):
    """The Claude token kept in the Keychain; None when none is."""
    done = run(['find-generic-password', '-a', getpass.getuser(), '-s', TOKEN_SERVICE, '-w'])
    token = done[1].strip() if done and done[0] == 0 else ''
    return token or None


def token_state(run=keychain, environ=os.environ):
    """Whether the desk has a Claude token: {set, source}, the source `keychain` or `environment` (the helper's own)."""
    if stored_token(run):
        return {'set': True, 'source': 'keychain'}
    return {'set': bool(environ.get(TOKEN_VARIABLE)), 'source': 'environment' if environ.get(TOKEN_VARIABLE) else None}


def run_token(request, run=keychain, environ=os.environ):
    """`{op: set, token}` keeps the token in the Keychain, `{op: clear}` removes it. The token goes to `security` on stdin,
    never on a command line. Returns the state after."""
    if not isinstance(request, dict) or request.get('op') not in ('set', 'clear'):
        raise ActionError('a Claude token is set or cleared')
    if request['op'] == 'set':
        token = request.get('token')
        token = token.strip() if isinstance(token, str) else ''
        if not TOKEN_TEXT.match(token):
            raise ActionError('not a Claude token: paste the one `claude setup-token` printed')
        done = run(['-i'], f'add-generic-password -U -a "{getpass.getuser()}" -s "{TOKEN_SERVICE}" -w "{token}"\n')
        if done is None:
            raise ActionError(f'no macOS Keychain here: set {TOKEN_VARIABLE} in the environment of the desk helper')
        if done[0] != 0 or stored_token(run) != token:
            raise ActionError('the Keychain did not keep the token')
    else:
        done = run(['delete-generic-password', '-a', getpass.getuser(), '-s', TOKEN_SERVICE])
        if done is None:
            raise ActionError('no macOS Keychain here: nothing to clear')
    return token_state(run, environ)


SESSION_PROMPT = {
    'issue': 'The user opened the + issue dialog: draft a forge issue with the readiness headings and propose it.',
    'risk': 'The user opened the + risk dialog: draft the new risk, with its response and an assessment of it, and propose it.',
    'problem': 'The user opened the + problem dialog: draft the new entry of the Problems register and propose it.',
    'log': 'The user opened the + log dialog: draft the entry of the Daily Log they describe and propose it.',
}
SESSION_RULES = (
    'You work for the p2kit project desk, inside a dialog of the user\'s browser: the user reads your text there and answers there. '
    'Read the skill file named in the first message and follow its steps; these desk rules win over it wherever they differ.\n'
    '- You run no command and you write nothing: no file, no forge issue, no register entry, no git. The project\'s root is your '
    'working directory, which is what `git rev-parse --show-toplevel` would print.\n'
    '- Each write the skill would make is a proposal to the desk: a fenced block whose language is p2kit-action, holding one JSON '
    'object, one block per write. The desk previews it with its own rules and writes it only when the user says Yes. The kinds:\n'
    '  {"kind": "log-add", "type": "decision|action|problem|event|note", "text": "one line", "owner": "a person of .pm/project.yaml or empty", "due": "yyyy-mm-dd or empty"}\n'
    '  {"kind": "risk-add", "title": "...", "cause": "...", "category": "threat|opportunity", "probability": "low|medium|high", "impact": "low|medium|high", '
    '"owner": "a person or empty", "response": "avoid|reduce|fallback|transfer|accept|share|exploit|enhance or empty", "actions": "..."}\n'
    '  {"kind": "problem-add", "title": "...", "type": "request-for-change|off-specification|problem", "priority": "low|medium|high"}\n'
    '  {"kind": "issue-create", "title": "one line", "body": "Markdown", "wp": "WP-nn or empty", "login": "a login of team.people or empty"}\n'
    '  {"kind": "timesheet", "date": "yyyy-mm-dd"}: the day\'s time from the local time log; the desk drafts its lines itself.\n'
    '  Any other write is not possible from the desk: say so, and tell the user to run the skill in a Claude session.\n'
    '- Outside the blocks say in a line what each proposal is, without repeating its fields. Then stop: the next message from the '
    'desk says which proposals the user confirmed (written) or rejected, and why. Never propose again one already written; when '
    'the desk refuses a proposal, correct it.\n'
    '- Ask with AskUserQuestion only for a choice that changes the outcome; otherwise make the reasonable choice and say it.\n'
    '- Keep every reply short. Talk in the language the user writes in; with nothing typed, in the language of the project\'s '
    'registers. Write entries and issues in the language the skill prescribes for the project.')


def session_prompt(home, target, fields, day):
    """The first message of a session: the skill file to follow, what the dialog asks, and what the user typed."""
    skill = os.path.join(PLUGIN_ROOT, 'skills', SESSION_SKILLS[target], 'SKILL.md')
    ask = SESSION_PROMPT[target]
    typed = {k: v for k, v in fields.items() if v.strip() and k != 'kind'} if target == 'log' else {k: v for k, v in fields.items() if v.strip()}
    if target == 'log' and (fields.get('kind') == 'update' or not typed.get('text')):
        ask = ('The user asked to update the Daily Log of today: propose the day\'s forge events not logged yet, then the day\'s '
               'time on the project (a timesheet proposal), and ask whether there is anything else to log.')
    elif target == 'log':
        typed['kind'] = fields.get('kind', '')
    prompt = f'Read {skill} and follow it on this project. {ask} Today is {day}. The desk\'s snapshot of the forge is {os.path.join(home, DESK_DIR, "desk.json")}.'
    wp = fields.get('wp')
    if isinstance(wp, str) and WP_ID.match(wp):
        prompt += f' It belongs to work package {wp}: read .pm/work-packages/{wp}.md for its context.'
    return prompt + ('\n\nThe dialog, as typed (JSON):\n' + json.dumps(typed, ensure_ascii=False, indent=2) if typed else '')


def queued_entry(home, request, earlier):
    """A register entry previewed after the open proposals of its register before it, as if they were written: their ids come
    first. Its hash never matches the file as it is, so it can be written only once those have their answer."""
    root = project_root(home, request['project'])
    path = os.path.join(root, '.pm', 'registers', REGISTER_ADD[request['kind']])
    text = read_text(path) if os.path.exists(path) else None
    day = time.strftime('%Y-%m-%d')
    for before in earlier:
        try:
            text = register_entry(root, before, text, day)[1]
        except ActionError:
            continue
    preview = register_entry(root, request, text, day)[0]
    return {'preview': preview, 'hash': preview_hash(preview)}


def propose_action(home, project, logs, action, earlier=()):
    """A proposal of a session, previewed by the helper's own rules: {summary, route, request, preview or timesheet, queued}.
    The page writes it on Yes by posting `request` (with `confirm` for an action) to /action or /timesheet, the ordinary paths.
    `earlier` are the actions of the proposals still open before it: an entry of a register they add to too is numbered after
    theirs and `queued`, to be answered after them."""
    kind = action.get('kind')
    try:
        if kind == 'timesheet':
            day = action.get('date')
            if not isinstance(day, str) or not DAY.match(day):
                raise ActionError('the day of a timesheet proposal is yyyy-mm-dd')
            draft, _ = run_timesheet(home, {'op': 'show', 'project': project, 'date': day}, logs)
            if not draft.get('lines'):
                raise ActionError(f'the time log has no time on this project on {day}: nothing to write, tell the user')
            request = {'op': 'write', 'project': project, 'date': day, 'hash': draft['hash'], 'replace': bool(draft.get('existing'))}
            return {'summary': f'Write the time of {day} to the timesheet', 'route': 'timesheet', 'request': request, 'timesheet': draft}
        if kind not in SESSION_WRITES:
            raise ActionError(f'{kind} is not a write the desk makes: tell the user to run the skill in a Claude session')
        request = {key: value for key, value in action.items() if key not in ('project', 'confirm')}
        request['project'] = project
        answer, _ = run_action(home, request)
        ahead = [dict(a, project=project) for a in earlier if a.get('kind') == kind] if kind in REGISTER_ADD else []
        if ahead:
            answer = queued_entry(home, request, ahead)
        return {'summary': answer['preview']['summary'], 'route': 'action', 'request': dict(request, confirm=answer['hash']),
                'preview': answer['preview'], 'queued': bool(ahead)}
    except ActionError as error:
        raise ProposalRefused(str(error)) from None


def start_session(home, request, sessions, model, logs=None, claude=None, token=stored_token, spawn=subprocess.Popen, day=None):
    """`{project, target, fields}`: a live Claude on the dialog, in the project's folder. Returns {id, model}."""
    root = project_root(home, request.get('project'))
    if not os.path.isdir(os.path.join(root, '.pm')):
        raise ActionError('the checkout has no .pm/: the project is read-only until it does')
    target, fields = request.get('target'), request.get('fields') or {}
    if target not in SESSION_SKILLS:
        raise ActionError('a conversation is on an issue, a risk, a problem or the daily log')
    if not isinstance(fields, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in fields.items()):
        raise ActionError('the fields of a dialog are texts')
    claude = claude or claude_path()
    if not claude:
        raise ActionError('claude is not on PATH: the desk helper cannot talk to Claude')
    project = request['project']
    folders = [root, PLUGIN_ROOT, os.path.join(home, DESK_DIR)]
    prompt = session_prompt(home, target, fields, day or time.strftime('%Y-%m-%d'))
    try:
        session = sessions.add(lambda: Session(session_command(claude, model, SESSION_RULES), root, session_env(token()), prompt,
                                               lambda action, earlier=(): propose_action(home, project, logs or home, action, earlier),
                                               lambda path: inside(path, folders), spawn=spawn))
    except OSError as error:
        raise ActionError(f'claude did not start: {error}') from None
    return {'id': session.id, 'model': model}


def run_session(home, request, sessions, model, logs=None):
    """`{op, id, ...}`: start a session, read its events (a long poll), say something, answer a question, give a verdict on a
    proposal, or close it. Nothing here writes: a proposal is written through /action or /timesheet."""
    if not isinstance(request, dict):
        raise ActionError('not a conversation request')
    op = request.get('op')
    try:
        if op == 'start':
            return start_session(home, request, sessions, model, logs)
        if op == 'close':
            sessions.end(request.get('id'))
            return {'closed': True}
        session = sessions.get(request.get('id'))
        if op == 'poll':
            after = request.get('after')
            events, closed = session.poll(after if isinstance(after, int) and after >= 0 else 0)
            return {'events': events, 'closed': closed}
        if op == 'say':
            text = request.get('text')
            session.say(text[:MAX_TEXT] if isinstance(text, str) else '')
        elif op == 'answer':
            session.answer(request.get('question'), request.get('answers'))
        elif op == 'verdict':
            session.verdict(request.get('proposal'), request.get('ok') is True, request.get('note') or '')
        else:
            raise ActionError('op is start, poll, say, answer, verdict or close')
        return {'ok': True}
    except SessionError as error:
        raise ActionError(str(error)) from None


# ---------------------------------------------------------------- server

class Handler(BaseHTTPRequestHandler):
    server_version = 'p2kit-desk'

    def log_message(self, format, *args):
        sys.stderr.write('p2kit desk: ' + (format % args) + '\n')

    def allowed_hosts(self):
        port = self.server.server_address[1]
        return {f'127.0.0.1:{port}', f'localhost:{port}'}

    def answer(self, status, body, content_type='application/json; charset=utf-8', headers=None):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.end_headers()
        self.wfile.write(data)

    def refuse(self, status, reason):
        self.answer(status, {'error': reason})

    def do_GET(self):
        # A Host other than ours is a DNS-rebinding page reading the desk: refused.
        if self.headers.get('Host') not in self.allowed_hosts():
            return self.refuse(403, 'host')
        desk = os.path.join(self.server.home, DESK_DIR)
        if self.path in ('/', '/index.html') or self.path.startswith('/?') or self.path.startswith('/#'):
            path = os.path.join(desk, 'desk.html')
            if not os.path.exists(path):
                return self.refuse(404, 'the desk is not written yet')
            page = read_text(path)
            inject = '<script>window.P2KIT_SERVER = ' + json.dumps({'token': self.server.token, 'draftModel': self.server.draft_model}) + '</script>\n'
            page = page.replace('<script type="application/json" id="data">', inject + '<script type="application/json" id="data">', 1)
            return self.answer(200, page.encode('utf-8'), 'text/html; charset=utf-8')
        if self.path.split('?')[0] == '/desk.json':
            path = os.path.join(desk, 'desk.json')
            return self.answer(200, read_text(path).encode('utf-8')) if os.path.exists(path) else self.refuse(404, 'no snapshot')
        if self.path == '/health':
            return self.answer(200, {'ok': True, 'pid': os.getpid()})
        if self.path == '/clock':
            return self.answer(200, clock_state(self.server.home, logs=self.server.logs))
        if self.path == '/catchup':
            return self.answer(200, catch_up(self.server.home, self.server.logs))
        if self.path == '/claude-token':
            return self.answer(200, token_state())
        if self.path == '/desks':
            return self.answer(200, {'configured': desk_transfer.has_desk(self.server.logs)})
        # A document of a project, rendered from Markdown: a read, like the page, so it needs our Host and no token.
        url = urllib.parse.urlsplit(self.path)
        if url.path == '/doc':
            paths = urllib.parse.parse_qs(url.query).get('path') or ['']
            try:
                page = render_document(self.server.home, paths[0])
            except DocumentRefused as error:
                return self.refuse(error.status, str(error))
            except (ValueError, OSError) as error:
                return self.refuse(500, f'{type(error).__name__}: {error}')
            return self.answer(200, page.encode('utf-8'), 'text/html; charset=utf-8', {'Content-Security-Policy': DOC_POLICY})
        return self.refuse(404, 'not found')

    def do_POST(self):
        port = self.server.server_address[1]
        if self.headers.get('Host') not in self.allowed_hosts():
            return self.refuse(403, 'host')
        # Any site can post to 127.0.0.1: only our own page, carrying the token it was served, acts.
        if self.headers.get('Origin') not in (f'http://127.0.0.1:{port}', f'http://localhost:{port}'):
            return self.refuse(403, 'origin')
        if not secrets.compare_digest(self.headers.get(TOKEN_HEADER, ''), self.server.token):
            return self.refuse(403, 'token')
        if (self.headers.get('Content-Type') or '').split(';')[0].strip() != 'application/json':
            return self.refuse(415, 'json only')
        if self.path not in ('/action', '/open', '/clock', '/presence', '/session', '/timesheet', '/commit', '/claude-token', '/transfer'):
            return self.refuse(404, 'not found')
        length = int(self.headers.get('Content-Length') or 0)
        if length <= 0 or length > MAX_BODY:
            return self.refuse(413, 'body size')
        try:
            request = json.loads(self.rfile.read(length))
            if self.path == '/open':
                return self.answer(200, open_path(self.server.home, request.get('path') if isinstance(request, dict) else None))
            if self.path == '/clock':
                with self.server.lock:
                    return self.answer(200, run_clock(self.server.home, request, self.server.logs))
            if self.path == '/presence':
                with self.server.lock:
                    return self.answer(200, run_presence(self.server.home, request, self.server.logs))
            # A conversation writes nothing and its poll waits: outside the lock, so the desk's actions go on meanwhile.
            if self.path == '/session':
                return self.answer(200, run_session(self.server.home, request, self.server.sessions, self.server.draft_model, self.server.logs))
            if self.path == '/claude-token':
                return self.answer(200, run_token(request))
            with self.server.lock:
                if self.path == '/transfer':
                    result, changed = run_transfer(self.server.home, request, self.server.logs)
                elif self.path == '/timesheet':
                    result, changed = run_timesheet(self.server.home, request, self.server.logs)
                elif self.path == '/commit':
                    result, changed = run_commit(self.server.home, request)
                else:
                    result, changed = run_action(self.server.home, request)
        except ActionError as error:
            return self.refuse(409, str(error))
        except desk_transfer.TransferError as error:
            return self.answer(409, {'error': str(error), 'needsReplace': error.needs_replace})
        except (ValueError, OSError, subprocess.SubprocessError) as error:
            return self.refuse(500, f'{type(error).__name__}: {error}')
        if changed:
            mark_changed(self.server.home, request['project'], changed)
            print(f"changed {changed} {request['project']}", flush=True)
        return self.answer(200, result)


def make_server(home, port=0, logs=None, draft_model=None):
    server = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    server.home = home
    server.logs = logs or home
    server.draft_model = draft_model or os.environ.get('P2KIT_DRAFT_MODEL') or DRAFT_MODEL
    server.token = secrets.token_urlsafe(32)
    server.lock = threading.Lock()
    server.sessions = Sessions()
    return server


def write_info(home, server):
    folder = os.path.join(home, DESK_DIR)
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, INFO_FILE)
    descriptor = os.open(path + '.tmp', os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, 'w') as handle:
        json.dump({'port': server.server_address[1], 'pid': os.getpid()}, handle)
    os.replace(path + '.tmp', path)


def mark_changed(home, project, scope='forge'):
    """Stamps the last write, `{ at, project, scope, forgeAt }` with times in epoch ms; `forgeAt` keeps, per project, its last
    write to the forge: a session whose read is older reads that project's forge again, and only .pm/ for the others."""
    folder = os.path.join(home, DESK_DIR)
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, CHANGED_FILE)
    at = int(time.time() * 1000)
    try:
        with open(path) as handle:
            forge_at = json.load(handle).get('forgeAt') or {}
    except (OSError, ValueError, AttributeError):
        forge_at = {}
    if not isinstance(forge_at, dict):
        forge_at = {}
    if scope == 'forge':
        forge_at[project] = at
    with open(path + '.tmp', 'w') as handle:
        json.dump({'at': at, 'project': project, 'scope': scope, 'forgeAt': forge_at}, handle)
    os.replace(path + '.tmp', path)


def main():
    parser = argparse.ArgumentParser(description='p2kit desk helper')
    parser.add_argument('--home', default=os.path.expanduser('~'))
    parser.add_argument('--port', type=int, default=0)
    parser.add_argument('--timelog-home', default=None, help='the home of the desk clock and the time log, --home by default')
    parser.add_argument('--draft-model', default=None, help=f'the model of the conversations with Claude: $P2KIT_DRAFT_MODEL, else {DRAFT_MODEL}')
    args = parser.parse_args()
    server = make_server(args.home, args.port, args.timelog_home, args.draft_model)
    write_info(args.home, server)
    print(f'listening {server.server_address[1]}', flush=True)
    # Each conversation's Claude runs in a process group of its own: stopping the helper ends them too.
    signal.signal(signal.SIGTERM, lambda *_: (server.sessions.close_all(), sys.exit(0)))
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.sessions.close_all()


if __name__ == '__main__':
    main()
