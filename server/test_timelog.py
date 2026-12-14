"""Tests of the time log, the desk clock and the timesheets: python3 -m unittest discover -s server"""

import contextlib
import io
import json
import os
import tempfile
import unittest
import unittest.mock
from datetime import datetime, timedelta

import desk_server as ds
import timelog
import timesheet

DAY = '2026-11-26'
REMOTE = 'hub.example.com/acme/portal'


def at(hour, minute=0, day=DAY):
    return datetime.fromisoformat(f'{day}T{hour:02d}:{minute:02d}:00').astimezone()


class FakeForge:
    """A Forgejo answering the user, issue milestones and tracked times from memory, recording each call."""

    def __init__(self, milestones=None, forge='forgejo'):
        self.forge, self.repo, self.calls, self.milestones = forge, 'acme/portal', [], milestones or {}

    def call(self, method, path, body=None):
        self.calls.append((method, path, body))
        if path == 'user':
            return {'login': 'pm'}
        if path.startswith('repos/acme/portal/issues/') and method == 'GET':
            title = self.milestones.get(int(path.rsplit('/', 1)[1]))
            return {'milestone': {'title': title} if title else None}
        return {}


class Home:
    """A home with one registered project, with no git origin: its intervals match by folder."""

    def __init__(self):
        self.temp = tempfile.TemporaryDirectory()
        self.home = os.path.realpath(self.temp.name)
        self.root = os.path.join(self.home, 'repo')
        os.makedirs(os.path.join(self.root, '.pm', 'work-packages'))
        os.makedirs(os.path.join(self.home, '.config', 'p2kit'))
        with open(os.path.join(self.home, '.config', 'p2kit', 'projects.yaml'), 'w') as handle:
            handle.write('projects:\n  - path: ~/repo\n')
        self.wp('WP-01', 'issue: 85\n')
        self.wp('WP-02', "milestone: 'Timer'\n")

    def wp(self, wp, extra):
        with open(os.path.join(self.root, '.pm', 'work-packages', wp + '.md'), 'w') as handle:
            handle.write(f'---\nid: {wp}\ntitle: {wp}\nstatus: in-progress\n{extra}---\n')

    def log(self, start, end, ref=None, kind='dev', remote=None, project=None, source='forge-desk'):
        timelog.append_interval(self.home, {'start': timelog.iso(start), 'end': timelog.iso(end), 'remote': remote,
                                            'ref': ref, 'kind': kind, 'source': source, 'project': project or self.root})

    def close(self):
        self.temp.cleanup()


