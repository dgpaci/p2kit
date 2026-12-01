import { expect, test } from 'claude-code/testing'

import { renderBoard } from '../hooks/board'
import { buildProject } from '../hooks/project'

// The test sandbox forbids new Function: the page script is read as text.
const script = () => {
  const page = renderBoard({ projects: [buildProject({ path: '/t/plain', project: 'name: Plain\n', products: [], workPackages: [] }, '2026-11-30')], refreshedAt: 0, errors: [] })
  return page.slice(page.lastIndexOf('<script>') + 8, page.lastIndexOf('</script>'))
}
const bodyOf = (code: string, start: string) => code.split(start)[1].split('\n}\n')[0]

test('Claude token: a failed sign-in in Draft with Claude asks for it, and the desk head keeps it', () => {
  // wf:contract: A draft refused with signIn shows the token field in the dialog and drafts again once it is saved; the token goes
  // wf:contract: to POST /claude-token once and is never read back. The overview head carries the Claude token button.
  const code = script()
  expect(code).toContain("throw Object.assign(new Error(answer.error || 'HTTP ' + res.status), { signIn: Boolean(answer.signIn) })")
  expect(bodyOf(code, 'function draftControl(p, draft) {')).toContain('if (failure && failure.signIn) return status.replaceChildren(')
  expect(bodyOf(code, 'function draftControl(p, draft) {')).toContain('tokenForm(() => button.onclick())')
  const form = bodyOf(code, 'function tokenForm(then) {')
  expect(form).toContain("type: 'password'")
  expect(form).toContain("post({ op: 'set', token: input.value }, '/claude-token')")
  expect(bodyOf(code, 'function tokenDialog() {')).toContain("post({ op: 'clear' }, '/claude-token')")
  expect(code).toContain("fetch('/claude-token', { cache: 'no-store' })")
  expect(code).toContain("el('div', { className: 'head-side' }, tokenButton(), clockBar())")
  expect(code).toContain('\nreadToken()\n')
})
