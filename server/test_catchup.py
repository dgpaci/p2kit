"""Tests of the days not logged (issue #111): python3 -m unittest discover -s server"""

import contextlib
import io
import json
import os
import unittest
from datetime import date

import catchup
import daylog
import desk_server as ds
from test_timelog import Home, at

TODAY = date(2026, 12, 2)
FRI, MON, TUE = '2026-11-27', '2026-11-30', '2026-12-01'


def snapshot_project(root, **lists):
    flow = {'closedIssues': lists.pop('closedIssues', []), 'mergedPulls': lists.pop('mergedPulls', [])}
    return {'path': root, 'forgeIssues': lists.pop('forgeIssues', []), 'forgePulls': lists.pop('forgePulls', []), 'flow': flow}


class CatchUpHome(Home):
    """A registered project with a Daily Log and a snapshot of the desk in its home."""

    def __init__(self):
        super().__init__()
        os.makedirs(os.path.join(self.root, '.pm', 'registers'))
        self.write('.pm/registers/daily-log.yaml', f"entries:\n  - {{ id: D-001, date: {FRI}, kind: note, source: manual, text: 'started' }}\n")

    def write(self, relative, text):
        path = os.path.join(self.root, relative)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'w') as handle:
            handle.write(text)

    def read(self, relative):
        with open(os.path.join(self.root, relative)) as handle:
            return handle.read()

    def snapshot(self, **lists):
        folder = os.path.join(self.home, ds.DESK_DIR)
        os.makedirs(folder, exist_ok=True)
        with open(os.path.join(folder, 'desk.json'), 'w') as handle:
            json.dump({'refreshedAt': '2026-12-02T08:00:00Z', 'projects': [snapshot_project(self.root, **lists)]}, handle)

    def entries(self):
        return ds.log_entries(self.read('.pm/registers/daily-log.yaml'))


class ForgeEvents(unittest.TestCase):
    def test_the_events_of_a_day_in_the_order_pm_log_writes_them(self):
        project = snapshot_project('/r', forgeIssues=[{'number': 9, 'title': 'Opened', 'createdAt': MON}, {'number': 8, 'title': 'Older', 'createdAt': FRI}],
                                   closedIssues=[{'number': 7, 'title': 'Closed', 'closedAt': MON}],
                                   forgePulls=[{'number': 12, 'title': 'Open pull', 'createdAt': MON, 'repo': 'genropy'}],
                                   mergedPulls=[{'number': 11, 'title': 'Merged', 'closedAt': MON}])
        self.assertEqual([(e['event'], e['ref']) for e in catchup.forge_events(project, MON)],
                         [('issue opened', '#9'), ('issue closed', '#7'), ('pull request opened', 'genropy#12'), ('pull request merged', '#11')])

    def test_an_event_logged_on_its_day_is_not_missing_but_another_event_of_the_same_item_is(self):
        project = snapshot_project('/r', closedIssues=[{'number': 7, 'title': 'Closed', 'closedAt': MON}],
                                   mergedPulls=[{'number': 11, 'title': 'Merged', 'closedAt': MON}])
        entries = [{'date': MON, 'source': 'forge', 'ref': '#7', 'text': 'issue opened: Closed'},
                   {'date': MON, 'source': 'forge', 'ref': '#11', 'text': 'pull request merged: Merged'},
                   {'date': TUE, 'source': 'forge', 'ref': '#7', 'text': 'issue closed: Closed'}]
        self.assertEqual([(e['event'], e['ref']) for e in catchup.missing_events(project, entries, MON)], [('issue closed', '#7')])


class Window(unittest.TestCase):
    def test_a_project_that_never_logged_has_no_missed_day(self):
        self.assertEqual(catchup.window([], set(), TODAY), [])

    def test_from_the_first_day_logged_up_to_yesterday(self):
        self.assertEqual(catchup.window([{'date': '2026-11-29'}], {'2026-11-30'}, TODAY), ['2026-11-29', MON, TUE])

    def test_at_most_two_weeks_back(self):
        days = catchup.window([], {'2026-10-01'}, TODAY)
        self.assertEqual((days[0], days[-1], len(days)), ('2026-11-18', TUE, catchup.WINDOW_DAYS))


