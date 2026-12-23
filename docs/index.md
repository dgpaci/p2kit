# p2kit — a guide for the project manager

p2kit helps one project manager run one or more software projects from Claude Code. Two things
do the work:

- **Skills** that draft the management documents — brief, plan, reports, digests, retrospectives —
  from what you tell Claude and from the state of the forge. Claude prepares; you, as the Project
  Board's voice, decide. Nothing is approved until you say so in chat.
- **The project desk**, a pane in Claude Desktop that shows every project at a glance — stage,
  objectives, work packages, who is doing what, what is stuck — and a fuller page in the browser that
  also carries the day's actions. The screenshots below are of the browser page.

All the data lives in `.pm/` inside the project's own repository, versioned with the code. There is
no server and no database.

The screenshots below come from a demo project, *Webshop renewal*, on the fictional repo
`acme/webshop`: PM Giulia (`gneri`), developers Marco (`mbianchi`) and Luca (`lverdi`).

## What it helps with

| You need to… | p2kit gives you |
|---|---|
| turn an idea into a project | `/pm-start-up` (Project Brief with measurable objectives), `/pm-initiate` (PID and first stage plan), `/pm-register` to put it on the desk |
| split the work | work packages (`.pm/work-packages/WP-nn.md`), each tied to a forge milestone or issue — `/pm-package`, `/pm-issue`, `/pm-link` |
| decide what comes first | `/pm-roadmap`: Now / Next / Later, plus a version for outsiders with no internal ids |
| work in timeboxes | `/pm-iterate`: open and close an iteration of the stage — goal, dates, work packages, what was delivered |
| follow a work package's branch | `/pm-note`: internal notes (follow-up, blocker) on its commits; `/pm-archive` once it is completed |
| know where things stand | the desk, refreshed from git and the forge (GitHub or Forgejo) |
| see who is overloaded or stuck | the Team tab: each person's items, WIP limit, stalled reviews |
| report | `/pm-digest` (weekly, for the alignment meeting), `/pm-report` (Highlight Report for the Board), `/pm-document` (exception, end stage, end project and other reports, specs, manuals) |
| check the objectives | `/pm-review`: per objective of the brief the evidence, a proposed verdict and the checks by hand, in a review the Board decides on; its decision ticks the brief |
| handle problems | `/pm-problem`: add a problem to the register and, on request, its report for the Board — impact, options, recommendation — and its decision |
| keep a diary | `/pm-log`: forge events, meeting decisions and actions |
| account for time | the desk clock for your own time, *Close the day…* or `/pm-log` to write the day to your timesheet (`/pm-log` also records time the clock missed); the work packages' actual follows |
| follow work spread over several repos | `repos:` in `project.yaml`: the desk reads the project's labelled items in each repo and names them with it (`genropy#498`); a work package lists them in `items:` |
| handle risks | `/pm-risk`: how each risk is handled, an adequate / not adequate verdict, closure on your confirmation |
| learn | `/pm-retro`: what to keep, what to change, actions opened as issues |

## The desk

The desk opens from the pane in three places: the pane itself, the browser page (🌐) and the desktop app (🖥).
The desktop app is a Claude artifact you install once: publish your copy with `/pm-app`, open its link in the Claude
desktop app and choose *Install as app*. It shows the same desk and writes `.pm/` on the desk's actions. For forge writes,
the clock and conversations with Claude, use the browser page. If you also use the timesheet and forge-desk plugins, their
apps open in tabs of the same window (*Desk*, *Timesheet*, *Forge desk*), and a single menu bar item gathers all three.

Every user publishes **their own copy** of the desktop app. To give it to someone, have them install the p2kit plugin and
run `/pm-app`. Do not send your artifact link or the installed `.app`: the `.app` only points at your artifact. The app reads
files and runs commands, and Claude grants that access only on an artifact of the user's own organization. The page holds
no project data: each copy reads its own user's Mac.

**Overview** — one row per project, its work themes (the work packages being delivered) below.
The dot is the worst tolerance light; badges flag what needs you: an issue not ready, a person over
their WIP limit, an open blocker.

![Overview](images/overview.png)

**Recap** — the project's form opens here: stage, objectives and the work packages serving each,
tolerances, and *Needs attention*.

![Recap](images/recap.png)

