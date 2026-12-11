import { expect, test } from 'claude-code/testing'

import { renderBoard } from '../hooks/board'
import { buildProject, getHosted, readProjectFiles } from '../hooks/project'
import HOSTED from './fixtures/hosted.mjs'

// A checkout whose .pm/ holds only project.yaml; every file read is recorded.
function getCheckout(files: Record<string, string>) {
  const reads: string[] = []
  const has = (path: string) => Object.keys(files).some(file => file === path || file.startsWith(`${path}/`))
  const $ = {
    fs: {
      exists: async (path: string) => has(path),
      read: async (path: string) => { reads.push(path); return files[path] },
      list: async () => { throw new Error('a hosted project lists nothing') },
    },
    process: { run: async () => ({ exitCode: 1, stdout: '', stderr: '' }) },
  }
  return { $: $ as never, reads }
}

test('a hosted checkout reads project.yaml and nothing else of .pm/', async () => {
  const { $, reads } = getCheckout({ '/p/.pm/project.yaml': HOSTED })
  const files = await readProjectFiles($, '/p')
  expect(reads).toEqual(['/p/.pm/project.yaml'])
  const project = buildProject(files, '2026-12-11')
  expect(project.hosted).toEqual({ desk: 'https://desk.example.com/p/PORTAL', code: 'PORTAL', since: '2026-12-10' })
  expect(project.name).toBe('Customer portal')
  expect(project.workPackages).toEqual([])
})

test('hosted needs a desk; a project without the marker is not hosted', () => {
  expect(getHosted({ code: 'X' })).toBe(null)
  expect(getHosted(undefined)).toBe(null)
  expect(buildProject({ path: '/p', project: 'name: P\n', products: [], workPackages: [] }, '2026-12-11').hosted).toBe(null)
})

test('the browser desk shows a hosted project as a card linking to the desk', () => {
  const project = buildProject({ path: '/p', project: HOSTED, products: [], workPackages: [] }, '2026-12-11')
  const page = renderBoard({ projects: [project], refreshedAt: 0, errors: [] })
  expect(page).toContain('https://desk.example.com/p/PORTAL')
  const script = page.slice(page.lastIndexOf('<script>') + 8, page.lastIndexOf('</script>'))
  expect(script).toContain('p.hosted ? hostedCard(p)')
  expect(script).toContain('filter(x => !x.hosted)')
})
