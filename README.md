# p2kit

[![Documentation Status](https://readthedocs.org/projects/p2kit/badge/?version=latest)](https://p2kit.readthedocs.io/en/latest/)

Project management for Claude Code, **aligned with PRINCE2®** — not affiliated with or endorsed
by PeopleCert or AXELOS. PRINCE2® is a registered trademark of PeopleCert. All templates here are
written from scratch.

**New here? Read the [guide](docs/index.md)** — what p2kit is for, the desk with screenshots, and a
task's journey from assignment to merge.

- **Skills, one per process.** Claude drafts the management products (Project Brief, PID, plans,
  reports) from what you tell it; the Project Board — you — decides.
- **Data in your repo.** Everything lives in `.pm/` in the project's own repository, versioned with
  git: `project.yaml`, Markdown products with frontmatter, YAML registers. Stage baselines are git
  tags `pm/stage-<n>-approved`. Schema: [docs/pm-schema.md](docs/pm-schema.md).
- **Project desk.** A side pane in the Claude Desktop Code tab with every registered project as a
  card of at most three lines — stage and progress, the secondary figures dimmed, and only what needs action
  (blockers, an overdue report, uncovered high risks, WIP over the limit) — with its work themes folded beneath ▸. A
  project with no fixed end runs a continuous stage (`stage.continuous: true`), shown as open and
  completed work packages, with no percentage and no end date. A
  project opens on a form: a breadcrumb, the stage with its elapsed days, four tiles (work packages, objectives, effort,
  next report) and the tabs Overview, Board, Team and Work, with Activity, Documents, Registers and Metrics under a
  *More* select. The Overview folds Needs attention into three rows with a count, lists the work themes one per line and
  closes on the tolerances as coloured dots; picking a theme opens it under a breadcrumb: its status and links, Mark
  completed and Open file, the phases as a timeline with the current one's outcome, the open issues and pull requests over
  a closed/total bar (the closed ones folded), and the commits with their notes folded behind a red blocker badge. The Board opens one lane at a time, its items
filtered by column, with Unplanned as an amber count; Registers shows one register at a time, risks with a coloured score
badge. The Team tab shows the roles on top, then each person with the
  open issues and pull requests that are theirs — to do, in progress, review asked, waiting for
  review, stalled — filterable by member; a red `WIP <person> n/limit` badge on the card and in
  Needs attention flags anyone over their work-in-progress limit. Under each person sit the open Daily Log
  actions they own, overdue in red; actions with no owner, or an owner outside the project's people,
  sit in a *No team member* card. Logins and limits come from the
  `team:` section of `project.yaml`. The Activity tab shows the repo's open milestones — progress,
  due day, stalled items, pulls in review, and the work package carrying each — its open pull
  requests, and its open issues grouped by milestone; an assigned open issue missing a readiness heading
  (default Why / What changes / Done when, set in `readiness:` of `project.yaml`) is marked
  `notready`, counted on the card and filterable. The Metrics tab gives the flow of the last 30 and
  90 days from the repo's closed issues and merged pull requests — lead time, time to first review
  and to merge as median and p90 — and the weekly throughput. Work packages may carry estimated
  and actual effort in hours: the desk shows each one's deviation and the current stage's, which
  feeds an `effort` tolerance. The actual comes from the timesheets once there are any: a clock on
  the browser desk records your own time on a project, an issue or a meeting, and the time you spend on a project's
  board is recorded on its own as desk presence; both are kept on your machine with the development sessions other
  tools log, until `/pm-log` or the desk's *Close the day…* writes the day to your timesheet in `.pm/timesheets/`, each
  line rounded up to a quarter of an hour (and, on Forgejo, to the issues' tracked times). A day never logged shows
  under *Days not logged* in Needs attention, where *Catch up…* proposes its forge events and its time. The Work packages tab groups them in Now, Next and Later, the closed ones folded
  (`/pm-roadmap`, or drag and drop in the browser page); in Documents, in the
  browser with the helper, a Markdown document opens rendered as a page styled like the desk; and
  Registers holds risks (with their response and Claude's verdict on it), approvals, problems (the PRINCE2 issue register),
  lessons, iterations and the Daily log, filterable by day, kind and text, whose open actions can be
  given an owner from the browser page.
  The same desk is a local browser page, where
  checked issues and pull requests are grouped into a work package.
- **Cross-repo projects.** A project whose `.pm/` lives in one repo while its work is in others lists
  them under `repos:` in `project.yaml`, each with the label marking the project's items. The desk
  then reads only those items, names each with its repo (`genropy#498`) and adds the repos up on the
  Board, Team, Activity and Metrics; a work package names its issues and pull requests one by one in
  `items:`, and the desk actions run on each item's own repo.
- **Actions on the desk.** Archive or complete a work package (on the browser page, its open milestone is closed on the
  forge too), place it on the roadmap by drag and
  drop, link it, close a note, package issues, attach an item — or all the checked ones — to a work package, create an issue,
  assign or unassign checked items, give checked Daily Log actions an owner (an action linked to an issue moves the owner onto
  its assignees), add a Daily Log entry, a problem or a risk, close the day's time or catch up on a day not logged, commit the project's `.pm/` changes (only those; push on a second confirm): each
  shows the change and writes it on Confirm, without opening a session. After a write the page redraws in place within
  seconds, keeping its tab, filters and selections (a dialog left open holds a reload for a newer desk version until it
  closes): only a write to the forge reads that project's forge again; text — reports, digests, presentations — is still
  drafted in a session with its skill. Small buttons next to what they act on (*+ log*, *+ problem*, *+ risk*, *+ iteration*,
  *+ document*, *+ report*, a lane's *+ issue*) open a dialog whose *Open in Claude* starts that session with the fields typed.
  In *+ issue*, *+ risk*, *+ problem* and *+ log*, **Preview talks with Claude** in the dialog itself: the helper holds a
  headless Claude following the skill, which drafts from what you typed (or from nothing: *+ log* opens on *update log*,
  the day's forge events and time), asks with buttons when a choice is yours, and proposes each write as a card with its
  preview — entries of one register numbered in sequence and answered in order. **Yes, write it** writes it as the desk's
  own actions do; No tells Claude why. Claude itself writes nothing.
  Each turn is a Claude call on your account, on `sonnet` by default (`P2KIT_DRAFT_MODEL=haiku`, or the helper's
  `--draft-model`, to change it). It signs in with a **Claude token**: run `claude setup-token` once, paste the token in
  *Claude token* on the desk head (or in the dialog when the conversation asks for it); it is kept in the macOS Keychain and lasts a year.
  In the browser the writes need **Python 3** (a standard-library helper the mod starts); without
  it the page writes nothing and the dialogs open Claude only. What acts directly and why: [docs/scope.md](docs/scope.md).
- **Desktop app.** The same desk also runs as a Claude artifact installed as an app (🖥 on the pane). It reads the registered
  projects and their forge from your Mac with the mod's own code, and writes `.pm/` on the desk's actions: placing, status,
  link, notes, log, problems, risks. It needs no Python helper. It does not write the forge yet, and has no clock and no
  conversations with Claude: for those use the browser desk (🌐). When the **timesheet** and **forge-desk** plugins are there, the app mounts their
  desktop apps in tabs beside the desk, read from the plugin folders on disk. All three share one menu bar item, so the
  separate Timesheet and Forge desk apps can be uninstalled.
  **One copy per user.** To get the app, a person installs the p2kit plugin, runs `/pm-app`, opens the link it gives in the
  Claude desktop app and chooses *Install as app*. Do not share your own artifact link, and do not copy the installed
  `.app` (`~/Applications/Claude Apps/p2kit desk.app`): the `.app` only points at your artifact. The app needs the artifact's
  *full access* to files and commands, and Claude allows that only on an artifact of the person's own organization. A copy
  shared with someone outside it cannot read anything. A colleague using yours would depend on your publishing, and each of
  your updates would ask them for access again. The page holds no data: each copy reads its own user's Mac.
- **Work themes.** The work packages of a stage run in parallel; one linked with `/pm-link` to an
  issue, a milestone, a branch or issues and pull requests named one by one (`items:`) shows the phases of the phased-workflow plan found on its branch,
  each with what it adds, read with local git — or, with no plan, a bar of its milestone's closed
  items — with internal notes on its commits kept in `.pm/registers/commit-notes.yaml`, and the
  forge state of its issue or milestone and pull requests (GitHub or Forgejo, read-only), flagged
  `ready to close` when they are all merged. A completed work package stays a theme until
  `/pm-archive` sets it `archived`.
- **Light by default.** The `light` tailoring profile keeps only what a small project needs;
  `full` adds the rest.

## Skills

| Skill | Does |
|---|---|
| `/pm-start-up` | turns a project mandate into a Project Brief and creates `.pm/project.yaml` |
| `/pm-initiate` | drafts the Project Initiation Documentation (light profile) and the first stage |
| `/pm-link` | links a work package to a forge issue, a milestone, a branch or issues and pull requests named one by one, also across repos (`items:`; `.pm/work-packages/`) |
| `/pm-issue` | drafts a work package's forge issue with the readiness headings, creates it after your OK and records `issue:` |
| `/pm-package` | groups issues and pull requests into a work package: a forge milestone they join, after your OK, and `WP-<nn>.md` linked to it |
| `/pm-iterate` | opens or closes a timeboxed iteration of the stage — goal, dates, work packages, result — after your OK (`.pm/registers/iterations.yaml`) |
| `/pm-retro` | runs a retrospective: lessons and actions in the Lessons Log after your OK, each action opened as a forge issue after its own OK (`.pm/registers/lessons.yaml`) |
| `/pm-risk` | keeps the Risk Register: how each risk is handled, Claude's verdict on that response (adequate or not), closure only on your confirmation; each change after your OK (`.pm/registers/risks.yaml`) |
| `/pm-log` | updates the Daily Log: the day's forge events from the desk's data, plus decisions, actions and problems from a meeting transcript or your notes, after your OK; a problem goes to a register or a forge issue after its own OK (`.pm/registers/daily-log.yaml`); the day's time from the local time log goes to your timesheet after its own OK (`.pm/timesheets/<login>/<yyyy-mm>.yaml`, and the issues' tracked times on Forgejo), and so does time the clock missed, recorded by hand |
| `/pm-roadmap` | proposes the Now / Next / Later order of the open work packages, writes `horizon` and `rank` after your OK and generates `.pm/roadmap.md` and `.pm/roadmap-external.md` |
| `/pm-present` | writes the presentation of a work package for its users and the Board — what is new, what improves, how it works — and saves it after your OK (`.pm/presentations/`) |
| `/pm-archive` | sets a completed work package `archived` after your OK, so it leaves the desk's work themes |
| `/pm-note` | adds or closes an internal note on a commit of a work package's branch (`.pm/registers/commit-notes.yaml`) |
| `/pm-digest` | writes the weekly digest for the alignment meeting from the desk's data (`.pm/digests/`, clipboard on request) |
| `/pm-review` | reviews the brief's objectives against their done-when — evidence, proposed verdict, checks by hand — saves the review after your OK (`.pm/reviews/`), then records the Board's decision you state in the review, `approvals` and the brief's checklist |
| `/pm-report` | drafts the Highlight Report for the Board and, after your OK, saves it and moves the next report date |
| `/pm-problem` | adds a problem to the Problems register; on request writes its report for the Board — impact, options, recommendation — saves it after your OK (`.pm/reports/`) and records the Board's decision once you state it |
| `/pm-document` | drafts a report no other skill writes (exception, checkpoint, end stage, end project, lessons) or a free project document in a `documents:` folder, saved after your OK |
| `/pm-register` | adds the current repo to the project desk (`~/.config/p2kit/projects.yaml`) |
| `/pm-app` | publishes or updates your own copy of the desk desktop app and records its link (`~/.claude/p2kit/app.json`), so 🖥 opens it |

`/pm-desk` opens the pane.

## Install (development)

The repository root is the plugin. Load it in every session by naming it in the `env` block of
`~/.claude/settings.json`: `"CLAUDE_CODE_PLUGIN_DIRS": "<path to this repo>"` (several paths are
separated by `:`), or for one session `claude --plugin-dir <path>`.

```bash
claude plugin validate .
```

```bash
claude plugin test .
```

```bash
python3 -m unittest discover -s server
```

After a change under `hooks/` that the desk uses, rebuild the desktop app's page (`artifact/index.html`) and republish it with `/pm-app`:

```bash
sh artifact/build.sh
```

## License

MIT