**Board** — one swimlane per work package: To do, In progress, In review, Done. *Unplanned* holds
the open items that belong to no work package. Drag an item onto a lane to put it in that work
package, or create a new issue in it with its *+ issue* (the *Unplanned* lane's for an issue in no work package);
assigning is on the Team and Activity tabs.
(The demo page here is read-only, so those buttons are not shown.)

![Board](images/board.png)

**Team** — each person with their open items and whose move it is. Luca is over his WIP limit of 2;
Giulia has a review waiting for her. Check items here or on Activity — the selection is shared —
and assign or unassign them with the one *Assign to…* control on top, or drop an item on a person.
Under each person sit the open Daily Log actions they own, overdue in red; an action with no owner,
or with someone outside the project's people, sits in the *No team member* card.

![Team](images/team.png)

**Work theme** — click a work package to see its phases, its issue and pull requests, and the
internal notes on its commits (here an open blocker).

![Work theme](images/work-theme.png)

**Work packages** grouped by roadmap horizon, with status, estimate, actual and deviation; the id
opens the work package's page, and the last column holds its action — *Link…* while nothing is
linked, *Mark completed*, *Archive* once completed — drag one into
another horizon, or above or below another, to place it, or onto *Take off the roadmap*, in the bar that
appears while dragging (an empty horizon shows as a drop zone). One with no horizon yet is last in
*Later*, marked *to be placed*; the closed ones are folded under *Closed*; **Metrics** gives
lead time, review and merge time and the weekly throughput.

![Work packages](images/work-packages.png)

![Metrics](images/metrics.png)

The other tabs: **Activity** (milestones, open issues and pull requests, with a selection bar to
package or assign many at once), **Documents** (the `.pm/` products; a Markdown document opens as a
readable HTML page when the desk helper serves the page), **Registers** (risks with their response
and Claude's verdict on it, approvals, problems, lessons, iterations, then the Daily Log, each kind
of entry in its own colour, newest first, filterable by day, kind and text, its open actions checked and given
an owner with *Assign to…*, which offers every person of `roles` and `team.people` (an action linked
to an issue moves the owner onto that issue's assignees); a high risk stays under *Unmanaged
risks* in *Needs attention* until its response is adequate, then is only counted until you confirm the closure).

**The project head** (browser page with the helper) carries the day's routine: *⏱ Start clock* records
your own time on the project, an issue or a meeting, while the time you spend reading and using a project's
board is recorded on its own as desk presence (never with the tab in the background, never over the clock,
and not under 5 minutes a day); *Close the day…* shows the day's lines and
writes them to your timesheet (on Forgejo, *Send to Forgejo* adds them to the issues' tracked times);
*Commit .pm/…* shows the branch, the files and the diff and commits `.pm/` alone, with *Push* as a
second confirm. A day you forgot to log shows up in *Needs attention* under *Days not logged* (the
last two weeks): *Catch up…* proposes its forge events and its time, each written on its own *Yes*. After any write the page redraws in place, keeping its tab, filters and selections.

**Talking with Claude in a dialog.** *Preview* in *+ issue*, *+ risk*, *+ problem* and *+ log* opens a
conversation in the dialog itself: a headless Claude following the skill drafts from what you typed —
*+ log* opens on *update log*, the day's forge events and time — asks with buttons when the choice is
yours, and proposes each write as a card with its preview. *Yes, write it* writes it; *No* tells Claude
why. Entries of one register are numbered in sequence and answered in order. It signs in with a Claude
token (`claude setup-token`, pasted once in *Claude token* on the desk head) and each turn runs on your
Claude account.

## A task from assignment to merge

p2kit is the PM's view of the project; [forge-desk](https://github.com/dgpaci/forge-desk) is each
person's view of their own issues and pull requests ([its guide](https://github.com/dgpaci/forge-desk/blob/main/docs/guide.md)). They read the same forge, so a task moves on
both at the same time. Take issue #12 of WP-02, *Three-step checkout*.

1. **Giulia assigns it.** From the desk she creates the issue in the work package's milestone and
   assigns it to Marco (or drafts it with `/pm-issue`). The issue carries the readiness headings —
   *Why*, *What changes*, *Done when* — otherwise, once assigned, it is flagged `notready`.
   *p2kit:* To do on WP-02's lane. *Marco's forge-desk:* `todo`.
2. **Marco starts.** He presses *Solve* on his forge-desk, which opens a Claude session in his
   checkout. His first commit referencing #12 moves it on.
   *p2kit:* In progress. *forge-desk:* `inprogress`.
3. **With the phased workflow.** If Marco works with the `wf` plugin, the branch carries a plan
   (`.phased/active/<slug>/plan.md`) split into phases. The desk reads it from the branch and the
   work package shows `2/4 · Phase 3: …` with what each phase adds — so Giulia follows progress
   phase by phase, not only at the end. The desk reads local git and never fetches: Giulia's
   checkout needs a `git fetch` to see new phases.
4. **Review.** Marco opens the pull request with `Closes #12` and asks Giulia to review.
   *p2kit:* In review; Team shows `review asked` on Giulia. *Giulia's forge-desk:* `review`, with a
   *Review* button that opens a session to read the change; nothing is posted without her OK.
   *Marco's forge-desk:* `waiting` — and `stalled` after 7 days without news.
5. **Merge.** Once approved and green, the PR is `ready` on Marco's forge-desk; *Merge* merges it
   and the forge closes #12. *p2kit:* the milestone's Done count goes up.
6. **Closing the work package.** When every pull request of the work package is merged and none is
   open, the desk marks it `ready to close`. Declaring it `completed` is a Board decision: Giulia
   does it from the desk (or tells Claude), then *Archive* takes it off the work themes. On the
   browser page both also close the work package's milestone on the forge, if it is still open.
   `/pm-present` can turn it into release notes for the users.

## What Claude does not do

- It never records a Board decision on its own: approvals, a completed work package, a met
  objective are written only after you state them.
- Every change from the desk shows a preview first and writes on *Confirm* — or, for what Claude
  proposes in a dialog, on *Yes, write it*: Claude itself writes nothing. Forge writes go through
  `gh` or `fj`, already authenticated on your machine.
- It does not commit `.pm/`: you commit it with the code, or from the desk's *Commit .pm/…*, when
  you decide.

Installation and the list of skills: [README](https://github.com/dgpaci/p2kit#readme). The `.pm/` format:
[pm-schema.md](pm-schema.md). Scope and desk actions: [scope.md](scope.md).
