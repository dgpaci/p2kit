# p2kit

A Claude Code plugin for project management aligned with PRINCE2®: skills that prepare the
management products of each process, project data kept in the project's own repo under `.pm/`,
and a multi-project "project desk" pane. Claude prepares; the human Project Board decides.

## Maintainer

dgpaci (Davide Paci) — owns the repo and reviews its PRs.

## Target branch for PRs

`main`, merged with **squash** (`gh pr merge <n> --squash`).

## Language

English for issues, PRs, review comments, code comments, skills, templates and documentation.
Identifiers and commit messages are English as everywhere. Conversations with the user stay in
Italian.

## Forge

GitHub, public repo `dgpaci/p2kit` (MIT), CLI `gh`. Push only on the user's explicit OK. Not a Softwell repo: Claude attribution in commits and PRs is
allowed.

## Guidelines

- Trademark: PRINCE2® is a registered trademark of PeopleCert. Never put "PRINCE2" in the plugin
  name, a skill name or a command; write every template from scratch, never copy text from the
  official manual. The README says "aligned with, not affiliated".
- Claude never records a Board decision on its own: approvals in `project.yaml` are written only
  after the user states the decision in chat.
- The core works standalone. The forge-desk integration (work packages ↔ issues/PRs) is an
  optional extension (roadmap phase 3) and must stay optional.
- The `.pm/` schema is documented in `docs/pm-schema.md`; change the doc together with the code
  (`hooks/project.ts`, `hooks/yaml.ts`) and the skills that write it.
- YAML in `.pm/` stays within the subset `hooks/yaml.ts` parses (the mod has no Node and no npm).
- Ask the user whether a new branch should be a worktree or a plain branch.
- Mod style reference: `~/sviluppo/claude/forge-desk`.

## Mod notes (learned in the stage-delivery, desk-redesign, team-wip, planning-signals, flow-reporting and pane-redesign workflows)

- To watch board changes live, keep the dev desk running in a terminal:
  `~/.claude/p2kit/dev-desk/run.sh <p2kit checkout or worktree> [port, default 8765]`, then open
  `http://127.0.0.1:8765/` (`http://127.0.0.1:8764/refresh` re-reads the forge). It renders the board
  outside any session and serves it through the tree's own `server/desk_server.py`, so drag & drop and
  the actions work, on the real projects and forge; it restarts on a change under `hooks/` or `server/`.
  Its helper runs with `--home ~/.claude/p2kit/dev-desk/home`, so it passes `--timelog-home ~` (when the tree's
  `server/desk_server.py` takes it): without it a clock started on the dev desk runs and stops in that other home,
  invisible to every session and to `/pm-log` (the "lost" clock of 2026-11-26).
- `claude plugin test` runs every `*.test.ts(x)` under the folder but skips dot folders, so tests
  under `.phased/` and worktrees under `.claude/` never run by accident.
- `$.http.fetch` takes no timeout. A hung call stalls every later refresh behind the `isLoading`
  flag: race it with `$.clock.sleep(ms, { signal })` and abort the sleep once the answer is in
  (`hooks/forge.ts:getForgeJson`). `$.process.run` takes `timeoutMs`.
- Forgejo's pull-request list has no head-branch filter: page `pulls?state=all&sort=recentupdate`.
  GitHub filters server-side with `pulls?head=<owner>:<branch>`.
- QA of a worktree build: `claude -p --plugin-dir <worktree>` loads the mod without the pane; read
  the board it writes to `~/.claude/p2kit/desk.html`. Another session loading p2kit rewrites that
  file every 60 s, so wait for content only the new code writes. `/pm-desk` run while the
  session-start reload is in flight returns "0 registered projects".
- The `claude plugin test` sandbox rejects `new Function` / `eval` (EvalError), so a test cannot
  compile the board's inline script: extract it and run `node --check` outside the suite.
- To render the board without the engine (QA against a mockup): `hooks/board.ts` and its imports
  use `claude-code` for types only, so a scratch `npx tsx` script can `await import()` it (no
  package.json: a static import fails; take `mod.renderBoard ?? mod.default.renderBoard`) and feed
  it fixture projects.
