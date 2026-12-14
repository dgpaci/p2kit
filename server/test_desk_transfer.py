"""Tests of the moves of .pm/ between a checkout and the web desk: python3 -m unittest discover -s server"""

import contextlib
import io
import json
import os
import subprocess
import tarfile
import tempfile
import unittest
from pathlib import Path

import desk_server
import desk_transfer as dt

PROJECT = 'schema: 1\nname: Portal\ncode: PORTAL\n'
DESK = 'http://127.0.0.1:8790'


def make_checkout(root, files, origin='git@github.com:acme/portal.git'):
    for path, text in files.items():
        target = Path(root, '.pm', path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text)
    subprocess.run(['git', 'init', '-q', root], check=True)
    if origin:
        subprocess.run(['git', '-C', root, 'remote', 'add', 'origin', origin], check=True)


def make_home(home, desks=None, mode=0o600):
    path = Path(home, dt.CONFIG)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({'desks': desks if desks is not None else [{'url': DESK + '/', 'key': 'gak_secret'}]}))
    os.chmod(path, mode)


class FakeDesk:
    """Records each POST and answers it: `answers` {path: bytes or a TransferError to raise}."""

    def __init__(self, answers):
        self.answers, self.calls = answers, []

    def __call__(self, desk, path, body, content_type):
        self.calls.append({'desk': desk, 'path': path, 'body': body, 'type': content_type})
        answer = self.answers[path]
        if isinstance(answer, Exception):
            raise answer
        return answer

    def archive(self):
        """The files of the archive the last import carried."""
        body = self.calls[-1]['body']
        start = body.index(b'\r\n\r\n', body.index(b'name="archive"')) + 4
        data = body[start:body.rindex(b'\r\n--')]
        with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as tar:
            return {m.name: tar.extractfile(m).read().decode() for m in tar.getmembers()}

    def fields(self):
        body = self.calls[-1]['body'].decode('latin-1')
        return {name: body.split(f'name="{name}"\r\n\r\n', 1)[1].split('\r\n', 1)[0]
                for name in ('forge_host', 'repo', 'replace', 'mirror') if f'name="{name}"\r\n' in body}


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.home = os.path.join(self.tmp.name, 'home')
        self.checkout = os.path.join(self.tmp.name, 'portal')
        make_home(self.home)

    def tearDown(self):
        self.tmp.cleanup()

    def pm(self, path):
        return Path(self.checkout, '.pm', path)


class Desks(Base):
    def test_the_first_desk_by_default_and_the_one_a_url_names(self):
        make_home(self.home, [{'url': 'https://a.example.com', 'key': 'gak_a'}, {'url': 'https://b.example.com/', 'key': 'gak_b'}])
        self.assertEqual(dt.desk_for(self.home)['key'], 'gak_a')
        self.assertEqual(dt.desk_for(self.home, 'https://b.example.com/p/PORTAL')['key'], 'gak_b')
        with self.assertRaisesRegex(dt.TransferError, 'is not in'):
            dt.desk_for(self.home, 'https://c.example.com')

    def test_a_file_others_can_read_is_refused_and_no_file_is_no_desk(self):
        make_home(self.home, mode=0o644)
        with self.assertRaisesRegex(dt.TransferError, 'chmod 600'):
            dt.desk_for(self.home)
        self.assertTrue(dt.has_desk(self.home))
        os.remove(os.path.join(self.home, dt.CONFIG))
        self.assertFalse(dt.has_desk(self.home))
        with self.assertRaisesRegex(dt.TransferError, 'no web desk set up'):
            dt.desk_for(self.home)


