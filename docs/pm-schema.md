# The `.pm/` folder — schema 1

Every p2kit project keeps its management data in `.pm/` at the root of its own repository,
committed with the code. The skills write it; the project desk reads it.

```
.pm/
  project.yaml              identity, stage, tolerances, roles, reporting, Board approvals
  brief.md                  Project Brief            (/pm-start-up)
  pid.md                    Project Initiation Documentation (/pm-initiate)
  roadmap.md                Now / Next / Later roadmap, internal (/pm-roadmap, generated)
  roadmap-external.md       the same roadmap for outside readers: no ids, risks or effort
  business-case.md          Business Case            (full profile, or inside pid.md in light)
  stages/<n>/plan.md        Stage Plan of stage n
  work-packages/WP-<nn>.md  one Work Package per file
  work-packages/WP-<nn>/<name>.md  plans archived with a work package, linked from its body
  reports/<date>-<kind>.md  highlight (/pm-report); checkpoint, exception, end-stage, end-project, lessons (/pm-document)
  reports/<date>-problem-I-<nnn>.md  report of a Problems register entry for the Board (/pm-problem)
  presentations/WP-<nn>.md  presentation of a work package to its users and the Board (/pm-present), listed under Documents
  digests/<date>.md         weekly digests (/pm-digest), listed under Documents after the reports
  reviews/<date>.md         objectives reviews and the Board's decisions on them (/pm-review), listed under Documents after the digests
  registers/risks.yaml      Risk Register: response and Claude's verdict on it (/pm-risk)
  registers/issues.yaml     Issue Register
  registers/commit-notes.yaml  internal notes on the commits of work-package branches (/pm-note)
  registers/iterations.yaml timeboxed iterations of the stage (/pm-iterate)
  registers/quality.yaml    Quality Register          (phase 2)
  registers/lessons.yaml    Lessons Log: retrospectives, lessons, actions (/pm-retro)
  registers/daily-log.yaml  Daily Log: the day's forge events, decisions, actions, problems, notes (/pm-log)
  timesheets/<login>/<yyyy-mm>.yaml  time per issue, work package and kind, one file per person and month (/pm-log)
```

Stage baselines are git tags `pm/stage-<n>-approved`, set when the Board approves stage `n`'s plan.

## YAML subset

The desk is a Claude Code mod with no Node and no npm, so it parses YAML with its own small
reader (`hooks/yaml.ts`). Stay within:

- block maps (`key: value`) and block lists (`- item`, `- key: value`), indented with spaces;
- flow lists of scalars (`[a, b]`) and flow maps of scalars (`{ limit: 10, used: 2 }`);
- scalars: plain, `'single'` or `"double"` quoted; `true`/`false`, `null`/`~`, numbers; dates
  stay strings (`2026-11-03`), and so does a number that would not print back the same (`1.0`,
  `007`);
- a quote opens a quoted scalar only where the scalar starts, so a plain scalar may contain an
  apostrophe (`[Daniela D'Alessandro, Eva Neri]`); quote an item that holds a comma;
- no escapes inside quotes (`'it''s'` reads as `it''s`): a quoted value holding a `'` goes in
  double quotes (`"l'ordine, urgente"`);
- `#` comments.

No anchors, tags, multi-document streams or multi-line scalars: long text belongs in a Markdown
product, not in YAML.

## `project.yaml`

```yaml
schema: 1
name: Customer portal
code: PORTAL                    # short identifier, used in report names
profile: light                  # light | full | agile — agile: the light products plus iterations
status: delivery                # start-up | initiation | delivery | closing | closed
stage:
  current: 2                    # 0 = start-up, 1 = initiation stage, 2.. = delivery stages
  name: Build
  start: 2026-10-01
  planned_end: 2026-12-15        # empty or absent on a continuous stage
  continuous: false             # optional; true = a stage with no end (ongoing delivery)
tolerances:                     # project-level; a stage may tighten them in its plan
  time:  { limit: 10, used: 3, unit: days }     # used = current forecast deviation
  cost:  { limit: 5000, used: 4200, unit: EUR }
  scope: { limit: 0, used: 0, unit: must-have items dropped }
  effort: { limit: 16, used: 0, unit: hours }  # used computed from the work packages when they carry the figures (### Effort)
roles:
  executive: Anna Rossi
  senior_user: [Marco Bianchi]
  senior_supplier: [Davide Paci]
  project_manager: Davide Paci
  team_manager: []
  assurance: []
  support: []
team:                           # optional: forge logins and WIP limits of the people of the roles
  wip_limit: 3                  # project default; 3 when absent
  people:
    Davide Paci: { login: dgpaci, wip_limit: 4 }
    Marco Bianchi: { login: mbianchi }
readiness:                      # optional: headings an open forge issue must carry to be ready
  headings: [Why, What changes, Done when]      # the default when absent
repos:                          # optional: the repos a cross-repo project reads instead of its origin (### Cross-repo projects)
  - { remote: github.com/genropy/genropy, label: privacy }
  - { remote: hub.genro.com/anaci/anaci, label: privacy }
  - { remote: github.com/dgpaci/forge-desk }  # no label: the repo is read whole
documents:                      # optional: folders, relative to the repo, listed under Documents; /pm-document saves free documents here
  - anaci_app/report            #   .html, .md and .pdf files, subfolders up to 3 levels, titled by <title> / title / # heading
reporting:
  highlight_every_days: 14
  last_highlight: 2026-10-20    # date of the last highlight report, or null
approvals:                      # Board decisions, written only after the human states them
  - decision: authorize-initiation
    by: Anna Rossi
    date: 2026-09-15
    note: mandate accepted, brief approved
```

### Hosted on the web desk

```yaml
hosted: {desk: https://desk.example.com/p/PORTAL, code: PORTAL, since: 2026-12-10}
```

