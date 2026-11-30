import { expect, test } from 'claude-code/testing'

import { renderBoard } from '../hooks/board'

test("the project head commits the project's .pm/ changes alone, shown before committed", async () => {
  // wf:contract: With the helper, on a project whose .pm/ is the checkout's, the project head carries Commit .pm/…: it posts
  // wf:contract: `{ op: 'show', project }` to /commit and shows the branch (warned when it is not the default one), the files, the diff
  // wf:contract: and an editable message; Commit posts `op: 'commit'` with the preview's hash and the message. Push posts `op: 'push'`
  // wf:contract: only on its own click, after the commit.
  const page = renderBoard({ projects: [], refreshedAt: 0, errors: [] })
  const script = page.slice(page.lastIndexOf('<script>') + 8, page.lastIndexOf('</script>'))
  expect(script).toContain("post({ op: 'show', project: p.path }, '/commit')")
  expect(script).toContain("post({ op: 'commit', project: p.path, hash: shown.hash, message: message.value }, '/commit')")
  expect(script).toContain("el('button', { className: 'primary', textContent: 'Push', onclick: push })")
  expect(script).toContain("const offDefault = shown.default && shown.branch !== shown.default")
  expect(script).not.toContain('${')
})