class Archive(unittest.TestCase):
    def tar(self, members):
        buffer = io.BytesIO()
        with tarfile.open(fileobj=buffer, mode='w:gz') as tar:
            for member, data in members:
                tar.addfile(member, io.BytesIO(data) if data is not None else None)
        return buffer.getvalue()

    def test_pack_and_unpack_round_trip(self):
        with tempfile.TemporaryDirectory() as folder:
            dt.unpack(dt.pack({'project.yaml': b'name: P\n', 'work-packages/WP-01.md': b'---\n'}), folder)
            self.assertEqual(Path(folder, 'work-packages/WP-01.md').read_bytes(), b'---\n')

    def test_a_member_outside_or_a_link_is_refused(self):
        outside = tarfile.TarInfo('../evil')
        outside.size = 1
        link = tarfile.TarInfo('link')
        link.type, link.linkname = tarfile.SYMTYPE, '/etc/passwd'
        with tempfile.TemporaryDirectory() as folder:
            for member, data in ((outside, b'x'), (link, None)):
                with self.assertRaisesRegex(dt.TransferError, 'not a file inside .pm/'):
                    dt.unpack(self.tar([(member, data)]), folder)
            self.assertEqual(os.listdir(folder), [])

    def test_the_caps(self):
        with self.assertRaisesRegex(dt.TransferError, 'over 20 MiB'):
            dt.unpack(b'x' * (dt.ARCHIVE_CAP + 1), '/nowhere')
        big = tarfile.TarInfo('big')
        big.size = dt.UNPACKED_CAP + 1
        with tempfile.TemporaryDirectory() as folder:
            with self.assertRaisesRegex(dt.TransferError, 'unpacks to over 100 MiB'):
                dt.unpack(self.tar([(big, b'\0' * big.size)]), folder)

    def test_not_a_gzip_tar(self):
        with self.assertRaisesRegex(dt.TransferError, 'not a gzip tar'):
            dt.unpack(b'plain text', '/nowhere')


class Marker(unittest.TestCase):
    def test_flow_and_block_forms(self):
        self.assertEqual(dt.read_hosted('name: P\nhosted: {desk: https://d.example.com/p/X, code: X, since: 2026-12-10}\n'),
                         {'desk': 'https://d.example.com/p/X', 'code': 'X', 'since': '2026-12-10'})
        text = dt.with_marker('name: P', DESK, 'PORTAL', '2026-12-14')
        self.assertEqual(text, "name: P\nhosted:\n  desk: 'http://127.0.0.1:8790'\n  code: PORTAL\n  since: 2026-12-14\n")
        self.assertEqual(dt.read_hosted(text), {'desk': DESK, 'code': 'PORTAL', 'since': '2026-12-14'})
        self.assertIsNone(dt.read_hosted('name: P\n# hosted: no\n'))


