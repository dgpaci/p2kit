---
title: Stage 3 Plan — Hosted desk
product: stage-plan
version: 0.2
status: approved
updated: 2026-12-22
---

# Stage 3 Plan — Hosted desk

## Objective
Move p2kit and forge-desk to the hosted, multi-user desk kajenn-p2kit (`dgpaci/p2kit-web`),
serving brief objective O-8. Starts 2026-12-02, ends 2027-01-15 (Board decision 2026-12-22; planned to end 2026-12-31
by the decision of 2026-12-02).

## Products
| Product | Quality criteria | Reviewer |
|---|---|---|
| kajenn-p2kit release on `main` of `dgpaci/p2kit-web` | `pytest` and `flake8` green; the `.pm/` → DB → `.pm/` round trip lossless | Davide Paci |
| Work package delivered | used on p2kit itself or on anaci | Davide Paci |

## Work packages
| WP | Title | Team manager | Due |
|---|---|---|---|
| WP-06 | Hosted desk on kajenn (macros 1–5 of `dgpaci/p2kit-web`) | Davide Paci | 2027-01-15 |

## Schedule
Starts 2026-12-02, ends 2027-01-15. Worked in `dgpaci/p2kit-web` one macro at a time, as planned in
its `.phased/roadmap.md`; Macro 1 (Foundations) is in review as p2kit-web#1.

## Stage tolerances
| Area | Tolerance |
|---|---|
| Time | 0 days — 2027-01-15 is a hard end |
| Effort | 3 h (project tolerance); no WP-06 estimate yet |
| Cost | none set |

## Risks specific to this stage
R-001, R-002, R-003.
