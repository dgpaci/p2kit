# Context: wf/macro-4-planning-signals
Parent: main | Issue: #11, #6, #5
Mode: manual
Theme: Planning signals
Must not break: `toMilestone` keeps its shape `{ title, open, closed, due }`; `getForgeJson` takes any repo path, GET only; `detectForge` unchanged (Macros 5, 7)
Must not break: WP frontmatter `issue:` keeps its meaning (forge issue number of the work package) and stays backward compatible — /pm-issue records it, never invents another key (Macro 7)
Must not break: the milestone progress list is `Project.milestones: { title, open, closed, due, stalled, inReview }[]`, filled by `loadProjects` (Macros 5 #14, 7 #12) — owned by this macro, contract tests in tests/phase-1
Must not break: in transit from Macro 3 — the per-person status `TeamMember { person, items: { number, title, status }[], wip }` filled by `loadProjects` (Macro 5)
Must not break: in transit from Macro 1 — commit-notes schema stable, `WpDelivery.forge` filled by `loadProjects` (Macro 5); `parsePhases` / `getPhaseSummary` pure and exported (Macro 6)
Must not break: project-form tabs stay one declarative list (id, label, count, render) in pane and browser page — Macro 5 adds a Metrics tab
Must not break: the desk never writes to a forge; `/pm-issue` writes only after the user's OK, from the skill, outside `hooks/forge.ts`

## Objective
Planning signals from the project's own forge. The desk reads the repo's open issues, pull requests and milestones once per project and shows each open milestone's progress (closed/total, due, stalled, in review) with its open issues; it flags open issues missing the readiness headings (`notready`, default Why / What changes / Done when, configurable in `project.yaml`). A new skill `/pm-issue` drafts a work package's issue with those headings and creates it on the forge only after the user's OK, recording the number in the work package; `/pm-register` offers the matching issue template.

## Work Plan
- [x] **Phase 1**: milestone progress — one shared repo read, Milestones tab in pane and browser page
  - Pattern reference: `hooks/team.ts:toTeamItems` (pure function over REST lists, STALLED_MS) + `hooks/project.ts:addTeamState` / `readOpenList` / `teamCache` (the shared read and its 5-minute cache) + the Team tab in `hooks/board.ts:team` and `hooks/register.tsx` (tab `team`) for the new tab
  - Files: hooks/milestones.ts (new), hooks/forge.ts (export `RestMilestone` only), hooks/team.ts (`RestIssue`/`RestPull` gain `milestone`, `body`; export `STALLED_MS`), hooks/project.ts, hooks/board.ts, hooks/register.tsx, types/index.d.ts, tests/team-desk.test.tsx (mocks only), tests/milestones.test.ts, tests/milestones-forge.test.ts, tests/milestones-desk.test.tsx, tests/team-forge.test.ts, tests/forge-pane.test.tsx (all five copied from the plan), docs/pm-schema.md, README.md
  - Decisions:
    - GitHub through REST like Forgejo (`gh api repos/<repo>/milestones?state=open&per_page=100`; Forgejo `repos/<repo>/milestones?state=open&limit=50`), one page each — no GraphQL, a deviation from #5's acceptance recorded in Notes.
    - The repo read is no longer gated by team logins: every project whose `origin` is a forge gets one shared read of open issues, open pulls (paged as today) and open milestones, cached 5 minutes per project (forced by Refresh and `/pm-desk`). The team takes its items from it as before. A project whose origin is not a forge reads nothing.
    - Two earlier contracts forbade the ungated read and are revised by the plan's author (2026-11-13, after the first run's plan-defect claim): tests/team-forge.test.ts (Macro 3) line "A project where nobody has a login reads nothing for the team and does not ask git for its origin." → "A project where nobody has a login gets no team items; its repo is still read, for milestones and readiness (Macro 4)."; tests/forge-pane.test.tsx (Macro 1) line "a project with no linked work package and no team login makes no forge request and does not even ask git for its origin." → "a project with no linked work package makes no work-package forge request; its repo is still read, for team, milestones and readiness (Macro 4)." Both revised files are in the plan's tests/phase-1 and are copied unchanged; every other `wf:contract:` line stays verbatim.
    - Error prefixes: issues and pulls keep `team: <forge> issues|pulls: <reason>` (Macro 3 contract); milestones fail as `milestones: <forge> milestones: <reason>`.
    - New types: `MilestoneProgress = Milestone & { stalled: number; inReview: number }`; `ForgeIssue = { number, title, url, updatedAt (ISO day), milestone ('' when none) }`. `Project` gains `milestones: MilestoneProgress[]` and `forgeIssues: ForgeIssue[]`, both `[]` from `buildProject`. The `projects` atom shape goes `projects-4` → `projects-5`.
    - `toMilestoneProgress(milestones, issues, pulls, now)`: one entry per open milestone, `open`/`closed`/`due` as `toMilestone` reads them; `stalled` = open issues and open pulls of that milestone untouched for more than STALLED_MS (7 days); `inReview` = its open non-draft pulls with at least one requested reviewer. Ordered by due day ascending, no due last, then title. `toForgeIssues(issues)`: open issues only (entries with `pull_request` are dropped), most recently updated first.
    - Tab `milestones`, label "Milestones", count = number of open milestones, right after `team` in both TABS lists. Body per milestone: title, a closed/total bar, `due <day>` and an `overdue` mark when the due day is before today with open > 0, `stalled N`, `in review N`, then its open issues (`#<n> <title>`); then a "No milestone" group with the open issues carrying none; nothing at all → "No open milestone." Pane line for the head: `<title> · <closed>/<total> · due <day> · stalled <n> · in review <n>` (`due` part omitted when none), issues as `  #<n> <title>`.
  - Details: write `hooks/milestones.ts` with the two pure functions; extend the REST types; replace the team-only read in `hooks/project.ts` with one shared repo read (rename `addTeamState`/`teamCache` freely, keep `loadProjects` signature) that fills `team`, `milestones` and `forgeIssues`; add the tab to `hooks/board.ts` and `hooks/register.tsx`; adapt the two Macro 3 tests per the Decisions; document the read and the tab in docs/pm-schema.md and the README desk paragraph.
  - Done: the plan's tests for this phase (`.phased/active/macro-4-planning-signals/tests/phase-1/*`), copied unchanged into `tests/`, pass; `claude plugin test .` passes; `claude plugin validate .` passes; `git diff main...HEAD -- tests/ | grep '^-.*wf:contract:'` shows only the two revised gating lines (team-forge, forge-pane); `git diff --stat main...HEAD -- hooks/stage.ts hooks/notes.ts hooks/yaml.ts` is empty; `grep -n "export function toMilestone(list: RestMilestone\[\], title: string): Milestone | undefined" hooks/forge.ts` matches
  - Verify: deferred: needs Phase 2 — open the browser page and the pane on a real project with milestones (p2kit or an anaci repo): the Milestones tab reads well, bars and counts match the forge
  > Done: shared repo read (issues, pulls, milestones; 5-min cache) in `addRepoState`, `hooks/milestones.ts` (`toMilestoneProgress`, `toForgeIssues`), Milestones tab in board and pane; code from 50ec482 unchanged, verified against the revised contracts: `claude plugin test .` 42/42, `claude plugin validate .` passes (README install-line warning only), contract diff shows only the two revised gating lines, stage/notes/yaml untouched, `toMilestone` signature matches.
  > Files: hooks/milestones.ts, hooks/forge.ts, hooks/team.ts, hooks/project.ts, hooks/board.ts, hooks/register.tsx, types/index.d.ts, tests/team-desk.test.tsx, tests/milestones.test.ts, tests/milestones-forge.test.ts, tests/milestones-desk.test.tsx, tests/team-forge.test.ts, tests/forge-pane.test.tsx, docs/pm-schema.md, README.md
  > Review: plan-defect claim upheld by the foreman (plan-defect: stop, 2026-11-13). Both contracts revised by the plan's author as the claim proposed and added to tests/phase-1; Decisions, Files and Done amended; phase reset to [ ]. With the code of 50ec482 and the revised tests, `claude plugin test .` is 42/42 — the rerun verifies, commits and closes.
  > Verify: deferred (after Phase 2) — Milestones tab on a real project with milestones: bars and counts match the forge; see verify.md