A project moved onto the hosted desk (p2kit-web's cutover) keeps only `project.yaml` in the
checkout, with this marker appended: `desk` the web desk's URL, or the project's page on it
(required: without it the marker is ignored), `code` its code there, `since` the cutover date.
Pulling the project back removes the marker. Both moves, and refreshing the desk's copy of a
project still in `.pm/`, belong to p2kit-web: the plugin never sends `.pm/` to the desk.

On a hosted project the desk reads `project.yaml` and nothing else of `.pm/`, nor the forge: the
pane and the browser page show a card with the name and a link to the desk. Every skill that writes
`.pm/` refuses and points to the desk or its `p2kit-desk` MCP tools (`docs/hosted.md`). The plugin
never reads the desk's data.

### Continuous stage

A project with no fixed end (ongoing delivery) runs one stage with `continuous: true` and no
`planned_end`: `stage: { current: 1, name: Delivery, start: 2026-01-10, continuous: true }`. The
desk shows it without a percentage and without an end: `since <start> · continuous` for the stage,
`<open> open · <completed> completed` for its work packages (`completed` counts the archived ones too;
cancelled ones excluded, counted over
all time) in the overview, the recap and the Work packages tab. Tolerances still show as set.
`continuous` absent is `false`; any value but `true` or `false` gives the error
`stage.continuous: expected true or false`. `/pm-start-up` and `/pm-initiate` offer it only when the
user says the project has no fixed end; they never infer it.

### Tolerances and the traffic light

Each tolerance is a flow map `{ limit, used, unit }`, both numbers in the same unit: `limit` is
the allowed deviation from plan, `used` the deviation currently forecast. The desk colours each
one and the project by its worst:

| used / limit | light |
|---|---|
| < 75 % | green |
| 75 % – < 100 % | amber — forecast close to the limit |
| ≥ 100 % | red — tolerance exceeded: an exception is due |

A tolerance with `limit: 0` is red as soon as `used > 0`. Any other tolerance area (quality,
risk, benefits) may be added the same way.

### Team and WIP

The team is the people of `roles`, once each, in role order, with the labels of every role they
hold. `team.people` maps a person, named exactly as in `roles`, to their forge `login` and an
optional `wip_limit` (else `team.wip_limit`, else 3). A `team.people` key naming nobody in the
roles is not added and gives the error `team.people: <name> is in no role`; an entry that is not a
flow map (`Davide Paci: dgpaci`) gives `team.people: <name>: expected { login, wip_limit }`.

When the origin is a forge — whether or not anyone has a login — the desk reads the repo once per
project, GET only, again after 5 minutes (at once on Refresh and `/pm-desk`): the open issues and
open pull requests, up to 5 pages each, and the open milestones, one page
(`milestones?state=open&per_page=100` on GitHub, `&limit=50` on Forgejo). An origin that is not a
forge reads nothing. Each person with a login gets the items that are theirs, with the status from
their point of view:

| status | item |
|---|---|
| `review` | open pull request authored by someone else, review requested from them |
| `inprogress` | open pull request they authored or are assigned: draft, or no review requested from others |
| `inprogress` | open issue assigned to them whose `state` (below) is `inprogress`: the work has started |
| `todo` | open issue assigned to them, not started yet |
| `waiting` | their open pull request with a review requested from someone else; their issue whose `state` is `review` |
| `stalled` | the same, untouched for more than 7 days |

Items are listed in that order, most recently updated first within one status. The WIP of a
person counts every item but `review`; over `wip_limit` the desk flags them. A forge failure is
the project error `team: <forge> issues|pulls: <reason>`; the team still shows, with no item.

Every person of the roles, with a login or without, also gets the open actions of the Daily Log
they own, listed under their items and not counted in the WIP. A person's **name**, the one an
action's `owner` gives, is the text of `roles` with a trailing note in brackets dropped
(`Finizio (Secretary)` is `Finizio`); the match ignores case. The open actions owned by nobody,
or by a name no person of the roles has, close the Team tab under *No team member*.

### Cross-repo projects

A project whose `.pm/` lives in one repo while its work is in others lists them under `repos:`, each
`{ remote: host/owner/repo, label }`, the label optional. The remote is written as in the time log (`github.com/genropy/genropy`), and its
forge is chosen as for an origin: GitHub for `github.com`, Forgejo for any other host. With `repos:` the desk never reads
the origin. In each repo it reads only the project's items: the open issues carrying the label (`issues?…&labels=<label>`
on both forges) and the open pull requests that carry it or close one of those issues (the whole open list is read and
filtered locally, since GitHub's pull list has no label filter). It also reads the open milestones holding one of those
items or named by a work package. The closed issues and pull requests of the flow are filtered the same way. A repo listed
without `label` belongs to the project whole (a project coordinating its own repos, issue #134): all its open issues, pull
requests and milestones are read, and its closed ones in the flow, as on an origin; labelled and unlabelled repos can be
mixed. Without `repos:` the desk reads the origin, as described above.

Each item carries `repo`, the repo's name (`owner/repo` when two repos share it), and the desk names it `genropy#498`,
`PR genropy#12`. A `#n` in a pull request's body names an issue of its own repo. Team, WIP, Activity, Board and Metrics
add up the repos. Milestones sharing a title are one milestone: their counts are summed and the earliest due day is kept.
An error of a repo is prefixed with its name (`genropy: team: github issues: <reason>`). A work package's `issue`,
`milestone` and `branch` are read on the first repo of the list; its plan and commits come from local git, as on any
project.

A work package names the issues and pull requests it delivers, in any repo, with `items:`: a list of `repo#n`, the repo
named as the desk names it. On a project reading its origin an item is `'#n'` or a bare number. The desk reads each
one, GET only, with `repos/<repo>/issues/<n>` on its own repo's forge (both forges answer for a pull request too), and
adds it to the work package's items, after those of its milestone, open ones first. A merged pull request is `merged`.
The work package's progress with no plan is its items closed over all of them. On the Board it has its own lane, which
holds the open items it names, before any milestone. An item named by two work packages goes to the lowest id. Errors:
`WP-<nn>: items: <entry> is not a reference like repo#12`, `WP-<nn>: items: <ref>: <repo> is not a repo of repos:`,
`WP-<nn>: items: <ref>: name its repo, as repo#12` (a `#n` on a cross-repo project), and
`WP-<nn>: <ref>: <forge> item: <reason>`.

A malformed entry is an error and is left out: `repos: expected a list of { remote, label }`,
`repos: <entry>: expected { remote, label }`, `repos: <remote>: expected host/owner/repo`, `repos: <remote> listed twice`.
The desk actions work on each item's own repo (### Desk actions → *Cross-repo actions*).

### Activity

The same read fills the Activity tab — its count the open issues and pull requests — in three
blocks, open items only:

- **Milestones**: each open milestone, ordered by due day (none last), then title, with
  `closed/total` as the forge counts them (GitHub counts pull requests too, Forgejo only issues),
  its due day (`overdue` when past with open items), `stalled` — its open issues and pull requests
  untouched for more than 7 days — and `in review` — its open non-draft pull requests with a
  reviewer requested. Then its work package: the one whose frontmatter `milestone:` is the
  milestone's title, cancelled ones left out, the lowest id when several; a link to its work
  theme, or `no work package`.
- **Pull requests**: the open pull requests, most recently updated first, marked `draft` or
  `in review`.
- **Issues**: the open issues grouped by milestone — the open milestones in their order, then any
  other title (`closed`), then *No milestone*.

A failure to read the milestones is the project error `milestones: <forge> milestones: <reason>`;
the issues and pull requests still show.

From the same read, with no further request, each open pull request carries `assignees` (their
logins, `[]` when the forge sends none or `null`) and `closes`: the issue numbers its body names
after `close`, `closes`, `closed`, `fix`, `fixes`, `fixed`, `resolve`, `resolves` or `resolved`
followed by `#<n>`, any case, once each. Each open issue carries `assignees` and a `state`, the
first that holds:

| state | issue |
|---|---|
| `done` | closed (only when a closed issue is in the list) |
| `review` | an open non-draft pull request closes it |
| `inprogress` | a commit references it (its timeline shows one), or an open draft pull request closes it |
| `todo` | otherwise, assigned or not |

Assigning is the PM's plan, not work in progress: an issue becomes `inprogress` with its first
commit, the rule forge-desk reads too, so both desks agree on what is in progress. The desk reads
the timeline (`issues/<n>/timeline`, `per_page=100` on GitHub, `limit=100` on Forgejo) of each open
assigned issue no pull request closes, the most recently updated first, at most 50 per read of the
repo, in batches of 10; a commit is a `referenced` event with a `commit_id` on GitHub, a
`commit_ref` on Forgejo. An issue once seen started is not read again for the module's life. A
failed read is one error, `team: <forge> timeline: <message>`, and leaves the issue as it was.

A pull request closing an issue of another repo with `owner/repo#n` is not read as closing it.

The browser page can also start a package; it never writes. Checking issues and pull requests shows
a bar with **+ work package**, a link that opens a new Claude Desktop session in the project's folder
asking for the pm-package skill on the picked references (`#12 #15 PR #18`); on a milestone with no
work package, **+ work package** on a milestone opens one on `--milestone '<title>'`. The linked prompt is plain
text naming the skill, not `/p2kit:pm-package`: Claude Desktop turns the leading `/` of a linked
prompt into `／`, so a link never runs a command. The session needs p2kit loaded. The pane shows the
same blocks, without the selection: there `/pm-package` is typed in a session. `/pm-package` shows its plan and writes to
the forge — the milestone and the milestone of each item — and the work package file only after
the user's OK.

### Board

The Board tab (`hooks/lanes.ts`) shows, from the same read, one swimlane per work package whose
frontmatter `milestone:` names a milestone and which owns it (the rule of Activity: cancelled left
out, the lowest id when several), by id. An archived work package gets a lane only while its
milestone has open items. Each lane heads with the id, title, status and the milestone's
`closed/total` (when it is among the open milestones read), then four columns: **To do**,
**In progress**, **In review** hold the milestone's open issues by their `state` (`todo` when
missing) and its open pull requests (a draft in progress, else in review); **Done** is the
milestone's closed count, closed items are not read. Each card is `#n` (or `PR #n`), its title
linked, and the assignees' logins or a red `unassigned`. A completed or archived work package with
open items is flagged `reopened: N open`. The last lane, *Unplanned*, holds the open issues and
pull requests with no milestone or a milestone of no work package; its size is the tab count.
Lanes carry `data-wp` (`''` for Unplanned) and cards `data-number`, for drag and drop to come. The
pane shows the same lanes as cards, one open at a time (the first work-package lane with open items by default): the open
one has a closed/total bar, a To do / In progress / Review filter with counts and one row per item of the chosen column;
a folded one counts its columns. Unplanned there is a signal: an amber `<n> open` badge and `in no work package · <k> unassigned`.

### Metrics

For every registered project whose origin is a forge, the desk also reads, GET only, the closed
issues and pull requests of the last 90 days: GitHub `issues?state=closed&since=<now − 90 d>` and
`pulls?state=closed&sort=updated&direction=desc`, Forgejo `issues?state=closed&type=issues&since=…`
and `pulls?state=closed&sort=recentupdate`, up to 10 pages each, the pull pages stopping at the first
page that ends before the 90 days. For each pull request merged in the 90 days it reads
`pulls/<n>/reviews` once — at most 100 per read, 10 at a time — and keeps its first review, the
earliest submitted review that is not by the author — a pending review and a Forgejo review request
(`REQUEST_REVIEW`) do not count —, for the life of the mod. The
closed lists are read again after 60 minutes, or on `/pm-desk`. The result is the project's `flow`
(`null` when the origin is not a forge):

| Field | Meaning |
|---|---|
| `windows` | the last 30 and the last 90 days, in that order |
| `windows[].leadTime` | issues closed in the window: opened → closed |
| `windows[].firstReview` | pull requests merged in the window: opened → first review (a pull with no review is left out) |
| `windows[].merge` | pull requests merged in the window: opened → merged (closed unmerged pulls are left out) |
| `windows[].throughput` | per UTC ISO week, `week` its Monday, oldest first: `issues` closed and `pulls` merged |
| `closedIssues`, `mergedPulls` | the items of the 90 days, most recently closed first: `number`, `title`, `url`, `closedAt` (day), `milestone` |

Each figure is `{ count, median, p90 }` in days, one decimal — the median the mean of the two middle
values on an even count, p90 the nearest rank — `null` with a count of 0. Every closed issue counts:
Forgejo has no close reason to tell completed from not planned.

The Metrics tab — its count the pull requests merged in the last 30 days — shows the three figures
as `median · p90 (count)` for 30 and 90 days, `—` when nothing was counted, then the weekly
throughput of the 90 days: stacked CSS bars on the browser page, one line per week in the pane.
`No forge data.` when `flow` is null. A failed read is the project error
`flow: <forge> issues|pulls|reviews: <reason>`; the figures are built from what was read.

### Readiness

An open issue is ready when its body carries every heading of `readiness.headings` (default
`[Why, What changes, Done when]`) as a Markdown heading line — `#` to `######`, a space, the text;
level, case, a trailing `:` and closing `#`s do not matter. Only an **assigned** issue is checked:
readiness matters once someone takes the issue up, and an unassigned one is never `notready`.
An assigned issue missing a heading is `notready`: a
pill naming what is missing in the Activity and Team tabs, a "Not ready only" filter on the
issues of the Activity tab, `notready <N>` on the project and an *In progress, not ready* group
in Needs attention. Pull requests
are not checked, and nothing is written to the forge. A `readiness` that is not a map, or
`headings` that is not a non-empty list, is the project error
`readiness.headings: expected a list of headings` and the default applies.

### Approval decisions

`authorize-initiation`, `authorize-project`, `authorize-stage-<n>`, `exception-plan-<n>`,
`authorize-closure`, `objectives-review` (the Board's decision on the objectives of a review, `/pm-review`), or free
text. `by` must be the Executive or a Board member named in `roles`.

## Work themes

The work themes of a stage run in parallel, each one a work package linked to a forge issue, a
milestone or a branch by the link keys of its frontmatter (see *Work packages*). `/pm-link` writes
them. A work package with an `issue`, a `milestone` or a `branch` is *linked*. `project.yaml` no
longer carries `stages:`: a file that still does gets the error
`.pm/project.yaml: stages: is no longer read — link the work packages with /pm-link (docs/pm-schema.md)`.

For each linked work package with a `branch` whose status is neither `archived` nor `cancelled`,
of any stage, the desk reads that branch with local git only — never a fetch: the ref is
`branch`, else `origin/<branch>`; on it, the plan is the one `.phased/active/<slug>/plan.md`, else
`.phased/done/<issue>-*/plan.md`. Its phase lines `- [m] **Phase N**: title` give the work
package's progress: `x` done, `>` in progress, ` ` to do, `!` failed, `~` blocked. The overview
shows, per work theme of the current stage, `WP-<nn> · phases <done>/<total>` and its current
phase; a branch that resolves neither way is the error `WP-<nn>: branch <branch> not found`
(not for a `completed` work package, whose branch is often deleted after the merge).

The work theme's detail lists each phase with **what it adds**: the phase's `> Done:` summary once
the phase closed, else its `- Done:` criterion, the opening check (`… GREEN — `) and code quotes
dropped; above the phases, the plan's `## Objective` paragraph. The commits of the branch are not
listed: only the ones carrying a note (below). The Desktop pane shows the outcome of the current phase only, and folds
the commits with their notes into one row.

With no phased plan, a work package linked to a `milestone` shows a bar of the milestone's items
closed (closed issues and merged or closed pull requests) over all of them, `<closed>/<total>
closed`, from the item list when read, else from the milestone's counts; with neither, `no plan`.

The desk also reads the branch's commits over its base — `git log <base ref>..<branch ref>`, the
base resolved like the branch (`base`, else `origin/<base>`; `''` →
`git symbolic-ref --short refs/remotes/origin/HEAD`) — each with its notes from
`registers/commit-notes.yaml`, and shows the commits that carry a note. A base that does not resolve is the error
`WP-<nn>: base <base> not found`. Notes whose `wp` is absent or names no linked work package are
listed apart, under *Notes without a work theme*, since open blockers are counted over the whole
register.

For the work themes — the linked work packages of the current stage whose status is neither
`archived` nor `cancelled` — at most every 5 minutes per work package (the Refresh button and `/pm-desk` read it
at once), the desk reads the forge of the repo's `origin` (`github.com` → GitHub through `gh api`;
any other host → Forgejo REST with the `fj` token of that host from
`~/Library/Application Support/forgejo-cli.forgejo-cli/keys.json`). GET only — reading never
writes to a forge; the one desk action that does is *+ work package* (see *Desk actions*). `issue` → the issue's title and state; `milestone` → the milestone with that
title, shown `<title> <closed>/<open+closed>` with its due day — the count covers issues and pull
requests alike — and every issue and pull request in it, any state (GitHub
`issues?milestone=<number>&state=all`, Forgejo `issues?state=all&milestones=<id>`, up to 5 pages),
the open ones named first as `still open`; `branch` → the pull requests whose
head is the branch, open, merged or closed (GitHub filters by head; Forgejo has no such filter, so
the 250 most recently updated pull requests are searched). Git and forge calls give up after
30 s. A work package is `ready to close` when at least one pull request is merged and none is
open; closing the milestone stays a human act. A project with no such work package does not ask
git for its origin; no origin, or an origin that is not a repo URL, reads nothing; a forge failure
is the error `WP-<nn>: <forge> <what>: <reason>`, and the local data still shows.

## Markdown products

Every product starts with a YAML frontmatter block:

```markdown
---
title: Project Brief
product: brief            # brief | pid | business-case | stage-plan | work-package | report | problem-report | digest | review | roadmap | presentation
version: 0.1
status: draft             # draft | submitted | approved | superseded
updated: 2026-11-03
---
```

### Brief objectives

`brief.md` carries an `## Objectives` section, a checklist that is the project's yardstick:

```markdown
- [ ] **O-2** Nothing gets lost — every open issue is on the desk. *Done when:* <check>.
- [x] **O-1** Management products prepared by skills. *Done when:* <check>. <date>, <who>.
```

Ids are never renumbered; a dropped objective is struck through (`~~…~~`). An entry is ticked only
after the user states in chat that the Board considers it met, from an objectives review
(`/pm-review`, *Objectives reviews* below). Work packages name the objectives
they serve with `objectives:`; `/pm-digest` and `/pm-report` read both to say, per objective, which
work packages serve it, how far they are, and which objectives no work package serves.

The desk reads the checklist of `.pm/brief.md` (`hooks/objectives.ts`): an entry is
`- [ ] **O-<n>** <title> — …` or `… . *Done when:* …`, the title running up to ` — ` or
`*Done when`, `[x]` met, `~~…~~` dropped; lines of the entry after the first are not read. Per
objective it lists the work packages naming it that are not cancelled and how many of them are
`completed` or `archived`. An id a work package names that the checklist lacks is the error
`WP-<nn>: objectives: O-<n> is not in the brief`; a brief without the section shows nothing and no
error. Shown: the overview row and the pane, `objectives <bar> <met>/<total>` after the stage (the
dropped ones not counted); the recap, an *Objectives* section right after the cards, before
*Tolerances* and *Needs attention*; a work package's page, the objectives it serves above its
phases. The progress of a work package is not measured on its objectives.

### Objectives reviews

`reviews/<date>.md`, written by `/pm-review`, checks objectives of the brief against their *done
when* and is what the Board decides on. Frontmatter `product: review`, `status: submitted` while
a decision is pending, `approved` once every objective in it is decided. After the title, a
`## Summary` table (objective, proposed verdict, Board decision), then one `## O-<n> <title>`
section per objective with, in this order:

```markdown
**Done when:** <the brief's text>
**Work packages:** WP-05 (in progress, milestone Enhancing 14/17; open: #78)
**Evidence:**
- <fact> (<source: #n, path, short sha>)
**Proposed verdict:** met | partly | not met — <why>
**Checks by hand:**
- [ ] <what the Senior User verifies on the real project>
**Board decision:** pending | met — <date>, <by>. <note> | not met — <date>, <by>. <note>
```

The proposed verdict is Claude's; the Board decision is written only after the user states it in
chat, and with it one `objectives-review` entry in `approvals` of `project.yaml` (its note names the
review and the decisions) and, for each objective decided met, its box ticked in the brief with
` Met <date>, <by> (reviews/<date>.md).` at the end of the entry. The desk lists reviews under
Documents after the digests; `/pm-digest` names the latest one under *Against the brief objectives*.

### Work packages

`work-packages/WP-<nn>.md`, frontmatter:

```yaml
id: WP-03
title: Payment gateway integration
product: work-package
stage: 2
status: in-progress       # draft | authorized | in-progress | completed | archived | cancelled
team_manager: Luca Verdi
due: 2026-11-20
issue: 498                # link keys, optional (/pm-link or /pm-issue): forge issue number, or absent
milestone: ''             # forge milestone title, or absent / '' (/pm-link or /pm-package)
branch: feature/498-pay   # the branch the work package is worked on
items: [genropy#1974, anaci#628]  # optional: issues and pull requests named one by one (### Cross-repo projects)
base: develop             # '' = the repo's default branch
estimate: 24              # optional: estimated effort, hours
actual: 18                # optional: effort spent so far, hours, entered by hand
horizon: now              # optional: now | next | later (/pm-roadmap)
rank: 2                   # optional: order inside the horizon, 1 = first
objectives: [O-2, O-3]    # optional: the brief objectives this work package serves
```

Progress of a stage = WPs of that stage with status `completed` or `archived` / WPs of that stage
that are not `cancelled`.

`archived` follows `completed`: the work is delivered and the Board has seen it. A `completed`
work package stays a work theme — in the overview, the theme bar and the recap, with a `completed`
pill — until `/pm-archive` sets it `archived`, after the user's explicit OK; an archived one is
listed only in the Work packages tab. The desk never changes a status by itself.

`id` is unique in the project: two files carrying the same one are the error
`duplicate work package id <id> (<file>, <file>)`.

*The body is the plan.* Below the frontmatter, a work package's body holds its plan, in four sections:

```markdown
## Objective
What the work package delivers and why. **Done when:** the checkable condition that ends it.

## Decided
The decisions that bind the rest of the work, one bullet each, added as they are taken.

## Must not break
What the work must leave working: contracts, other work packages, older data.

## Sequence
1. **First deliverable** — the next ready piece, the one whose issue is open or opened next.
2. **Second deliverable** — each one reviewable in one pull request.
```

The sections are a convention: the desk does not check them, and a body without them (a table, a
list of items, an older work package) still renders. The desk links the body as a document: the
work theme's *Plan* and the work package's id in the Work packages tab open it rendered by the
helper (`/doc`); the pane's *Open file* opens the file. `/pm-initiate` and `/pm-package` draft a new
work package's body with the four sections; the desk's *+ work package* writes them too, the picked items as the
numbered Sequence and the other three sections left *to settle*.

*Archived plans.* `work-packages/WP-<nn>/` holds plans written before the work package's body was its
plan (#128): the phased workflow's `plan.md`, `notes.md` and `verify.md` of each workflow, kept verbatim
in one `<name>.md`, with the workflow's roadmap as `roadmap.md`. They are not products and carry no
frontmatter; the work package's body links them under `## Plans`. Nothing reads the folder: the desk
and the helper list only the `.md` files directly under `work-packages/`.

### Effort

`estimate` and `actual` are hours, both optional. `actual` is typed by hand until the timesheets
(below, *Timesheets*) carry time on the work package: from then on `actual` is the sum of its
timesheet lines, the typed value is ignored, and the desk marks the figure *from the timesheets*. A
value that is not a number (a word, a quoted `'3'`) is the error `WP-<nn>: estimate is not a
number` (resp. `actual`) and reads as missing.

The **deviation** of a work package, in hours:

| work package | deviation |
|---|---|
| `completed`, `archived` | `actual − estimate` (negative = a saving) |
| any other open status | `max(0, actual − estimate)` — only an overrun is known before the end |
| `cancelled`, or a figure missing | none |

The **stage effort** sums estimate, actual and deviation over the work packages of the current
stage that are not cancelled and carry both figures; none counted, no stage effort.

When the stage effort exists, the `effort` tolerance of `project.yaml` (`{ limit, used, unit:
hours }`) takes `used = max(0, stage deviation)` in place of the written one, and its light is
recomputed: the desk marks it `from work packages`. Without the figures the written `used`
stands. No other tolerance area is touched.

The desk shows `effort <actual>/<estimate>h <deviation>h` in the project row (red when the
`effort` tolerance is red), the stage line `Stage <n> effort: …` and per work package its
estimate, actual and deviation in the Work packages tab. `/pm-report` reports them from the
snapshot (`effort`, each work package's `estimate` / `actual` / `deviation`).

## Roadmap

The roadmap lives in the work packages: `horizon` (`now`, `next` or `later`) and `rank` (an
integer, 1 = first), both optional, written by `/pm-roadmap` after the user's OK. Another horizon is
the error `WP-<nn>: horizon <value> is not now, next or later` and reads as none; a rank that is not
a number is `WP-<nn>: rank is not a number` and reads as none.

Only the open work packages (neither `completed`, `archived` nor `cancelled`) are on the roadmap. Within a
horizon they are ordered by rank, the ones with no rank last, then by id; the open ones with no
horizon are *not on the roadmap*, by id.

`/pm-roadmap` also generates two products from it, frontmatter `product: roadmap`:

- `roadmap.md`, title `Roadmap` — per horizon id, title, stage, status, due and the effort figures,
  the stage effort line, the open high risks and the open issues;
- `roadmap-external.md`, title `Roadmap (external)` — per horizon title, status and due only: no
  ids, no risks, no effort.

Nothing reads them back but the Documents list. The desk's Work packages tab groups the work
packages in Now, Next and Later blocks: the open ones with no horizon come last in Later, marked *to
be placed* (their files keep no `horizon:`), the closed ones in a folded *Closed* group; the snapshot carries `roadmap: { now, next, later, unplaced }` (ids). In the
browser page an open work package is placed by drag and drop (see Desk actions, *Place*).

## Registers

### `registers/risks.yaml`

```yaml
risks:
  - id: R-001
    title: Payment provider changes API before go-live
    category: threat              # threat | opportunity
    probability: medium           # low | medium | high
    impact: high                  # low | medium | high
    owner: Marco Bianchi
    status: open                  # open | closed
    response: reduce              # avoid | reduce | fallback | transfer | accept | share | exploit | enhance
    response_actions: "sandbox keys requested twice a week, mock provider for the tests, go-live date with a week of slack"
    verdict: adequate             # adequate | not-adequate — Claude's assessment of response_actions
    verdict_reason: "covers the cause and cuts the impact; the probability stays with the provider"
```

Score = probability × impact with low = 1, medium = 2, high = 3. The desk counts as **high** an
open risk scoring 6 or more (high × medium, high × high).

`response` is the response type; `response_actions` says how the risk is actually handled, the
concrete actions taken, on one line (double quotes when it holds a `,` or a `'`). `verdict` and
`verdict_reason` are Claude's assessment of those actions against the risk's cause, probability
and impact — `adequate` or `not-adequate` (`not adequate` reads the same), with one line of
reasoning — written by `/pm-risk` only after the user's OK, and cleared when the actions change.
All four are optional: a risk without them has no response. `cause`, optional, is what would make
the risk happen, on one line in double quotes; the desk's *+ risk* writes it when given, and
`/pm-risk` weighs the response against it.

A risk is **covered** when it has `response_actions` and `verdict: adequate`. The desk lists every
high open risk (score 6 or more) not covered under *Unmanaged risks* in Needs attention, red, with
`no response`, `response not assessed` or `response not adequate: <reason>`. A covered risk is only
counted there (`<n> covered risks wait for your closure`). An adequate verdict never closes a risk:
it stays `open` until the user confirms the closure in chat and `/pm-risk` writes `status: closed`. The Risks section of
the Registers tab shows the response and the verdict next to each risk, red on any open risk not
covered; the pane shows one register at a time (a select on Desktop) and each open risk with a score badge — red for a high
risk not covered, amber from 3, green below — its response line red only on that high uncovered risk, the closed ones folded. The `high risks` count of the overview row (in the pane, the red signal `<n> high risks` of the project card) counts only the high open risks not covered.

### `registers/issues.yaml`

```yaml
issues:
  - id: I-001
    title: Senior User asks for SSO in scope
    type: request-for-change      # request-for-change | off-specification | problem
    priority: high                # low | medium | high
    status: open                  # open | closed
    raised: 2026-10-28
    report: reports/2026-10-29-problem-I-001.md   # optional: its report, relative to .pm/ (/pm-problem)
    decision: "SSO moved to stage 3, no change to the stage-2 budget"   # optional: the Board's decision, one line
```

`/pm-problem` writes an entry's report under `reports/` and sets `report:` after the user's OK;
`decision:` only once the user states the Board's decision in chat (double quotes, it often holds
a `,`). Both are optional and the desk does not read them yet.

### `registers/commit-notes.yaml`

Internal notes on the commits of a work package's branch, written by `/pm-note`; never posted to
the forge.

```yaml
notes:
  - { sha: 3f2a9c1, wp: WP-03, kind: blocker, status: open, text: 'waiting for the print template', date: 2026-11-11 }
```

- `wp`: the work package the note belongs to. Notes written before work themes carry `stage:`
  instead; the desk lists them, with any note naming no linked work package, apart.

- `sha`: 7 or more hex characters, short or full; a note belongs to a commit when one sha is a
  prefix of the other, case aside.
- `kind`: `follow-up` | `blocker` | `remark`; `status`: `open` | `closed`.
- Notes of a work package matching no commit of its branch (after a squash merge, say) are listed apart.
- The overview counts the open blockers of the whole register: `blockers N`, in red.

### `registers/iterations.yaml`

Timeboxed iterations inside a stage, opened and closed by `/pm-iterate`; never on the forge. The
`agile` profile documents the practice, but the desk reads the register whatever the profile.

```yaml
iterations:
  - number: 2
    goal: Checkout end to end
    start: 2026-11-10
    end: 2026-11-21
    stage: 2
    status: open                  # open | closed; absent = open
    work_packages: [WP-01, WP-02]
  - number: 1
    goal: Login
    start: 2026-10-27
    end: 2026-11-07
    stage: 2
    status: closed
    work_packages: [WP-04]
    delivered: [WP-04]            # written at close
    result: login shipped to staging
```

- `number` (int), `start` / `end` ISO days, `stage` the stage number; `delivered` and `result` are
  written when the iteration closes.
- The **current iteration** is the open one, the highest number when several are open. Its progress
  is `done/planned`: its work packages with status `completed` or `archived` over those that exist and are not
  `cancelled`. Past its `end` it is overdue.
- Errors: a parse failure `iterations.yaml: <reason>`; several open `iterations: more than one open
  (3, 4)`; a `work_packages` id naming no work package `iterations: <number>: unknown work package
  <id>`.
- The desk: `iteration <n> · <done>/<planned> WPs · ends <end>` in the overview row after the WPs
  fact (red and `overdue` past its end), an Iteration card in the recap, `Iteration <n> past its
  end (<end>)` in Needs attention, and an Iterations section of the Registers tab, newest first.

### `registers/lessons.yaml`

The Lessons Log, written by `/pm-retro`: the retrospectives held, what they taught, and the actions
they decided. Three lists, each entry a flow map:

```yaml
retrospectives:
  - { date: 2026-11-21, iteration: 2, stage: 2 }
lessons:
  - { id: L-001, date: 2026-11-21, iteration: 2, kind: keep, text: 'short daily sync' }
  - { id: L-002, date: 2026-11-21, iteration: 2, kind: change, text: 'review pull requests within a day' }
actions:
  - { id: A-001, date: 2026-11-21, text: 'add a review reminder', issue: 512, status: open }
```

- `kind` is `keep` or `change`; `iteration` and `stage` are numbers, absent when the retrospective
  covered a stage without iterations. An action's `issue` is the forge issue `/pm-retro` opened for
  it, after the user's OK; `status` is `open` or `done`, absent = `open`.
- The **last retrospective** is the latest `retrospectives[].date`.
- Errors: the file is parsed once, a parse failure is one error `lessons.yaml: <reason>` and the
  three lists stay empty.
- The desk: one line per open action under *Due activities* in Needs attention (`<id> <text> #<issue>`), and a Lessons
  section of the Registers tab, headed by the open actions: the last retrospective, the actions
  open first, the lessons newest first. On the page an action's issue links to the forge.

### `registers/daily-log.yaml`

The Daily Log, written by `/pm-log`: the project manager's diary, one entry per line in one list.

```yaml
entries:
  - { id: D-001, date: 2026-11-17, kind: event, source: forge, text: 'issue closed: Fix login', ref: '#41' }
  - { id: D-002, date: 2026-11-17, kind: decision, source: meeting, text: 'the export keeps the old layout until January' }
  - { id: D-003, date: 2026-11-17, kind: action, source: meeting, text: 'send the revised price list', owner: Marco Bianchi, due: 2026-11-21, status: open }
  - { id: D-004, date: 2026-11-17, kind: problem, source: meeting, text: 'test server down since Friday', register: I-004 }
```

- `kind` is `event`, `decision`, `action`, `problem` or `note`; `source` is `forge` (an event read
  from the desk's snapshot), `meeting` or `manual`, absent = unknown.
- An `action` has `status` `open` or `done`, absent = `open`, an optional `owner` and `due`; the
  other kinds have no status. An open action past its `due` is **overdue**. The `owner` is one
  person: the name of a person of the roles (below, *Team and WIP*: a note in brackets dropped)
  when it is one, else the name as said.
- `ref` is the forge item a `forge` event is about (`'#41'`, quoted: a `#` would start a
  comment); `register` the Issue or Risk Register entry an entry was moved to, `issue` the forge
  issue opened for it — both written by `/pm-log` after the user's OK.
- The forge events of a day (`server/catchup.py`, read by `/pm-log` through `server/daylog.py events`) are the snapshot's `forgeIssues` / `forgePulls` with that `createdAt`
  and `flow.closedIssues` / `flow.mergedPulls` with that `closedAt`, UTC days; an item opened and
  closed on the same day shows only as closed. A day holds at most one forge entry per (event,
  ref) pair: the same `ref` may appear as `issue opened` and `issue closed` on one day. The
  **last log** is the latest `date`.
- Errors: a parse failure is one error `daily-log.yaml: <reason>` and the list stays empty.
- The desk: under *Due activities* in Needs attention, one red line per overdue action, oldest due
  first (`<id> <text> · <owner> · due <due>` and the days late), then the open actions due in the
  next 7 days; and a Daily log section closing the Registers tab, headed by the open actions: a block per day, newest
  first, its entries newest first too (file order reversed) with kind and source, text and ref, issue, owner, due and
  status; an overdue due is red, a done action dimmed. Each kind has its colour (event plain,
  decision blue, action amber, problem purple, note green; in the pane cyan, yellow, magenta,
  green), each source a symbol on the page (`⑂` forge, `◎` meeting, `✎` manual).
- On the page a filter bar heads the list: a day, the kinds present (none picked = all) and a
  free-text search on id, kind, source, text, ref, register, owner, due, status and `#issue`
  (every word must match). The filters are page-local and reset for another project; the
  page's redraw keeps them (### Desk actions → *Browser page*).
- With the desk helper, each open action on the page has a checkbox; a bar over the list assigns
  the checked ones to a person of the roles or `team.people`, by name, or removes their owner.
  The helper previews the lines before and after and, on Confirm, writes only `owner:` of each
  line — replaced in place, added before `due:` or `status:` (else last), or removed — and leaves
  out, with the reason, an entry that is no open action or already has that owner. An entry not
  written as one flow-map line is refused. The checks survive the page's redraw.
- An action with `issue:` (a number; `repo#<n>` on a cross-repo project) mirrors its owner on that issue (issue #84): the
  preview reads it and adds `assignees: { forge, items, skipped }`, each item with the actions linking it and its assignees
  before and after — the old owner's login removed, the new owner's added, the logins of `team.people`. Left out, with the
  reason, and the line still written: neither owner has a login, the issue is closed or unreadable, the assignees would not
  change. Confirm patches the issues first, then writes the file; the hash covers the assignees read.

## Time log

The raw time is **local**, never in `.pm/`: one file per local day, `~/.claude/timelog/<yyyy-mm-dd>.jsonl`,
one interval per line, appended by any tool that records time. It is a contract shared between tools:
p2kit's desk clock writes the PM's own time, the desk page the time it sees the PM on a project's
board, `/pm-log` the time the PM records after the fact, forge-desk the developer's sessions, and
`/pm-log` reads all of it.

```json
{"start": "2026-11-26T09:12:00+01:00", "end": "2026-11-26T10:40:00+01:00", "remote": "github.com/dgpaci/p2kit", "ref": "#85", "kind": "dev", "source": "forge-desk"}
```

- `start`, `end` — ISO 8601 with offset; an interval past midnight is cut, each piece in the file of
  its own day.
- `remote` — the repo's origin as `host/owner/repo`, host lower-cased (`git@github.com:dgpaci/p2kit.git`
  → `github.com/dgpaci/p2kit`), so every clone and worktree of a repo counts together; `null` for a
  repo with no origin, which the desk clock identifies by `project` (its folder) instead.
- `ref` — the issue or pull request worked on (`#85`, `PR #12`), `null` for time on the project.
- `kind` — `dev` (a development session), `desk` (the PM on the desk), `meeting`.
- `source` — the tool that wrote it (`p2kit-desk` the desk clock, `p2kit-presence` the desk presence,
  `p2kit-manual` an entry recorded after the fact, `forge-desk`). Other fields are ignored.

An interval belongs to a project when its `remote` is the project's origin or, on a cross-repo
project, one of the repos of `repos:` (issue #135), or with no `remote` when its `project` is the
project's folder. A line that does not read (bad JSON, `end` before
`start`, a `ref` that is not `#<n>`) is reported and skipped; a line whose `end` equals its `start` (a turn of
no length) is skipped silently.

**The desk clock.** On the browser desk (with the helper), *⏱ Start clock* records the PM's own time on
a project, one of its open issues, or a meeting (`kind: desk` or `meeting`). One clock runs at a
time: *Switch…* closes the running interval and starts the next, *Stop* closes it; an interval
under a minute is dropped. The running clock is `~/.claude/p2kit/clock.json`
(`{ start, project, remote, ref, kind }`); the desk shows it with its elapsed time on every page, and
in the overview row of each project the minutes logged *today* and not yet in a timesheet (resolved as
a timesheet counts them, presence included, not rounded). Starting,
switching and stopping write no project file and need no preview: they are the PM's own record,
corrected at `/pm-log`. The clock is a file, so it keeps running across a restart of the desk or of
the helper; a helper started with `--home` on a desk of its own (the dev desk) takes
`--timelog-home <real home>`, or its clock and time log stay in that other home, out of sight of
every session and of `/pm-log`.

**The desk presence** (issue #119). The time spent on the desk itself — reading a board, triage — is
recorded without a clock. While a project's page (any route under its path) is visible, has the
focus and saw a pointer, key, wheel or scroll in the last 5 minutes, the browser page sends `POST
/presence { project }` to the helper about every minute. The helper keeps the open interval in
`~/.claude/p2kit/presence.json` (`{ start, last, project, remote }`) and extends it while the pings
come from the same project at most 3 minutes apart; a longer silence, or a ping from another
project, appends it to the time log ending at its last ping, with `kind: desk`, `ref: null`,
`source: p2kit-presence`, cut at midnight, an interval under a minute dropped. Until then the open
interval is read as if it were in the log, so the desk's *today* and `/pm-log` see it at once. The
presence complements the clock, never replaces it: it ranks below every other source, so it only
fills time nothing else covers, and the clock stays for meetings and work off the desk. A project's
presence under 5 minutes in a day, once resolved, is dropped: a glance at another project's board
does not count. A tab in the background, a window without focus, or the page opened from disk
records nothing.

**Time recorded after the fact.** Time the clock missed is recorded through `/pm-log`, after the
user's OK, by `server/timesheet.py add --project <root> --date <day> --from <hh:mm> (--to <hh:mm> |
--minutes <n>) [--ref '#<n>'] [--kind desk|meeting|dev]`: one interval with `source: p2kit-manual`,
on a registered project (or a clone of one, by its origin), ending no later than now, at most 24
hours, cut at midnight; the same interval of the same project is refused a second time. It writes no
project file: the day is crystallized afterwards like any other.

## Timesheets

`/pm-log` **crystallizes** a day of the time log into the project, after the user's OK:
`.pm/timesheets/<login>/<yyyy-mm>.yaml`, one file per person (the forge login) and month, so the
people of a project never write the same file.

```yaml
# Time crystallized by /pm-log from the local time log (docs/pm-schema.md → Timesheets).
entries:
  - { date: 2026-11-26, ref: '#85', wp: WP-07, kind: dev, minutes: 95, sent: true }
  - { date: 2026-11-26, kind: desk, minutes: 40 }
  - { date: 2026-11-26, kind: meeting, minutes: 60 }
```

- One line per issue and kind of the day; time on the project has no `ref`. On a cross-repo project the `ref` of
  time on a repo of `repos:` carries the repo's name as the desk names it (`forge-desk#22`), so two repos' `#22` stay
  two lines; lines written before the project listed `repos:` keep their bare `#n` and still read. `minutes` is a positive
  whole number: `/pm-log` rounds each line up to a quarter of an hour, 15 at least (a line under half a
  minute is left out), while the time log stays raw — so the timesheet and the Forgejo tracked times
  are multiples of 15; a line without it is the error `timesheets/<login>/<file>: <date> <ref> minutes is not
  a positive number` and is left out.
- `wp` — the work package of the issue: the one naming it in `items:`, else the one whose `issue:` is it, else the
  one whose `milestone:` is the issue's milestone on the forge; absent when none. On a cross-repo project `issue:` and
  `milestone:` are matched on the first repo of `repos:` only, which is also where the login is asked.
- `sent: true` — the line was added to the issue's tracked times on Forgejo (`POST
  issues/<n>/times`, its minutes in seconds), on a cross-repo project on the line's own repo. GitHub has no time
  tracking: there the time stays here, and a cross-repo line on a GitHub repo, or a bare `#n` one, is never sent.
- The helper `server/timesheet.py` does the arithmetic, never the skill: `show` drafts a day with a
  hash, `write` writes the draft only while the log still gives that hash, and replaces a day already
  written only with `--replace` and never once sent; `push` sends to Forgejo the lines not yet sent.
  The time log is read across every project. The PM's own time counts once: where its intervals
  overlap, the time goes to declared time first (a `p2kit-manual` entry, then the desk clock
  `p2kit-desk`, then any other source, the desk presence `p2kit-presence` last), then to the interval
  on an issue before one on the project, then to the latest started, and the draft lists the overlaps. A Claude turn (`source: forge-desk`)
  is never cut: parallel sessions are parallel work, so each counts in full on its project and issue,
  beside the PM's time and beside each other. A day's total can then exceed its elapsed hours, *Effort*
  includes those hours, and `push` sends them like any other issue line. A day is not written while the desk clock runs on the project and
  started on that day or before it (`clockRunning`); a clock started on a later day leaves it free, so
  yesterday's time is written while today's clock runs.

The desk reads every timesheet: per work package the sum of its lines is its `tracked` hours and its
`actual` (*Effort*), and per project `time` (`{ hours, byKind, people }`), shown as `time <h>h` in
the overview row (by kind and person on hover).

## Next report due

`reporting.last_highlight + reporting.highlight_every_days`; with no highlight yet,
`stage.start + highlight_every_days`. Past today, the desk marks it overdue.

`/pm-report` drafts the Highlight Report for the period `last_highlight` (or `stage.start`) →
today and, after the user's OK, saves it as `reports/<date>-highlight.md` and sets
`reporting.last_highlight` to today, which moves the next report date.

## Forge mirror

Issue #84. The forge entities that mirror a p2kit project are its **issues and milestones** — the ones the desk already
reads, with the same API on GitHub and Forgejo. Project boards are not used: Forgejo has no projects API, and the desk's
Board tab already shows the columns. The sync goes **from the desk to the forge** only: the forge's side reaches the desk by
reading it (### Team and WIP, ### Activity), and nothing read on the forge ever writes `.pm/`.

| p2kit | Forge | Written by |
|---|---|---|
| work package | milestone (`milestone:`) | *+ work package*, *Attach to…* (create or reuse it) |
| work package `completed` or `archived` | its milestone closed | *Mark completed*, *Archive* on the browser page, when the milestone is open |
| item of a work package | issue or pull request in its milestone | *Attach to a work package*, *Attach to…*, *New issue* |
| team member | assignee (`team.people` login) | *Assign / unassign*, *Assign to many*, *New issue* |
| owner of a Daily Log action with `issue:` | assignee of that issue | the Daily Log's *Assign to…*: the old owner's login out, the new one's in |
| issue `todo` / `inprogress` / `review` | — | not written: read from the forge (first commit, pull requests), the rule forge-desk shares |

Every write goes through the action's preview and Confirm. The Desktop pane writes no forge: its *Mark completed* and
*Archive* say that the milestone stays open. A cross-repo project (`repos:`) closes no milestone, since the same title may
stand in several repos.

## Desk actions

What acts directly and what opens a session is set in [scope.md](scope.md). An action changes one
line of one `.pm/` file — or, for a package, the forge and one new work package file; for Place, the
`rank:` lines of its horizon when renumbered — only after a preview the PM confirms; nothing is
committed except by *Commit .pm/*, the PM's own action.

| Action | Change | Allowed |
|---|---|---|
| Archive | `status: completed` → `archived`; the work package's milestone closed when it is open on the forge | a `completed` work package |
| Mark completed | `status:` → `completed`, the Board's decision stated by the PM; the milestone closed as for Archive | `authorized` or `in-progress` |
| Place | `horizon:` (`now` / `next` / `later`, or removed with `rank:`), `rank:` (1–999) of the work package, and the `rank:` of the others of its horizon when it is renumbered | an open work package |
| Link | `issue:` (a number), `milestone:` (a title, quoted within the YAML subset), `branch:` | any work package |
| Close / reopen a note | `status:` of the note of `commit-notes.yaml` with that `sha` and that exact `text` | a flow-map note line |
| Log | one entry appended to `registers/daily-log.yaml` (created with `entries:` when missing): the next `D-<nnn>`, today, `source: manual`, the text in single quotes (double when it holds a `'`); an action with `status: open` and optionally `owner:` and `due:` | a kind (decision, action, problem, event, note) and a text of one line; an owner and a due day only on an action, the owner a person of the roles or `team.people` |
| + problem | one entry appended to `registers/issues.yaml` (`issues: []` becomes `issues:`; created when missing): the next `I-<nnn>`, `title`, `type`, `priority`, `status: open`, `raised:` today | a title of one line; a type and a priority picked |
| + risk | one entry appended to `registers/risks.yaml` (as above): the next `R-<nnn>`, `title`, `cause` when given, `category`, `probability`, `impact`, `owner` when given, `status: open`, `response` and `response_actions` when given; no verdict | a title; probability and impact picked; an owner of the roles or `team.people` |
| + work package | the milestone (created or reused), its items, a new `WP-<nn>.md` (`status: draft`) | open issues and pull requests |
| + work package (on a milestone) | a new `WP-<nn>.md` for an existing milestone, listing its open items | a milestone no work package carries |
| Assign / unassign | `PATCH issues/<n>` with the full `assignees` list, the login added or removed (pull requests too, both forges) | an open item; a login of `team.people` |
| Assign to many | one `PATCH issues/<n>` per picked item, the login added to or removed from its `assignees` | open items that login does not hold (add) or holds (remove), 1–50; a login of `team.people` |
| New issue | `POST issues` with `title`, `body`, and optionally `milestone` (the work package's, `number` on GitHub, `id` on Forgejo) and `assignees` (one login) | a title; a work package whose `milestone:` exists on the forge; a login of `team.people` |
| Attach to a work package | `PATCH issues/<n>` with `milestone:` the key of the work package's milestone (`number` on GitHub, `id` on Forgejo); for a work package without `milestone:`, first the milestone named after its title (created, or reused when one carries that title), and after the patch its `milestone:` key | an open item; a work package whose `milestone:` exists on the forge, or one with a title and no `milestone:` |
| Attach to… | as Attach to a work package, for every checked item in one preview | 1–50 items; closed and already attached ones left out |
| Close the day | the day's lines of `.pm/timesheets/<login>/<yyyy-mm>.yaml` (`server/timesheet.py`); on Forgejo, on a second confirm, the issues' tracked times | a day with time logged on the project, no clock still adding to it |
| Catch up on a day (forge events) | the day's forge events missing from `daily-log.yaml`, appended in one write as `kind: event, source: forge` entries with their `ref`, the next ids | a past day of *Days not logged* whose events are in the desk's snapshot |
| Commit .pm/ | a git commit of the `.pm/` changes alone on the checked-out branch; the push on a second confirm | a branch, changes under `.pm/` |

**Cross-repo actions.** On a project listing `repos:` every forge action goes to the item's own repo, resolved by the desk
helper from `repos:` (never the origin). An item travels as its reference, `repo#<n>`:

| Action | Change | Allowed |
|---|---|---|
| Assign / unassign | `{ kind: 'assign', repo, number, login, op }`: the `PATCH` on that repo | as above |
| Assign to many | `numbers` holds references (`genropy#12`), each patched on its repo; the preview names every forge | as above |
| Attach to a work package | `{ kind: 'wp-items', wp, ref }`: the reference added to the work package's `items:`; the forge is only read | an item not in its `items:`; a work package neither completed, archived nor cancelled |
| + work package | a new `WP-<nn>.md` (`status: draft`) naming the open picked items in `items:`; nothing on the forge | open items; closed or unreadable ones are *Left out* |
| New issue | `{ kind: 'issue-create', repo, … }`: the issue created on the picked repo; with a work package, `repo#<n>` added to its `items:` after it is created | a title; any open work package |

An item dropped on a work package or a Board lane is attached through `items:`. A milestone is neither dropped nor turned
into a work package, since the same title may stand in several repos. `issue-milestone` is refused, and so are a number
with no repo, a repo not in `repos:`, and on a project without `repos:` a reference naming one.

A missing key is added before the closing `---`; a key written twice, a value already set, or a note
matching no line or more than one is refused, and so is a change to a file that changed since its
preview. Items already in another milestone move only when ticked in the preview.

**Mark completed and Archive** (issue #84). `{ kind: 'wp-status', target: 'WP-<nn>', value: 'completed' | 'archived' }`.
When the work package has `milestone:` and the project reads its origin (no `repos:`), the preview reads the forge's
milestones and adds `milestone: { title, forge, key, state, open }` — `state` `open`, `closed` or `missing`, `open` its open
items. An open milestone is shown as closed after, with a warning naming the open items that stay open in it; Confirm closes
it (`PATCH milestones/<number>` on GitHub, `milestones/<id>` on Forgejo, `{ state: 'closed' }`), then writes the line, and
says what was done before a failure. A closed or missing milestone is shown and left alone. The hash covers the milestone,
so a change on the forge between preview and confirm is refused. A project with no forge origin writes only the line.

**Assign.** `{ kind: 'assign', number, login, op: 'add' | 'remove' }`. The preview reads the item
(`GET issues/<n>`) and shows its reference, title and kind with the assignees before and after; the
hash covers them, so a change of the assignees on the forge between preview and confirm is refused.
A login outside `team.people`, a closed item, adding someone already assigned or removing someone
who is not are refused. The browser page sends it only on a drop of an item on a team member (`add`);
rows carry no per-row select (issue #58). No action is accepted — and no control is shown — when the
checkout has no `.pm/` (`.pm/` read from git: the desk is read-only).

**Assign to many.** `{ kind: 'assign-many', numbers: [<n>, …], login, op: 'add' | 'remove' }` (`op`
defaults to `add`), from the *Assign to…* select of the selection bar of the Team and Activity tabs,
which share one selection of checked issues and pull requests: an *Assign* group (`+`) and an
*Unassign* group (`−`), each with the team members that have a login. The preview reads every item
and lists each with its assignees before and after; closed items, and those the login already holds
(`add`) or does not hold (`remove`), are listed as *Left out* instead of refusing the whole action,
which is refused only when nothing is left. Confirm patches the items in order and stops at the
first failure, saying which were done.

**Attach to a work package.** `{ kind: 'issue-milestone', number, wp: 'WP-<nn>' }`. The preview
reads the work package's `milestone:`, finds that milestone on the forge and reads the item; it
shows the item's reference, title and kind, its milestone now and the new one, and the forge. An
item in another milestone is shown as a move; a closed milestone is allowed and flagged. The hash
covers the item's current milestone, so a change on the forge between preview and confirm is
refused. A work package without `milestone:` gets one named after its `title`: the preview says
*Create milestone* (none on the forge carries that title) or *Reuse milestone*, and shows the
`milestone:` line it adds to the work package; Confirm creates the milestone, patches the item,
then writes the line, stopping at the first failure and saying what was done. The work package's
file hash is in the preview, so an edit between preview and confirm is refused before any forge
write. Refused: a closed item, an item already in that milestone, a work package with neither
`milestone:` nor `title`, a `milestone:` missing on the forge. The browser page offers it as a drop
of an open issue or pull request on a work package (the drag dock or a Board lane): those with a
milestone that are not archived or cancelled, less the one the item is already in, and those with
a title and no milestone that are not completed. Rows carry no per-row select for it; a checked
group goes through *Attach to…* (below) or *+ work package*. Hidden on a read-only project.

**Attach to…** (issue #93). `{ kind: 'wp-attach', wp: 'WP-<nn>', numbers: [<n> | 'repo#<n>', …] }`, from
*Attach to…* in the selection bar of the Activity and Team tabs: the checked items, 1–50, in one preview.
On a project without `repos:` they go into the work package's milestone, created after its title when it
has none, as in *Attach to a work package* (preview `wp-attach-milestone`, each item with its milestone
before); on a cross-repo project their references join its `items:` in one file write and the forge is
only read (`wp-attach-items`). Closed items, and those already in that milestone or in `items:`, are
listed as *Left out*; the action is refused when nothing is left, and on a completed, archived or
cancelled work package.

**Place.** `{ kind: 'wp-place', target: 'WP-<nn>', horizon: 'now' | 'next' | 'later' | '', beside?:
'WP-<nn>', side?: 'above' | 'below' }`, from a drag and drop in the Work packages tab (issue #67): an
open work package's row dropped above or below a row of a horizon (by the half of the row under the
pointer), on a horizon's group or its chip in the drag dock (last there; the chip is the way into an
empty horizon), or on the dock's *Take off the roadmap* (`horizon: ''`, which removes `horizon:` and
`rank:`); beside one still to be placed it goes last. The
horizon's group is its open work packages ordered as the desk orders them. The work package keeps its
rank when it fits between its new neighbours, else takes the first free one between them; a group
with no room, a tie or a work package without a rank is renumbered 1..n, writing only the files whose
rank changes. The preview lists every file it writes, the moved work package first; its hash covers
every work package file, so a change to any of them between preview and confirm is refused. Refused:
a closed work package, a `beside` that is not in the horizon or is the work package itself, a move
that changes nothing. The rule is `place_wp` in the helper and `placeWp` in `hooks/edits.ts`, on the
shared cases. Hidden on a read-only project.

**New issue.** `{ kind: 'issue-create', title, body?, wp?, login? }`, from a lane's *+ issue* (its work
package picked; the *Unplanned* lane's, or the Board header's when there is no lane, with none). The preview shows the forge, the
title and body, the milestone and the assignee, and says that an issue cannot be deleted once
created. Refused: a title empty, longer than 200 characters or of more than one line, a body over
20000 characters, a login outside `team.people`, a work package without `milestone:` or whose
milestone is missing on the forge; a closed milestone is allowed and flagged. *Open in Claude* in the
dialog drafts it with `pm-issue` instead, with the readiness headings. Starting the work is not a desk
action: the developer does it from their forge desk's Solve. Hidden on a read-only project.

**Close the day** (issue #93). *Close the day…* in the project head opens a dialog on today, another
past day picked in it. `POST /timesheet { op, project, date, hash?, replace?, login? }` runs
`server/timesheet.py` as `/pm-log` does (### Timesheets): `show` drafts the day's lines on this project
with their hash and writes nothing; `write` writes them only while the draft keeps that hash, with
`replace: true` when the day is already in the timesheet; `push`, on Forgejo and on its own confirm
(*Send to Forgejo*), adds the issue lines to their tracked times. A running clock that still adds time
to the day hides *Write*. Time the clock missed is recorded with `/pm-log`. Nothing is committed.

**Days not logged** (issue #111). `GET /catchup` answers, per registered project with a `.pm/`, `{ login, days: [{ date,
minutes, events }] }`, newest first (`server/catchup.py`): the past days, from the first day the Daily Log or the PM's
timesheet holds and at most 14 days back, never today, that have time in the local time log on the project with no line of
that day in `.pm/timesheets/<login>/` (`minutes`, resolved and rounded per line as `show` does it), or forge events of the snapshot the Daily
Log does not hold (`events: [{ event, ref, title }]`, the rule of ### Daily Log). The login is the forge's own user (on a
cross-repo project, of its first repo), asked once per project. The page shows them as a fourth box of Needs attention;
*Catch up…* on a day previews `{ kind: 'log-events', project, date }` on `/action` and the day's time with `op: 'show'` on
`/timesheet`, and writes each on its own *Yes, write it*. Nothing is written without it, no Claude runs, nothing is committed.
An issue opened and closed after the missed day shows only as closed: its opening is not in the snapshot any more.

**Commit .pm/** (issue #93). *Commit .pm/…* in the project head. `POST /commit { op, project, hash?,
message? }`: `show` previews the branch (warned when it is not the default one), the changed files under
`.pm/` with their status and the diff (cut at 200 KB), a generated message (`chore(pm): update the daily
log, WP-05 and the timesheet`) and the hash; `commit` stages and commits `.pm/` alone (`git commit
--only`, other staged changes stay staged) only while the changes keep that hash, with the message as
edited (at most 2000 characters); `push`, on its own confirm, pushes the branch (`-u origin` when it has
no upstream). Refused: a checkout with no `.pm/`, a detached HEAD, nothing to commit.

**Contextual actions** (issue #94). Each sits, as a small button, next to what it acts on and opens a
dialog of fields: *+ log* by the Daily log, *+ problem* by Problems, *+ risk* by Risks, *+ iteration* by
Iterations (next to the register's title, or its name on the *Empty* line), *+ document* on the
Documents tab, *+ report* in the recap's Next report card, *+ issue* on the Board lanes. Every dialog
has *Open in Claude*: a link to a session with the skill (`pm-log`, `pm-problem`, `pm-risk`,
`pm-iterate`, `pm-document`, `pm-report`, `pm-issue`) and the fields as typed — with the helper, only the
dialogs below lack it. *+ log*, *+ problem*, *+ risk* and *+ issue* have *Preview* instead, a conversation
with Claude (below) whose proposals are the helper's writes — `{ kind: 'log-add', type, text,
owner?, due? }`, `{ kind: 'problem-add', title, type, priority }`, `{ kind: 'risk-add', title, cause?,
category, probability, impact, owner?, response?, actions? }`, `issue-create` — shown only with the
helper and never on a read-only project; the others open Claude only. The appended lines are
`add_log_entry`, `add_problem` and `add_risk` in the helper and `addLogEntry`, `addProblem`,
`addRisk` in `hooks/edits.ts`, on the shared cases; the id is the next after the highest of the
file, and a file whose list is not its last top-level key is refused.

**Conversations with Claude** (issue #104, replacing #95's Draft with Claude). In *+ issue*, *+ risk*,
*+ problem* and *+ log* — the dialogs whose entries the helper writes — *Preview* opens a conversation
in the dialog, with the helper and never on a read-only project; *+ log* opens on the kind *update log*,
which hides the entry's fields and asks for the day's update (forge events from the snapshot, then the
day's time). `POST /session { op: 'start', project, target: 'issue' | 'risk' | 'problem' | 'log', fields }`
starts `claude -p` in the project's folder (`server/desk_session.py`): stream-json both ways, the helper
answering its permission prompts (`--permission-prompt-tool stdio`), tools `Read,Grep,Glob,AskUserQuestion`
only, `--setting-sources project,local`, no MCP server, no session saved, and `CLAUDE_CODE_PLUGIN_DIRS`
dropped — so none of the user's own CLAUDE.md, plugins or hooks. Its first message names the target's
skill file in this plugin (`skills/<skill>/SKILL.md`), what the dialog asks, the day, the snapshot's
path and the fields as typed; the rules appended to its system prompt forbid any write. Reads are allowed
only inside the project, this plugin and `~/.claude/p2kit`; any other tool is denied. It answers `{ id, model }`.

`{ op: 'poll', id, after }` waits up to 25 s for the events after the `after`-th and answers
`{ events, closed }`. Events: `you` (the user's words), `text` (Claude's reply, its proposal blocks taken
out), `busy` and `idle` (a turn starts, ends), `question` (`{ id, questions }` of AskUserQuestion),
`answered`, `proposal`, `verdict`, `error` (`signIn: true` when Claude could not sign in). `{ op: 'say',
id, text }` is a user turn; `{ op: 'answer', id, question, answers: { <question>: <label or text> } }`
answers a question; `{ op: 'close', id }` ends Claude, as closing or replacing the dialog does. A
session idle 15 minutes ends; at most four run, the oldest closed first.

Claude writes each write as a fenced `p2kit-action` block holding one JSON object: `log-add`,
`risk-add`, `problem-add`, `issue-create` as for *Preview* above, or `{ kind: 'timesheet', date }`. The
helper previews it with its own rules — the action's preview, or `server/timesheet.py show` for the
day — and emits a `proposal { id, summary, route: 'action' | 'timesheet', request, preview | timesheet, queued }`;
a block that is no JSON, of another kind or refused by the rules goes back to Claude, which corrects it.
An entry of a register with open proposals before it is previewed as if they were written, so the ids run
in sequence (D-119, D-120, …), and is `queued`: its Yes is disabled until those have their answer. After
each Yes or No the open proposals are previewed again and emitted with the same `id`.
The page shows each proposal as a card with its preview: *Yes, write it* posts `request` to `/action`
(it carries the preview's `confirm` hash) or `/timesheet` (`op: write` with the draft's hash) — the
ordinary paths, with their lock and their refusal of a changed file — then `{ op: 'verdict', id,
proposal, ok: true }`; *No* sends `ok: false` and the reason typed. Once no proposal is pending the
helper tells Claude the verdicts in one message. **Nothing is written by the conversation itself.**
Each turn is a Claude call billed to the user's Claude account: the model is `--draft-model` of the
helper, else `$P2KIT_DRAFT_MODEL`, else `sonnet`. A conversation runs outside the lock of the actions.

**Claude token.** The headless Claude signs in with the token of the desk when one is set, else with
the `claude` CLI's own login — which the Desktop app does not provide and which expires. A conversation
whose Claude cannot sign in ends with an `error` event carrying `signIn: true`, and the dialog shows a token
field: the token `claude setup-token` prints (valid a year), saved with *Save token*, after which the
conversation starts again.
*Claude token* in the desk head shows whether one is set, replaces it or removes it.
`GET /claude-token` answers `{ set, source }` (`keychain`, `environment` for an inherited
`CLAUDE_CODE_OAUTH_TOKEN`, or null); `POST /claude-token { op: 'set', token } | { op: 'clear' }` keeps
it in the macOS login Keychain as the generic password `p2kit-claude-token`, handed to `security` on
stdin, never on a command line. The helper passes it to `claude -p` only, as `CLAUDE_CODE_OAUTH_TOKEN`:
the page sends it once and never reads it back, and it is never written to `.pm/` or a log. Without a
Keychain (not macOS), set `CLAUDE_CODE_OAUTH_TOKEN` in the helper's environment.

**Browser page.** `server/desk_server.py`, standard-library Python 3, serves the page on
`127.0.0.1` at a random port. The mod starts it on *Open in browser* (or reuses one another session
started) and writes nothing else; the helper writes `~/.claude/p2kit/desk-server.json`
(`{ port, pid }`). `GET /` is the page with a per-session token, `GET /desk.json` the snapshot,
`GET /doc?path=<file>` a Markdown document of a registered project rendered as an HTML page
(`server/doc_page.py`: a Markdown subset, everything escaped, no script; 403 for any other file, 404
when missing) — the Documents tab links its `.md` files there, and to the file itself without the helper;
`POST /action` returns `{ preview, hash }`, and the same request with `confirm: <hash>` applies it
only if the preview, computed again, has the same hash; `POST /session` holds a conversation with Claude (above). A request is refused (403) unless its
`Host` is `127.0.0.1:<port>` or `localhost:<port>`, its `Origin` the same, and its `X-P2kit-Token`
the page's token; only projects of the registry are touched. `/timesheet` and `/commit` (above) are
held to the same checks. After a write the helper prints `changed <pm|forge> <path>` — `pm` when only
`.pm/` files changed, `forge` when the forge was written too; a commit prints nothing — and stamps
`~/.claude/p2kit/desk-changed.json` (`{ at, project, scope, forgeAt }`, times in epoch ms, `forgeAt` the
last forge write of each project). The mod reads the projects again: a `pm` write forces no forge read,
a `forge` write forces only that project's open items and work-package state, never the flow. Every
other session does the same for a project whose `forgeAt` is newer than its last read, so none writes
the desk back with the state before the change.

The page never reloads on its own: after an action, and every 60 s, it reads `/` from the helper and
redraws in place, keeping the route, the tab, the filters and the selections (a checked item that
closed leaves the selection); the 60 s pass waits while a dialog, a drag or a typed field is active.
It reloads only when the served script differs from its own — a new version of the desk — and takes
a restarted helper's token without reloading. An open dialog holds that reload until it closes, its
conversation with Claude ended first (issue #106): several sessions on different p2kit versions all
write the desk. Forge writes use `gh api` on GitHub and the `fj` token on Forgejo. With no
`python3`, *Open in browser* opens the file: Archive, Link, + work package and note buttons become
links to a session with their skill, the contextual dialogs offer *Open in Claude* only, and the
others are not offered.

**Pane.** The Desktop pane writes the file itself (`hooks/edits.ts`, the helper's rules, checked
by both suites on `server/edit-cases.mjs`) and never the forge: Archive and Mark completed in a work theme (their dialog says
that the milestone stays open), close /
reopen on a note, each confirmed in a dialog showing the line; move / place in the Work packages tab,
which puts the work package last in the horizon chosen by the Place rule, the choice being the
confirmation.

The pane's project view (issue #122): a breadcrumb (`Projects › <name>`), the hero (stage, span, a bar of the stage's
elapsed days, the iteration), four tiles — work packages, objectives, effort, next report, red only in their value — and
the tabs Overview (the Recap below), Board, Team, Work, with Activity, Documents, Registers and Metrics in a *More*
select on Desktop (buttons elsewhere), no counts in the labels. Its Overview folds Needs attention into three rows with a
count badge, one open at a time, a clean area a dim ✓; then the work themes one per line, the notes of no work theme
folded, and the tolerances as one row of coloured dots. Board opens one lane at a time with a column filter, and
Registers shows one register at a time, picked among the non-empty ones; the empty ones share one `Empty:` line.

## Desk layout

The overview row of a project: stage, objectives, work packages, iteration and effort when set,
the timesheet hours and the time logged today when there are any, high risks, blockers, errors, `notready` and WIP badges; the next report shows only in Needs
attention, once overdue. A project's form has eight tabs, in this order:

- **Recap** — stage, objectives, tolerances, Needs attention, notes of no work theme. Needs
  attention is three boxes, closed until clicked, each head carrying its count (red when something
  is late or uncovered): *Unmanaged risks*; *Due activities* (overdue report, iteration and Daily Log
  actions, then the next 7 days, then the open retro actions); *Issues to manage* (blockers, WIP over
  the limit, and three groups closed until clicked: in progress but not ready, to triage — no
  assignee and no milestone — and untouched for 90+ days). With the helper a fourth box, *Days not
  logged*, lists the past days whose time or forge events were never logged (**Days not logged**
  above). The pane lists the same three groups, one count line per issue group, and no fourth box.
- **Board** — a swimlane per work package with a milestone (see Work themes).
- **Activity** — open milestones, pull requests and issues, with the selection bar.
- **Team** — the roles as chips on top, then one card per person.
- **Work packages** — grouped Now / Next / Later, the closed ones folded; estimate, actual and deviation
  only when some work package has them.
- **Documents** — the `.pm/` products and the `documents` folders.
- **Registers** — Risks (with response and verdict), Approvals, Problems (the PRINCE2 issue register, renamed next to the
  forge's issues), Lessons, Iterations, then the Daily log (filters by day, kind and text on the page); the empty ones
  share one line naming the skill that starts each. Its count: open risks, open problems and the open actions of the
  Lessons and the Daily Log.
- **Metrics** — the flow of the last 30 and 90 days.

## The desk snapshot

Every time the mod writes the browser board, it also writes `~/.claude/p2kit/desk.json`, the data
`/pm-digest` and `/pm-report` read, so they count stalled, waiting, in review and blockers as the
desk does:

```json
{
  "version": 1,
  "refreshedAt": "2026-11-13T12:00:00.000Z",
  "errors": [],
  "projects": [ { "path": "/Users/me/src/customer-portal", "name": "Customer portal", "...": "..." } ]
}
```

`projects` holds each project as the desk does (the `Project` type of `types/index.d.ts`: team,
milestones, forge issues and pulls, flow, registers, next report, …). The desk refreshes it every
minute while a session has p2kit loaded; the skills look a project up by `path`, the repo's
top level, and flag a snapshot older than 10 minutes. A failed write is logged and never stops the
board.

## The project registry

The desk lists the projects named in `~/.config/p2kit/projects.yaml` (written by `/pm-register`):

```yaml
projects:
  - path: /Users/me/src/customer-portal
    added: 2026-11-03
```

`.pm/` is read from the working tree of `path`. When the checkout has no `.pm/` — a branch cut
before `.pm/` was committed, a hotfix branch — the desk reads it from git instead: from
`pm_branch` when the entry sets it (`pm_branch: develop`; the local branch, else `origin/<name>`),
otherwise from the branch `origin/HEAD` points to. Read from a ref, the project is **read-only**:
the form says so and the actions that write `.pm/` fail, since they write the working tree. Commit
`.pm/` to the default branch so every checkout carries it.
