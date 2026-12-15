# Context: wf/desk-redesign
Parent: main | Issue: #20
Mode: autonomous
Theme: Desk redesign
Must not break: `getWorkThemes(project)` keeps its signature and meaning (open linked work packages of the current stage) — Macros 3–7 read work themes through it
Must not break: the `Project`, `WorkPackage`, `WpDelivery`, `WpForge`, `CommitNote` shapes and `loadProjects` stay as they are — this macro is presentation only (Macros 3, 4, 5, 7)
Must not break: `getForgeJson`, `detectForge`, `toMilestone` in hooks/forge.ts untouched (Macros 3, 4); `parsePhases` / `getPhaseSummary` stay pure and exported (Macro 6); commit-notes schema unchanged (Macro 5)
Must not break: the desk stays extensible — project-form tabs are one declarative list (id, label, count, render) in both pane and browser page, so later macros add a tab (Team M3, Milestones M4, Metrics M5) and a badge on the theme row (WIP M3, notready M4, iteration M6) without restructuring

## Objective
Redesign the project desk to the approved mockup (`mockups/desk.html`): the overview shows each project as a card with its work themes beneath, and a project opens a form with a header, a bar of work themes and tabs — Recap first, then Roles, Documents, Work packages, Risks, Issues, Approvals; picking a theme shows its phases, issue and pull requests, commits with notes. Browser page first, then the pane with the same structure in its own primitives. No loader, type-of-data or `.pm/` schema change.

## Work Plan
- [x] **Phase 1**: browser page redesigned to the mockup
  - Pattern reference: `.phased/active/desk-redesign/mockups/desk.html` (structure, CSS, route handling — copy-adapt its STYLE and script) + `hooks/board.ts:renderBoard` (the data embedding, `el`, `fileLink`, `sessionLink`, reload)
  - Files: hooks/board.ts, tests/board.test.ts (new), tests/stage-pane.test.tsx (body of the `renderBoard` assertion only)
  - Decisions:
    - Overview: one card per project (dot, name, code, stage, WP progress bar, high risks, blockers, open issues, next report, Open session link), then one row per work theme from `getWorkThemes` — id + title, a phase bar (one segment per phase, coloured by state), `done/total · current`, pills for issue, milestone, each PR, `N failed`, `ready to close`; no themes → the `/pm-link` hint row. A card head opens the recap; a theme row opens the form on that theme.
    - Form: `← All projects`, header (dot, name, code, stage, status, profile, path, Open session), the work-theme bar (one chip per `getWorkThemes` entry, selected chip outlined), the tab strip `Recap | Roles | Documents | Work packages | Risks | Issues | Approvals` each with its count (open risks, open issues, otherwise length). A chosen theme replaces the tab body.
    - Recap: four cards (Stage with start → planned end, Work packages bar + active theme count, Blockers = `openBlockers`, Next report), Tolerances table, "Needs attention" (open blocker notes with WP id and short sha, open risks with score ≥ 6, overdue report; "Nothing." otherwise), Work themes table, "Notes without a work theme" when any, project errors in red under the header.
    - Theme panel: id, title, status, issue, milestone, ref or branch, `over <base>`; pills; Phases table (or "No phased plan on the branch."); Issue and pull requests (PR links use `pull.url`); Commits and notes table; the unlinked-notes block of today's board kept under it with its two messages.
    - Route in the URL hash: `<path>`, `<path>/tab/<id>`, `<path>/theme/<WP-id>`, '' for the overview; tab ids `roles`, `documents`, `wps`, `risks`, `issues`, `approvals`. An unknown route falls back to the overview / recap.
    - Tabs are one array of `[id, label, count(p), render(p)]` in the script (Must not break: extensibility).
    - Mockup data shapes differ from the real types (mock phases are `[title, state]` pairs): read the real `Phase { number, title, state }`, `Pull.url`, `Product.path`.
    - `getWorkThemes` stays the single source of themes, passed in `data.projects[].themes` as today.
    - Contract line 35 of tests/stage-pane.test.tsx is kept; only its assertion body changes, from the source substring `section('Work themes'` to a behavioural check (the embedded data carries the WP-03 theme with its 7 phases and the page contains the "Work themes" heading).
  - Details: rewrite STYLE and SCRIPT of hooks/board.ts after the mockup, keep `renderBoard(input)` signature, the `embed` guard, the 60 s reload and the `<script type="application/json" id="data">` contract. New tests/board.test.ts: `renderBoard` on a fixture with one project, two linked WPs of the current stage and one completed → data JSON has exactly the two themes; page contains every tab label and "Recap"; the inline script compiles (`new Function(script)` on the text between the last `<script>` and `</script>`); an `</script>` in a WP title is escaped.
  - Done: `claude plugin test .` passes (all tests, including tests/board.test.ts and tests/stage-pane.test.tsx); `claude plugin validate .` passes; `git diff --stat main...HEAD -- hooks/project.ts hooks/forge.ts hooks/stage.ts hooks/notes.ts hooks/yaml.ts` is empty
  - Verify: deferred: needs Phase 2 — open the board (`/pm-desk` → Open in browser) next to `mockups/desk.html`: overview, recap, one theme, each tab read as the mockup
  > Done: hooks/board.ts rebuilt after the mockup — project cards with work-theme rows, project form with theme bar, Recap + six tabs from one TABS array, theme panel, hash routes; renderBoard signature, embed guard, data JSON and 60 s reload kept. tests/board.test.ts added; the stage-pane board assertion now checks the embedded WP-03 phases. `claude plugin test .` 26/26, `claude plugin validate .` passed, guarded hooks untouched. No linter is configured in the repo (no package.json, eslint, biome or tsconfig; `claude plugin` has no lint command), so the lint half of the green signal is the validator alone — noted at the baseline check.
  > Files: hooks/board.ts, tests/board.test.ts, tests/stage-pane.test.tsx, .phased/active/desk-redesign/plan.md, .phased/active/desk-redesign/notes.md, .phased/active/desk-redesign/verify.md
  > Verify: deferred: needs Phase 2 — open the board (`/pm-desk` → Open in browser) next to `mockups/desk.html`: overview, recap, one theme, each tab read as the mockup

