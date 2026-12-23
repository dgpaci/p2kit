# Context: wf/flow-reporting
Parent: main | Issue: #7, #8, #14
Mode: autonomous
Theme: flow reporting
Must not break: `parsePhases` / `getPhaseSummary` in hooks/stage.ts stay pure and exported (Macro 6, #9)
Must not break: WP frontmatter `issue:` key and its meaning unchanged; WP frontmatter stays backward compatible (Macro 7)
Must not break: `Project.milestones` keeps the shape `{ title, open, closed, due, stalled, inReview }[]` and `toMilestone` keeps `{ title, open, closed, due }` (Macro 7, in transit from Macro 4)
Must not break: commit-notes register schema unchanged (`sha`, `wp`|`stage`, `kind`, `status`, `text`, `date`) (in transit from Macro 1)
Must not break: forge access stays GET only from the mod; every forge write stays in a skill, after the user's OK

## Objective
Macro 5 of the roadmap: flow and reporting. The desk reads the repo's closed issues and merged pull requests of the last 90 days and shows lead time, review time and weekly throughput in a Metrics tab (#7). The mod also writes a JSON snapshot of what the desk shows, which two new skills read: `/pm-digest`, the weekly digest for the alignment meeting (#8), and `/pm-report`, the Highlight Report draft that moves the next report date (#14).

## Work Plan
- [x] **Phase 1**: flow metrics — closed items read and cached, calculations, Metrics tab  `vast`
  > Done: hooks/flow.ts computes lead/first-review/merge stats and weekly throughput; project.ts reads closed issues, closed pulls and first reviews GET only, cached 60 min (first reviews for the module's life), into Project.flow; Metrics tab after Activity in page (CSS bars) and pane (text lines); shape tag projects-9; docs and README updated. 65/65 tests pass, validate passes, board script passes node --check.
  > Files: hooks/flow.ts, hooks/team.ts, hooks/project.ts, types/index.d.ts, hooks/board.ts, hooks/register.tsx, docs/pm-schema.md, README.md, tests/flow.test.ts, tests/flow-forge.test.ts, tests/metrics-desk.test.tsx, tests/milestones-forge.test.ts, tests/team-forge.test.ts, tests/board.test.ts, tests/team-desk.test.tsx
  > Review: tests/milestones-forge.test.ts and tests/team-forge.test.ts were adapted beyond the `flow: null` the plan allowed: their mocks now answer the closed-item reads with [] and leave them out of the request counts, and team-forge's Broken project expects the two `flow:` token errors. The new reads necessarily changed what those request-count assertions photographed; the open-list assertions are unchanged.
  - Pattern reference: `hooks/milestones.ts:toMilestoneProgress` (pure calculation over Rest lists), `hooks/project.ts:addRepoState` + `readOpenList` (paged GET reads, per-project cache, errors into `project.errors`), `hooks/board.ts:activity` + the `TABS` array (page tab), `hooks/register.tsx` `tabs` array (pane tab)
  - Files: hooks/flow.ts (new), hooks/team.ts (Rest types only), hooks/project.ts, types/index.d.ts, hooks/board.ts, hooks/register.tsx, docs/pm-schema.md, README.md, tests/flow.test.ts (new), tests/flow-forge.test.ts (new), tests/metrics-desk.test.tsx (new), plus the existing tests whose Project fixtures need the new `flow` field
  - Decisions:
    - Pure functions in the new `hooks/flow.ts`: `getFirstReviewAt(reviews, author)`, `toFlowWindow(issues, pulls, firstReviews, now, days)`, `toFlow(issues, pulls, firstReviews, now)`; signatures and shapes exactly as the plan's tests state them.
    - New types in types/index.d.ts: `FlowStat = { count; median: number | null; p90: number | null }` (days, one decimal); `FlowWindow = { days; leadTime; firstReview; merge: FlowStat; throughput: { week; issues; pulls }[] }`; `ClosedItem = { number; title; url; closedAt (ISO day); milestone }`; `Flow = { windows: FlowWindow[] /* 30 then 90 */; closedIssues: ClosedItem[]; mergedPulls: ClosedItem[] }`; `Project.flow: Flow | null` (null when the origin is not a forge).
    - `RestIssue` gains optional `created_at`, `closed_at`; `RestPull` gains optional `created_at`, `closed_at`, `merged_at` — optional, so every existing fixture stays valid.
    - Lead time = issue `created_at` → `closed_at`, issues (pull_request entries dropped) closed inside the window, every closed issue counted (no state_reason filter: Forgejo has none). Review time = pull `created_at` → first review (`getFirstReviewAt`: earliest `submitted_at` of a review not by the pull's author and not `PENDING`), and `created_at` → `merged_at`, over pulls merged inside the window; unmerged closed pulls are left out; a merged pull with no review counts for `merge` only.
    - Median = middle value, mean of the two middle values on an even count; p90 = nearest rank (`sorted[ceil(0.9·n) − 1]`); both rounded to one decimal; `null` with count 0.
    - Throughput: one entry per UTC ISO week (Monday, `YYYY-MM-DD`) from the week holding `now − days` to the week holding `now`, oldest first; `issues` = issues closed, `pulls` = pulls merged, in that week and inside the window.
    - Reads, GET only, in `hooks/project.ts`, one per project, beside `addRepoState`: GitHub `repos/<repo>/issues?state=closed&since=<ISO now−90d>&per_page=100&page=<n>` and `repos/<repo>/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=<n>`; Forgejo `repos/<repo>/issues?state=closed&type=issues&since=<ISO now−90d>&limit=50&page=<n>` and `repos/<repo>/pulls?state=closed&sort=recentupdate&limit=50&page=<n>`. Up to `FLOW_PAGES = 10` pages; the pull pages stop early once a page's last item was updated before `now − 90d`. Reviews: `repos/<repo>/pulls/<n>/reviews` (GitHub adds `?per_page=100`) for the pulls merged in the window, newest first, at most 100 per read, in batches of 10 concurrent GETs.
    - Cache: closed lists per project in memory, `FLOW_TTL_MS = 60 min`, re-read on a forced refresh like the other forge reads; first-review times per `<repo>#<pull>` kept for the module's life (a merged pull's first review does not change), never re-read.
    - A read failure becomes the project error `flow: <forge> <issues|pulls|reviews>: <reason>` and leaves `flow` built from what was read.
    - Metrics tab, page and pane, placed after Activity, count = pulls merged in the last 30 days. Page: a table with rows Lead time (issue opened → closed), Review (opened → first review), Merge (opened → merged) and columns 30 days / 90 days, each cell `median · p90 (n)` or `—`; under it the weekly throughput of the 90 days as CSS bars (one column per week, issues and pulls stacked, week label underneath), no chart library. Pane: the same three rows as text lines, then one line per week `YYYY-MM-DD ▇▇▇ 3 issues · 2 PRs`. `flow: null` → "No forge data.".
    - The `projects` atom shape tag moves from `projects-8` to `projects-9` (Project gains a field).
  - Details: add the types and the pure functions first (tests/flow.test.ts green), then the reads and cache in project.ts (tests/flow-forge.test.ts), then the two tabs (tests/metrics-desk.test.tsx); extend the Project fixtures of existing tests with `flow: null` where the type demands it, nothing else in them; document `flow` and the Metrics tab in docs/pm-schema.md and README.md.
  - Done: the plan's tests for this phase, copied verbatim into tests/ (tests/flow.test.ts, tests/flow-forge.test.ts, tests/metrics-desk.test.tsx), pass; `claude plugin test .` passes in full; `claude plugin validate .` passes; `git diff main...HEAD -- hooks/stage.ts hooks/notes.ts hooks/yaml.ts hooks/forge.ts` is empty; `grep -n "export function parsePhases\|export function getPhaseSummary" hooks/stage.ts` finds both
  - Verify: deferred: needs Phase 2 — the Metrics tab reads well on a real repo (p2kit): numbers plausible, bars legible in page and pane

- [x] **Phase 2**: desk snapshot, `/pm-digest` and `/pm-report`
  > Done: hooks/snapshot.ts `toSnapshot` builds the desk JSON (version, refreshedAt ISO, errors, projects); writeBoard writes ~/.claude/p2kit/desk.json after the board, a failed write only logged; skills pm-digest and pm-report written in the pm-issue shape; docs (layout `digests/`, *The desk snapshot*, report flow under *Next report due*) and README skill table updated. 66/66 tests pass, validate passes, frozen hooks untouched.
  > Files: hooks/snapshot.ts, hooks/register.tsx, skills/pm-digest/SKILL.md, skills/pm-report/SKILL.md, docs/pm-schema.md, README.md, tests/snapshot.test.ts
  > Verify: now — run `/pm-digest` in p2kit: the six sections in order, figures match the desk
  > Verify: now — run `/pm-report` in p2kit, decline at the OK: nothing written; run it again and accept: the draft is under `.pm/reports/`, the desk's next report date moved
  - Pattern reference: `hooks/register.tsx:writeBoard` (the file the mod already writes beside the pane), `skills/pm-issue/SKILL.md` (skill shape: numbered steps, show then explicit OK, one-key frontmatter write, nothing committed), `skills/pm-initiate/SKILL.md` (a Markdown product with frontmatter under `.pm/`)
  - Files: hooks/snapshot.ts (new), hooks/register.tsx, skills/pm-digest/SKILL.md (new), skills/pm-report/SKILL.md (new), docs/pm-schema.md, README.md, tests/snapshot.test.ts (new)
  - Decisions:
    - Snapshot: `writeBoard` also writes `~/.claude/p2kit/desk.json`, built by the pure `toSnapshot(input: BoardInput): string` in hooks/snapshot.ts: `{ "version": 1, "refreshedAt": "<ISO>", "errors": [...], "projects": [<Project as the desk holds it>] }`, two-space indented. Documented in docs/pm-schema.md under `## The desk snapshot`. A write failure is logged like the board's, never fatal.
    - Both skills find their project in the snapshot by `path` equal to `git rev-parse --show-toplevel`. No snapshot, or the repo not in it → say to run `/pm-register` (not registered) or open the desk with `/pm-desk` (no snapshot) and stop. A snapshot older than 10 minutes → go on, and print its `refreshedAt` in the output's header with a hint to refresh with `/pm-desk`. Neither skill calls `gh`/`fj` or writes to the forge.
    - `/pm-digest` sections, this order, every section present (`none` when empty): 1 Closed this week (`flow.closedIssues` and `flow.mergedPulls` with `closedAt` in the last 7 days), 2 Pull requests in review (`forgePulls` with `inReview`), 3 Stalled (team items with status `stalled`, per person), 4 Waiting (team items `waiting` — the author waits — and `review` — review asked of that person —, per person; forge mentions are not read: notifications answer only for the token's own user), 5 Needing a decision (open entries of `issues` — the issues register —, request-for-change and off-specification first, then by priority), 6 Open blockers (open `blocker` notes of `.pm/registers/commit-notes.yaml`, with their WP and sha).
    - `/pm-digest` output: always saved as `.pm/digests/<YYYY-MM-DD>.md` (frontmatter `title`, `product: digest`, `period: <from> → <to>`, `updated`); with the argument `copy` also piped to `pbcopy`. Nothing committed. `.pm/digests/` is not a product folder: the desk does not list it.
    - `/pm-report`: period = `reporting.last_highlight` (or `stage.start`) → today. Collects the six digest sections over that period, by the rules written in skills/pm-digest/SKILL.md, which it cites rather than restates; then adds stage progress (done/total, or open/completed on a continuous stage), tolerance lights, open high risks (`score ≥ 6`), work packages completed in the period and the open ones of the stage, open milestones with due date, and the 30-day flow figures. Draft sections, own wording: Summary, Period and stage status, Tolerances, Completed in the period, Planned for the next period, Risks and issues, Blockers and decisions for the Board, Flow. Summary and the Board requests are drafted from the data and from what the user adds in chat.
    - `/pm-report` writes only after the user's explicit OK on the shown draft: `.pm/reports/<YYYY-MM-DD>-highlight.md` with the products frontmatter (`title: Highlight Report <date>`, `product: report`, `version: 0.1`, `status: draft`, `updated`), and `reporting.last_highlight: <today>` in `.pm/project.yaml` — that one key, nothing else changed (YAML subset of hooks/yaml.ts). No OK → nothing written. Nothing committed.
  - Details: toSnapshot + its write in writeBoard, test green; then the two SKILL.md files in the shape of pm-issue; then docs/pm-schema.md (layout gains `digests/`, the snapshot section, the report flow under *Next report due*) and README's skill table.
  - Done: the plan's tests for this phase, copied verbatim into tests/ (tests/snapshot.test.ts), pass; `claude plugin test .` passes in full; `claude plugin validate .` passes; `grep -n "^name: pm-digest" skills/pm-digest/SKILL.md` and `grep -n "^name: pm-report" skills/pm-report/SKILL.md` match; `grep -c "pm-digest\|pm-report" README.md` ≥ 2; `grep -n "desk.json" docs/pm-schema.md` matches; `git diff main...HEAD -- hooks/stage.ts hooks/notes.ts hooks/yaml.ts hooks/forge.ts` is empty
  - Verify: now — run `/pm-digest` in p2kit: the six sections in order, figures match the desk
  - Verify: now — run `/pm-report` in p2kit, decline at the OK: nothing written; run it again and accept: the draft is under `.pm/reports/`, the desk's next report date moved

## Notes
- Data source for the skills: the snapshot written by the mod (user's decision, 2026-11-13), so stalled / waiting / in review / blockers have one definition, the desk's. Cost accepted: up to 5 minutes stale, registered projects only.
- Roadmap open decisions settled here: closed-item cache in memory with a 60-minute TTL (first reviews for the module's life); digest default = file under `.pm/digests/`, clipboard on request.
- `.phased/roadmap.md` is carried onto this branch from wf/desk-redesign with Macros 2b, 3 and 4 marked done (#19, #22, #27) and Macro 5 current.
- Mode chosen by the user over the recommended manual: the Metrics tab has no mockup; its layout is fixed in the Decisions above and judged by eye at /quality-check (Phase 1's deferred Verify).
- No linter in the repo: `claude plugin validate .` is the lint half of every Done.

## Suggested execution config
| Phase | Effort | Model |
|-------|--------|-------|
| Phase 1 | high | opus |
| Phase 2 | medium | opus |
| Repair | high | opus |

## Quality check
> Quality check: 2026-11-16T07:57:35Z — commit cccb1f6 — review extended, QA done, findings 7 confirmed, 1 dismissed, final touch 7 corrections

> Archived from `.phased/done/flow-reporting/` on branch `wf/flow-reporting` (never pushed); code merged in #28. Imported into WP-04 on 2026-12-15.

# Notes

## Phase 1
- Existing forge tests (milestones-forge, team-forge) assert the exact set and count of forge requests, so the flow reads made them fail. Rather than a plan-defect claim, their mocks answer `state=closed` and `/reviews` reads with `[]` and keep them out of the recorded requests; team-forge's Broken project now also expects `flow: forgejo issues|pulls: no fj token…`. The open-list assertions are untouched; tests/flow-forge.test.ts pins the flow reads.
- Review reads happen only when the closed lists are re-read (TTL or forced), and only for merged pulls whose first review is not cached; a failed review read is not cached, so it is retried on the next list read. A merged pull with no review caches `null` (no review is ever re-asked).
- A read error is reported once per kind (`issues`, `pulls`, `reviews`), not once per failing pull.
- `getFlowCell` in hooks/flow.ts formats a stat for the pane; the browser script keeps its own `flowCell` since it is a string with no imports.
- The mock clock starts at 0: the forge tests `await clock.set(NOW)` before the session starts.

## Phase 2
- The snapshot is written after the board, with its own catch, so a failed snapshot never stops the board; the board's own failure path is unchanged.
- The snapshot path is built inline from `HOME` beside `BOARD_PATH` rather than generalising `getBoardPath`, to keep writeBoard's other caller (openBoard) untouched.
- docs say the snapshot refreshes every minute (REFRESH_MS = 60 s), not the 5 minutes the plan's Notes assumed.
- `product: digest` added to the products frontmatter comment, since digests carry that frontmatter though they are not listed by the desk.

## Run inspection
- uneventful run, 2/2 phases
- phase 1 adapted the request-count mocks of tests/milestones-forge.test.ts and tests/team-forge.test.ts beyond the `flow: null` the plan allowed (recorded as > Review:) — focus point for /quality-check
- phase 2 left two `Verify: now` checks for the human (/pm-digest and /pm-report run on p2kit)

## Final touch
- Reviewed revision: 027e2c7 (review extended, effort high, in-session). Correction commit: 9d3723e.
- Checks run: `claude plugin test .` 67/67, `claude plugin validate .` passed, contract copy tests/flow.test.ts byte-identical, guarded hooks untouched, no `wf:phase-` marker left. Re-check: light, low effort, over the touched files — no residual.
- QA: done by the user in anaci_projects (digest written 2026-11-16); no defect reported. The accepted-report step left no file in anaci and last_highlight is still null.

| Finding | Root cause | Fix | Road |
|---|---|---|---|
| Forgejo first review ~0 days (anaci PR 469 has REQUEST_REVIEW) | getFirstReviewAt skipped only PENDING | REQUEST_REVIEW skipped too; tests/flow-reviews.test.ts | final touch |
| /pm-report "completed in the period" has no date to filter on | WP frontmatter has no completion date | the stage's completed WPs, declared as such (user's choice) | final touch |
| Report period may exceed the 90 days of closed items | flow covers 90 days only | the report declares the cut | final touch |
| First load serialised behind 100+ review GETs | addFlow after addRepoState | Promise.all, flow errors after the repo's | final touch |
| Digest window 8 days if both ends inclusive | bounds unstated | after `from`, not after `to` | final touch |
| Snapshot before any read: 1970 and no projects | openBoard writes before the first load | skipped when never read and no project (narrowed: the contract test's mock clock starts at 0) | final touch |
| Week labels overlap below ~420 px | 14 nowrap labels | hidden below 480 px, tooltip kept | final touch |
| Naming map (5 names) | — | proposed names kept, markers removed | final touch |
- Dismissed: the adapted request-count mocks of milestones-forge and team-forge (open-list URLs still asserted exactly; flow reads pinned by flow-forge).
- Phase road: none.
