import { expect, test } from 'claude-code/testing'

import { addDays, getDaysBetween, getDueActions, getIssueGroups } from '../hooks/attention'
import type { DailyEntry, ForgeIssue } from '../types'

const action = (id: string, due: string, extra: Partial<DailyEntry> = {}): DailyEntry => ({
  id, date: '2026-11-01', kind: 'action', source: 'manual', text: id, owner: '', due, status: 'open', issue: null, register: '', ref: '', isOverdue: due < '2026-12-02', ...extra,
})
const issue = (number: number, extra: Partial<ForgeIssue> = {}): ForgeIssue => ({
  number, title: `Issue ${number}`, url: `https://h/issues/${number}`, createdAt: '', updatedAt: '2026-11-30', milestone: '', missing: [], assignees: [], state: 'todo', ...extra,
})

test('Needs attention due activities: the overdue open actions oldest first, then those due within 7 days', () => {
  // wf:contract: an open action past due is overdue; one due from today to today + 7 days is "next 7 days"; later, done or undated ones stay out (issue #115).
  const log = [
    action('A-late', '2026-11-29'), action('A-oldest', '2026-11-04'), action('A-today', '2026-12-02'), action('A-week', '2026-12-09'),
    action('A-later', '2026-12-10'), action('A-done', '2026-11-01', { status: 'done', isOverdue: false }), action('A-undated', ''),
    { ...action('N-1', '2026-11-01'), kind: 'note', status: '' },
  ]
  const due = getDueActions(log, '2026-12-02')
  expect(due.overdue.map(one => one.id)).toEqual(['A-oldest', 'A-late'])
  expect(due.soon.map(one => one.id)).toEqual(['A-today', 'A-week'])
  expect(getDaysBetween('2026-11-04', '2026-12-02')).toBe(28)
  expect(addDays('2026-12-02', -90)).toBe('2026-09-03')
})

test('Needs attention issue groups: assigned not ready, to triage, untouched for 90 days', () => {
  // wf:contract: not ready = `missing` not empty (only assigned issues carry it); to triage = no assignee and no milestone;
  // wf:contract: untouched = updatedAt before today − 90 days. An issue may sit in more than one group (issue #115).
  const issues = [
    issue(1, { assignees: ['dgpaci'], missing: ['Why'] }),
    issue(2),
    issue(3, { milestone: 'v1' }),
    issue(4, { assignees: ['dgpaci'], updatedAt: '2026-09-02' }),
    issue(5, { updatedAt: '2026-09-03' }),
  ]
  const groups = getIssueGroups(issues, '2026-12-02')
  expect(groups.notReady.map(one => one.number)).toEqual([1])
  expect(groups.toTriage.map(one => one.number)).toEqual([2, 5])
  expect(groups.untouched.map(one => one.number)).toEqual([4])
})