class TimelogTest(unittest.TestCase):
    def setUp(self):
        self.h = Home()

    def tearDown(self):
        self.h.close()

    def test_normalize_remote(self):
        self.assertEqual(timelog.normalize_remote('git@GitHub.com:dgpaci/p2kit.git'), 'github.com/dgpaci/p2kit')
        self.assertEqual(timelog.normalize_remote('https://hub.genro.com/softwell/gnrcomm'), 'hub.genro.com/softwell/gnrcomm')
        self.assertIsNone(timelog.normalize_remote('/a/local/path'))

    def test_the_clock_writes_its_time_on_stop_and_a_start_while_running_switches(self):
        clock, stopped = timelog.start_clock(self.h.home, self.h.root, None, 'desk', at(9))
        self.assertEqual((clock['ref'], clock['kind'], stopped), (None, 'desk', []))
        clock, stopped = timelog.start_clock(self.h.home, self.h.root, '#85', 'meeting', at(9, 40))
        self.assertEqual([(s['start'][11:16], s['end'][11:16], s['ref']) for s in stopped], [('09:00', '09:40', None)])
        written = timelog.stop_clock(self.h.home, at(10, 10))
        self.assertEqual([(w['ref'], w['kind'], w['source']) for w in written], [('#85', 'meeting', 'p2kit-desk')])
        self.assertIsNone(timelog.read_clock(self.h.home))
        intervals, errors = timelog.read_day(self.h.home, DAY)
        self.assertEqual((len(intervals), errors), (2, []))

    def test_a_clock_over_midnight_is_cut_into_each_day(self):
        timelog.start_clock(self.h.home, self.h.root, None, 'desk', at(23, 30))
        timelog.stop_clock(self.h.home, at(0, 45, '2026-11-27'))
        self.assertEqual(len(timelog.read_day(self.h.home, DAY)[0]), 1)
        self.assertEqual(timelog.minutes_by_project(self.h.home, '2026-11-27', {self.h.root: None}), {self.h.root: 45})

    def test_a_slip_writes_nothing_and_bad_requests_are_refused(self):
        timelog.start_clock(self.h.home, self.h.root, None, 'desk', at(9))
        self.assertEqual(timelog.stop_clock(self.h.home, at(9) + timedelta(seconds=20)), [])
        with self.assertRaises(timelog.TimelogError):
            timelog.stop_clock(self.h.home)
        with self.assertRaises(timelog.TimelogError):
            timelog.start_clock(self.h.home, self.h.root, None, 'dev')
        with self.assertRaises(timelog.TimelogError):
            timelog.start_clock(self.h.home, self.h.root, '85', 'desk')

    def test_a_bad_line_is_reported_and_skipped(self):
        self.h.log(at(9), at(10))
        with open(timelog.day_path(self.h.home, DAY), 'a') as handle:
            handle.write('not json\n')
        intervals, errors = timelog.read_day(self.h.home, DAY)
        self.assertEqual((len(intervals), len(errors)), (1, 1))

    def test_a_zero_length_turn_is_skipped_without_an_error(self):
        self.h.log(at(9), at(9))
        self.h.log(at(10), at(9))
        intervals, errors = timelog.read_day(self.h.home, DAY)
        self.assertEqual((intervals, [e.split(': ', 1)[1] for e in errors]), ([], ['end before start']))

    def test_the_helper_starts_and_stops_the_clock_of_a_registered_project_only(self):
        state = ds.run_clock(self.h.home, {'op': 'start', 'project': self.h.root, 'ref': '#85'})
        self.assertEqual((state['clock']['project'], state['clock']['ref']), (self.h.root, '#85'))
        with self.assertRaises(ds.ActionError):
            ds.run_clock(self.h.home, {'op': 'start', 'project': self.h.home})
        self.assertIsNone(ds.run_clock(self.h.home, {'op': 'stop'})['clock'])
        with self.assertRaises(ds.ActionError):
            ds.run_clock(self.h.home, {'op': 'stop'})

    def test_the_helper_keeps_the_clock_in_its_timelog_home(self):
        logs = os.path.join(self.h.home, 'real')
        state = ds.run_clock(self.h.home, {'op': 'start', 'project': self.h.root}, logs)
        self.assertEqual(state['clock']['project'], self.h.root)
        self.assertIsNone(timelog.read_clock(self.h.home))
        self.assertEqual(timelog.read_clock(logs)['project'], self.h.root)
        self.assertEqual(ds.clock_state(self.h.home, logs=logs)['clock']['project'], self.h.root)
        # A new helper on the same homes, as after a restart, finds the clock still running and stops it.
        server = ds.make_server(self.h.home, 0, logs)
        server.server_close()
        self.assertEqual(ds.clock_state(server.home, logs=server.logs)['clock']['project'], self.h.root)
        with unittest.mock.patch.object(timelog, 'now', return_value=timelog.parse_time(state['clock']['start']) + timedelta(minutes=5)):
            ds.run_clock(server.home, {'op': 'stop'}, server.logs)
        self.assertEqual(len(timelog.read_day(logs, timelog.parse_time(state['clock']['start']).date().isoformat())[0]), 1)


