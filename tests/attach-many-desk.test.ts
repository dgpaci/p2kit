import { expect, test } from 'claude-code/testing'

import { renderBoard } from '../hooks/board'

test('the selection bar attaches the checked items to a work package in one preview', async () => {
  // wf:contract: With the helper, on a project whose .pm/ is the checkout's, the selection bars of the Activity and Team tabs carry
  // wf:contract: an Attach to… select listing the open work packages of the current stage; picking one previews a `wp-attach`
  // wf:contract: request with the checked items. The preview lists the items, those left out and the file or milestone change.
  const page = renderBoard({ projects: [], refreshedAt: 0, errors: [] })
  const script = page.slice(page.lastIndexOf('<script>') + 8, page.lastIndexOf('</script>'))
  expect(script).toContain("if (wp) act(p, { kind: 'wp-attach', wp, numbers })")
  expect(script.split('attachManyControl(p, sel.numbers())').length).toBe(3)
  expect(script).toContain("if (preview.kind === 'wp-attach-items' || preview.kind === 'wp-attach-milestone') {")
  expect(script).toContain('if (!canWrite(p)) return null')
  expect(script).not.toContain('${')
})