- [x] **Phase 2**: definition of ready — `notready` badge and filter
  - Pattern reference: `hooks/team.ts:readTeam` (a `project.yaml` section read with errors) + `hooks/board.ts` WIP badges (`wipBadges`, `attention`) and the member filter (`picked`) + `hooks/register.tsx` `members` atom and `togglePerson` for the pane filter
  - Files: hooks/readiness.ts (new), hooks/project.ts, hooks/board.ts, hooks/register.tsx, types/index.d.ts, tests/readiness.test.ts, tests/readiness-desk.test.tsx (copied from the plan), tests/team-desk.test.tsx (fixtures only), docs/pm-schema.md, README.md
  - Decisions:
    - `project.yaml`: `readiness:` with `headings: [Why, What changes, Done when]` (flow list, within the YAML subset). Absent → `DEFAULT_HEADINGS` = `['Why', 'What changes', 'Done when']`. A `readiness` that is not a map, or `headings` that is not a non-empty list of scalars, is the project error `readiness.headings: expected a list of headings` and the default applies.
    - `getMissingHeadings(body, headings)`: the configured headings, in their order, that no ATX heading line of the body carries — a line `#`…`######` + space + text, the text trimmed, trailing `#`s and a trailing `:` removed, compared case-insensitively. Empty or null body → all missing. Only open issues are checked, never pull requests. Nothing is ever written to the forge.
    - `ForgeIssue` gains `missing: string[]`; `Project` gains `readiness: string[]` (the headings in force) and `notReady: number` (open issues with something missing). `projects` atom → `projects-6`.
    - Browser page: pill `notready` (class `notready`, title `missing: <h1>, <h2>`) on each such issue in the Milestones tab and on Team tab issue items whose number is in `forgeIssues` with something missing; a "Not ready only" toggle at the top of the Milestones tab (page-local, like the member filter); card head pill `notready <N>` when N > 0; recap "Needs attention" line `<N> issues not ready`.
    - tests/team-desk.test.tsx: its fixture issues have no body, so they would turn `notready` and their Team lines (`#1 Issue 1 · to do$`) would gain the suffix. Give those fixture issues a body with the three default headings; no `wf:contract:` line and no assertion changes. tests/team-forge.test.ts is a Phase 1 contract copy and stays byte-identical (it asserts no line text, so it needs no change).
    - Pane: suffix ` · notready` at the end of the same issue lines (Team: `  #<n> <title> · <status> · notready`); a `filter:notready` button ("Not ready only", primary when on) toggling a new atom `notReadyOnly` (boolean, shape `not-ready-only-1`), reset like `members` when another project opens or the pane goes back; overview and recap Text `notready <N>` (yellow) when N > 0.
  - Details: write `hooks/readiness.ts` (`DEFAULT_HEADINGS`, `readReadiness(value, errors)`, `getMissingHeadings`); read `readiness` in `buildProject`; fill `missing` and `notReady` where Phase 1 fills `forgeIssues`; add pills, filter and counts to both surfaces; document `readiness:` in docs/pm-schema.md (project.yaml section) and the README.
  - Done: the plan's tests for this phase (`tests/phase-2/*`), copied unchanged into `tests/`, pass; Phase 1's copied tests still pass; `claude plugin test .` passes; `claude plugin validate .` passes; `grep -n "readiness" docs/pm-schema.md` matches
  - Verify: now — on a real project, the `notready` badges sit on the issues you would call not ready, and the filter reads naturally in pane and browser page
  > Done: `hooks/readiness.ts` (`DEFAULT_HEADINGS`, `readReadiness`, `getMissingHeadings`); `buildProject` reads `readiness` (+ `notReady` 0), `toForgeIssues(issues, headings)` fills `missing`, `addRepoState` sets `notReady`; pane: `notready N` on overview and recap, ` · notready` on Milestones/Team issue lines, `filter:notready` toggle over atom `notReadyOnly` (reset with `members`), `projects-6`; browser page: `notready` pills with `missing:` title, "Not ready only" toggle, card-head count and recap line. `claude plugin test .` 48/48 (phase-1 and phase-2 copies byte-identical), `claude plugin validate .` passes (README install-line warning only), `grep readiness docs/pm-schema.md` matches. Lint: no linter configured in the repo (no package.json, eslint or tsconfig) — the lint-level signal is `claude plugin validate .` plus `node --check` on the board's inline script, `validate` green at baseline and after the change, `node --check` green after the change.
  > Files: hooks/readiness.ts, hooks/milestones.ts, hooks/project.ts, hooks/board.ts, hooks/register.tsx, types/index.d.ts, tests/readiness.test.ts, tests/readiness-desk.test.tsx, tests/team-desk.test.tsx, docs/pm-schema.md, README.md
  > Verify: now — on a real project, the `notready` badges sit on the issues you would call not ready, and the filter reads naturally in pane and browser page