- Forgejo's `issues/search?assigned=true|created=true|review_requested=true` answers only for the
  token's own user. A per-person view reads the repo's open issues and pulls once and partitions
  them locally (`hooks/project.ts:addRepoState`, `hooks/team.ts:toTeamItems`).
- In `claude plugin test` the test `$` has no `env`/`fs`, so `loadProjects` cannot be called
  directly: drive the plugin (session start, forced `/pm-desk`) and read the `projects` atom through
  a `state.set` pass-through hook (`tests/team-forge.test.ts`).
- A `claude://code/new?q=…` link can never run a slash command: Claude Desktop turns the leading `/`
  of the linked prompt into `／`. A link that needs a skill names it in plain text
  (`[p2kit] Use the p2kit:pm-package skill with: …`, `hooks/actions.ts:getPackageLink`).
- A session opened from Desktop (a deep link, a new chat) loads only the plugins in
  `CLAUDE_CODE_PLUGIN_DIRS` (`~/.claude/settings.json` → `env`): to try a skill that exists only in a
  worktree, add the worktree's path there, and put the repo's path back after the merge.
- The browser page never reloads on its own: every 60 s (`RELOAD_MS`) and after an action it reads `/` from the helper and
  redraws in place (`hooks/board.ts:redrawFresh`), so page-local state (selections, filters) survives a redraw; it reloads only
  when the served script differs from its own (a new version of the desk). After a write the helper prints
  `changed <pm|forge> <path>`: only a forge write forces that project's forge read, never the flow (`hooks/register.tsx:reload`).
- Forgejo's `pulls/<n>/reviews` lists every requested reviewer as a review with `state: REQUEST_REVIEW`
  and a date: a "first review" must skip it as well as `PENDING` (`hooks/flow.ts:getFirstReviewAt`).
- `tests/team-forge.test.ts` and `tests/milestones-forge.test.ts` assert the exact set and count of forge
  requests, so any new forge read turns them red: filter the new read out of their mocks and pin it in
  a test of its own — and say in the plan that those mocks may change, or the phase records it as a deviation.
- The test clock of `mock.clock` starts at 0: a guard such as "never read yet" on `refreshedAt === 0`
  also fires in tests, so pair it with another signal (no project held) or `await clock.set(...)` first.
- The `.pm/` YAML subset (`hooks/yaml.ts`) has no `''` escape: `'it''s'` reads as `it''s`, and inside
  a flow map `{ … }` it breaks the entry. A skill writing a text that may hold `'` puts it in double
  quotes (`skills/pm-retro/SKILL.md` step 5).
- The desk tests pin the shape of `hooks/board.ts` `TABS` entries with regexes: the `wps` entry stays exactly two lines
  (`tests/iterations-desk.test.tsx`) and `lessons` stays one line (`tests/lessons-desk.test.tsx`). A new column goes inside the
  two `wps` lines; a new tab goes after an existing line, never between `wps` and `iterations` or `iterations` and `lessons`.
- `ui.find` matches only `type`, `key`, `text` and `in`: a `color` key in the query is silently ignored. Assert a colour on the
  found element, `expect((await ui.find({ type: 'Text', text: … }))?.props.color).toBe('red')` (`tests/daily-log-filters-desk.test.tsx`).
  A string `text` matches as a substring: `'covered'` finds `uncovered`, `' 2 '` finds `Stage 2 · Build`. A short text, or one that
  another text contains, is matched with an anchored regex, `text: /^covered$/` (`tests/risks-desk.test.tsx`).
- `claude plugin test` does not typecheck: the hand-built `Project` fixtures of `tests/board.test.ts` and `tests/team-desk.test.tsx`
  keep passing when `Project` gains a field, so board and pane code must tolerate the field missing (`p.effort ? … : null`).
- A hooks module and its tests import only code files (`.ts`, `.mjs`, …), never `.json`: data shared with the Python helper is
  `server/edit-cases.mjs`, one JSON array behind `export default`, which `server/test_desk_server.py` reads by splitting it off.
- The browser actions go through `server/desk_server.py` (stdlib only, its tests `python3 -m unittest discover -s server`); keep its
  rules and messages equal to `hooks/edits.ts`, the pane's copy, and add a shared case for any change.
