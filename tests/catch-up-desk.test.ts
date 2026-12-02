import { expect, test } from 'claude-code/testing'

import { renderBoard } from '../hooks/board'

test('Needs attention lists the days not logged and writes each one only on its own Yes', async () => {
  // wf:contract: With the helper, Needs attention carries a fourth box, Days not logged, read from GET /catchup on load and after each
  // wf:contract: fresh desk. A day's Catch up… previews its forge events with `{ kind: 'log-events', project, date }` on /action and
  // wf:contract: its time with `op: 'show'` on /timesheet; each is written only on its own Yes, never while the clock adds time to the day.
  const page = renderBoard({ projects: [], refreshedAt: 0, errors: [] })
  const script = page.slice(page.lastIndexOf('<script>') + 8, page.lastIndexOf('</script>'))
  expect(script).toContain('return [riskBox, dueBox, issueBox, daysBox(p)]')
  expect(script).toContain("fetch('/catchup', { cache: 'no-store' })")
  expect(script).toContain("readClock()\nreadCatchUp()\nreadToken()")
  expect(script).toContain("const ask = { kind: 'log-events', project: p.path, date: d.date }")
  expect(script).toContain("post(Object.assign({ op: 'show' }, ask), '/timesheet')")
  expect(script).toContain("post(Object.assign({ op: 'write', hash: draft.hash, replace: draft.existing.length > 0 }, ask), '/timesheet')")
  expect(script).toContain('cards.push(draft.clockRunning ? el(')
  expect(script).not.toContain('${')
})