- [x] **Phase 3**: `/pm-issue` skill and the issue template in `/pm-register`
  - Pattern reference: `skills/pm-link/SKILL.md` (frontmatter, numbered steps, forge detection from `git remote get-url origin`, YAML-subset quoting of WP keys, "nothing is committed" close) + `skills/pm-register/SKILL.md`
  - Files: skills/pm-issue/SKILL.md (new), skills/pm-register/SKILL.md, README.md (Skills list), docs/pm-schema.md (Work packages: who writes `issue`)
  - Decisions:
    - Argument: a work package id (`WP-03`, `3`); none → list the work packages of the current stage without an `issue` and ask. A work package that already has `issue` → say so and stop.
    - Draft: title = the WP title; body = one `## <heading>` section per `readiness.headings` of `project.yaml` (default Why / What changes / Done when), filled from the WP body and the conversation, `Done when` as a `- [ ]` checklist, then a last line `Work package: <WP-id> — <project code>`. Same headings, same matching rule as the desk's readiness check, so a /pm-issue issue is never `notready`.
    - Show the draft and ask for an explicit OK; nothing is created without it. Creation: `github.com` origin → `gh issue create --title <t> --body-file <tmp>`; other host → `fj issue create --body-file <tmp> <title>` (if the repo disables blank issues, `--template` with the template /pm-register installs). Read the number from the command output; then write `issue: <n>` in the WP frontmatter (one `key: value` line, no other key changed), and suggest `/pm-link <n>` for the branch. Nothing is committed.
    - `/pm-register`, after registering: if the repo has no `work-item` template, offer it — `.github/ISSUE_TEMPLATE/work-item.md` on GitHub, `.forgejo/issue_template/work-item.md` on Forgejo — frontmatter `name: Work item`, `about: Why / What changes / Done when`, body the readiness headings; written only on the user's yes, never committed.
  - Details: write the skill after the pm-link pattern; extend pm-register with a final optional step; list `/pm-issue` in the README; in docs/pm-schema.md say `issue` is written by `/pm-link` or `/pm-issue`.
  - Done: `claude plugin validate .` passes; `claude plugin test .` passes; `grep -n "^name: pm-issue$" skills/pm-issue/SKILL.md` matches; `grep -n "gh issue create" skills/pm-issue/SKILL.md` and `grep -n "fj issue create" skills/pm-issue/SKILL.md` match; `grep -n "work-item.md" skills/pm-register/SKILL.md` matches; `grep -n "pm-issue" README.md docs/pm-schema.md` matches both files; `git diff --stat main...HEAD -- hooks/forge.ts` shows only Phase 1's export
  - Verify: now — in a scratch repo (or on p2kit with a throwaway WP): `/pm-issue WP-xx` shows the draft, creates nothing until you say OK, then creates the issue and writes `issue:` in the WP; the desk shows it without `notready`
  > Done: `skills/pm-issue/SKILL.md` (draft on the readiness headings, explicit OK, `gh issue create` / `fj issue create --body-file`, writes `issue:` only, no commit); `/pm-register` step 6 offers the `work-item.md` template on the user's yes; README skills table and pm-schema `issue` comment name `/pm-issue`. `claude plugin validate .` passes (README install-line warning only), `claude plugin test .` 48/48, all Done greps match, `hooks/forge.ts` diff is Phase 1's export only. No linter configured beyond validate.
  > Files: skills/pm-issue/SKILL.md, skills/pm-register/SKILL.md, README.md, docs/pm-schema.md, .phased/active/macro-4-planning-signals/plan.md, .phased/active/macro-4-planning-signals/verify.md
  > Verify: now — in a scratch repo: `/pm-issue WP-xx` shows the draft, creates nothing until OK, then creates the issue and writes `issue:`; the desk shows it without `notready`; see verify.md


