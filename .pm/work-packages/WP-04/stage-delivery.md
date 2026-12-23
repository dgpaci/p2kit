# Context: wf/stage-delivery
Parent: main | Issue: #1, #2, #16
Mode: autonomous
Theme: stage delivery
Must not break: `stages:` link keys in project.yaml (number, name, issue, milestone, branch, base) keep their meaning — Macro 3 adds the same `issue` key to work-package frontmatter (#11) and reads `milestone` (#5)
Must not break: `.pm/registers/commit-notes.yaml` schema (sha, stage, kind, status, text, date) stays readable — Macro 4's digest (#8) and Highlight Report (#14) count open blockers from it
Must not break: `hooks/forge.ts` exports `detectForge(url)` and `getForgeJson($, target, path)` (one GET for either forge: gh api on GitHub, http.fetch + fj token on Forgejo), callable without the pane — Macros 2–4 (#3, #5, #6, #7) reuse them with any path
Must not break: `toMilestone` returns `{ title, open, closed, due }` — Macro 3's milestone progress (#5) builds on it
Must not break: `Project.delivery` and `StageDelivery.forge` are filled by `loadProjects($)` in `hooks/project.ts`, reachable without the pane — Macro 4's digest and report (#8, #14) read them
Must not break: `parsePhases` / `getPhaseSummary` in `hooks/stage.ts` stay pure and exported — Macro 5 (#9) checks whether workflow phases already cover iterations
Must not break: the desk never writes to GitHub or Forgejo — every call made by `hooks/forge.ts` is a GET (skills that create issues after the user's OK, Macro 3's `/pm-issue`, write outside this module)

## Objective
For a stage worked as an issue on a feature branch (anaci #498), the project desk shows how far it has got: the phases of the
branch's phased-workflow plan, the branch's commits with internal notes kept in `.pm/`, and the forge state of the linked issue
or milestone and its pull requests, with the stage flagged ready to close when they are all merged. Read-only on the forge.

## Work Plan
- [x] **Phase 1**: Stage link and the phased plan of the stage branch (#1, local part)
  > Done: `stages:` parsed into `Project.stages` (current first) and `Project.delivery`; hooks/stage.ts pure parsers; loader reads the plan from the branch via git rev-parse/ls-tree/show, never fetching; pane overview line + Delivery drill-in, board Phases column + Delivery section; schema doc and README. `claude plugin test .` 14/14, `claude plugin validate .` passes.
  > Files: hooks/stage.ts, hooks/project.ts, hooks/register.tsx, hooks/board.ts, types/index.d.ts, docs/pm-schema.md, README.md, tests/stage.test.ts, tests/stage-pane.test.tsx, .phased/active/stage-delivery/plan.md, .phased/active/stage-delivery/notes.md
  - Pattern reference: `hooks/project.ts:buildProject` + `hooks/project.ts:readProjectFiles` (pure build from raw text, loader apart); git via `$.process.run` as in `hooks/actions.ts:openSession`; pane section as the Work packages block in `hooks/register.tsx`; browser page as `hooks/board.ts:detail`
  - Files: hooks/stage.ts (new), hooks/project.ts, hooks/register.tsx, hooks/board.ts, types/index.d.ts, docs/pm-schema.md, README.md, tests/stage.test.ts (new, copied), tests/stage-pane.test.tsx (new, copied)
  - Decisions:
    - `project.yaml` gains `stages:`, a block list of maps `{ number, name, issue, milestone, branch, base }`; `issue` a number or absent (null), `milestone` a title or '', `base` '' means the repo's default branch. `stage.current` keeps saying which one is current.
    - `hooks/stage.ts` exports `parsePhases(text): Phase[]`, `getPhaseSummary(phases): { done, total, current: Phase | null, failed }`, `findPlanPath(paths, issue): string | undefined`; `Phase = { number, title, state }`, state one of done | in-progress | todo | failed | blocked for markers x > space ! ~. A phase line is `- [m] **Phase N**: title`, trailing backtick tags stripped.
    - `findPlanPath`: the one `.phased/active/<slug>/plan.md`; else `.phased/done/<issue>-*/plan.md`; else undefined.
    - `ProjectFiles` gains `stagePlans?: { stage, ref, path, text }[]` and `gitErrors?: string[]` (appended to `errors`). `Project` gains `stages: StageDelivery[]` (link fields + `ref`, `planPath`, `phases`) and `delivery: { stage, done, total, current: 'Phase N: title' | '', failed } | null` for the current stage.
    - The loader reads git only: `git -C <path> rev-parse --verify --quiet <ref>` on `<branch>` then `origin/<branch>`; `git -C <path> ls-tree -r --name-only <ref> -- .phased`; `git -C <path> show <ref>:<planPath>`. Never fetch. Branch missing → error `stage <n>: branch <branch> not found`.
    - Overview row: `phases <done>/<total>` and the current phase title; failed phases in red. Drill-in: a `Delivery` section for each linked stage, current first.
  - Details: copy tests/phase-1/* into tests/; write hooks/stage.ts; extend buildProject, readProjectFiles (loader reads `stages:` first to know the branches) and the types; render in pane and browser board; document `stages:` in docs/pm-schema.md (project.yaml block + a "Stage delivery" section) and add a line to the README.
  - Done: the plan's tests for this phase, copied into tests/, pass — `claude plugin test .` exits 0 with tests/stage.test.ts and tests/stage-pane.test.tsx included and no red body left; `claude plugin validate .` exits 0; `grep -n "stages:" docs/pm-schema.md` finds the schema block
- [x] **Phase 2**: Internal notes on the commits of a stage branch (#2)
  > Done: hooks/notes.ts (LOG_FORMAT, parseCommits, isNoteOf); buildProject reads commit-notes.yaml into StageDelivery.commits/unlinkedNotes and Project.openBlockers; loader runs `git log <base>..<ref>` (base resolved like the branch, '' → origin/HEAD); pane overview `blockers N` in red, drill-in commits with notes and unlinked notes; board Blockers column and commit table; /pm-note skill; schema doc and README. `claude plugin test .` 19/19, `claude plugin validate .` exits 0, skill present, grep finds commit-notes.yaml in both docs.
  > Files: hooks/notes.ts, hooks/project.ts, hooks/register.tsx, hooks/board.ts, types/index.d.ts, docs/pm-schema.md, skills/pm-note/SKILL.md, README.md, tests/notes.test.ts, tests/notes-pane.test.tsx, .phased/active/stage-delivery/plan.md, .phased/active/stage-delivery/notes.md
  - Pattern reference: `hooks/project.ts:readRegister` (YAML register → list, errors collected); `skills/pm-register/SKILL.md` (skill shape, writes a YAML file within the subset); loader git calls from Phase 1
  - Files: hooks/notes.ts (new), hooks/project.ts, hooks/register.tsx, hooks/board.ts, types/index.d.ts, docs/pm-schema.md, skills/pm-note/SKILL.md (new), README.md, tests/notes.test.ts (new, copied), tests/notes-pane.test.tsx (new, copied)
  - Decisions:
    - Register `.pm/registers/commit-notes.yaml`, key `notes:`, entries `{ sha, stage, kind, status, text, date }`; kind follow-up | blocker | remark; status open | closed; sha 7+ hex chars, full or short. Within the `hooks/yaml.ts` subset; one flow map per note is fine.
    - `hooks/notes.ts` exports `LOG_FORMAT = '%H%x1f%h%x1f%ad%x1f%s'` and `parseCommits(text): { sha, short, date, subject }[]`. A note belongs to a commit when one sha is a prefix of the other, case-insensitive; notes of the stage matching no listed commit go to `unlinkedNotes` (they survive a squash merge).
    - `ProjectFiles` gains `stageLogs?: { stage, text }[]` and `commitNotes?: string`; `StageDelivery` gains `commits: (Commit & { notes })[]` and `unlinkedNotes`; `Project` gains `openBlockers` = open blocker notes over the whole register.
    - Commits come from local git: `git -C <path> log --date=short --format=<LOG_FORMAT> <base ref>..<stage ref>`, base resolved like the stage ref (`<base>`, then `origin/<base>`; '' → `git -C <path> symbolic-ref --short refs/remotes/origin/HEAD`). dgpaci/forge-desk#22 is not used here: an optional integration for later.
    - Skill `/pm-note`: adds or closes a note on a commit of the current stage branch, asking kind and text; writes only `.pm/registers/commit-notes.yaml`; never posts anything to a forge; commits nothing on its own.
  - Details: copy tests/phase-2/* into tests/; write hooks/notes.ts; extend buildProject and the loader; overview row `blockers N` in red when N > 0; drill-in commit list with notes under each commit, then unlinked notes; same in the browser board; the skill; schema doc and README.
  - Done: the plan's tests for this phase, copied into tests/, pass — `claude plugin test .` exits 0 with every earlier test still green; `claude plugin validate .` exits 0; `test -f skills/pm-note/SKILL.md`; `grep -n "commit-notes.yaml" docs/pm-schema.md README.md` finds both
- [x] **Phase 3**: Forge state of the stage: issue or milestone, pull requests, ready to close (#16, PR part of #1)
  > Done: hooks/forge.ts (detectForge, toPulls, toMilestone, isReadyToClose, getForgeJson — gh api / http.fetch GET only); loadProjects attaches `StageDelivery.forge` for the current stage via `addForgeState` (origin from git, failures as `stage <n>: <forge> <what>: <reason>`); pane drill-in issue/milestone/PRs/`ready to close`, overview forge line; board Delivery block and Phases-column marker; schema doc and README. `claude plugin test .` 24/24, `claude plugin validate .` exits 0, the -X/--method/-f grep finds nothing.
  > Files: hooks/forge.ts, hooks/project.ts, hooks/register.tsx, hooks/board.ts, types/index.d.ts, docs/pm-schema.md, README.md, tests/forge.test.ts, tests/forge-pane.test.tsx, .phased/active/stage-delivery/plan.md, .phased/active/stage-delivery/notes.md, .phased/active/stage-delivery/verify.md
  > Verify: deferred — on anaci: link stage to issue 498 and branch feature/498-certificato-testata-righe; the desk shows phases 3/5 with Phase 4 in progress, the branch's commits, #498 open and its PRs (pane and browser board judged by eye)
  - Pattern reference: `~/sviluppo/claude/forge-desk/hooks/checkouts.ts:getRemoteKey` (remote URL forms); `~/sviluppo/claude/forge-desk/hooks/forgejo.ts:readToken`, `getJson` (fj token, http.fetch GET); `~/sviluppo/claude/forge-desk/hooks/github.ts:fetchGithub` (gh through process.run, stderr to an error) — copy-adapt, p2kit cannot import another mod
  - Files: hooks/forge.ts (new), hooks/project.ts, hooks/register.tsx, hooks/board.ts, types/index.d.ts, docs/pm-schema.md, README.md, tests/forge.test.ts (new, copied), tests/forge-pane.test.tsx (new, copied)
  - Decisions:
    - `hooks/forge.ts` exports `detectForge(url): { forge: 'github' | 'forgejo', host, repo } | undefined` (github.com → github, any other host → forgejo), `toPulls(list, branch)`, `toMilestone(list, title)`, `isReadyToClose(pulls)`, and `getForgeJson($, target: { forge, host, repo }, path): Promise<unknown>` — the single GET used for every read below, throwing an Error with a one-line reason on failure. Pull state merged when `merged_at` is set, else open/closed; ready = at least one merged and none open.
    - Origin from `git -C <path> remote get-url origin`; no origin or an unknown URL → no forge read, no error.
    - GitHub: `gh api repos/<repo>/issues/<n>`, `repos/<repo>/pulls?state=all&per_page=100`, `repos/<repo>/milestones?state=all&per_page=100`. Forgejo: `$.http.fetch` GET `https://<host>/api/v1/repos/<repo>/…` with the same paths (`limit=50` instead of `per_page`), token `hosts[<host>].token` from `~/Library/Application Support/forgejo-cli.forgejo-cli/keys.json`. GET only.
    - Read only for the current stage of each project, on every refresh; failures become project errors `stage <n>: <forge> <what>: <reason>` and the local data still shows.
    - Closing a milestone is never done by the desk: it shows `ready to close`. Proposing the close at stage approval belongs to the stage-boundary skill, which does not exist yet (recorded in Notes).
    - The forge state is attached to `StageDelivery` as `forge: { issue?: { number, title, state }, milestone?: { title, open, closed, due }, pulls, isReadyToClose } | null`, outside `buildProject` (it is async).
  - Details: copy tests/phase-3/* into tests/; write hooks/forge.ts; read in the loader after buildProject; render issue/milestone line, pull requests and `ready to close` in the pane drill-in and the browser board, a short marker in the overview row; schema doc for `milestone` mapping and README.
  - Done: the plan's tests for this phase, copied into tests/, pass — `claude plugin test .` exits 0 with every earlier test still green; `claude plugin validate .` exits 0; `grep -nE "\-X|--method|'-f'" hooks/forge.ts` finds nothing
  - Verify: now — register the anaci repo, link stage to issue 498 and branch feature/498-certificato-testata-righe; the desk shows phases 3/5 with Phase 4 in progress, the branch's commits, #498 open and its PRs

## Notes
- Contract tests live in `tests/phase-N/` as `*.test.ts(x)`: `claude plugin test` skips dot folders, so they never run from `.phased/`; each phase copies its own into `tests/` byte-identical (skeletons: names and `wf:contract:` lines verbatim, red body replaced).
- The executable tests were checked at plan time against a throwaway implementation: 11 pass, so their premises hold on this codebase.
- The repo has no linter: `claude plugin test` and `claude plugin validate` are the whole machine gate.
- Scope deviation recorded: #16's "approving a stage can propose closing the milestone" waits for a stage-boundary skill; this macro only shows `ready to close`.
- forge-desk#22 (commits of an issue's branch) is not consumed: commits come from local git. A later, optional integration.
- Pane and browser page are judged by eye only at the deferred Verify on anaci; the run itself has no visual gate.

## Suggested execution config
| Phase | Effort | Model |
|-------|--------|-------|
| Phase 1 | medium | opus |
| Phase 2 | medium | opus |
| Phase 3 | medium | opus |
| Repair | high | opus |

## Quality check
> Quality check: 2026-11-12T11:28:22Z — commit d90c3d0 — review extended, QA done, findings 7 confirmed, 3 dismissed, final touch 6 corrections

> Archived from `.phased/done/stage-delivery/` on branch `wf/stage-delivery` (never pushed); code merged in #17. Imported into WP-04 on 2026-12-15.

# Notes

## Phase 1
- The git loader (`readStagePlans`, `git`) lives in hooks/project.ts beside `readProjectFiles`, so hooks/stage.ts stays pure; Phases 2–3 can reuse the `git` helper there.
- A stage with no `branch` is skipped by the loader without error (a milestone-only stage); a branch with no plan gives `ref` set and no phases.
- `delivery` is non-null whenever the current stage is listed under `stages:`, even with 0/0 phases.
- The `projects` atom shape tag moved to `projects-2` because `Project` gained fields.

## Phase 2
- `resolveRef` (branch, then origin/<branch>) is shared by the stage ref and the base ref in hooks/project.ts; Phase 3 can reuse `git` for `remote get-url origin`.
- A base that does not resolve is a project error `stage <n>: base <base|origin/HEAD> not found` and the commits are skipped; the plan still shows.
- `blockers N` appears in the overview only when N > 0 (red); the board always has a Blockers column.
- Note helper in the pane is a closure inside the render handler: `Text` comes from `$.ui.resolve(e)`, not a module import.
- The skill writes note text single-quoted, so commas and colons stay within the YAML subset.

## Phase 3
- `readStageForge` / `addForgeState` live in hooks/project.ts (they need the private `git` helper); hooks/forge.ts holds only the pure mappers and the one GET, reusable by Macros 2–4.
- The Forgejo token is read inside `getForgeJson` on every call (no cache): a missing keys.json or host is the error `no fj token for <host>`.
- A current stage with neither issue, milestone nor branch reads nothing, not even `git remote get-url`.
- Milestone-only stages have no pull requests, so they never show `ready to close`.
- The `projects` atom shape tag moved to `projects-3` because `StageDelivery` gained `forge`.

## Run inspection
- uneventful run, 3/3 phases (no failure, no repair; 24/24 tests, validate passes with warnings)

## Final touch
- Reviewed revision: e60780c (extended review, high effort, in-session code-review; QA done by the user on anaci #498).
- Applied (one commit, below): (1) GitHub pulls filtered by `head=<owner>:<branch>`, Forgejo pulls paged by recent update up to 5×50; (2) 30 s timeout on git calls and on the Forgejo fetch (race with a cancelled `$.clock.sleep`); (3) `Project.unstagedNotes` shown in pane and board; (4) "No stage linked" hint; (5) all 18 `wf:phase-N:new` markers stripped, names accepted as proposed; (6) forge state cached 5 min per project stage link, forced by Refresh and `/pm-desk`.
- Test body of tests/forge-pane.test.tsx updated for the new Forgejo pulls URL (contract lines untouched); new tests/unstaged-notes.test.ts.
- Checks run: `claude plugin test .` 25/25, `claude plugin validate .` passes (pre-existing CLAUDE.md warning only).
- Not covered by tests: the cache TTL, GitHub head filter and Forgejo paging (exercised only through the URL in the pane test).
- Dismissed: non-GitHub hosts treated as Forgejo (the contract makes a missing token an error); project.yaml parsed twice and keys.json read per call (negligible).
- Next macro (user decision): the desk redesign — project → work themes hierarchy, tabbed project form with a recap page — and work themes as work packages linked to issue/branch/phases, with a skill writing the link. Recorded in `.phased/roadmap.md`.

# Verify

## Phase 3
- [ ] Register the anaci repo, link a stage to issue 498 and branch feature/498-certificato-testata-righe; the desk (pane and browser board) shows phases 3/5 with Phase 4 in progress, the branch's commits, #498 open and its PRs.
