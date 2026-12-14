"""The past days of a project never logged (docs/pm-schema.md → Days not logged, issue #111).

A day is not logged when the local time log holds time on the project and the PM's timesheet has no line of that day, or
when the desk's snapshot holds forge events of that day the Daily Log does not. Both come back as the desk's *Days not
logged*; nothing here writes. The forge events are /pm-log's (docs/pm-schema.md → Daily Log), which reads them through server/daylog.py. Standard library only.
"""

import os
import re
from datetime import date, timedelta

import timelog

TIMESHEETS = os.path.join('.pm', 'timesheets')
LINE_DATE = re.compile(r'\bdate:\s*([0-9]{4}-[0-9]{2}-[0-9]{2})\b')
# How far back the desk looks: a day older than this is left to /pm-log, never listed.
WINDOW_DAYS = 14
# The forge events of a day, in the order /pm-log writes them: (event, snapshot list, date field).
EVENTS = (('issue opened', 'forgeIssues', 'createdAt'), ('issue closed', 'closedIssues', 'closedAt'),
          ('pull request opened', 'forgePulls', 'createdAt'), ('pull request merged', 'mergedPulls', 'closedAt'))


def timesheet_path(root, login, day):
    return os.path.join(root, TIMESHEETS, login, day[:7] + '.yaml')


def line_date(line):
    """The `date:` of a timesheet line (a flow map); None for any other line."""
    match = LINE_DATE.search(line) if line.lstrip().startswith('- {') else None
    return match.group(1) if match else None


def timesheet_days(root, login):
    """Every day the login's timesheets of the project have a line for."""
    folder = os.path.join(root, TIMESHEETS, login)
    days = set()
    for name in sorted(os.listdir(folder)) if os.path.isdir(folder) else []:
        if re.match(r'^\d{4}-\d{2}\.yaml$', name):
            with open(os.path.join(folder, name), encoding='utf-8') as handle:
                days.update(day for day in map(line_date, handle) if day)
    return days


def snapshot_project(snapshot, root):
    """The project at `root` in the desk's snapshot (desk.json); None when it is not there."""
    projects = (snapshot or {}).get('projects') if isinstance(snapshot, dict) else None
    return next((p for p in projects or [] if isinstance(p, dict) and os.path.realpath(p.get('path') or '') == root), None)


def forge_events(project, day):
    """The forge events of `day` in a project of the snapshot: [{event, ref, title}], issues opened, closed, pull requests opened,
    merged. A day is a UTC day, as the snapshot dates its items; an item opened and closed since is only in the closed lists."""
    flow = (project or {}).get('flow') or {}
    found = []
    for event, key, field in EVENTS:
        items = (project or {}).get(key) if key.startswith('forge') else flow.get(key)
        for item in items or []:
            if item.get(field) == day and isinstance(item.get('number'), int):
                ref = (item.get('repo') or '') + '#' + str(item['number'])
                found.append({'event': event, 'ref': ref, 'title': str(item.get('title') or '')})
    return found


def is_logged(event, entries, day):
    """Whether the Daily Log holds the event on its day: a forge entry with its ref whose text starts with `<event>:`."""
    return any(e.get('date') == day and e.get('source') == 'forge' and e.get('ref') == event['ref']
               and str(e.get('text') or '').startswith(event['event'] + ':') for e in entries)


def missing_events(project, entries, day):
    """The forge events of `day` the Daily Log (its entries as dicts) does not hold yet."""
    return [event for event in forge_events(project, day) if not is_logged(event, entries, day)]


def window(entries, written, today):
    """The past days to look at: from the first day the Daily Log or the timesheet holds, at most WINDOW_DAYS back, up to
    yesterday. A project that has never logged anything has no missed day."""
    first = min([e['date'] for e in entries if isinstance(e.get('date'), str)] + list(written), default=None)
    if first is None:
        return []
    start = max(date.fromisoformat(first), today - timedelta(days=WINDOW_DAYS))
    return [(start + timedelta(days=n)).isoformat() for n in range((today - start).days)]


def pending_days(logs, root, entries, project, login, today, remotes=None):
    """The days not logged of the project, newest first: [{date, minutes, events}]. `minutes` is the day's time on the project
    when the login's timesheet has no line of that day (0 otherwise, or with no login); `events` the forge events missing from
    the Daily Log. `logs` is the home of the time log; `remotes` the project's (desk_server.time_remotes), its origin when None."""
    written = timesheet_days(root, login) if login else set()
    remote = timelog.project_remote(root) if remotes is None else remotes
    days = []
    for day in reversed(window(entries, written, today)):
        minutes = timelog.project_minutes(logs, day, root, remote) if login and day not in written else 0
        events = missing_events(project, entries, day)
        if minutes or events:
            days.append({'date': day, 'minutes': minutes, 'events': events})
    return days