class PendingDays(unittest.TestCase):
    def setUp(self):
        self.h = CatchUpHome()

    def tearDown(self):
        self.h.close()

    def pending(self, login='pm'):
        return catchup.pending_days(self.h.home, self.h.root, self.h.entries(), catchup.snapshot_project(ds.read_snapshot(self.h.home), self.h.root), login, TODAY)

    def test_time_without_a_timesheet_line_and_events_not_in_the_log_newest_first(self):
        self.h.snapshot(closedIssues=[{'number': 7, 'title': 'Closed', 'closedAt': MON}])
        self.h.log(at(9, day=TUE), at(10, 30, day=TUE), '#7')
        self.h.log(at(9, day=MON), at(9, 20, day=MON))
        self.h.log(at(9, day=TODAY.isoformat()), at(10, day=TODAY.isoformat()))
        self.h.write('.pm/timesheets/pm/2026-11.yaml', 'entries:\n  - { date: 2026-11-28, kind: dev, minutes: 30 }\n')
        self.assertEqual([(d['date'], d['minutes'], [e['ref'] for e in d['events']]) for d in self.pending()], [(TUE, 90, []), (MON, 20, ['#7'])])

    def test_a_day_in_the_timesheet_lists_only_its_events_and_without_a_login_no_time(self):
        self.h.snapshot(mergedPulls=[{'number': 11, 'title': 'Merged', 'closedAt': MON}])
        self.h.log(at(9, day=MON), at(10, day=MON))
        self.h.log(at(9, day=TUE), at(10, day=TUE))
        self.h.write('.pm/timesheets/pm/2026-11.yaml', f'entries:\n  - {{ date: {MON}, kind: dev, minutes: 60 }}\n')
        self.assertEqual([(d['date'], d['minutes']) for d in self.pending()], [(TUE, 60), (MON, 0)])
        self.assertEqual([(d['date'], d['minutes']) for d in self.pending(login=None)], [(MON, 0)])


class LogEvents(unittest.TestCase):
    def setUp(self):
        self.h = CatchUpHome()
        self.h.snapshot(closedIssues=[{'number': 7, 'title': 'Say "it\'s done"', 'closedAt': MON}],
                        mergedPulls=[{'number': 11, 'title': "Ship it's fix", 'closedAt': MON}])

    def tearDown(self):
        self.h.close()

    def act(self, **request):
        answer, _ = ds.run_action(self.h.home, {'project': self.h.root, 'kind': 'log-events', **request})
        return ds.run_action(self.h.home, {'project': self.h.root, 'kind': 'log-events', **request, 'confirm': answer['hash']}), answer['preview']

    def test_the_missing_events_of_a_day_are_written_in_one_go_as_forge_entries(self):
        (result, changed), preview = self.act(date=MON)
        self.assertEqual((preview['summary'], preview['ids'], changed), (f'Add 2 forge events of {MON} to the daily log', ['D-002', 'D-003'], 'pm'))
        self.assertEqual(result['done'], ['D-002, D-003 written'])
        added = self.h.entries()[1:]
        self.assertEqual([(e['id'], e['date'], e['kind'], e['source'], e['ref'], e['text']) for e in added],
                         [('D-002', MON, 'event', 'forge', '#7', "issue closed: Say 'it's done'"),
                          ('D-003', MON, 'event', 'forge', '#11', "pull request merged: Ship it's fix")])
        with self.assertRaisesRegex(ds.ActionError, f'no forge event of {MON} left to log'):
            self.act(date=MON)

    def test_a_bad_day_or_a_project_missing_from_the_snapshot_is_refused(self):
        with self.assertRaisesRegex(ds.ActionError, 'yyyy-mm-dd'):
            self.act(date='Monday')
        os.remove(os.path.join(self.h.home, ds.DESK_DIR, 'desk.json'))
        with self.assertRaisesRegex(ds.ActionError, 'not in the desk'):
            self.act(date=MON)

    def test_the_helper_lists_the_days_of_each_registered_project(self):
        self.h.log(at(9, day=TUE), at(9, 45, day=TUE))
        answer = ds.catch_up(self.h.home, today=TODAY, login=lambda root: 'pm')
        self.assertEqual(answer['today'], TODAY.isoformat())
        held = answer['projects'][self.h.root]
        self.assertEqual((held['login'], [(d['date'], d['minutes'], len(d['events'])) for d in held['days']]), ('pm', [(TUE, 45, 0), (MON, 0, 2)]))

    def test_pm_log_reads_the_same_events_through_daylog(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = daylog.main(['events', '--project', self.h.root, '--date', MON, '--home', self.h.home])
        self.assertEqual((code, [e['ref'] for e in json.loads(out.getvalue())['events']]), (0, ['#7', '#11']))


class Login(unittest.TestCase):
    def test_the_forge_login_is_asked_once_and_a_failure_again_later(self):
        class Forge:
            calls = 0

            def call(self, method, path, body=None):
                Forge.calls += 1
                return {'login': 'dgpaci'}
        ds.LOGINS.pop('/p', None)
        with unittest.mock.patch.object(ds, 'project_repos', return_value=None):
            self.assertEqual(ds.timesheet_login('/p', '/home', Forge()), 'dgpaci')
            self.assertEqual(ds.timesheet_login('/p', '/home', Forge()), 'dgpaci')
        self.assertEqual(Forge.calls, 1)
        ds.LOGINS.pop('/p', None)


if __name__ == '__main__':
    unittest.main()
