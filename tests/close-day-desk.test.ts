import { expect, test } from 'claude-code/testing'

import { renderBoard } from '../hooks/board'

test('the project head closes a day of time from the desk, shown before written', async () => {
  // wf:contract: With the helper, on a project whose .pm/ is the checkout's, the project head carries Close the day…: it posts
  // wf:contract: `{ op: 'show', project, date }` to /timesheet and shows the lines, the total and the file; Write posts `op: 'write'`
  // wf:contract: with the draft's hash (replace when the day is already there), never while the clock still adds time to the day.
  // wf:contract: On Forgejo, Send to Forgejo posts `op: 'push'` only on its own click, after the write.
  const page = renderBoard({ projects: [], refreshedAt: 0, errors: [] })
  const script = page.slice(page.lastIndexOf('<script>') + 8, page.lastIndexOf('</script>'))
  expect(script).toContain("el('div', { className: 'head-side' }, clockBar(), closeDayButton(p), commitButton(p), sessionLink(p))")
  expect(script).toContain("post({ op: 'show', project: p.path, date: day }, '/timesheet')")
  expect(script).toContain("post({ op: 'write', project: p.path, date: day, hash: draft.hash, replace: draft.existing.length > 0 }, '/timesheet')")
  expect(script).toContain("draft.clockRunning ? null : el('button', { className: 'primary'")
  expect(script).toContain("draft.forge === 'forgejo' ? el('button', { className: 'primary', textContent: 'Send to Forgejo', onclick: send }) : null")
  expect(script).not.toContain('${')
})