class ManualTest(unittest.TestCase):
    def setUp(self):
        self.h = Home()

    def tearDown(self):
        self.h.close()

    def add(self, start, end=None, minutes=None, ref=None, kind='desk', root=None):
        with unittest.mock.patch.object(timelog, 'now', return_value=at(20)):
            return timesheet.add(root or self.h.root, self.h.home, DAY, start, end, minutes, ref, kind)

    def test_a_past_interval_goes_to_the_time_log_as_a_manual_entry(self):
        result = self.add('14:00', '17:00')
        self.assertEqual(result['minutes'], 180)
        intervals, errors = timelog.read_day(self.h.home, DAY)
        self.assertEqual(errors, [])
        self.assertEqual([(i['start'], i['end'], i['ref'], i['kind'], i['source'], i['project']) for i in intervals],
                         [(at(14), at(17), None, 'desk', 'p2kit-manual', self.h.root)])
        self.add('09:00', minutes=45, ref='#85', kind='meeting')
        lines = timesheet.draft(self.h.root, self.h.home, DAY, None, FakeForge())['lines']
        self.assertEqual([(l['ref'], l['kind'], l['minutes']) for l in lines], [('#85', 'meeting', 45), (None, 'desk', 180)])

    def test_bad_entries_are_refused(self):
        for start, end, minutes, ref, kind in (('14:00', None, None, None, 'desk'), ('14:00', '15:00', 60, None, 'desk'),
                                               ('15:00', '14:00', None, None, 'desk'), ('14:00', '14:00', None, None, 'desk'),
                                               ('19:00', '21:00', None, None, 'desk'), ('14:00', '15:00', None, '85', 'desk'),
                                               ('14:00', '15:00', None, None, 'nap'), ('2pm', '15:00', None, None, 'desk'),
                                               ('14:00', None, 0, None, 'desk')):
            with self.subTest(start=start, end=end, minutes=minutes, ref=ref, kind=kind), self.assertRaises(timesheet.TimesheetError):
                self.add(start, end, minutes, ref, kind)
        with self.assertRaises(timesheet.TimesheetError):
            self.add('14:00', '15:00', root=self.h.home)
        self.assertEqual(timelog.read_day(self.h.home, DAY), ([], []))

    def test_the_same_interval_is_not_recorded_twice(self):
        self.add('14:00', '15:00')
        with self.assertRaises(timesheet.TimesheetError):
            self.add('14:00', '15:00')
        self.add('15:00', '15:30')
        self.assertEqual(len(timelog.read_day(self.h.home, DAY)[0]), 2)

    def test_an_interval_over_midnight_is_cut_into_each_day(self):
        with unittest.mock.patch.object(timelog, 'now', return_value=at(8, 0, '2026-11-27')):
            timesheet.add(self.h.root, self.h.home, DAY, '23:00', '2026-11-27T01:30', None, None, 'dev')
        self.assertEqual(timelog.minutes_by_project(self.h.home, DAY, {self.h.root: None}), {self.h.root: 60})
        self.assertEqual(timelog.minutes_by_project(self.h.home, '2026-11-27', {self.h.root: None}), {self.h.root: 90})

    def test_a_clone_of_a_registered_project_takes_entries(self):
        with unittest.mock.patch.object(timelog, 'project_remote', return_value=REMOTE):
            self.add('14:00', '15:00', root='/a/worktree')
            self.assertEqual(timelog.read_day(self.h.home, DAY)[0][0]['remote'], REMOTE)

    def test_the_cli_adds_and_answers_json(self):
        out = io.StringIO()
        with unittest.mock.patch.object(timelog, 'now', return_value=at(20)), contextlib.redirect_stdout(out):
            code = timesheet.main(['add', '--project', self.h.root, '--date', DAY, '--from', '14:00', '--to', '17:00', '--home', self.h.home])
        self.assertEqual((code, json.loads(out.getvalue())['minutes']), (0, 180))
        out = io.StringIO()
        with unittest.mock.patch.object(timelog, 'now', return_value=at(20)), contextlib.redirect_stdout(out):
            code = timesheet.main(['add', '--project', self.h.root, '--date', DAY, '--to', '17:00', '--home', self.h.home])
        self.assertEqual((code, json.loads(out.getvalue())), (1, {'error': 'add needs --from'}))


