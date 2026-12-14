"""The local time log and the desk clock that writes to it (docs/pm-schema.md → Time log).

The time log is a contract between tools: one file per local day, `~/.claude/timelog/<yyyy-mm-dd>.jsonl`, one
interval per line, `{start, end, remote, ref, kind, source}`. Any tool may append to it (forge-desk records its
development sessions); p2kit's desk clock appends the PM's own time, the desk page the time it saw the PM on a project's
board (the presence), and /pm-log reads it to write the timesheets.
Nothing here commits or touches a project's files. Standard library only.
"""

import json
import math
import os
import re
import subprocess
from datetime import datetime, timedelta

TIMELOG_DIR = '.claude/timelog'
CLOCK_FILE = '.claude/p2kit/clock.json'
SOURCE = 'p2kit-desk'
# An interval the PM records after the fact, with /pm-log: their own statement of what they worked on.
MANUAL_SOURCE = 'p2kit-manual'
# Time the desk page saw the PM on a project's board (issue #119): inferred, never declared.
PRESENCE_SOURCE = 'p2kit-presence'
PRESENCE_FILE = '.claude/p2kit/presence.json'
# The page pings about every minute: a longer silence closes the interval at the last ping.
PRESENCE_GAP = 3 * 60
# Less presence than this on a project in a day is a glance at its board: dropped.
PRESENCE_MIN_SECONDS = 5 * 60
# Where intervals overlap, declared time beats time a tool inferred: a manual entry, then the desk clock, then the rest,
# and the desk presence last of all.
SOURCE_RANK = {MANUAL_SOURCE: 2, SOURCE: 1, PRESENCE_SOURCE: -1}
# A timesheet line is a whole number of quarters of an hour, rounded up (issue #119); the time log stays raw.
QUANTUM_MINUTES = 15
# One line per Claude turn (forge-desk): sessions run in parallel, so these lines are never cut where they overlap,
# against each other or against the PM's own time; each counts in full on its project and issue.
PARALLEL_SOURCES = ('forge-desk',)
KINDS = ('dev', 'desk', 'meeting')
# The desk clock records the PM's own time: development sessions are recorded by the tool that runs them.
CLOCK_KINDS = ('desk', 'meeting')
ISSUE_REF = re.compile(r'^#(\d+)$')
GIT_TIMEOUT = 10
# Shorter than this, a start and stop is a slip: nothing is written.
MIN_SECONDS = 60
# A manual entry is one stretch of a working day.
MAX_MANUAL_SECONDS = 24 * 3600


class TimelogError(Exception):
    """A refused clock or time-log request: the message is shown to the user as it is."""


def normalize_remote(url):
    """`host/owner/repo` of a remote URL, host lower-cased, so the worktrees and clones of one repo match; None otherwise."""
    match = re.match(r'^[\w.-]+@([\w.-]+):([\w.-]+)/([\w.-]+?)(?:\.git)?/?$', url) or \
        re.match(r'^(?:ssh|https?)://(?:[^@/]+@)?([\w.-]+)(?::\d+)?/([\w.-]+)/([\w.-]+?)(?:\.git)?/?$', url)
    return f'{match.group(1).lower()}/{match.group(2)}/{match.group(3)}' if match else None


def project_remote(root):
    """The normalized origin of the project at `root`; None when it has none."""
    try:
        result = subprocess.run(['git', '-C', root, 'remote', 'get-url', 'origin'], capture_output=True, text=True, timeout=GIT_TIMEOUT)
    except (OSError, subprocess.SubprocessError):
        return None
    return normalize_remote(result.stdout.strip()) if result.returncode == 0 else None


def now():
    return datetime.now().astimezone()


def iso(moment):
    return moment.isoformat(timespec='seconds')


def parse_time(text):
    """An ISO 8601 time as an aware datetime; a time with no offset is local. Raises ValueError."""
    if not isinstance(text, str):
        raise ValueError('not a time')
    moment = datetime.fromisoformat(text.replace('Z', '+00:00'))
    return moment if moment.tzinfo else moment.astimezone()


def day_bounds(day):
    """The local start and end of an ISO day."""
    start = datetime.fromisoformat(day).astimezone()
    return start, (start + timedelta(days=1)).replace(hour=0, minute=0, second=0).astimezone()


