---
title: Highlight Report 2026-12-22
product: report
version: 0.2
status: draft
updated: 2026-12-22
---

# Highlight Report 2026-12-22

## Summary
The hosted desk is built: all five macros of WP-06 are merged. Staging rebuild, production deployment and the real cutover of p2kit and anaci remain. WP-07 has completed one of its seven steps; the Project Manager commits to finishing it by 2026-12-31, working only on it until then. On 2026-12-22 the Board extended stage 3 and WP-06 to 2027-01-15 and authorized WP-08 and WP-09 for the same date.

## Period and stage status
- Period: 2026-12-02 → 2026-12-22 (first report; it was due 2026-12-16).
- Stage 3, Hosted desk: 2026-12-02 → 2027-01-15 (extended from 2026-12-31 on 2026-12-22), 0 of 4 work packages completed.
- Stage effort: 0 h recorded of 12 h, deviation 0 over 1 work package. WP-06, WP-08 and WP-09 have no estimate and WP-07 no recorded actuals. The timesheet holds 9.5 h from 2026-12-02, with no entries after 2026-12-11.
- Objectives 7/9 met. Open: O-8 Hosted desk (WP-06, 0/1 completed); O-9 One project for the family (WP-08 and WP-09, 0/2 completed; also served by WP-07 through p2kit#134 and p2kit#135).

## Tolerances
| Area | Limit | Used | Light |
|---|---|---|---|
| Time | 0 days | 0 | green |
| Cost | 0 EUR | 0 | green |
| Effort | 3 h | 0 (from work packages) | green |

The project light is green, but the effort light rests on incomplete data.

## Completed in the period
41 issues closed and 54 pull requests merged from 2026-12-02 to 2026-12-22, both days included, across the four repos. 15 of the issues and 14 of the pull requests date from 2026-12-02, the day stage 2 ended and stage 3 started, so part of them is stage 2 work.
- **Hosted desk (p2kit-web):** foundations (Macro 1), p2kit and forge-desk parity, Claude inside the desk, staging and cutover tooling, `.pm/` transfer through the forge, upgrade to gramlot 0.6.
- **p2kit:** redesigned Desktop pane, desktop app shared with forge-desk and timesheet, whole-repo reading and time for cross-repo projects, plan in the work package body, objectives review, automatic desk time, catch-up on unlogged days, work package completion mirrored on the forge.
- **forge-desk:** multi-selection, sessions in a chosen folder, child sessions, desktop app, running and waiting sessions in the pane, compact rows, merge from the pane.
- **timesheet:** editable sessions, browser report, user guide, desktop app, start/stop button.

No work package of the stage is completed. Open:

| WP | Status | Due |
|---|---|---|
| WP-06 Hosted desk on kajenn | authorized | 2027-01-15 |
| WP-07 Delivery discipline | authorized | 2026-12-31 |
| WP-08 Forge desk | authorized | 2027-01-15 |
| WP-09 Timesheet | authorized | 2027-01-15 |

Milestone "Delivery discipline": 4/5 items closed, due 2026-12-31. It covers only the items created so far, not WP-07's seven steps.

## Planned for the next period
- WP-07, until 2026-12-31: readiness headings as contract (p2kit#129), verifier agent, `pm-deliver`, launch from forge-desk, end of `.phased/` reading, pilot.
- WP-06, until 2027-01-15: staging image, deployment on the Softwell k8s, cutover of p2kit and anaci.
- WP-08, until 2027-01-15: forge-desk#9 and forge-desk#22.
- WP-09, until 2027-01-15: timesheet#6.

## Risks and issues
- **R-001, high** (score 6): one person holds every role. Owner Davide Paci; no response.
- **R-003, high** (score 6): a `.pm/` schema change breaks existing projects. Owner Davide Paci; no response.
- R-002 (score 4): real use comes from anaci only. No response actions recorded.
- R-004 (score 4): WP-06 and WP-07 share the stage. No response type or actions recorded.
- Issue Register: no open issues.

## Blockers and decisions for the Board
No open blockers and no decisions requested. Decided on 2026-12-22 by Davide Paci:
1. Stage 3 and WP-06 end on 2027-01-15 instead of 2026-12-31.
2. WP-08 and WP-09 are authorized in stage 3, due 2027-01-15.

O-9 looks partly met: the desk shows the open issues of the four repos. Time from forge-desk reaching p2kit's timesheet is still to be verified with `/pm-review`.

## Flow
Last 30 days, in days, median · p90 (n):
- Lead time: 0.1 · 4.7 (63)
- First review: no data (0)
- Merge: 0 · 0 (88)
- Throughput: 63 issues closed, 88 pull requests merged