class TimesheetTest(unittest.TestCase):
    def setUp(self):
        self.h = Home()
        self.forge = FakeForge({86: 'Timer'})

    def tearDown(self):
        self.h.close()

    def draft(self):
        return timesheet.draft(self.h.root, self.h.home, DAY, None, self.forge)

    def test_lines_sum_per_issue_and_kind_with_their_work_package(self):
        self.h.log(at(9), at(10), '#85')
        self.h.log(at(11), at(11, 30), '#85')
        self.h.log(at(14), at(14, 45), '#86')
        self.h.log(at(15), at(15, 20), None, 'desk', source='p2kit-desk')
        self.h.log(at(16), at(17), '#3', project='/elsewhere')
        result = self.draft()
        self.assertEqual(result['lines'], [
            {'date': DAY, 'ref': '#85', 'wp': 'WP-01', 'kind': 'dev', 'minutes': 90},
            {'date': DAY, 'ref': '#86', 'wp': 'WP-02', 'kind': 'dev', 'minutes': 45},
            {'date': DAY, 'ref': None, 'wp': None, 'kind': 'desk', 'minutes': 30},
        ])
        self.assertEqual((result['login'], result['file']), ('pm', os.path.join('.pm', 'timesheets', 'pm', '2026-11.yaml')))

    def test_declared_time_wins_an_overlap_a_manual_entry_before_the_clock(self):
        self.h.log(at(14), at(17), None, 'desk', source='p2kit-manual')
        self.h.log(at(14, 30), at(15, 30), None, 'desk', source='p2kit-desk', project='/elsewhere')
        self.h.log(at(15), at(16), None, 'meeting', source='p2kit-desk')
        result = self.draft()
        self.assertEqual([(l['kind'], l['minutes']) for l in result['lines']], [('desk', 180)])
        intervals, _ = timelog.read_day(self.h.home, DAY)
        seconds, _ = timelog.resolve_day(intervals, DAY)
        self.assertEqual((seconds.get(1), seconds.get(2)), (None, None))

    def test_the_pm_time_counts_once_an_issue_first_then_the_latest_started(self):
        self.h.log(at(9), at(10), None, 'desk', source='p2kit-desk')
        self.h.log(at(9, 30), at(10, 30), '#85', 'desk', source='p2kit-desk')
        self.h.log(at(10, 15), at(10, 45), None, 'desk', source='p2kit-desk', project='/elsewhere')
        result = self.draft()
        self.assertEqual([(l['ref'], l['minutes']) for l in result['lines']], [('#85', 60), (None, 30)])
        self.assertEqual(len(result['overlaps']), 2)

    def test_parallel_claude_turns_each_count_in_full(self):
        # Two sessions on the project and one elsewhere, all at once, beside the desk clock: no turn is cut.
        self.h.log(at(9), at(10), None, 'dev')
        self.h.log(at(9, 30), at(10, 30), '#85')
        self.h.log(at(9, 45), at(10, 15), '#85')
        self.h.log(at(10, 15), at(10, 45), '#7', project='/elsewhere')
        self.h.log(at(9), at(11), None, 'desk', source='p2kit-desk')
        result = self.draft()
        self.assertEqual([(l['ref'], l['kind'], l['minutes']) for l in result['lines']],
                         [('#85', 'dev', 90), (None, 'desk', 120), (None, 'dev', 60)])
        self.assertEqual(result['overlaps'], [])
        intervals, _ = timelog.read_day(self.h.home, DAY)
        self.assertEqual(timelog.resolve_day(intervals, DAY)[0][3], 1800)

    def test_intervals_match_the_project_by_its_origin(self):
        self.h.log(at(9), at(10), '#85', remote=REMOTE, project='/a/worktree')
        with unittest.mock.patch.object(timelog, 'project_remote', return_value=REMOTE):
            self.assertEqual([l['minutes'] for l in self.draft()['lines']], [60])
        self.assertEqual(self.draft()['lines'], [])

    def test_write_needs_the_drafted_hash_and_replaces_a_day_only_when_asked(self):
        self.h.log(at(9), at(10), '#85')
        digest = timesheet.draft_hash(self.draft())
        with self.assertRaises(timesheet.TimesheetError):
            timesheet.write(self.h.root, self.h.home, DAY, 'stale', None, False, self.forge)
        timesheet.write(self.h.root, self.h.home, DAY, digest, None, False, self.forge)
        path = os.path.join(self.h.root, '.pm', 'timesheets', 'pm', '2026-11.yaml')
        with open(path) as handle:
            self.assertIn("  - { date: 2026-11-26, ref: '#85', wp: WP-01, kind: dev, minutes: 60 }\n", handle.read())
        with self.assertRaises(timesheet.TimesheetError):
            timesheet.write(self.h.root, self.h.home, DAY, digest, None, False, self.forge)
        self.h.log(at(11), at(11, 30), '#85')
        digest = timesheet.draft_hash(self.draft())
        self.assertEqual(timesheet.write(self.h.root, self.h.home, DAY, digest, None, True, self.forge)['replaced'], 1)
        with open(path) as handle:
            self.assertEqual(handle.read().count('date: 2026-11-26'), 1)

    def test_a_running_clock_on_the_project_blocks_the_write_of_its_own_day_only(self):
        self.h.log(at(9), at(10), '#85')
        # Started the next morning: the day before can no longer change, so it is written.
        timelog.start_clock(self.h.home, self.h.root, None, 'desk', at(9, 40, '2026-11-27'))
        result = self.draft()
        self.assertFalse(result['clockRunning'])
        timesheet.write(self.h.root, self.h.home, DAY, timesheet.draft_hash(result), None, False, self.forge)
        # Started on the day itself, or the evening before and still running: the day is refused.
        for start in (at(10), at(23, 30, '2026-11-25')):
            os.remove(timelog.clock_path(self.h.home))
            timelog.start_clock(self.h.home, self.h.root, None, 'desk', start)
            result = self.draft()
            self.assertTrue(result['clockRunning'])
            with self.assertRaisesRegex(timesheet.TimesheetError, 'desk clock'):
                timesheet.write(self.h.root, self.h.home, DAY, timesheet.draft_hash(result), None, True, self.forge)

    def test_push_adds_tracked_times_on_forgejo_once(self):
        self.h.log(at(9), at(10), '#85')
        self.h.log(at(15), at(15, 20), None, 'desk', source='p2kit-desk')
        timesheet.write(self.h.root, self.h.home, DAY, timesheet.draft_hash(self.draft()), None, False, self.forge)
        self.assertEqual(timesheet.push(self.h.root, self.h.home, DAY, None, self.forge)['sent'], [{'ref': '#85', 'minutes': 60}])
        self.assertIn(('POST', 'repos/acme/portal/issues/85/times', {'time': 3600, 'created': '2026-11-26T12:00:00Z'}), self.forge.calls)
        self.assertEqual(timesheet.push(self.h.root, self.h.home, DAY, None, self.forge)['sent'], [])
        with self.assertRaises(timesheet.TimesheetError):
            timesheet.write(self.h.root, self.h.home, DAY, timesheet.draft_hash(self.draft()), None, True, self.forge)
        with self.assertRaises(timesheet.TimesheetError):
            timesheet.push(self.h.root, self.h.home, DAY, None, FakeForge(forge='github'))