- [x] **Phase 2**: pane redesigned to the same structure
  - Pattern reference: `hooks/register.tsx` (the `Pane` render, `selected` atom, `toolbar`, `getNoteLine`) + `mockups/desk.html` for structure; the browser page of Phase 1 for wording
  - Files: hooks/register.tsx, types/index.d.ts (PluginState gains `view`), tests/pane.test.tsx, tests/stage-pane.test.tsx, tests/notes-pane.test.tsx, tests/forge-pane.test.tsx, README.md (desk section)
  - Decisions:
    - New atom `view` (`{ plugin: 'p2kit', key: 'view' }`, default '', shape `view-1`): '' = Recap, `tab:<id>`, `theme:<WP-id>`; reset to '' whenever `selected` changes (open and back).
    - No tab primitive exists (Box, Text, Button, Input, Select, Link, Code, Markdown): the theme bar and the tab strip are rows of `Button`s, the chosen one `variant="primary"`, the others `variant="secondary"`; tab labels carry the count as in the page.
    - Button keys kept: `open:<path>` (now on the project name in the overview — the "Details" button goes), `session:<path>`, `back`, `refresh`, `browser`, `doc:<path>` (now under the Documents tab), `wp`-file buttons under Work packages; new keys `tab:<id>` and `theme:<WP-id>`.
    - Overview per project: dot + name button + `code · stage · status`, the WP progress bar, the counts line, then per work theme a line kept as today's text `WP-03 · phases 3/7 · Phase 4: Signature flow` preceded by a phase bar drawn as one coloured `■` Text per phase (PHASE_COLOR), and the forge line + `N failed` / `ready to close`; blockers, overdue report and first error lines as today.
    - Form: toolbar, header, the label Text "Work themes" followed by the theme buttons (or the `/pm-link` hint), the tab row, then the body: Recap (stage, WP bar, blockers, next report, tolerances, needs attention, notes without a work theme), a tab's list, or the theme panel (today's per-theme drill-in content: issue, milestone, PRs, ready to close, phases, commits with notes, unlinked notes).
    - Tabs are one array of `{ id, label, count, render }` (Must not break: extensibility).
    - Pane tests: every `wf:contract:` line about data (phases, commits, notes, forge state, errors, git calls) stays verbatim; only the layout lines are reworded — "After pressing the project's Details button" becomes "After pressing the project's name button (`open:<path>`) and the theme button (`theme:<WP-id>`)"; the pane.test.tsx document press is preceded by `tab:documents`. Each reworded line is listed in the phase commit body.
  - Details: rebuild the `Pane` render of hooks/register.tsx along the Decisions; add the `view` atom and its PluginState entry; keep `reload`, timers, commands and board writing untouched; update the four pane tests per the rule above; update the README's desk paragraph to the new layout.
  - Done: `claude plugin test .` passes; `claude plugin validate .` passes; `git diff main...HEAD -- tests/ | grep '^-.*wf:contract:'` shows only the layout lines named in the commit body; `git diff --stat main...HEAD -- hooks/project.ts hooks/forge.ts hooks/stage.ts hooks/notes.ts hooks/yaml.ts` is empty
  - Verify: now — in the desktop app open the Project desk pane: overview with themes beneath, a project's recap, a theme, each tab; it reads as the mockup's structure within the pane's primitives
  > Done: Pane rebuilt — overview with the project name as the `open:` button and work themes beneath with a ■ phase bar; form with header, "Work themes" label and theme buttons, a Recap button plus six tabs from one `tabs` array of { id, label, count, render }, Recap (stage, WP bar, blockers, next report, tolerances, needs attention, notes without a work theme) and the theme panel. New `view` atom (view-1) reset on open/back, PluginState updated, README desk paragraph rewritten. Pane tests press `tab:`/`theme:` before their drill-in assertions; the only wf:contract line changed is stage-pane's "Details button" line. `claude plugin test .` 26/26, `claude plugin validate .` passed, guarded hooks untouched.
  > Files: hooks/register.tsx, types/index.d.ts, tests/pane.test.tsx, tests/stage-pane.test.tsx, tests/notes-pane.test.tsx, tests/forge-pane.test.tsx, README.md, .phased/active/desk-redesign/plan.md, .phased/active/desk-redesign/notes.md, .phased/active/desk-redesign/verify.md
  > Verify: now — in the desktop app open the Project desk pane: overview with themes beneath, a project's recap, a theme, each tab; it reads as the mockup's structure within the pane's primitives

