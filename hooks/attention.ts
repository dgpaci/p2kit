import type { DailyEntry, ForgeIssue, Risk } from '../types'
import { isRiskCovered } from './risks'

// The pane's copy of the Needs attention rules of the board's page script (hooks/board.ts: attention, issueGroups): keep the two equal.

export const SOON_DAYS = 7
export const UNTOUCHED_DAYS = 90

/** The day `n` days after `day` (both yyyy-mm-dd; `n` may be negative). */
export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10)

/** Whole days from `from` to `to`. */
export const getDaysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5)

/** The high open risks (score 6 or more) without an adequate response, by score. */
export const getUnmanagedRisks = (risks: Risk[]): Risk[] =>
  risks.filter(risk => risk.status === 'open' && risk.score >= 6 && !isRiskCovered(risk)).sort((a, b) => b.score - a.score)

/** How many open risks are covered and wait for the user to confirm their closure. */
export const getCoveredRiskCount = (risks: Risk[]): number => risks.filter(risk => risk.status === 'open' && isRiskCovered(risk)).length

/** The open Daily Log actions with a due date: the overdue ones, then those due within SOON_DAYS of `today`, each by due date. */
export function getDueActions(log: DailyEntry[], today: string): { overdue: DailyEntry[]; soon: DailyEntry[] } {
  const dated = log.filter(one => one.kind === 'action' && one.status === 'open' && one.due).sort((a, b) => a.due.localeCompare(b.due))
  return { overdue: dated.filter(one => one.isOverdue), soon: dated.filter(one => !one.isOverdue && one.due <= addDays(today, SOON_DAYS)) }
}

/** The issue groups of Needs attention: assigned but not ready, with neither assignee nor milestone, not updated for UNTOUCHED_DAYS. */
export function getIssueGroups(issues: ForgeIssue[], today: string): { notReady: ForgeIssue[]; toTriage: ForgeIssue[]; untouched: ForgeIssue[] } {
  const limit = addDays(today, -UNTOUCHED_DAYS)
  return {
    notReady: issues.filter(issue => issue.missing.length > 0),
    toTriage: issues.filter(issue => issue.assignees.length === 0 && !issue.milestone),
    untouched: issues.filter(issue => Boolean(issue.updatedAt) && issue.updatedAt < limit),
  }
}
