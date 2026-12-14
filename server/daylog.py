#!/usr/bin/env python3
"""The forge events and the days a project's Daily Log and timesheet miss, for /pm-log (server/catchup.py holds the rules).

  python3 daylog.py events  --project <root> [--date <yyyy-mm-dd>] [--home <home>]
  python3 daylog.py pending --project <root> [--login <login>] [--home <home>]

`events` prints, as JSON, the day's forge events from the desk's snapshot (`<home>/.claude/p2kit/desk.json`) that the Daily Log
does not hold yet, and the snapshot's `refreshedAt`; `pending` prints the past days whose time or forge events were never logged,
as the desk's *Days not logged* lists them. Nothing is written. Standard library only.
"""

import argparse
import json
import os
import sys

import catchup
import desk_server as ds
import timelog


def log_entries(root):
    path = os.path.join(root, '.pm', 'registers', 'daily-log.yaml')
    return ds.log_entries(ds.read_text(path) if os.path.exists(path) else '')


def events(root, home, day):
    snapshot = ds.read_snapshot(home)
    project = catchup.snapshot_project(snapshot, root)
    if project is None:
        raise ds.ActionError('the project is not in the desk\'s snapshot: run /pm-desk, or open the desk, first')
    return {'date': day, 'refreshedAt': snapshot.get('refreshedAt'), 'events': catchup.missing_events(project, log_entries(root), day)}


def pending(root, home, login=None):
    login = login or ds.timesheet_login(root, home)
    project = catchup.snapshot_project(ds.read_snapshot(home), root)
    return {'login': login, 'days': catchup.pending_days(home, root, log_entries(root), project, login, timelog.now().date(), ds.time_remotes(root)[0])}


def main(argv=None):
    parser = argparse.ArgumentParser(description='p2kit daily log: forge events and days not logged yet')
    parser.add_argument('command', choices=('events', 'pending'))
    parser.add_argument('--project', required=True)
    parser.add_argument('--date', default=None)
    parser.add_argument('--login', default=None)
    parser.add_argument('--home', default=os.path.expanduser('~'))
    args = parser.parse_args(argv)
    root = os.path.realpath(args.project)
    try:
        if args.command == 'events':
            result = events(root, args.home, args.date or timelog.now().date().isoformat())
        else:
            result = pending(root, args.home, args.login)
    except ds.ActionError as error:
        print(json.dumps({'error': str(error)}))
        return 1
    print(json.dumps(result, indent=2))
    return 0


if __name__ == '__main__':
    sys.exit(main())