def split_days(start, end):
    """The pieces of [start, end) cut at local midnight, as (day, start, end)."""
    pieces = []
    while start < end:
        midnight = (start + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
        cut = min(end, midnight)
        pieces.append((start.date().isoformat(), start, cut))
        start = cut
    return pieces


def day_path(home, day):
    return os.path.join(home, TIMELOG_DIR, day + '.jsonl')


def append_interval(home, entry):
    """Appends one interval to the file of its day; the caller has cut it at midnight."""
    path = day_path(home, parse_time(entry['start']).date().isoformat())
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'a', encoding='utf-8') as handle:
        handle.write(json.dumps(entry, sort_keys=True) + '\n')


def read_day(home, day):
    """The valid intervals of a day, each with aware `start` and `end`, and the lines it could not read.

    The day's file, plus the piece of that day of the desk presence still open (not yet in the file).
    """
    intervals, errors = read_day_file(home, day)
    logged = {(one['start'], one.get('project')) for one in intervals if one.get('source') == PRESENCE_SOURCE}
    intervals += [piece for piece in open_presence(home, day) if (piece['start'], piece['project']) not in logged]
    return intervals, errors


def read_day_file(home, day):
    path = day_path(home, day)
    intervals, errors = [], []
    if not os.path.exists(path):
        return intervals, errors
    with open(path, encoding='utf-8') as handle:
        for number, line in enumerate(handle, 1):
            if not line.strip():
                continue
            try:
                entry = json.loads(line)
                start, end = parse_time(entry['start']), parse_time(entry['end'])
                if end == start:
                    continue
                if end < start:
                    raise ValueError('end before start')
                ref = entry.get('ref')
                if ref is not None and not (isinstance(ref, str) and re.match(r'^(PR )?#\d+$', ref)):
                    raise ValueError(f'ref {ref!r}')
                intervals.append({**entry, 'start': start, 'end': end, 'ref': ref})
            except (ValueError, KeyError, TypeError) as error:
                errors.append(f'{os.path.basename(path)} line {number}: {error}')
    return intervals, errors


# ---------------------------------------------------------------- the desk clock

def clock_path(home):
    return os.path.join(home, CLOCK_FILE)


def read_clock(home):
    """The running clock `{start, project, remote, ref, kind}`, or None when it is stopped."""
    path = clock_path(home)
    if not os.path.exists(path):
        return None
    with open(path, encoding='utf-8') as handle:
        try:
            clock = json.load(handle)
        except ValueError:
            return None
    return clock if isinstance(clock, dict) and clock.get('start') else None


def write_clock(home, clock):
    path = clock_path(home)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + '.tmp', 'w', encoding='utf-8') as handle:
        json.dump(clock, handle)
    os.replace(path + '.tmp', path)


def stop_clock(home, at=None):
    """Stops the running clock and appends its time to the log, cut at midnight; returns the intervals written."""
    clock = read_clock(home)
    if clock is None:
        raise TimelogError('the clock is not running')
    end = at or now()
    start = parse_time(clock['start'])
    written = []
    if (end - start).total_seconds() >= MIN_SECONDS:
        for _, piece_start, piece_end in split_days(start, end):
            entry = {'start': iso(piece_start), 'end': iso(piece_end), 'remote': clock.get('remote'), 'ref': clock.get('ref'),
                     'kind': clock.get('kind', 'desk'), 'source': SOURCE, 'project': clock.get('project')}
            append_interval(home, entry)
            written.append(entry)
    os.remove(clock_path(home))
    return written


def start_clock(home, root, ref=None, kind='desk', at=None):
    """Starts the clock on a project, an issue of it (`#<n>`) or a meeting; a running clock is stopped first (a switch)."""
    if kind not in CLOCK_KINDS:
        raise TimelogError(f'kind must be one of {", ".join(CLOCK_KINDS)}')
    if ref is not None and not (isinstance(ref, str) and ISSUE_REF.match(ref)):
        raise TimelogError('ref must be #<number>')
    moment = at or now()
    stopped = stop_clock(home, moment) if read_clock(home) else []
    clock = {'start': iso(moment), 'project': root, 'remote': project_remote(root), 'ref': ref, 'kind': kind}
    write_clock(home, clock)
    return clock, stopped


# ---------------------------------------------------------------- the desk presence

def presence_path(home):
    return os.path.join(home, PRESENCE_FILE)


def read_presence(home):
    """The open presence interval `{start, last, project, remote}`, or None."""
    path = presence_path(home)
    if not os.path.exists(path):
        return None
    with open(path, encoding='utf-8') as handle:
        try:
            state = json.load(handle)
        except ValueError:
            return None
    if not isinstance(state, dict):
        return None
    try:
        parse_time(state.get('start')), parse_time(state.get('last'))
    except ValueError:
        return None
    return state


