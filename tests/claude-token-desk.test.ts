import { expect, test } from 'claude-code/testing'

import { renderBoard } from '../hooks/board'
import { buildProject } from '../hooks/project'

// The test sandbox forbids new Function: the page script is read as text.
const script = () => {
  const page = renderBoard({ projects: [buildProject({ path: '/t/plain', project: 'name: Plain\n', products: [], workPackages: [] }, '2026-11-30')], refreshedAt: 0, errors: [] })
  return page.slice(page.lastIndexOf('<script>') + 8, page.lastIndexOf('</script>'))
}
const bodyOf = (code: string, start: string) => code.split(start)[1].split('\n}\n')[0]

test('Claude token: a failed sign-in in a conversation asks for it, and the desk head keeps it', () => {
  // wf:contract: A conversation whose Claude cannot sign in (an error event with signIn) shows the token field and starts again once it
  // wf:contract: is saved; the token goes to POST /claude-token once and is never read back. The overview head carries the Claude token button.
  const code = script()
  expect(code).toContain("throw Object.assign(new Error(answer.error || 'HTTP ' + res.status), { signIn: Boolean(answer.signIn) })")
  expect(bodyOf(code, 'async function talkDialog(p, title, talk) {')).toContain('if (e.signIn) add(tokenForm(() => talkDialog(p, title, talk)))')
  const form = bodyOf(code, 'function tokenForm(then) {')
  expect(form).toContain("type: 'password'")
  expect(form).toContain("post({ op: 'set', token: input.value }, '/claude-token')")
  expect(bodyOf(code, 'function tokenDialog() {')).toContain("post({ op: 'clear' }, '/claude-token')")
  expect(code).toContain("fetch('/claude-token', { cache: 'no-store' })")
  expect(code).toContain("el('div', { className: 'head-side' }, tokenButton(), clockBar())")
  expect(code).toContain('\nreadToken()\n')
})