class CrossRepoTimesheetTest(unittest.TestCase):
    """A project listing repos: (issue #135): the time on each of its repos is its own, each issue named with its repo."""

    CORE, APP = 'github.com/acme/core', 'hub.example.com/acme/app'

    def setUp(self):
        self.h = Home()
        with open(os.path.join(self.h.root, '.pm', 'project.yaml'), 'w') as handle:
            handle.write(f'name: P\nrepos:\n  - {{ remote: {self.CORE} }}\n  - {{ remote: {self.APP}, label: pm }}\n')
        self.h.wp('WP-03', 'items: [app#22]\n')
        core, app = FakeForge({86: 'Timer'}, 'github'), FakeForge()
        core.repo, app.repo = 'acme/core', 'acme/app'
        core.call, core_call = (lambda method, path, body=None: core_call(method, path.replace('acme/core', 'acme/portal'), body)), core.call
        self.forges = {'core': core, 'app': app}

    def tearDown(self):
        self.h.close()

    def draft(self):
        return timesheet.draft(self.h.root, self.h.home, DAY, None, self.forges)

    def test_the_time_of_every_repo_is_the_projects_each_ref_qualified_with_its_repo(self):
        self.h.log(at(9), at(10), '#22', remote=self.CORE, project='/clones/core')
        self.h.log(at(10), at(10, 30), '#22', remote=self.APP, project='/clones/app')
        self.h.log(at(11), at(12), '#85', remote=self.CORE, project='/clones/core')
        self.h.log(at(12), at(12, 45), '#86', remote=self.CORE, project='/clones/core')
        self.h.log(at(13), at(14), '#1', remote='github.com/acme/other', project='/clones/other')
        self.h.log(at(15), at(15, 20), None, 'desk', remote=self.APP, source='p2kit-desk')
        lines = self.draft()['lines']
        self.assertEqual([(l['ref'], l['wp'], l['kind'], l['minutes']) for l in lines], [
            ('app#22', 'WP-03', 'dev', 30), ('core#22', None, 'dev', 60), ('core#85', 'WP-01', 'dev', 60), ('core#86', 'WP-02', 'dev', 45),
            (None, None, 'desk', 30),
        ])
        # issue: and milestone: are read on the first repo only: app#85 is not WP-01's.
        self.assertIsNone(timesheet.wp_of('app#85', timesheet.wp_links(self.h.root), self.forges['core'], 'core'))
        self.assertEqual(self.draft()['login'], 'pm')
        self.assertEqual(ds.time_remotes(self.h.root), ({self.CORE, self.APP}, {self.CORE: 'core', self.APP: 'app'}))
        self.assertEqual(timelog.project_minutes(self.h.home, DAY, self.h.root, ds.time_remotes(self.h.root)[0]), 30 + 60 + 60 + 45 + 30)

    def test_push_sends_each_line_to_its_own_repo_on_forgejo_only(self):
        self.h.log(at(9), at(10), '#22', remote=self.CORE)
        self.h.log(at(10), at(10, 30), '#22', remote=self.APP)
        timesheet.write(self.h.root, self.h.home, DAY, timesheet.draft_hash(self.draft()), None, False, self.forges)
        path = os.path.join(self.h.root, '.pm', 'timesheets', 'pm', '2026-11.yaml')
        with open(path, 'a') as handle:
            handle.write("  - { date: 2026-11-26, ref: '#7', kind: dev, minutes: 15 }\n")  # written before repos:, bare
        self.assertEqual(timesheet.push(self.h.root, self.h.home, DAY, None, self.forges)['sent'], [{'ref': 'app#22', 'minutes': 30}])
        self.assertIn(('POST', 'repos/acme/app/issues/22/times', {'time': 1800, 'created': '2026-11-26T12:00:00Z'}), self.forges['app'].calls)
        self.assertFalse(any(method == 'POST' for method, _, _ in self.forges['core'].calls))
        with open(path) as handle:
            text = handle.read()
        self.assertIn("ref: 'app#22', wp: WP-03, kind: dev, minutes: 30, sent: true }", text)
        self.assertIn("ref: 'core#22', kind: dev, minutes: 60 }", text)
        with open(os.path.join(self.h.root, '.pm', 'project.yaml'), 'w') as handle:
            handle.write(f'name: P\nrepos:\n  - {{ remote: {self.CORE} }}\n')
        with self.assertRaisesRegex(timesheet.TimesheetError, 'only Forgejo'):
            timesheet.push(self.h.root, self.h.home, DAY, None, self.forges)