def presence_pieces(state):
    """The open presence as time-log entries, from its start to its last ping, cut at midnight."""
    start, last = parse_time(state['start']), parse_time(state['last'])
    return [{'start': piece_start, 'end': piece_end, 'remote': state.get('remote'), 'ref': None, 'kind': 'desk',
             'source': PRESENCE_SOURCE, 'project': state.get('project')} for _, piece_start, piece_end in split_days(start, last)]


def open_presence(home, day):
    """The piece of `day` of the open presence, as read_day gives intervals."""
    state = read_presence(home)
    return [piece for piece in presence_pieces(state) if piece['start'].date().isoformat() == day] if state else []


def close_presence(home):
    """Appends the open presence to the time log, cut at midnight (an interval under a minute is dropped), and closes it."""
    state = read_presence(home)
    if state is not None:
        start, last = parse_time(state['start']), parse_time(state['last'])
        if (last - start).total_seconds() >= MIN_SECONDS:
            for piece in presence_pieces(state):
                append_interval(home, {**piece, 'start': iso(piece['start']), 'end': iso(piece['end'])})
    if os.path.exists(presence_path(home)):
        os.remove(presence_path(home))


def record_presence(home, root, at=None):
    """The desk page saw the PM on the project's board: extends the open presence to now, or closes it and opens one here.

    The open interval is extended while the pings come from the same project at most PRESENCE_GAP apart; otherwise it goes
    to the time log ending at its last ping, and a new one starts now. Returns the open interval.
    """
    moment = at or now()
    state = read_presence(home)
    if state and state.get('project') == root and 0 <= (moment - parse_time(state['last'])).total_seconds() <= PRESENCE_GAP:
        state['last'] = iso(moment)
    else:
        close_presence(home)
        state = {'start': iso(moment), 'last': iso(moment), 'project': root, 'remote': project_remote(root)}
    path = presence_path(home)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + '.tmp', 'w', encoding='utf-8') as handle:
        json.dump(state, handle)
    os.replace(path + '.tmp', path)
    return state


def close_stale_presence(home, at=None):
    """Closes the open presence when its last ping is older than PRESENCE_GAP: the page went quiet."""
    state = read_presence(home)
    if state and ((at or now()) - parse_time(state['last'])).total_seconds() > PRESENCE_GAP:
        close_presence(home)


def add_interval(home, root, start, end, ref=None, kind='desk', at=None):
    """Records a past interval on a project or an issue of it (`#<n>`), cut at midnight; returns the intervals written.

    The PM's correction of the time log (time the clock missed): it ends no later than now, and the same interval of the
    same project is never recorded twice.
    """
    if kind not in KINDS:
        raise TimelogError(f'kind must be one of {", ".join(KINDS)}')
    if ref is not None and not (isinstance(ref, str) and ISSUE_REF.match(ref)):
        raise TimelogError('ref must be #<number>')
    seconds = (end - start).total_seconds()
    if seconds < MIN_SECONDS:
        raise TimelogError('the interval must end at least a minute after it starts')
    if seconds > MAX_MANUAL_SECONDS:
        raise TimelogError('an interval is at most 24 hours: record a longer stretch day by day')
    if end > (at or now()):
        raise TimelogError('the interval ends in the future: record past time only')
    remote = project_remote(root)
    pieces = [{'start': iso(piece_start), 'end': iso(piece_end), 'remote': remote, 'ref': ref, 'kind': kind,
               'source': MANUAL_SOURCE, 'project': root} for _, piece_start, piece_end in split_days(start, end)]
    for piece in pieces:
        intervals, _ = read_day(home, parse_time(piece['start']).date().isoformat())
        if any(one.get('source') == MANUAL_SOURCE and belongs(one, root, remote) and iso(one['start']) == piece['start']
               and iso(one['end']) == piece['end'] for one in intervals):
            raise TimelogError(f'{piece["start"]} – {piece["end"]} is already recorded on this project')
    for piece in pieces:
        append_interval(home, piece)
    return pieces


def winner(intervals, active):
    """Of the intervals running at once (indexes), the one the time goes to.

    Declared time first (a manual entry, then the desk clock: SOURCE_RANK), then one on an issue before one on the
    project, then the latest started.
    """
    return max(active, key=lambda index: (SOURCE_RANK.get(intervals[index].get('source'), 0),
                                          intervals[index].get('ref') is not None, intervals[index]['start'], index))


