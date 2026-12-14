import { expect, mock, test } from 'claude-code/testing'

import { renderBoard } from '../hooks/board'
import { buildProject } from '../hooks/project'
import { getTransferQuestion, getTransferText } from '../hooks/transfer'
import HOSTED from './fixtures/hosted.mjs'

// A project in the repo and one hosted on the web desk; the desk is set up when desks.json is there.
const FILES: Record<string, string> = {
  '/h/.config/p2kit/projects.yaml': 'projects:\n  - path: /src/portal\n  - path: /src/shop\n',
  '/src/portal/.pm/project.yaml': 'name: Portal\ncode: PORTAL\nstatus: delivery\nstage: { current: 1, name: Build }\n',
  '/src/shop/.pm/project.yaml': HOSTED.replace('Customer portal', 'Shop').replace(/PORTAL/g, 'SHOP'),
}
const DESKS = '/h/.config/p2kit/desks.json'
const DIRS: Record<string, { name: string; kind: 'file' | 'dir' }[]> = {
  '/src/portal/.pm': [{ name: 'project.yaml', kind: 'file' }],
}
const PANE = {
  plugin: 'p2kit',
  component: 'Pane',
  requestId: 'p2kit-desk',
  surface: 'desktop',
  props: { title: 'Project desk', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const
const RUN = { command: 'pm-desk', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } } as const
const OK = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })

/** Mounts the pane over the fake files; `answers` maps a move to what desk_transfer.py prints, `replies` answers each question in turn. */
async function mount($: never, on: never, { withDesk = true, answers = {} as Record<string, string[]>, replies = [] as string[] } = {}) {
  const ran: string[][] = []
  const asked: string[] = []
  const has = (path: string) => path in FILES || path in DIRS || (withDesk && path === DESKS)
  const o = on as (event: string, handler: (state: unknown, e: any) => unknown) => void
  mock.store(on)
  mock.clock(on)
  o('ui.open', () => ({ value: { isPlaced: true } }))
  o('env.get', () => ({ value: '/h' }))
  o('fs.exists', (_, e) => ({ value: has(e.path) }))
  o('fs.read', (_, e) => ({ value: FILES[e.path] }))
  o('fs.list', (_, e) => ({ value: (DIRS[e.path] ?? []).map(entry => ({ ...entry, size: 0, mtimeMs: 0, isLink: false })) }))
  o('fs.write', () => ({ value: undefined }))
  o('tool.call', (_, e) => {
    const questions = e.questions as { question: string }[]
    asked.push(questions[0].question)
    return { result: { questions, answers: { [questions[0].question]: replies.shift() ?? 'Cancel' } } }
  })
  o('process.run', (_, e) => {
    if (e.argv[0] !== 'python3') return OK('', 1)
    ran.push(e.argv)
    return OK((answers[e.argv[2]] ?? []).shift() ?? '{"error": "unexpected"}', 1)
  })
  const engine = $ as any
  await engine.command.run(RUN)
  const ui = await engine.ui.mount(PANE)
  return { ui, ran, asked }
}

test('without a web desk set up the cards offer no move', async ($, on) => {
  const { ui } = await mount($ as never, on as never, { withDesk: false })
  await ui.press({ key: 'fold:/src/portal' })
  expect(await ui.find({ type: 'Button', key: 'mirror:/src/portal' })).toBeFalsy()
  expect(await ui.find({ type: 'Button', key: 'pull:/src/shop' })).toBeFalsy()
  await ui.unmount()
})

test('refresh desk from repo runs the mirror at once and asks nothing', async ($, on) => {
  const mirrored = '{"op": "mirror", "desk": "https://desk.example.com", "project": "PORTAL"}'
  const { ui, ran, asked } = await mount($ as never, on as never, { answers: { mirror: [mirrored] } })
  await ui.press({ key: 'fold:/src/portal' })
  expect(await ui.find({ type: 'Button', key: 'push:/src/portal', text: 'Move to desk' })).toBeTruthy()
  await ui.press({ key: 'mirror:/src/portal' })
  expect(asked).toEqual([])
  expect(ran).toHaveLength(1)
  expect(ran[0]!.slice(2)).toEqual(['mirror', '/src/portal', '--home', '/h'])
  expect(ran[0]![1]).toMatch(/\/server\/desk_transfer\.py$/)
  await ui.unmount()
})

test('move to desk is confirmed, and a desk holding the project already asks to replace it', async ($, on) => {
  const refused = '{"error": "the desk answered 422: the desk holds PORTAL already: import it with replace", "needsReplace": true}'
  const moved = '{"op": "push", "desk": "https://desk.example.com", "project": "PORTAL", "removed": 4}'
  const { ui, ran, asked } = await mount($ as never, on as never, { answers: { push: [refused, moved] }, replies: ['Move', 'Replace'] })
  await ui.press({ key: 'fold:/src/portal' })
  await ui.press({ key: 'push:/src/portal' })
  expect(asked[0]).toContain('Move PORTAL to the web desk?')
  expect(asked[1]).toContain('holds PORTAL already')
  expect(ran.map(argv => argv.slice(2))).toEqual([['push', '/src/portal', '--home', '/h'], ['push', '/src/portal', '--home', '/h', '--replace']])
  await ui.unmount()
})

test('a cancelled move runs nothing; bring back is offered on the hosted card', async ($, on) => {
  const { ui, ran, asked } = await mount($ as never, on as never, { replies: ['Cancel'] })
  await ui.press({ key: 'pull:/src/shop' })
  expect(asked[0]).toContain('Bring SHOP back from https://desk.example.com/p/SHOP?')
  expect(ran).toEqual([])
  await ui.unmount()
})

test('the toast says what happened, or the desk error as it is', () => {
  expect(getTransferText('push', { project: 'P', desk: 'https://d', removed: 3 })).toBe('P moved to https://d: 3 files left .pm/, project.yaml carries the marker. Nothing is committed.')
  expect(getTransferText('pull', { project: 'P', written: 9 })).toBe('P back in .pm/: 9 files written, the marker is gone. Nothing is committed.')
  expect(getTransferText('mirror', { error: 'the desk answered 404: not found' })).toBe('Refresh desk from repo: the desk answered 404: not found')
  const project = buildProject({ path: '/p', project: 'name: P\ncode: P\n', products: [], workPackages: [] }, '2026-12-14')
  expect(getTransferQuestion('push', project)).toContain('Nothing is committed.')
})

test('the browser desk offers the moves only with the helper and a desk set up', () => {
  const hosted = buildProject({ path: '/p', project: HOSTED, products: [], workPackages: [] }, '2026-12-14')
  const page = renderBoard({ projects: [hosted], refreshedAt: 0, errors: [] })
  const script = page.slice(page.lastIndexOf('<script>') + 8, page.lastIndexOf('</script>'))
  expect(script).toContain("transferButton(p, 'pull')")
  expect(script).toContain("transferButton(p, 'mirror'), ' ', transferButton(p, 'push')")
  expect(script).toContain("server && desks && desks.configured && !p.pmRef")
  expect(script).toContain("transferPost({ project: p.path, op, replace })")
})
