import { expect, test } from 'claude-code/testing'

import { renderBoard } from '../hooks/board'

test('a POST to a helper that is gone says how to get one back, not the browser text', async () => {
  // The helper stops on a reload of p2kit while the page stays open: fetch rejects with "Failed to fetch" (Chrome) or
  // "Load failed" (Safari). Every POST of the actions and the clock goes through one send(), which turns that rejection
  // into the helper-gone message; the answers of a running helper keep their own errors.
  const page = renderBoard({ projects: [], refreshedAt: 0, errors: [] })
  const script = page.slice(page.lastIndexOf('<script>') + 8, page.lastIndexOf('</script>'))
  expect(script).toContain('Open the desk again with 🌐 in the pane.')
  expect(script).toContain('throw new Error(HELPER_GONE)')
  expect(script).toContain('const res = await send(path, body)')
  expect(script).toContain("const res = await send('/clock', body)")
  expect(script.match(/method: 'POST'/g)?.length).toBe(3)
})