def resolve_day(intervals, day):
    """Cuts the day's intervals where they overlap and gives each piece to one interval.

    Only the PM's own time is cut: a Claude turn (PARALLEL_SOURCES) keeps its whole length, whatever runs beside it. The desk
    presence of a project under PRESENCE_MIN_SECONDS on the day is dropped afterwards (drop_glances).
    Returns the seconds per interval index, and the overlaps as `{from, to, kept, dropped}` (minutes on the dropped ones).
    """
    start_of_day, end_of_day = day_bounds(day)
    clipped = [(index, max(one['start'], start_of_day), min(one['end'], end_of_day)) for index, one in enumerate(intervals)]
    clipped = [piece for piece in clipped if piece[1] < piece[2]]
    parallel = {index for index, one in enumerate(intervals) if one.get('source') in PARALLEL_SOURCES}
    seconds = {index: (end - start).total_seconds() for index, start, end in clipped if index in parallel}
    own = [piece for piece in clipped if piece[0] not in parallel]
    cuts = sorted({moment for _, start, end in own for moment in (start, end)})
    overlaps = []
    for left, right in zip(cuts, cuts[1:]):
        active = [index for index, start, end in own if start <= left and end >= right]
        if not active:
            continue
        kept = winner(intervals, active)
        seconds[kept] = seconds.get(kept, 0) + (right - left).total_seconds()
        if len(active) > 1:
            overlaps.append({'from': iso(left), 'to': iso(right), 'kept': kept, 'dropped': [index for index in active if index != kept]})
    return drop_glances(intervals, seconds), overlaps


def drop_glances(intervals, seconds):
    """The resolved seconds without the presence of a project whose presence on the day is under PRESENCE_MIN_SECONDS."""
    where = lambda one: one.get('remote') or one.get('project')
    presence = {}
    for index, spent in seconds.items():
        if intervals[index].get('source') == PRESENCE_SOURCE:
            presence[where(intervals[index])] = presence.get(where(intervals[index]), 0) + spent
    return {index: spent for index, spent in seconds.items()
            if intervals[index].get('source') != PRESENCE_SOURCE or presence[where(intervals[index])] >= PRESENCE_MIN_SECONDS}


def line_minutes(seconds):
    """The minutes of a timesheet line: under half a minute nothing, else rounded up to a quarter of an hour, 15 at least."""
    minutes = round(seconds / 60)
    return math.ceil(minutes / QUANTUM_MINUTES) * QUANTUM_MINUTES if minutes else 0


def project_totals(intervals, seconds, root, remote, names=None):
    """The seconds of a resolved day (`resolve_day`) that go to the project, per (ref, kind): the lines of its timesheet.

    `remote` is the project's remote or the set of them (belongs); `names` maps a remote to its repo name on a cross-repo project,
    and the ref of an interval on that remote is qualified with it (`forge-desk#22`), so two repos' `#22` never merge."""
    totals = {}
    for index, spent in seconds.items():
        one = intervals[index]
        if belongs(one, root, remote):
            ref = one.get('ref')
            key = ((names or {}).get(one.get('remote'), '') + ref if ref else ref, one.get('kind', 'dev'))
            totals[key] = totals.get(key, 0) + spent
    return totals


def project_minutes(home, day, root, remote):
    """The minutes a timesheet would get for the project on `day`: its resolved time, each line rounded as /pm-log writes it."""
    intervals, _ = read_day(home, day)
    seconds, _ = resolve_day(intervals, day)
    return sum(line_minutes(spent) for spent in project_totals(intervals, seconds, root, remote).values())


def minutes_by_project(home, day, remotes):
    """The minutes logged on `day` per project path, resolved as a timesheet counts them but not rounded; `remotes` maps
    each project path to its normalized origin or None."""
    intervals, _ = read_day(home, day)
    seconds, _ = resolve_day(intervals, day)
    totals = {}
    for path, remote in remotes.items():
        spent = sum(project_totals(intervals, seconds, path, remote).values())
        if round(spent / 60):
            totals[path] = round(spent / 60)
    return totals


def belongs(interval, root, remote):
    """An interval is a project's when it names one of the project's remotes, or, with no remote, the project's folder.

    `remote` is the project's origin (None when it has none), or the set of its remotes: on a cross-repo project the origin and
    the repos of `repos:` (desk_server.time_remotes)."""
    remotes = {remote} if remote is None or isinstance(remote, str) else set(remote)
    if interval.get('remote') is None:
        return interval.get('project') == root
    return interval.get('remote') in remotes - {None}
