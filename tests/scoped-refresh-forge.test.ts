import { expect, mock, test } from 'claude-code/testing'

const NOW = Date.parse('2026-11-30T12:00:00Z')
const STAMP = '/h/.claude/p2kit/desk-changed.json'
const FILES: Record<string, string> = {
  '/h/.config/p2kit/projects.yaml': 'projects:\n  - path: /t/a\n  - path: /t/b\n',
  '/t/a/.pm/project.yaml': 'name: A\n',
  '/t/b/.pm/project.yaml': 'name: B\n',
}
const ORIGINS: Record<string, string> = { '/t/a': 'git@github.com:acme/a.git\n', '/t/b': 'git@github.com:acme/b.git\n' }

test('a desk write reads again only the forge it wrote to, never the flow', async ($, on) => {
  // wf:contract: After a desk action the helper stamps ~/.claude/p2kit/desk-changed.json with `forgeAt`, per project, its last
  // wf:contract: write to the forge. A session whose last read is older forces the open items and work-package forge state of
  // wf:contract: those projects only: the other projects and every project's closed-item flow keep their caches.
  // wf:contract: A write to .pm/ only (scope pm) forces nothing.
  const gh: string[] = []
  mock.store(on)
  const clock = mock.clock(on)
  await clock.set(NOW)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'pm-desk' } }))
  on('env.get', () => ({ value: '/h' }))
  on('fs.exists', (_, e) => ({ value: e.path in FILES }))
  on('fs.read', (_, e) => ({ value: FILES[e.path] ?? '' }))
  on('fs.list', () => ({ value: [] }))
  on('fs.write', () => ({ value: undefined }))
  on('http.fetch', () => ({ value: { status: 404, ok: false, headers: {}, text: '' } }))
  on('process.run', (_, e) => {
    const answer = (exitCode: number, stdout = '') => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    if (e.argv[0] === 'gh') {
      gh.push(e.argv[2] ?? '')
      return answer(0, '[]')
    }
    const path = e.argv[2] ?? ''
    if (e.argv.slice(3).join(' ') === 'remote get-url origin') return ORIGINS[path] ? answer(0, ORIGINS[path]) : answer(2)
    return answer(1)
  })
  const reads = (repo: string, state: 'open' | 'closed') => gh.filter(path => path.startsWith(`repos/acme/${repo}/`) && path.includes(`state=${state}`)).length

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()
  const first = { aOpen: reads('a', 'open'), bOpen: reads('b', 'open'), aClosed: reads('a', 'closed'), bClosed: reads('b', 'closed') }
  expect(first.aOpen).toBeGreaterThan(0)
  expect(first.aClosed).toBeGreaterThan(0)

  // Another session's helper wrote to A's forge after this read: the next refresh reads A's open items again, nothing else.
  FILES[STAMP] = JSON.stringify({ at: NOW + 30 * 1000, project: '/t/a', scope: 'forge', forgeAt: { '/t/a': NOW + 30 * 1000 } })
  await clock.advance(60 * 1000)
  expect(reads('a', 'open')).toBe(2 * first.aOpen)
  expect(reads('b', 'open')).toBe(first.bOpen)
  expect(reads('a', 'closed')).toBe(first.aClosed)
  expect(reads('b', 'closed')).toBe(first.bClosed)

  // A later .pm/ write to B keeps A's older forge stamp: nothing is forced, within the cache nothing is read.
  FILES[STAMP] = JSON.stringify({ at: NOW + 90 * 1000, project: '/t/b', scope: 'pm', forgeAt: { '/t/a': NOW + 30 * 1000 } })
  const before = gh.length
  await clock.advance(60 * 1000)
  expect(gh.length).toBe(before)
})
