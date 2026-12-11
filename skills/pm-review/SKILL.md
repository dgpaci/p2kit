---
name: pm-review
description: Review the objectives of a p2kit project's Project Brief against their done-when — per objective the work packages serving it with their state, the evidence from the desk's snapshot and the repo, a proposed verdict (met, partly, not met) and the checks the Senior User does by hand — saved as .pm/reviews/<date>.md after the user's explicit OK; then, only when the user states the Board's decision in chat, record it in the review, in approvals of .pm/project.yaml and in the brief's checklist, after its own OK. Use when the user asks for an objectives review, to check whether an objective is met, to measure the project against its brief, to record the Board's decision on the objectives, or asks for /pm-review.
---

# Objectives review

**Hosted project:** if `.pm/project.yaml` carries `hosted:` with a `desk` URL, stop before writing anything and follow `${CLAUDE_PLUGIN_ROOT}/docs/hosted.md`: refuse, and point the user to that URL or the `p2kit-desk` MCP tools.

A review checks the brief's objectives one by one against their *done when* and ends in a
document the Board decides on (docs/pm-schema.md → *Brief objectives*, *Objectives reviews*). The
proposed verdict is Claude's; the decision is the Board's, and only the user states it. This skill
never calls `gh` or `fj`, never writes to the forge, writes only after the user's OK and commits
nothing.

## Draft the review

1. Find the project in `~/.claude/p2kit/desk.json` by step 1 of skills/pm-digest/SKILL.md (no
   snapshot, not registered, stale snapshot: same handling). Read `.pm/brief.md`, `.pm/project.yaml`
   and `.pm/work-packages/WP-<nn>.md`. A brief with no `## Objectives` section → say `the brief has
   no objectives checklist — add one (/pm-start-up template)` and stop.
2. The scope: the objectives the user names (`O-7`, `O-2 O-5`); with none, every open one (`[ ]`,
   not struck through); with `all`, every one not dropped, the met ones re-checked. Say the scope in
   one line. An id the checklist lacks → say so and leave it out.
3. Per objective of the scope, collect:
   - **Done when** — the text after `*Done when:*` of its entry in the brief, all lines of the
     entry; an entry without one → `no done-when in the brief`, and the verdict is `not met` until
     the brief gives one.
   - **Work packages** — the snapshot's `objectives` entry (`wps`), each with its status and, from
     `workPackages` and `milestones`, its milestone with `closed`/`open + closed` and the items still
     open. None → `no work package serves it`.
   - **Evidence** — what shows each part of the done-when holding or not, each item with its source:
     the work packages' merged pulls and closed issues (`flow`, the milestone's items: `#<n>`), the
     files of the repo that deliver it (skills, docs, `.pm/` products: the path), commits
     (`git log --oneline --grep=<n>`: the short sha), the `approvals` of `project.yaml`, the Daily
     Log. A done-when that names another project ("on anaci …") reads that project's entry of the
     same snapshot and its repo at its `path`, read-only. What no data can show — a gesture on the
     desk, the Senior User's judgment — is not evidence: it goes to the checks by hand.
   - **Proposed verdict** — `met` when every part of the done-when has evidence and no check by hand
     is left that could overturn it; `partly` when some parts have it; `not met` when none has. One
     line saying why, naming the part that is missing.
   - **Checks by hand** — what the Senior User verifies on the real project before the Board
     decides: concrete steps (open the desk, do this gesture, see that), as a `- [ ]` list. None →
     `none`.
4. Draft the document in the language of the project's issues, in plain sentences built from the
   data:

   ```markdown
   ---
   title: Objectives review <today>
   product: review
   version: 0.1
   status: submitted
   updated: <today>
   ---

   # <project name> — objectives review, <today>

   Scope: O-7. Desk data as of <refreshedAt>.

   ## Summary

   | Objective | Proposed verdict | Board decision |
   |---|---|---|
   | O-7 Measured against the brief | partly | pending |

   ## O-7 Measured against the brief

   **Done when:** <text>

   **Work packages:** WP-05 (in progress, milestone Enhancing 14/17; open: #78, #80, #81)

   **Evidence:**
   - <fact> (<source>)

   **Proposed verdict:** partly — <why>

   **Checks by hand:**
   - [ ] <step>

   **Board decision:** pending
   ```

   One `## O-<n> <title>` section per objective, in id order. A stale snapshot adds under the title
   `Desk data as of <refreshedAt> — refresh with /pm-desk.`
5. Show the draft with its path, `.pm/reviews/<today>.md`, and ask for an explicit OK. A review of
   the same day already there is replaced only if the user says so. Without the OK, write nothing;
   apply the corrections and show the draft again.
6. On the OK, save the file. Tell the user in one line where it is, that the desk lists it under
   Documents at its next refresh, and that the Board's decision is recorded with this skill once
   they state it in chat.

## Record the Board's decision

7. Only when the user states in chat the Board's decision on objectives of a review — in this run
   or a later one ("the Board says O-7 is met", `/pm-review decide`). Never infer a decision from
   the proposed verdict, from silence or from an OK to save the draft. The review is the newest
   file of `.pm/reviews/`, or the one the user names. Per objective the decision is `met` or
   `not met`, with the note the user gives (a `partly` verdict decided as not met keeps what is
   missing in the note). An objective the user does not decide stays `pending`. `by` is who the
   user says decided — the Executive or a Board member named in `roles` of `project.yaml`; anyone
   else → say so and ask.
8. Show the exact changes, then ask for an explicit OK:
   - **the review** — each decided objective's `**Board decision:** met — <date>, <by>. <note>`
     (or `not met — …`) and its cell in the summary table; `updated: <today>`; `status: approved`
     once no `pending` is left;
   - **`.pm/project.yaml`** — one entry appended to `approvals`, within the YAML subset of
     docs/pm-schema.md (a note holding `'` or `:` in double quotes):

     ```yaml
       - decision: objectives-review
         by: Davide Paci
         date: 2026-12-02
         note: "reviews/2026-12-02.md: O-7 met"
     ```

   - **`.pm/brief.md`** — each objective decided `met`: its box `- [ ]` → `- [x]`, and
     ` Met <date>, <by> (reviews/<review date>.md).` appended to the last line of its entry. An
     objective decided `not met` leaves the brief as it is. Nothing else in the brief changes.

   Without the OK, write nothing.
9. On the OK, write the three files, changing only the lines shown. Tell the user in a few lines
   what was recorded and that the desk's objectives bar follows at its next refresh. Nothing is
   committed: `.pm/` is committed with the code, when the user decides.