## Notes
- The mockup was approved in planning (2026-11-12) as the visual contract of both phases; it holds mock data, so its data shapes are not law — the types are.
- Autonomous run of a visual redesign: no browser pass during the run; the by-eye checks are the two `Verify:` lines, collected at `/quality-check`. Divergences go into its single correction batch.
- Phase 1's change to tests/stage-pane.test.tsx touches an assertion body, not a contract line: the current body asserts a substring of the board's source code, which the rewrite necessarily removes.
- Out of scope: loader, types of data, `.pm/` schema, skills. `/pm-link` and the WP link landed in #19 (Macro 2a).

## Suggested execution config
| Phase | Effort | Model |
|-------|--------|-------|
| Phase 1 | medium | opus |
| Phase 2 | medium | opus |
| Repair | high | opus |

## Quality check
> Quality check: 2026-11-12T14:39:40Z — commit 2d5e392 — review agent, QA done (browser page by the foreman; pane not checked by eye), findings 5 confirmed, 1 accepted risk, final touch 5 corrections

> Archived from `.phased/done/desk-redesign/` on branch `wf/desk-redesign` (never pushed); code merged in #21. Imported into WP-04 on 2026-12-15.

# Notes

## Phase 1
- The plan's `new Function(script)` compile check cannot run: the `claude plugin test` sandbox rejects code generation from strings (EvalError). tests/board.test.ts checks the script structurally instead (draw/TABS present, no uninterpolated `${`); the script was syntax-checked once with `node --check` during the phase.
- The theme route resolves any linked work package, not only the current-stage themes, so the Work packages tab links a closed linked WP to its panel — that is where the "Branch not read: the work package is closed" message stays reachable.
- With no forge state, the pills fall back to the WP's own issue number and milestone name.
- "Needs attention" lists open blockers from commit notes, unlinked notes and notes without a work theme, so every counted blocker shows.

## Phase 2
- The Recap button has key `tab:recap` and sets `view` to '' (the plan's '' = Recap); the six data tabs use `tab:<id>`.
- Theme buttons show `<WP-id> <done>/<total>`; the theme panel resolves any linked work package, and the Work packages tab gives a linked WP that is not a current work theme a `theme:<WP-id>` "work theme" button, mirroring Phase 1's page.
- pane.test.tsx: the overview name is now a Button, so its 'Portal' lookup became a Button lookup; Roles and Risks are reached through `tab:roles` / `tab:risks`.
- notes-pane.test.tsx gained a Recap "Needs attention" check (WP id + short sha + text in red) before the theme press.

## Run inspection
- uneventful run, 2/2 phases (no failure, no repair; 26/26 tests, validate passes)
- Phase 1 bent one Done check: `new Function` compile test impossible in the plugin-test sandbox (EvalError), replaced by a structural check + one-off `node --check`.
- Only one wf:contract line changed across the run (stage-pane "Details button" → name + theme buttons), as the plan allowed.

## Final touch
- Reviewed revision: ee2282f (extended review, high effort, quality-check-agent in a clean sub-session; QA of the browser page done by the foreman, not by the user).
- QA: browser page rendered from the worktree with the mockup's data and compared in 12 views (overview, two recaps, four themes, six tabs) — text identical, look identical, clicks, tabs, back link and reload-keeps-route work. Pane not checked by eye: this session loads p2kit from main; only the pane tests cover its structure.
- Applied in 2d5e392: (1) "No phased plan on the branch." only with a branch ref, else "No branch linked."; (2) page route picks the longest matching project path; (3) `getOpenBlockers` in board.ts shared by pane and page; (4) Risks/Issues tabs list all entries, open first, closed dimmed (user decision); (5) pane overview Open button per work theme (user decision, matches the mockup).
- Checks run after the batch: `claude plugin test .` 26/26, `claude plugin validate .` passes (pre-existing README marketplace warning), board re-rendered and its inline script passed `node --check`; light re-read of the two touched files.
- Accepted risk: tests/board.test.ts checks the inline script structurally (the plugin-test sandbox forbids `new Function`), so a syntax error in SCRIPT would pass the suite; mitigated only by a manual `node --check`.
- Phase road: none.

# Verify

## Phase 1
- deferred: needs Phase 2 — open the board (`/pm-desk` → Open in browser) next to `mockups/desk.html`: overview, recap, one theme, each tab read as the mockup

## Phase 2
- now — in the desktop app open the Project desk pane: overview with themes beneath, a project's recap, a theme, each tab; it reads as the mockup's structure within the pane's primitives. The ui tag's browser pass did not run (autonomous run).