- The browser page tidies its `tableOf` tables after each draw (`hooks/board.ts:tidyTables`): short columns stay on one line and
  tables sharing a header line up. Code that redraws part of the page outside `draw()` calls `tidyTables` on what it filled once it
  is in the document (the Daily Log filters do). Tables built by hand (Activity, Team) line up through `table.rows` and fixed widths.
- The desk's conversations with Claude (`server/desk_session.py`, issue #104) run `claude -p` over stream-json with
  `--permission-prompt-tool stdio`: without the SDK's `initialize` control request first, AskUserQuestion is not offered to Claude.
  They pass `--setting-sources project,local` and drop `CLAUDE_CODE_PLUGIN_DIRS`, and name the skill file to read instead of
  `--plugin-dir`: loading the plugin would start the p2kit mod (and a nested desk helper) inside the headless Claude.
- The Desktop pane (`hooks/register.tsx`, issue #122) follows one switch, `isDesktop = e.surface === 'desktop'`: borders, `Svg` bars,
  `Select` and `size`/`weight` only there; terminal and mobile draw the same lines, with `bold={!isDesktop}` beside every `weight`
  (they ignore `weight`) and `▓░` text bars. Cards keep the dim border always, red only in text (a red border looked bad). Pure helpers
  (bars, colours, texts shared by several views) live in `hooks/pane-kit.ts`; folding state is the `folded` atom (one key open) and
  `choice` (Board column, picked register), both reset by `show`/`select`/`openTheme`.
- The desktop app (`artifact/`, added 2026-12-11) runs `hooks/project.ts:loadProjects` and `hooks/board.ts:renderBoard`
  unchanged behind a `$` shim over the artifact `desktop` API (`artifact/engine.ts`); its `/action` takes its rules from
  `hooks/edits.ts` (`artifact/actions.ts`). `artifact/index.html` is built by `artifact/build.sh` and committed: rebuild it after a
  change under `hooks/` and republish with `/pm-app`, or the app shows an older desk. The board runs in an `<iframe srcdoc>`: a
  relative URL there resolves against the parent page, so the bridge script rewrites `history.replaceState` onto `about:srcdoc`.
  Without that rewrite every navigation click dies silently. A link clicked inside those frames opens nothing either: the app
  opens in the browser only the links of its own page. The frames carry `hub.ts:LINKS`, which hands web links and the board's
  `/doc` links to `makeDesk().openLink` (`/usr/bin/open`, and `server/doc_page.py` of the plugin for a document). The artifact's CSP blocks fetch to other hosts, so Forgejo is read
  with `curl`, its token passed on stdin.
  The app keeps the system title bar: with `titleBarStyle: 'hiddenInset'` plus `dragHeight`, the drag strip over the header took
  the clicks on its tabs and buttons in the installed app, whatever `app-region: no-drag` said. A browser test does not show this.
- The moves of `.pm/` to and from the web desk (Refresh desk, Move to desk, Bring back) run `server/desk_transfer.py`: the pane
  with `python3`, the browser page through the helper's `POST /transfer`; the app answers `GET /desks` with 404, so it hides them.
  The script must run on macOS's own `python3` (3.9): no `tarfile` extraction `filter`, so it writes the checked members by hand.
- The desktop app is also the hub of the desk plugins (`artifact/hub.ts`): it finds timesheet and forge-desk in the plugin
  folders, from `CLAUDE_CODE_PLUGIN_DIRS` of `~/.claude/settings.json`, then `~/.claude/plugins/installed_plugins.json`.
  Only the plugins in `MOUNTABLE` are mounted, because a mounted page runs with the hub's full access. Each page is read
  from disk into a srcdoc frame, with `window.claude` answering a filtered `desktop`: files, commands and permissions pass
  through, the window, Dock icon and application menu are swallowed, and `window.show` selects its tab. Its tray and
  badge are merged by `mergeTray`/`mergeBadge` into the hub's single menu bar item. The mounted pages are not changed, so
  any `desktop` member they start to use must be added to `makeMountedDesktop`, or it breaks inside the hub.
  The desk and the mounted pages share the artifact's 32 process slots: every `exec` goes through one `limitExec` queue
  (16 at once). Without it, the desk's parallel forge reads plus forge-desk's fail with `EAGAIN`.
