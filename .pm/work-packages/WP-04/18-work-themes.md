# Context: wf/18-work-themes
Parent: main | Issue: #18
Mode: autonomous
Theme: work themes
Must not break: work-package frontmatter keys `issue`, `milestone`, `branch`, `base` keep the meaning they had under `stages:` — Macro 2b renders them, Macro 4 (#11 `/pm-issue`) records `issue` there, Macro 7 (#12, #15) reads it
Must not break: `.pm/registers/commit-notes.yaml` entries `{ sha, wp, kind, status, text, date }` stay readable and `Project.openBlockers` counts open blockers over the whole register — Macro 5's digest and Highlight Report (#8, #14)
Must not break: `hooks/forge.ts` exports `detectForge(url)`, `getForgeJson($, target, path)` (any path, GET only), `toPulls`, `isReadyToClose`, and `toMilestone` returning `{ title, open, closed, due }` — Macros 3, 4, 5 (#3, #5, #6, #7)
Must not break: `WorkPackage.delivery` (phases, summary, commits, notes, forge) is filled by `loadProjects($)` in `hooks/project.ts`, reachable without the pane — Macro 2b's redesign and Macro 5's reports read it
Must not break: `parsePhases` / `getPhaseSummary` in `hooks/stage.ts` stay pure and exported — Macro 6 (#9)
Must not break: the desk never writes to GitHub or Forgejo — every call made by `hooks/forge.ts` is a GET (skills write to a forge only after the user's OK, outside this module)

## Objective
Work themes inside a stage run in parallel, so the issue/milestone/branch/base link moves from `stages:` in `project.yaml` to
each work package's frontmatter. The desk reads phases, commits, notes and forge state per linked work package, commit notes
link to a work package (`wp:`), and `/pm-link` writes the link. The pane and browser page keep their current layout, adapted
to work themes; their redesign is Macro 2b (manual).

## Work Plan
- [x] **Phase 1**: Work themes as linked work packages — loader, desk, schema, skills  `vast`
  > Done: the issue/milestone/branch/base link moved from `stages:` to work-package frontmatter (`WorkPackage.delivery`, `WpDelivery`, `WpForge`; `stages:` now a project error); loader reads git per open linked WP and the forge per open linked WP of the current stage (cache keyed by WP); notes link by `wp:` with `Project.unthemedNotes`; pane and board show "Work themes"; schema doc, `/pm-link` (new), `/pm-note`, README updated. 25/25 tests green, validate exit 0, every Done grep as specified.
  > Files: types/index.d.ts, hooks/project.ts, hooks/register.tsx, hooks/board.ts, docs/pm-schema.md, skills/pm-link/SKILL.md, skills/pm-note/SKILL.md, README.md, tests/stage.test.ts, tests/notes.test.ts, tests/stage-pane.test.tsx, tests/notes-pane.test.tsx, tests/forge-pane.test.tsx, tests/unthemed-notes.test.ts, tests/unstaged-notes.test.ts (removed)
  > Verify: deferred: needs Macro 2b — on anaci, `/pm-link 498` turns the old stage 2 link into a work package (and `stages:` is removed by hand); the desk shows WP phases, commits with notes, #498 and its PRs
  > Batches: 1 types + buildProject + loader + forge per WP | 2 pane and browser board | 3 schema doc, /pm-link, /pm-note, README
  - Pattern reference: `hooks/project.ts:buildProject`, `readStagePlans`, `readStageForge`, `addForgeState` (the per-stage version being converted to per-WP — same git and forge calls, keyed by WP id); `hooks/register.tsx` Delivery block and `hooks/board.ts:detail` Delivery section (rendered per WP instead of per stage); `skills/pm-note/SKILL.md` (skill shape: reads `.pm/`, writes one file within the YAML subset, never the forge, never commits)
  - Files: types/index.d.ts, hooks/project.ts, hooks/register.tsx, hooks/board.ts, docs/pm-schema.md, skills/pm-link/SKILL.md (new), skills/pm-note/SKILL.md, README.md, tests/stage.test.ts, tests/notes.test.ts, tests/stage-pane.test.tsx, tests/notes-pane.test.tsx, tests/forge-pane.test.tsx, tests/unthemed-notes.test.ts (new), tests/unstaged-notes.test.ts (removed)
  - Decisions:
    - `stages:` is removed, no fallback: the loader no longer reads it, and a `project.yaml` still carrying it gets the project error `.pm/project.yaml: stages: is no longer read — link the work packages with /pm-link (docs/pm-schema.md)`. Migrating anaci's one link is the user's, with `/pm-link`.
    - Work-package frontmatter gains `issue` (number, or absent), `milestone` (title, or absent/''), `branch`, `base` ('' = the repo's default branch), same meaning as the old `stages:` keys. A WP is *linked* when it has an issue, a milestone or a branch.
    - Types: `WorkPackage` gains `delivery: WpDelivery | null` (null when not linked); `WpDelivery = { issue: number | null, milestone, branch, base, ref, planPath, phases, summary: { done, total, current: 'Phase N: title' | '', failed }, commits, unlinkedNotes, forge: WpForge | null }`. `StageForge` is renamed `WpForge` (same fields). `StageDelivery`, `Delivery`, `Project.stages`, `Project.delivery` are removed; `Project.unstagedNotes` becomes `Project.unthemedNotes`. `CommitNote.stage` is replaced by `wp: string` ('' when absent). The `projects` atom shape tag moves to `projects-4`.
    - `ProjectFiles`: `stagePlans` → `wpPlans?: { wp, ref, path, text }[]`, `stageLogs` → `wpLogs?: { wp, text }[]`; `gitErrors` unchanged.
    - Commit notes link with `wp: WP-03`. A note attaches to the commits of its WP by sha prefix as before; notes of a WP matching no listed commit go to that WP's `unlinkedNotes`; notes whose `wp` is absent or names no linked WP (old `stage:`-only notes included) go to `Project.unthemedNotes`. `openBlockers` still counts the whole register.
    - Git is read (plan, then `git log <base>..<ref>`) only for linked WPs with a `branch` whose status is neither `completed` nor `cancelled`, any stage; same commands as Macro 1, never a fetch. Errors: `WP-03: branch <b> not found`, `WP-03: base <b|origin/HEAD> not found`. The loader parses WP frontmatter itself to know the branches.
    - The forge is read only for linked WPs of the current stage whose status is neither `completed` nor `cancelled`; cache 5 min per WP, key `path|wp id|issue|milestone|branch`, forced by Refresh and `/pm-desk`. Errors `WP-01: <forge> <what>: <reason>`. A project with no such WP does not call `git remote get-url origin`.
    - Pane overview: one line per linked open WP of the current stage — `WP-03 · phases 3/7 · Phase 4: Signature flow`, `N failed` in red, the forge line and a green `ready to close` — then `blockers N` as today. Drill-in: section `Work themes` (replaces `Delivery`), one block per linked WP — header `WP-03 Title · #498 · milestone v2.5 · <ref or branch>` (empty parts dropped) — then the issue, milestone, pull request, ready, phase, commit and note lines Macro 1 shows per stage. `Notes without a work theme` replaces `Notes without a linked stage`; the hint for a project with no linked WP reads `No work package linked: run /pm-link in the project's repo to see phases, commits and pull requests.`
    - Browser board: the same, `section('Work themes', …)`; the overview Phases column lists the linked open WPs of the current stage, each with its progress and current phase.
    - `/pm-link` (new skill): argument an issue number, a milestone title or a branch. If a WP already carries that link, update it; otherwise list the WPs of the current stage and ask which one to link, or propose a new `WP-<nn>` (next free number, `stage` = current stage, `status: draft`, `product: work-package`, title from the issue read with `gh issue view` / `fj issue view`, or asked). A missing branch is looked for with `git branch -a --list '*<issue>-*'` and confirmed; `base` asked, '' by default. Writes only `.pm/work-packages/`; never writes to a forge; commits nothing.
    - `/pm-note`: the work package is the one whose `branch` is the current git branch, else asked among the linked WPs; commits listed from that WP's branch over its base; the note is written with `wp: WP-<nn>` instead of `stage:`.
  - Details: copy the plan's tests (`tests/phase-1/*`) into `tests/` byte-identical and remove `tests/unstaged-notes.test.ts` (its successor is `tests/unthemed-notes.test.ts`); convert types, `buildProject`, the loader and the forge read from stages to work packages; render in pane and board; rewrite the `stages:` parts of `docs/pm-schema.md` as work-package link keys and a "Work themes" section (git and forge rules as decided above), commit-notes schema with `wp`; write `skills/pm-link/SKILL.md`, update `skills/pm-note/SKILL.md`; README: the Stage delivery bullet becomes Work themes, `/pm-link` in the skills table.
  - Done: the plan's tests for this phase, copied into tests/, pass — `claude plugin test .` exits 0 with every test green, and `tests/unstaged-notes.test.ts` no longer exists; `claude plugin validate .` exits 0; `grep -rnE "stagePlans|stageLogs|StageDelivery|StageForge|unstagedNotes|p\.stages|project\.stages|p\.delivery|project\.delivery" hooks types tests` finds nothing; `grep -nE "\-X|--method|'-f'" hooks/forge.ts` finds nothing; `grep -n "wp: WP-" docs/pm-schema.md skills/pm-note/SKILL.md` finds both; `test -f skills/pm-link/SKILL.md`; `grep -n "pm-link" README.md docs/pm-schema.md` finds both
  - Verify: deferred: needs Macro 2b — on anaci, `/pm-link 498` turns the old stage 2 link into a work package (and `stages:` is removed by hand); the desk shows WP phases, commits with notes, #498 and its PRs

## Notes
- Contract tests live in `tests/phase-1/` as `*.test.ts(x)`: `claude plugin test` skips dot folders, so they never run from `.phased/`. They replace five Macro 1 test files of the same name and `tests/unstaged-notes.test.ts`: a declared change of contract (the link moves from stage to work package), not a weakening. `tests/forge.test.ts`, `tests/project.test.ts`, `tests/pane.test.tsx`, `tests/yaml.test.ts` stay as they are.
- Copying onto pre-existing test files: write their content (an edit), do not `cp` over them — auto mode may deny `cp`/`mv` onto existing files. Removing `tests/unstaged-notes.test.ts`: `git rm`; if denied, close `[!]` naming it rather than leaving a red test.
- The tests were checked at plan time against a throwaway implementation: 25/25 green, no test edit needed. Premises they lean on: the loader lists `.pm/work-packages` without checking `.pm` first; the board test matches the source string `section('Work themes'` (as Macro 1's did); the WP header keeps the part order decided above; the token error text comes from `hooks/forge.ts` unchanged.
- The repo has no linter: `claude plugin test` and `claude plugin validate` are the whole machine gate.
- Scope split recorded: the desk redesign (project → work themes layout, tabbed project form with a recap page) is Macro 2b, manual with a `ui` phase, planned after this lands; this macro keeps the current layout.
- anaci's `.pm/project.yaml` still has a `stages:` entry after this lands: the desk will show the migration error there until `/pm-link 498` is run in anaci (another repo — not part of this run).

## Suggested execution config
| Phase | Effort | Model |
|-------|--------|-------|
| Phase 1 | medium | opus |
| Repair | high | opus |

## Quality check
> Quality check: 2026-11-12T13:32:20Z — commit 119ab79 — review extended, QA done, findings 5 confirmed, 1 dismissed, final touch 5 corrections

> Archived from `.phased/done/18-work-themes/` on branch `wf/18-work-themes` (never pushed); code merged in #19. Imported into WP-04 on 2026-12-15.

# Notes

## Phase 1

- `getWorkThemes(project)` (exported from `hooks/project.ts`) is the single definition of "linked open WP of the current stage": the forge read, the pane overview and the board's Phases column all use it, so Macro 2b can reuse it for the redesign.
- The loader and `buildProject` share `readWpFront` (frontmatter + link), so the WP id and link the loader keys git reads by are the ones `buildProject` matches against.
- The pane overview shows `phases d/t` only when the WP's plan has phases (a milestone-only WP shows just its id and forge line), and the drill-in lists every linked WP, current stage first.
- The board data carries a derived `themes` list per project for the overview column; the detail lists all linked WPs.
- Bindings named `wp` were renamed (`pkg`, destructuring) where they read `.delivery`: the Done grep's `p\.delivery` matches `wp.delivery` as a substring.

## Run inspection
- uneventful run, 1/1 phases (3 commits: 2 batch checkpoints + phase commit; 25/25 tests, contract copies byte-identical, no repair)

## Final touch
- Reviewed revision: 8cafcba (extended review, high effort, in-session code-review). QA done by Claude on a scratch mirror of anaci (shared clone + copied .pm, registry entry added and restored): 7/7 checks passed — stages: error, /pm-link 498 → WP-01, desk 3/5 phases + 25 commits + #498 open, /pm-note with `wp:`, browser board by eye; the pane itself only through the tests.
- Naming: 5 new callables accepted as proposed, markers removed.
- Applied in caa67f7: (1) Forgejo pull list paged once per project read, shared by its WPs; (2) /pm-link quotes any value with `:`/`#`, doubling `'`; (3) /pm-link branch match `<n>-*` / `*/<n>-*`; (4) closed WP notes labelled "Branch not read: the work package is closed" (pane and board); (5) duplicate WP id is a project error, documented in docs/pm-schema.md.
- Dismissed: forgeCache never evicting stale entries (bytes per relinked WP, reset on module reload).
- Checks run after the batch: `claude plugin test .` 25/25, `claude plugin validate .` passes, contract copies byte-identical, marker sweep empty; light re-check of the touched files by reading (readWpForge's only caller updated).
- Not covered by tests: the shared Forgejo pull list across several WPs, the duplicate-id error, the closed-WP label.
- Pre-existing, outside this diff: `/pm-desk` run while the session-start reload is in flight returns "0 registered projects" without forcing a reload (seen under `claude -p`).

# Verify

## Phase 1

- deferred (needs Macro 2b): on anaci, `/pm-link 498` turns the old stage 2 link into a work package (and `stages:` is removed by hand); the desk shows WP phases, commits with notes, #498 and its PRs