class Moves(Base):
    def setUp(self):
        super().setUp()
        make_checkout(self.checkout, {'project.yaml': PROJECT, 'brief.md': '# Brief\n', 'work-packages/WP-01.md': '---\nid: WP-01\n---\n',
                                      '.cache/x.json': '{}'})
        self.desk = FakeDesk({'/import_project': json.dumps({'project': 'PORTAL', 'work_packages': 1}).encode()})

    def test_mirror_sends_pm_and_touches_nothing(self):
        result = dt.mirror(self.home, self.checkout, self.desk)
        self.assertEqual(result, {'op': 'mirror', 'desk': DESK, 'project': 'PORTAL', 'work_packages': 1})
        self.assertEqual(self.desk.fields(), {'forge_host': 'github.com', 'repo': 'acme/portal', 'mirror': 'true'})
        self.assertEqual(sorted(self.desk.archive()), ['.cache/x.json', 'brief.md', 'project.yaml', 'work-packages/WP-01.md'])
        self.assertEqual(self.desk.calls[0]['desk']['key'], 'gak_secret')
        self.assertTrue(self.pm('work-packages/WP-01.md').exists())
        self.assertEqual(self.pm('project.yaml').read_text(), PROJECT)

    def test_push_keeps_project_yaml_with_the_marker_and_the_dot_files(self):
        result = dt.push(self.home, self.checkout, self.desk, today='2026-12-14')
        self.assertEqual(result['removed'], 2)
        self.assertNotIn('replace', self.desk.fields())
        self.assertEqual(sorted(p.relative_to(self.pm('')).as_posix() for p in self.pm('').rglob('*') if p.is_file()),
                         ['.cache/x.json', 'project.yaml'])
        self.assertFalse(self.pm('work-packages').exists())
        self.assertEqual(self.pm('project.yaml').read_text(), PROJECT + "hosted:\n  desk: 'http://127.0.0.1:8790'\n  code: PORTAL\n  since: 2026-12-14\n")

    def test_push_with_replace_and_a_refusal_that_asks_for_it(self):
        dt.push(self.home, self.checkout, self.desk, replace=True)
        self.assertEqual(self.desk.fields()['replace'], 'true')

    def test_a_refused_push_changes_nothing(self):
        refused = FakeDesk({'/import_project': dt.TransferError('the desk answered 422: the desk holds PORTAL already: import it with replace', True)})
        with self.assertRaises(dt.TransferError) as caught:
            dt.push(self.home, self.checkout, refused)
        self.assertTrue(caught.exception.needs_replace)
        self.assertTrue(self.pm('brief.md').exists())
        self.assertEqual(self.pm('project.yaml').read_text(), PROJECT)

    def test_a_hosted_pm_is_not_sent_and_an_origin_off_the_forges_neither(self):
        self.pm('project.yaml').write_text(dt.with_marker(PROJECT, DESK, 'PORTAL', '2026-12-14'))
        with self.assertRaisesRegex(dt.TransferError, 'hosted on a desk already'):
            dt.mirror(self.home, self.checkout, self.desk)
        self.pm('project.yaml').write_text(PROJECT)
        subprocess.run(['git', '-C', self.checkout, 'remote', 'set-url', 'origin', 'https://gitlab.com/acme/portal.git'], check=True)
        with self.assertRaisesRegex(dt.TransferError, 'no forge the desk knows'):
            dt.mirror(self.home, self.checkout, self.desk)
        self.assertEqual(self.desk.calls, [])

    def test_push_then_pull_brings_pm_back_without_the_marker(self):
        dt.push(self.home, self.checkout, self.desk, today='2026-12-14')
        exported = dt.pack({'project.yaml': PROJECT.encode(), 'brief.md': b'# Brief\n', 'work-packages/WP-01.md': b'---\nid: WP-01\n---\n'})
        desk = FakeDesk({'/export_project': exported})
        result = dt.pull(self.home, self.checkout, desk)
        self.assertEqual(result, {'op': 'pull', 'desk': DESK, 'project': 'PORTAL', 'written': 3})
        self.assertEqual(json.loads(desk.calls[0]['body']), {'project': 'PORTAL', 'release': True})
        self.assertEqual(self.pm('project.yaml').read_text(), PROJECT)
        self.assertTrue(self.pm('work-packages/WP-01.md').exists())
        self.assertTrue(self.pm('.cache/x.json').exists())
        self.assertEqual([p.name for p in Path(self.checkout).iterdir() if p.name.startswith('.pm-pull-')], [])

    def test_a_pull_that_does_not_unpack_leaves_the_marker(self):
        marked = dt.with_marker(PROJECT, DESK, 'PORTAL', '2026-12-14')
        self.pm('project.yaml').write_text(marked)
        with self.assertRaisesRegex(dt.TransferError, 'not a gzip tar'):
            dt.pull(self.home, self.checkout, FakeDesk({'/export_project': b'oops'}))
        self.assertEqual(self.pm('project.yaml').read_text(), marked)
        with self.assertRaisesRegex(dt.TransferError, 'no project.yaml'):
            dt.pull(self.home, self.checkout, FakeDesk({'/export_project': dt.pack({'brief.md': b'x'})}))
        self.assertEqual(self.pm('project.yaml').read_text(), marked)

    def test_pull_needs_the_marker(self):
        with self.assertRaisesRegex(dt.TransferError, 'no hosted: marker'):
            dt.pull(self.home, self.checkout, self.desk)


class Cli(Base):
    def test_an_error_is_one_json_line_and_never_the_key(self):
        make_checkout(self.checkout, {'project.yaml': PROJECT})
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = dt.main(['pull', self.checkout, '--home', self.home])
        self.assertEqual(code, 1)
        answer = json.loads(out.getvalue())
        self.assertFalse(answer['needsReplace'])
        self.assertIn('no hosted: marker', answer['error'])
        self.assertNotIn('gak_secret', out.getvalue())


class HelperRoute(Base):
    def test_a_move_needs_an_op_and_a_registered_project(self):
        with self.assertRaisesRegex(desk_server.ActionError, 'op must be one of'):
            desk_server.run_transfer(self.home, {'project': self.checkout, 'op': 'delete'})
        with self.assertRaisesRegex(desk_server.ActionError, 'not in projects.yaml'):
            desk_server.run_transfer(self.home, {'project': self.checkout, 'op': 'mirror'})

    def test_a_registered_project_reaches_the_move(self):
        make_checkout(self.checkout, {'project.yaml': PROJECT})
        Path(self.home, desk_server.REGISTRY).write_text(f'projects:\n  - path: {self.checkout}\n')
        with self.assertRaisesRegex(dt.TransferError, 'no hosted: marker'):
            desk_server.run_transfer(self.home, {'project': self.checkout, 'op': 'pull'})


if __name__ == '__main__':
    unittest.main()
