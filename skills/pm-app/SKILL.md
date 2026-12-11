---
name: pm-app
description: Publish or update the user's own copy of the p2kit desk desktop app — the Claude artifact built from this plugin's artifact/index.html, which reads the registered projects' .pm/ and forge from the disk and writes .pm/ on the desk's actions — and record its link in ~/.claude/p2kit/app.json so the pane's 🖥 opens it. Use when the user asks to install, set up, publish, update or reinstall the desk desktop app, or asks for /pm-app.
---

# Publish the p2kit desk desktop app

The desktop app reads `~/.config/p2kit/projects.yaml`, each project's `.pm/`, runs `git` and `gh`,
and reads Forgejo with the `fj` token. That needs the `full-access` permission of the artifact
`desktop` capability, which is granted only on an artifact of the user's own organization: every
user publishes **their own copy**. Never point a user at someone else's artifact.

The page is `artifact/index.html` in this plugin's root, two folders above this skill's base
directory. It carries no project data: it reads the user's Mac each time it runs.

## Steps

1. If `artifact/index.html` is older than any file under `hooks/` or `artifact/*.ts`, say so and
   offer to run `artifact/build.sh` first. Otherwise the app shows an older desk.
2. Read `~/.claude/p2kit/app.json` (`{ "slug", "url" }`) if it exists.
3. **Update** — if it holds a slug, call `get_artifact` on it.
   - If it answers, republish with `publish_files`, passing:
     - `slug`;
     - `base_version` from that answer;
     - `shared_live`, when its read value is `users`, `org` or `public`;
     - `files: [{ "as": "index.html", "path": "<plugin root>/artifact/index.html" }]`.

     Keep title and icon. Then call `read_declaration`; if `desktop` is not declared, call
     `declare_capabilities` with `{ "desktop": {} }`.
   - If it is gone, deleted or not the user's, go on as for a new one.
4. **New** — call `publish_files` with no slug, `title: "p2kit desk"`, `icon: "board"` and the same
   file. Then call `declare_capabilities` on the new slug and version with `{ "desktop": {} }`:
   publish first, then declare.
5. Write `~/.claude/p2kit/app.json` as `{ "slug": "<slug>", "url": "<url>" }`, two-space JSON with a
   final newline. Leave the other files of `~/.claude/p2kit/` alone.
6. Tell the user, in a few lines:
   - the link;
   - the first time: open the link in the Claude desktop app, choose **Install as app**, then in
     the app press **Allow access and load**;
   - an update reaches an installed app the next time it opens, and it asks for access again once;
   - from then on, 🖥 in the project desk pane opens it;
   - what the app does not do yet: it writes only `.pm/`, not the forge, and has no clock and no
     conversations with Claude. Those stay on the browser desk (🌐);
   - when the timesheet and forge-desk plugins are loaded, the app shows their apps in tabs, under
     one menu bar item, so their separate apps can be uninstalled. It reads their pages from the
     plugin folders each time it opens: those plugins need no publishing for it.

The artifact starts private to the user. Do not share it, and never add project data to the page.