class PresenceTest(unittest.TestCase):
    """The desk presence (issue #119): the page's pings on a project's board become time on it, below any other time."""

    def setUp(self):
        self.h = Home()
        self.forge = FakeForge()

    def tearDown(self):
        self.h.close()

    def stay(self, start, end, root=None):
        """The page on a board from `start` to `end`, pinging every minute."""
        moment = start
        while moment <= end:
            timelog.record_presence(self.h.home, root or self.h.root, moment)
            moment += timedelta(minutes=1)

    def logged(self, day=DAY):
        return timelog.read_day_file(self.h.home, day)[0]

    def minutes(self):
        return [(l['ref'], l['kind'], l['minutes']) for l in timesheet.draft(self.h.root, self.h.home, DAY, None, self.forge)['lines']]

    def test_pings_extend_one_interval_open_until_a_silence_closes_it_at_the_last_ping(self):
        self.stay(at(9), at(9, 20))
        self.assertEqual(self.logged(), [])
        open_piece = timelog.read_day(self.h.home, DAY)[0]
        self.assertEqual([(i['start'], i['end'], i['source']) for i in open_piece], [(at(9), at(9, 20), 'p2kit-presence')])
        self.assertEqual(self.minutes(), [(None, 'desk', 30)])
        # Back after a pause longer than the gap: the first stretch goes to the log, a new one opens.
        self.stay(at(9, 40), at(9, 50))
        self.assertEqual([(i['start'], i['end']) for i in self.logged()], [(at(9), at(9, 20))])
        self.assertEqual([(i['start'], i['end']) for i in timelog.read_day(self.h.home, DAY)[0]], [(at(9), at(9, 20)), (at(9, 40), at(9, 50))])
        timelog.close_stale_presence(self.h.home, at(9, 52))
        self.assertIsNotNone(timelog.read_presence(self.h.home))
        timelog.close_stale_presence(self.h.home, at(10))
        self.assertIsNone(timelog.read_presence(self.h.home))
        self.assertEqual(len(self.logged()), 2)
        self.assertEqual(self.minutes(), [(None, 'desk', 30)])

    def test_another_project_closes_the_interval_and_opens_one_there(self):
        self.stay(at(9), at(9, 10))
        self.stay(at(9, 11), at(9, 11), root='/elsewhere')
        self.assertEqual([(i['start'], i['end'], i['project']) for i in self.logged()], [(at(9), at(9, 10), self.h.root)])
        self.assertEqual(timelog.read_presence(self.h.home)['project'], '/elsewhere')

    def test_a_glance_under_the_daily_threshold_is_dropped(self):
        self.stay(at(9), at(9, 4))
        self.stay(at(11), at(11, 3))
        self.assertEqual(self.minutes(), [(None, 'desk', 15)])
        os.remove(timelog.presence_path(self.h.home))
        self.stay(at(14), at(14, 1))
        os.remove(timelog.presence_path(self.h.home))
        self.stay(at(15), at(15, 3))
        self.assertEqual(self.minutes(), [(None, 'desk', 15)])
        self.assertEqual(timelog.minutes_by_project(self.h.home, DAY, {self.h.root: None}), {self.h.root: 7})

    def test_the_clock_and_any_other_time_win_over_the_presence(self):
        # The clock on another project, then a Claude turn, then the clock on this one: the presence keeps only the rest.
        self.h.log(at(9), at(10), None, 'desk', source='p2kit-desk', project='/elsewhere')
        self.h.log(at(10), at(10, 30), '#85', 'dev', source='other-tool')
        self.h.log(at(11), at(11, 30), None, 'meeting', source='p2kit-desk')
        self.stay(at(9), at(11, 30))
        self.assertEqual(self.minutes(), [('#85', 'dev', 30), (None, 'desk', 30), (None, 'meeting', 30)])
        self.assertEqual(timelog.minutes_by_project(self.h.home, DAY, {self.h.root: None, '/elsewhere': None}),
                         {self.h.root: 90, '/elsewhere': 60})

    def test_an_interval_over_midnight_is_cut_into_each_day(self):
        self.stay(at(23, 50), at(0, 4, '2026-11-27'))
        timelog.close_presence(self.h.home)
        self.assertEqual([(i['start'], i['end']) for i in self.logged()], [(at(23, 50), at(0, 0, '2026-11-27'))])
        self.assertEqual([(i['start'], i['end']) for i in self.logged('2026-11-27')], [(at(0, 0, '2026-11-27'), at(0, 4, '2026-11-27'))])

    def test_the_helper_records_presence_on_a_registered_project_only(self):
        logs = os.path.join(self.h.home, 'real')
        self.assertEqual(ds.run_presence(self.h.home, {'project': self.h.root}, logs), {'ok': True})
        self.assertEqual(timelog.read_presence(logs)['project'], self.h.root)
        self.assertIsNone(timelog.read_presence(self.h.home))
        for request in ({'project': self.h.home}, {}, 'x'):
            with self.assertRaises(ds.ActionError):
                ds.run_presence(self.h.home, request, logs)


class RoundingTest(unittest.TestCase):
    def test_a_line_is_rounded_up_to_a_quarter_of_an_hour(self):
        self.assertEqual([timelog.line_minutes(m * 60) for m in (0, 0.4, 1, 14, 15, 16, 44, 46, 95)], [0, 0, 15, 15, 15, 30, 45, 60, 105])

    def test_project_minutes_round_each_line_as_the_timesheet_does(self):
        h = Home()
        try:
            h.log(at(9), at(9, 10), '#85')
            h.log(at(10), at(10, 20), '#86')
            h.log(at(11), at(11, 5), None, 'desk', source='p2kit-desk')
            self.assertEqual(timelog.project_minutes(h.home, DAY, h.root, None), 15 + 30 + 15)
        finally:
            h.close()


if __name__ == '__main__':
    unittest.main()