- [x] **Phase 4**: continuous delivery stage — a stage with no end, measured by counts
  - Run: opus / medium
  - Pattern: `hooks/project.ts:buildProject` (the `stage` doc read, `progress`) + `hooks/team.ts:readTeam` (a project.yaml flag read with its error) + the recap's Stage card in `hooks/board.ts:recap` and `hooks/register.tsx` (Recap box)
  - Files: hooks/project.ts, types/index.d.ts, hooks/board.ts, hooks/register.tsx, skills/pm-start-up/SKILL.md, skills/pm-initiate/SKILL.md (only where they write `stage:`), docs/pm-schema.md, README.md, tests (new: tests/continuous-stage.test.ts and a pane assertion)
  - Decisions:
    - `project.yaml`: `stage: { current: 1, name: Delivery, start: <day>, continuous: true }`, `planned_end` empty or absent. `Project.stage` gains `isContinuous: boolean` (false when the key is absent; a non-boolean value is the error `stage.continuous: expected true or false`).
    - A continuous stage has no end and no percentage: the overview and the recap replace the WP progress bar with `<open> open · <completed> completed` (work packages of the stage, cancelled ones excluded) and show no planned end and no `→ —`. Tolerances of time still show as set; nothing else changes.
    - Counts are over all time: work packages carry no completion date, so "completed in the last 30 days" waits for Macro 5's flow metrics (said to the user, 2026-11-13).
    - `/pm-start-up` and `/pm-initiate` offer the continuous stage when the user says the project has no fixed end ("ongoing", "continuous delivery"); they never infer it.
  - Details: read the flag, carry it in the type, branch the two progress renders on it in both surfaces, document it in docs/pm-schema.md (project.yaml section) and the README.
  - Done: `claude plugin test .` passes, with a new test showing a continuous project's `open · completed` line in the pane overview and recap and no planned end, and `isContinuous` false by default; `claude plugin validate .` passes; `grep -n "continuous" docs/pm-schema.md` matches
  - Verify: now — anaci's project.yaml set to a continuous Delivery stage: the card and the recap read as an ongoing project, without a percentage or an end date
  > Done: `stage.continuous` read by `buildProject` (`Project.stage.isContinuous`, false by default, error `stage.continuous: expected true or false`); pane and browser page show `<open> open · <completed> completed` instead of the bar (overview, recap, and — gate decision — the pane's Work packages tab) and `since <start> · continuous` instead of `<start> → <end>`; `projects-7`; /pm-start-up and /pm-initiate offer it on the user's word only; documented in docs/pm-schema.md and README. `claude plugin test .` 51/51 (new tests/continuous-stage.test.ts), `claude plugin validate .` passes (README install-line warning only), board inline script `node --check` OK, contract block unchanged since 6a94c27.
  > Files: hooks/project.ts, types/index.d.ts, hooks/board.ts, hooks/register.tsx, skills/pm-start-up/SKILL.md, skills/pm-initiate/SKILL.md, docs/pm-schema.md, README.md, tests/continuous-stage.test.ts, .phased/active/macro-4-planning-signals/notes.md, .phased/active/macro-4-planning-signals/plan.md
  > Verify: now — passed (user, 2026-11-13): anaci set to a continuous Delivery stage (WP-01/WP-02 moved to stage 1) reads `since 2026-11-12 · continuous` and `2 open · 0 completed` on the card and in the recap, no percentage, no end date

- [x] **Phase 5**: Activity tab and `/pm-package` — issues and pull requests grouped into a work package  `ui`
  - Run: opus / high
  - Pattern: `hooks/board.ts:team` and `milestones` (blocks, pills, page-local toggles) + `hooks/actions.ts:getSessionLink` (the `claude://code/new?q=…&folder=…` deep link) + `skills/pm-issue/SKILL.md` and `skills/pm-link/SKILL.md` (draft → explicit OK → forge write → frontmatter key, no commit)
  - Files: hooks/board.ts, hooks/register.tsx, hooks/project.ts, hooks/milestones.ts, hooks/actions.ts, types/index.d.ts, skills/pm-package/SKILL.md (new), tests/milestones-desk.test.tsx and tests/readiness-desk.test.tsx (tab references only), new tests for the Activity tab, docs/pm-schema.md, README.md
  - Decisions:
    - The Milestones tab becomes **Activity** (id `activity`, right after Team, count = open issues + open pull requests), in three blocks: **Issues**, **Pull requests**, **Milestones** — open items only, from the repo read already cached (no new GET).
    - `Project` gains `forgePulls: { number, title, url, updatedAt, milestone, draft, inReview }[]` (open pulls, most recently updated first); `milestones`, `forgeIssues`, `notReady` keep their shape (Macros 5, 7).
    - Milestone ↔ work package is automatic: a milestone is linked to the work package whose frontmatter `milestone:` equals its title. The Milestones block shows, per milestone, its progress (as today), the linked WP id and title as a link to its work theme, or `no work package` with a **Create work package** action.
    - Browser page: a checkbox per issue and pull request (page-local selection); with at least one checked, a **Create package** button opens `claude://code/new` in the project's folder with the prompt `/p2kit:pm-package` + the selected references (`#12 #15 PR #18`); **Create work package** on a milestone opens it with `/p2kit:pm-package --milestone '<title>'`. The page never writes: it only opens a session.
    - Pane: no checkboxes (no such primitive); it shows the three blocks, the WP of each milestone, `no work package`, and the `notready` marks; package creation is from the page or by typing `/pm-package`.
    - `/pm-package <refs>` (or `--milestone '<title>'`): asks the package title (default: the milestone's, or the first issue's), drafts the plan — milestone to create or reuse, issues and pulls to assign, WP `WP-<nn>` with `status: draft`, `stage` = current, `milestone: <title>` — shows it, and only on the user's explicit OK writes: GitHub `gh api -X POST repos/<repo>/milestones -f title=…` then `gh issue edit <n> --milestone '<title>'` / `gh pr edit`; Forgejo `POST /api/v1/repos/<repo>/milestones` then `PATCH /api/v1/repos/<repo>/issues/<n>` with `{"milestone": <id>}` (pulls are issues there), the `fj` token read inline as docs/github-workflow does, never printed. An item already in another milestone is listed and moved only if the user confirms. Then it writes the WP file; nothing is committed.
    - Contract revision, authorized here by the plan's author (2026-11-13): the Phase 1 and 2 desk tests that name the Milestones tab (`tab:milestones`, `['milestones', 'Milestones', …]`) are revised to the Activity tab in this phase, their other assertions unchanged; their plan copies in tests/phase-1 and tests/phase-2 are updated in the same commit.
    - Layout (which block first, how a selection looks, where the button sits) is mockup-negotiable: settled at this phase's gate.
  - Details: mockup first (HTML of the Activity tab on anaci's real data: 45 issues, 1 PR, 3 milestones, WP-02 linked to "Nuovo cruscotto convegno"), approved by the user; then data, page, pane, the skill, docs.
  - Done: `claude plugin test .` passes, with tests for the milestone ↔ WP link (linked, `no work package`), `forgePulls`, the Activity tab in the pane, and the page's package link carrying `/p2kit:pm-package` and the selected references; `claude plugin validate .` passes; `grep -n "^name: pm-package$" skills/pm-package/SKILL.md` matches
  - Verify: now — on anaci in the browser page: check two issues, press Create package, a Claude session opens on anaci with the right prompt; in it the plan is shown and nothing is written before your OK
  - Verify: now — the Activity tab reads well next to the approved mockup: three blocks, Centro Studi and Export contabilità marked `no work package`, Nuovo cruscotto convegno showing WP-02
  > Done: Activity tab (id `activity`, after Team, count issues + pulls) in three blocks, gate order Milestones → Pull requests → Issues, issues grouped by milestone, "Not ready only" filtering the Issues block only; `Project.forgePulls` from the cached repo read (no new GET); milestone ↔ WP link by `milestone:` (cancelled excluded, lowest id first); page selection bar with Create package and Create work package links; pane blocks with the WP button opening its theme; `skills/pm-package/SKILL.md` (draft → explicit OK → GitHub/Forgejo writes → WP file, no commit); docs and README. The links carry the plain-text prompt `[p2kit] Use the p2kit:pm-package skill with: <refs>` instead of `/p2kit:pm-package <refs>` (user's decision, notes.md → Phase 5: Claude Desktop turns a linked prompt's leading `/` into `／`). `claude plugin test .` 56/56, `claude plugin validate .` passes (README install-line warning only), `grep -n "^name: pm-package$"` matches, board script `node --check` OK, contract block unchanged since 6a94c27, phase 1–2 contract copies identical to the in-tree tests (revision authorized in Decisions).
  > Files: hooks/board.ts, hooks/register.tsx, hooks/project.ts, hooks/milestones.ts, hooks/actions.ts, types/index.d.ts, skills/pm-package/SKILL.md, tests/activity.test.ts, tests/activity-desk.test.tsx, tests/milestones-desk.test.tsx, tests/readiness-desk.test.tsx, tests/team-desk.test.tsx, tests/board.test.ts, docs/pm-schema.md, README.md, .phased/active/macro-4-planning-signals/tests/phase-1/milestones-desk.test.tsx, .phased/active/macro-4-planning-signals/tests/phase-2/readiness-desk.test.tsx, .phased/active/macro-4-planning-signals/mockups/phase-5.html, .phased/active/macro-4-planning-signals/mockups/phase-5-real.html, .phased/active/macro-4-planning-signals/mockups/phase-5-shot-idle.jpg, .phased/active/macro-4-planning-signals/mockups/phase-5-shot-selected.jpg, .phased/active/macro-4-planning-signals/mockups/phase-5-shot-filter.jpg, .phased/active/macro-4-planning-signals/notes.md, .phased/active/macro-4-planning-signals/plan.md
  > Review: the selection bar shows an idle hint line when nothing is checked (not in the mockup); pull request references are written `PR #n`; the page links ask for the skill in plain text rather than as a slash command (see Done); ui-judge's one MECHANICAL finding (column alignment across issue groups) fixed with `table-layout: fixed`.
  > Verify: now — passed (user, 2026-11-13): on anaci, Create package / Create work package open a Claude session on the project that shows the pm-package plan and writes nothing before the OK; the Activity tab matches the approved mockup. The session needs p2kit loaded: the worktree path was added to `CLAUDE_CODE_PLUGIN_DIRS` in the user's settings, to switch to the repo path after merge.

## Notes
- #5 asked GitHub through GraphQL: REST gives the same counts on both forges through the existing `getForgeJson`, so one path serves both (user's decision, 2026-11-13). Say so in the PR.
- The Macro 3 gating contract is reworded on purpose (user's decision, 2026-11-13): projects without team logins now cost three paged GETs every 5 minutes.
- GitHub's milestone `open_issues` / `closed_issues` count pull requests too; Forgejo counts issues. Shown as the forge gives them.
- Autonomous run of two phases with visual output: the layout is fixed in Decisions after the Team tab; the by-eye checks are the `Verify:` lines, collected at `/quality-check`.
- Phase 3 has no contract test: a skill is instructions, checked by `claude plugin validate .`, the greps in `Done:` and the human `Verify:`.
- Planned on top of main at 70af67e (Macro 3 merged as #22).
- Phases 4–5 added at the quality check (2026-11-13) after the user's QA on anaci: milestones are work packages on the forge, anaci has no fixed end. Mode switched to manual for them (a `ui` phase with a mockup); phases 1–3 ran autonomously. The quality check runs again once they are done; its first pass is recorded in notes.md → Final touch.


## Quality check
> Quality check: 2026-11-13T13:53:26Z — commit e214267 — review extended, QA done, findings 5 confirmed, 0 dismissed, final touch 5 corrections

> Archived from `.phased/done/macro-4-planning-signals/` on branch `wf/macro-4-planning-signals` (never pushed); code merged in #27. Imported into WP-04 on 2026-12-15.

# Notes

## Phase 1

- `addTeamState`/`teamCache` became `addRepoState`/`repoCache`: one Promise.all of issues, pulls and milestones per project; milestones fetched as one page, no paging.
- Milestones tab reuses the Team tab's `.person` / `.person-head` boxes and `bar()`; `today` for `overdue` is the board's `refreshedAt` day. The pane line has no `overdue` mark (not in Decisions).
- Closed [!]: tests/forge-pane.test.tsx:51 (Macro 1 contract) also forbids the ungated read; the team-forge rewording the plan ordered was withdrawn (executors never edit a contract) and handed back to the plan's author. Plan-defect claim in the plan.
- Rerun after the plan-defect revision: code of 50ec482 unchanged, closed [x] on the revised contracts (42/42).

## Phase 2

- `missing` is computed in `toForgeIssues(issues, headings = DEFAULT_HEADINGS)`, so the Phase 1 one-argument contract call still holds.
- Browser card head: the `notready <N>` pill goes before `...wipBadges(p))` — team-desk asserts that literal text in the script.
- tests/team-desk.test.tsx: besides the issue body, its `project()` fixture gained `readiness: []`, `notReady: 0` (type completeness, no assertion touched).
- With the filter on, milestone heads stay; only their issue lines are filtered. The "No milestone" group hides when no loose issue is left.

## Run inspection
- Run 1: phase 1 closed [!] on a confirmed plan-defect claim — the ungated repo read contradicted the Macro 1 forge-pane gating contract as well as Macro 3's team-forge one; the foreman answered stop, revised both contracts (07968de) and reset the phase.
- Run 2: uneventful, 3/3 phases; phase 1 rerun only verified and closed the code of 50ec482.

## Final touch
Reviewed revision 5100353 (review extended, effort high, in-session code-review over a1a10af..5100353). Corrections a011f39 (5) and 976d7c1 (+1, residual of row 1 found by the Light re-check). Checks run: `claude plugin test .` 48/48, `claude plugin validate .` passed (the pre-existing CLAUDE.md-at-root warning only).

| Finding | Root cause | Fix | Road |
|---|---|---|---|
| Issues of a non-open milestone shown nowhere, yet counted notready | Milestones tab grouped only open milestones and '' | one group per non-open title (`<title> · closed`), pane and page; empty-tab check on no issue at all | final touch (user: group per milestone) |
| Pane lacks `overdue` | Decision applied to the page only | ` · overdue` on the pane line, today from meta.refreshedAt | final touch |
| Team-less projects without forge access show `team:` errors | the ungated read the user chose; `team:` prefix is a Macro 3 contract | none | accepted (user), noted for the PR |
| /pm-issue title quoting | no escape rule | `'` written `'\''` | final touch |
| Milestones tab count 0 over loose issues | count pinned by the phase-1 contract test | none | dismissed |
| Template `about:` and checklist assume default headings | defaults hard-coded | headings in force; checklist on the last heading | final touch |
| Milestones read one page | design | none | accepted risk |
| DEFAULT_HEADINGS shared by reference | returned the constant | return a copy | final touch |

Naming: 6 `wf:phase-N:new` names accepted as written; markers removed. No row on the phase road.
Mock clock: the pane tests run near the epoch, so the new `overdue` mark cannot fire in them over time (checked with a past due date in a scratch copy).


Run 2 (2026-11-13), after phases 4–5. Reviewed revision 8c74f7f (review extended, effort high, in-session code-review over 41e9f0b..8c74f7f — the delta since the run-1 ledger; QA done: phases 2–5 checks by the user). Correction 115c8d4 (5). Checks run: `claude plugin test .` 56/56, `claude plugin validate .` passed (README install-line warning only), board script `node --check` OK; re-check Light over the touched files, plus a browser pass on the dev desk: one item picked on anaci's Activity tab survived 68 s (no reload); after clear, the page reloaded within the next minute.

| Finding | Root cause | Fix | Road |
|---|---|---|---|
| Picked items lost at the page's 60 s reload | `location.reload()` unconditional, selection page-local | reload waits while anything is picked | final touch |
| `/pm-package` may write `milestone:` unquoted (`v2: billing`) | quoting rule named the title only | rule covers `title:` and `milestone:` | final touch |
| `/pm-package` may create a duplicate milestone | one page of milestones read | read every page (GitHub `--paginate`, Forgejo `page=` until short) | final touch |
| Bar hint "session on X on the pm-package skill" | wording | "with the pm-package skill" | final touch |
| `.activity-bar.idle` declared twice | two rules | one rule | final touch |
| Macro 5's Highlight Report and a continuous stage | roadmap silent on `stage.continuous` | open decision added under Macro 5 | final touch (roadmap) |

Residual, accepted by the user at finalize (2026-11-13): while items are picked the page shows data as of its last load. No marker, no row on the phase road.

## Phase 4
- Gate (2026-11-13, user): a continuous stage reads `since <start> · continuous` in place of `<start> → <end>` (pane recap line, board Stage card subtitle).
- Gate (2026-11-13, user): the pane's Work packages tab follows the same rule as overview and recap — `<open> open · <completed> completed` instead of the bar for a continuous stage.
- `progress` keeps its shape: open = total − done (cancelled already excluded). `projects` atom → `projects-7`.

## Phase 5
- Gate (2026-11-13, user): mockup `mockups/phase-5.html` approved as the visual contract (anaci's real data).
- Gate (2026-11-13, user): block order Milestones, Pull requests, Issues — the short blocks first.
- Gate (2026-11-13, user): the Issues block is grouped by milestone (open milestones in due order, then closed ones, then "No milestone"); the Milestones block shows progress and the work package only, no issue list.
- Gate (2026-11-13, user): "Not ready only" filters the Issues block only; Milestones and Pull requests stay.
- Milestone ↔ WP: the work package whose frontmatter `milestone:` equals the title, cancelled ones excluded, lowest id first when several; computed by a function, `MilestoneProgress` keeps its shape.
- The selection bar is sticky at the top of the tab with at least one item checked; with none, a dashed hint line holds its place ("Check issues or pull requests to group them into a work package.") so the content does not shift when it appears — build decision, not in the mockup.
- tests/board.test.ts: its hand-built `Project` lacked `milestones`/`forgeIssues`; given `[]` with `forgePulls: []` (fixture only, no assertion touched) — the page now maps `project.milestones` for the milestone ↔ WP links.
- ui-judge: one MECHANICAL (columns misaligned across the issue group tables) fixed with `table.rows { table-layout: fixed }`; JUDGMENT: the idle hint (above), the PR ref form `PR #218` in the prompt (as the plan's Decisions write it, parsed by /pm-package), coverage of the filter-on state.
- Mockups and screenshots use a fictitious project (customer-portal, invented issues), not anaci: the user's call (2026-11-13), p2kit being a public repo. The approved layout is unchanged; only the data is neutral.
- Browser pass (fake data): with three items picked the bar's hint wrapped to a second line and pushed the list ~25 px under the pointer between clicks; the bar is now one line (`nowrap`, refs and hint ellipsed). Filter-on state captured: Milestones and Pull requests stay, issues filtered.
- Check 1 failed on two causes (2026-11-13). (a) Claude Desktop turns the leading `/` of a prompt
  opened by a `claude://code/new` link into `／`, so a link can never run `/p2kit:pm-package`: the
  links now carry plain text naming the skill — `[p2kit] Use the p2kit:pm-package skill with: <refs>`
  (user's choice over adding a SKILL.md path fallback). (b) The new session had no p2kit loaded:
  `CLAUDE_CODE_PLUGIN_DIRS` names only forge-desk, and `pm-package` exists only on this branch —
  setup, not code; for the re-check the worktree path is added there.

# Verify

## Phase 1
- deferred (needs Phase 2): open the browser page and the pane on a real project with milestones (p2kit or an anaci repo): the Milestones tab reads well, bars and counts match the forge.

## Phase 2

- now — on a real project, the `notready` badges sit on the issues you would call not ready, and the filter reads naturally in pane and browser page

## Phase 3
- now — in a scratch repo (or p2kit with a throwaway WP): `/pm-issue WP-xx` shows the draft, creates nothing until OK, then creates the issue and writes `issue:` in the WP; the desk shows it without `notready`.
