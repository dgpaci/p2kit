# Context: wf/team-wip
Parent: main | Issue: #3
Mode: autonomous
Theme: Team
Must not break: `getWorkThemes(project)` keeps its signature and meaning (open linked work packages of the current stage) — Macros 4–7 read work themes through it
Must not break: `getForgeJson`, `detectForge`, `toMilestone`, `toPulls`, `isReadyToClose` in hooks/forge.ts untouched (Macro 4 needs `toMilestone` `{ title, open, closed, due }` and `getForgeJson` on any repo path); `parsePhases` / `getPhaseSummary` stay pure and exported (Macro 6)
Must not break: the `WorkPackage`, `WpDelivery`, `WpForge`, `CommitNote` shapes, the work-package frontmatter keys (`issue`, `milestone`, `branch`, `base`) and the commit-notes schema stay as they are; `Project` only gains `team`; `loadProjects` still fills `WpDelivery.forge` (Macros 4, 5, 7)
Must not break: the desk stays extensible — project-form tabs are one declarative list (id, label, count, render) in both pane and browser page, and badges are added to the project card head without restructuring (Milestones and notready M4, Metrics M5, iteration M6)
Must not break: this macro owns the per-person status Macro 5 reads — `Project.team: TeamMember[]`, each carrying at least `{ person, items: { number, title, status }[], wip }`; Macro 5's digest "waiting" sections read `status` values `review | inprogress | todo | waiting | stalled`

## Objective
Show a project's open issues and pull requests per team member, with the status from that member's point of view (#3), and flag every member carrying more work in progress than their limit (#4). The team is the people of the `project.yaml` roles; a new `team:` section gives them forge logins and WIP limits. Data first (types, loader, pure logic), then the Team tab and the WIP badge in the browser page and the pane, to the approved mockup `mockups/team.html`.

## Work Plan
- [x] **Phase 1**: team, per-person items and WIP in the loader
  - Pattern reference: `hooks/project.ts:readWpForge` and `hooks/project.ts:addForgeState` (GET-only forge reads, the shared Forgejo page loop, per-project cache with FORGE_TTL_MS, errors named and local data kept); `~/sviluppo/claude/forge-desk/hooks/status.ts:getStatus` (status from one person's point of view — copy-adapt the subset below, do not import across plugins); `hooks/project.ts:getRoles` / `getTolerances` (reading a `project.yaml` section with the `text` / `num` / `isDoc` helpers)
  - Files: hooks/team.ts (new), hooks/project.ts, types/index.d.ts, tests/team.test.ts (new, copied), tests/team-forge.test.ts (new, copied), tests/forge-pane.test.tsx (one wf:contract line, see Decisions), docs/pm-schema.md, skills/pm-start-up/templates/project.yaml
  - Decisions:
    - `project.yaml` gains an optional section: `team:` → `wip_limit: <n>` (project default, else `DEFAULT_WIP_LIMIT = 3`) and `people:` → a block map from the person's name, exactly as written in `roles`, to a flow map `{ login: <forge login>, wip_limit: <n> }` (both keys optional).
    - The team is the union of the people of `roles`, once each, in role order (the order `getRoles` returns), each with the labels of every role it holds. A `team.people` key naming nobody in the roles is not added and gives the error `team.people: <name> is in no role`.
    - Types in types/index.d.ts: `TeamStatus = 'review' | 'inprogress' | 'todo' | 'waiting' | 'stalled'`; `TeamItem = { kind: 'issue' | 'pr'; number: number; title: string; status: TeamStatus; url: string; updatedAt: string }` (`updatedAt` an ISO day); `TeamMember = { person: string; login: string; roles: string[]; items: TeamItem[]; wip: number; wipLimit: number; isOverLimit: boolean }` (`login` '' when none); `Project.team: TeamMember[]`.
    - hooks/team.ts exports `DEFAULT_WIP_LIMIT`, `readTeam(roles: RoleLine[], team: Value | undefined, errors: string[]): TeamMember[]`, `toTeamItems(login: string, issues, pulls, now: number): TeamItem[]`, `withItems(member: TeamMember, items: TeamItem[]): TeamMember`. `buildProject` sets `team` with `readTeam` (items empty, wip 0).
    - Status for `login` (forge-desk's getStatus without CI, mergeability, review decision, mentions or timeline): an open issue assigned to them → `todo`; an issue carrying `pull_request` (GitHub lists pull requests among issues) is skipped. An open pull request: review requested from them and authored by someone else → `review`; else, authored by them or assigned to them: draft → `inprogress`, review requested from someone other than them → `waiting`, or `stalled` when its `updated_at` is more than 7 days before `now`; otherwise `inprogress`. Any other item is not theirs.
    - Order: `review`, `inprogress`, `todo`, `waiting`, `stalled`; within one status, most recently updated first.
    - WIP = the person's items except `review`; `isOverLimit` = `wip > wipLimit`.
    - Forge reads: one read of the repo per project, shared by every member — open issues (GitHub `repos/<repo>/issues?state=open&per_page=100&page=n`, Forgejo `repos/<repo>/issues?state=open&type=issues&limit=50&page=n`) and open pulls (`repos/<repo>/pulls?state=open` with the same paging), up to 5 pages each, through `getForgeJson` only. Pull fields read: `number`, `title`, `html_url`, `updated_at`, `draft` (absent = false), `user.login`, `assignees[].login`, `requested_reviewers[].login`. Read only when at least one member has a login and the origin is a forge; the origin is asked of git only then. Cached per project for FORGE_TTL_MS unless forced. Failure → project error `team: <forge> issues: <reason>` or `team: <forge> pulls: <reason>`; the team still shows, with no item.
    - The origin lookup now serves two readers: factor the `git remote get-url origin` + `detectForge` lines of `addForgeState` into one private helper in hooks/project.ts used by both, asked at most once per project read.
    - tests/forge-pane.test.tsx line 51 is the one existing contract line reworded, to: `// wf:contract: a project with no linked work package and no team login makes no forge request and does not even ask git for its origin.` — name it in the phase commit body.
  - Details: write hooks/team.ts and the types; wire `readTeam` into `buildProject` and an `addTeamState` step after `addForgeState` in `loadProjects`; copy `tests/phase-1/*` verbatim into `tests/`; implement the skeleton of tests/team-forge.test.ts with the store/fs/process/http mocks of tests/forge-pane.test.tsx (one GitHub project, one Forgejo project, one project with roles but no login), keeping its name and every `wf:contract:` line; document `team:` in docs/pm-schema.md (`project.yaml` example + a "Team and WIP" subsection with the status rules) and add a commented `team:` block to the start-up template (`wip_limit: 3` and an empty `people:`).
  - Done: the plan's tests for this phase, copied into the test tree, pass; `claude plugin test .` passes; `claude plugin validate .` passes; `git diff --stat main...HEAD -- hooks/forge.ts hooks/stage.ts hooks/notes.ts hooks/yaml.ts hooks/board.ts hooks/register.tsx` is empty; `git diff main...HEAD -- tests/ | grep '^-.*wf:contract:'` shows only tests/forge-pane.test.tsx line 51
  > Done: hooks/team.ts (readTeam, toTeamItems, withItems, DEFAULT_WIP_LIMIT); buildProject sets `team`; loadProjects adds `addTeamState` after `addForgeState`, both sharing a lazy per-project origin lookup (`getOriginTarget`); per-project team cache with FORGE_TTL_MS; schema doc and start-up template document `team:`. 33/33 tests pass, validate passes, the protected hooks are untouched, only forge-pane line 51 reworded. Lint: none configured; the type check (`tsc --noEmit` on the engine's gitignored tsconfig.json) shows the same 32 errors as the pre-phase tree, none new.
  > Files: hooks/team.ts, hooks/project.ts, types/index.d.ts, tests/team.test.ts, tests/team-forge.test.ts, tests/forge-pane.test.tsx, tests/board.test.ts, docs/pm-schema.md, skills/pm-start-up/templates/project.yaml, .phased/active/team-wip/plan.md, .phased/active/team-wip/notes.md

- [x] **Phase 2**: Team tab and WIP badge in the browser page and the pane
  - Pattern reference: `.phased/active/team-wip/mockups/team.html` (the approved visual contract — copy-adapt its `team`, `over`, `wipBadges`, member filter and the added CSS) + `hooks/board.ts` `TABS` and overview card; `hooks/register.tsx` `tabs` array, the `view` atom and the overview lines
  - Files: hooks/board.ts, hooks/register.tsx, types/index.d.ts (PluginState gains `members`), tests/team-desk.test.tsx (new, copied), tests/board.test.ts, README.md
  - Decisions:
    - Browser page: tab `['team', 'Team', p => p.team.length, team]` right after `roles`; the Team body as in the mockup — member chips (page-local, none picked = everyone, an "all" link to clear), one block per person: name, `@<login>` or `no forge login`, role labels, `WIP <wip>/<wipLimit>` pill (red `wip-over` when over), the items sorted as loaded, each `#<n>` / `PR #<n>` linking `url`, title, `updatedAt`, status pill; a person without login shows `add team.people in project.yaml` instead of the pill and no table; `No open item.` when none.
    - Status labels, page and pane alike: `review` "review asked", `inprogress` "in progress", `todo` "to do", `waiting` "waiting for review", `stalled` "stalled".
    - WIP badge: one red `WIP <person> <wip>/<wipLimit>` per member with `isOverLimit`, at the end of the card head facts; the same text as a line of the recap's "Needs attention" (which then is not "Nothing.").
    - Pane: tab `{ id: 'team', label: 'Team', count: p.team.length, render }` after `roles`; one `member:<person>` Button per person, `variant="primary"` when picked; a new atom `members` (`{ plugin: 'p2kit', key: 'members' }`, shape `members-1`) holding the picked names, reset together with `view` when `selected` changes; per person a Text line `<person> · @<login> · <roles> · WIP <wip>/<wipLimit>` (red when over) or `<person> · no forge login`, then one Text per item `#<n>`/`PR #<n> <title> · <status label>`. The WIP lines in the overview (after the counts line) and in the recap's needs-attention block.
    - Tabs stay one declarative list in both (Must not break: extensibility).
  - Details: implement page and pane along the Decisions; copy `tests/phase-2/*` verbatim into `tests/` and implement both skeletons keeping names and `wf:contract:` lines (page: `renderBoard` on a fixture with an over-limit member; pane: drive `tab:team` and `member:` presses as tests/forge-pane.test.tsx drives `tab:` and `theme:`); add the team to the tests/board.test.ts fixture where its project literal needs the new field; README: the Team tab, the WIP badge and the `team:` section in the desk paragraph.
  - Done: the plan's tests for this phase, copied into the test tree, pass; `claude plugin test .` passes; `claude plugin validate .` passes; `git diff --stat main...HEAD -- hooks/forge.ts hooks/stage.ts hooks/notes.ts hooks/yaml.ts` is empty
  - Verify: now — open the board (`/pm-desk` → Open in browser) next to `mockups/team.html`: the card badge, the recap line and the Team tab read as the mockup
  - Verify: now — in the desktop app's Project desk pane, a project's Team tab and the member buttons read as the page's structure within the pane's primitives
  > Done: browser page: Team tab after Roles (member chips, one block per person, WIP pill, items linking `url`, status pills), red `WIP <person> n/limit` badges in the card head and in the recap's Needs attention. Pane: Team tab after Roles, `member:<person>` toggle buttons on a new `members` atom reset with `view`, WIP lines in the overview and recap. README desk paragraph updated. 35/35 tests pass, validate passes, the protected hooks are untouched; the page script passes `node --check`.
  > Files: hooks/board.ts, hooks/register.tsx, types/index.d.ts, tests/team-desk.test.tsx, README.md, .phased/active/team-wip/plan.md, .phased/active/team-wip/notes.md, .phased/active/team-wip/verify.md
  > Verify: now — the two `Verify:` lines above: this ui phase ran unattended, so the mockup gate and the browser pass never happened

## Notes
- The mockup `mockups/team.html` was approved in planning (2026-11-12) as the visual contract of Phase 2; it holds mock data, so its shapes are not law — the types of Phase 1 are.
- #3 asks for "per-person search queries"; decided instead: one read of the repo's open issues and pulls per project, partitioned locally — same result, requests constant in the team size, identical on both forges (Forgejo's `issues/search?assigned=true` answers only for the token's own user). Say so in the PR.
- The status is a subset of forge-desk's: no CI, mergeability, review decision, mentions or timeline, which would cost one call per item. `mentioned` and `following` have no equivalent for others (#3 leaves them out).
- Forgejo `draft` on the pull list: read when present, false otherwise.
- Autonomous run of a UI phase: the by-eye checks are the two `Verify:` lines of Phase 2, collected at `/quality-check`.

## Suggested execution config
| Phase | Effort | Model |
|-------|--------|-------|
| Phase 1 | medium | opus |
| Phase 2 | medium | opus |
| Repair | high | opus |

## Quality check
> Quality check: 2026-11-12T16:49:20Z — commit 03515a0 — review extended, QA declined, findings 4 confirmed, 2 dismissed, final touch 4 corrections

> Archived from `.phased/done/team-wip/` on branch `wf/team-wip` (never pushed); code merged in #22. Imported into WP-04 on 2026-12-15.

# Notes

## Phase 1
- A failed issues or pulls read leaves that list empty (partial pages discarded) and the other list still counts; the contract's "no item" holds when both fail, the case the test covers.
- tests/team-forge.test.ts drives the plugin (session start, 60 s timer, forced `/pm-desk`) and reads the `projects` atom through a `state.set` pass-through hook: the test `$` has no `env`/`fs`, so `loadProjects` cannot be called directly.
- The team cache is keyed by project path and checked after the origin lookup, mirroring `addForgeState`.
- No linter is configured. The type check (engine-generated, gitignored tsconfig.json) already had 32 errors before the phase. This phase leaves exactly those 32. To get there it added `team: []` to the tests/board.test.ts fixture, which Phase 2 extends further.

## Phase 2
- The page test cannot run the inline script (no `new Function` in the sandbox): it checks the embedded team data and the script text (tab order, labels, WIP filter); the script was compiled with `node --check` outside the suite.
- Items keep the loader's order on the page (the mockup re-sorted them; the loader already sorts).
- `tests/board.test.ts` needed no change: Phase 1 already gave its fixture `team: []`.
- Type check: 35 errors vs 32 before; the 3 new ones are `color` in `ui.find` queries, the same pattern (and error) the existing pane tests carry.

## Run inspection
- uneventful run, 2/2 phases

## Final touch
Reviewed revision e467e9a (review extended, effort high; QA declined; naming: all accepted). Correction commit 03515a0.

| Finding | Root cause | Fix | Road |
|---|---|---|---|
| Page member filter survives a project switch | `picked` page-global, never cleared | cleared when the Team tab renders another project | final touch |
| Scalar `team.people` entry silently gives no login | non-map entry read as {} | error `team.people: <name>: expected { login, wip_limit }` + schema doc | final touch |
| Pane: member with login and no item shows a bare line | missing empty-state line | "No open item." as in page and mockup | final touch |
| Issues and pulls read sequentially | two awaits | `Promise.all` | final touch |
| Forgejo pull list may lack `draft` | API field availability | none — accepted in the plan's Notes (risk accepted) | dismissed |
| A failed page discards the pages already read | contract: failure → no item | none — matches the contract, error stays visible | dismissed |
| `wf:phase-1:new` markers on readTeam, toTeamItems, withItems | naming accepted as is | markers removed | final touch |

Checks run after the touch: `claude plugin test .` 35/35, `claude plugin validate .` passed (1 directory warning, pre-existing), page script `node --check` ok, marker sweep empty. Re-check light over the 5 touched files: no residual finding. Rows on the phase road: none.

Residual risks accepted by the user at finalize (2026-11-12): QA by eye declined (Team tab never compared with the mockup by a person); Forgejo draft pull requests may read as waiting when the pulls list carries no `draft`.

# Verify

## Phase 2
- now — open the board (`/pm-desk` → Open in browser) next to `mockups/team.html`: the card badge, the recap line and the Team tab read as the mockup
- now — in the desktop app's Project desk pane, a project's Team tab and the member buttons read as the page's structure within the pane's primitives
