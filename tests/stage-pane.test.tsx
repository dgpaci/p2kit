import { expect, mock, test } from 'claude-code/testing'

const PLAN = '## Work Plan\n- [x] **Phase 1**: A\n- [x] **Phase 2**: B\n- [x] **Phase 3**: C\n- [>] **Phase 4**: Signature flow\n' +
  '- [ ] **Phase 5**: E\n- [!] **Phase 6**: Broken one\n- [~] **Phase 7**: Waiting\n'
const WPS = '/src/anaci/.pm/work-packages'
const FILES: Record<string, string> = {
  '/h/.config/p2kit/projects.yaml': 'projects:\n  - path: /src/anaci\n',
  '/src/anaci/.pm/project.yaml': 'name: Anaci\nstage: { current: 3, name: Certificate }\n',
  [`${WPS}/WP-02.md`]: '---\nid: WP-02\ntitle: Old header\nstage: 2\nstatus: archived\nissue: 400\nbranch: feature/400-old\n---\n',
  [`${WPS}/WP-03.md`]: '---\nid: WP-03\ntitle: Certificate\nstage: 3\nstatus: in-progress\nissue: 498\nbranch: feature/498-x\n---\n',
}
const DIRS: Record<string, { name: string; kind: 'file' | 'dir' }[]> = {
  '/src/anaci/.pm': [{ name: 'project.yaml', kind: 'file' }, { name: 'work-packages', kind: 'dir' }],
  [WPS]: [{ name: 'WP-02.md', kind: 'file' }, { name: 'WP-03.md', kind: 'file' }],
}
const PANE = {
  plugin: 'p2kit',
  component: 'Pane',
  requestId: 'p2kit-desk',
  surface: 'desktop',
  props: { title: 'Project desk', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const
const RUN = { command: 'pm-desk', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } } as const

test('the desk reads the plan from the branch of each open work package and shows its phases', async ($, on) => {
  // wf:contract: a registered project with current stage 3 and two work packages in .pm/work-packages/: WP-03 (stage 3, in-progress,
  // wf:contract: issue 498, branch feature/498-x) and WP-02 (stage 2, archived, branch feature/400-old);
  // wf:contract: process.run answers the git calls of the loader: rev-parse --verify --quiet, ls-tree -r --name-only, show <ref>:<path>;
  // wf:contract: `git remote get-url origin` answers exit code 2 (no origin), so no forge is read;
  // wf:contract: the local ref feature/498-x missing and origin/feature/498-x present → the plan is read from origin/feature/498-x.
  // wf:contract: Git is read only for work packages neither archived nor cancelled: no git call names feature/400-old.
  // wf:contract: The project card, unfolded (`fold:<path>`), shows the theme row: a phase bar whose alt starts "3 of 7 phases done" and the title "Certificate".
  // wf:contract: After pressing the project's name button (`open:<path>`) and the theme button (`theme:<WP-id>`) the drill-in shows a Text "Work themes" and one card per phase
  // wf:contract: carrying its glyph and "<n> · <title>"; in-progress, failed and blocked phases also name their state.
  // wf:contract: On Desktop the phases draw an Svg segment bar; a terminal mount of the theme view has no Svg.
  // wf:contract: When neither feature/498-x nor origin/feature/498-x resolves, the project shows the error "WP-03: branch feature/498-x not found".
  // wf:contract: The browser board (renderBoard) includes the same phases for the selected project, under a section 'Work themes'.
  let isOriginPresent = true
  const written: Record<string, string> = {}
  const calls: string[] = []
  mock.store(on)
  mock.clock(on)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('env.get', () => ({ value: '/h' }))
  on('fs.exists', (_, e) => ({ value: e.path in FILES || e.path in DIRS }))
  on('fs.read', (_, e) => ({ value: FILES[e.path] }))
  on('fs.list', (_, e) => ({ value: (DIRS[e.path] ?? []).map(entry => ({ ...entry, size: 0, mtimeMs: 0, isLink: false })) }))
  on('fs.write', (_, e) => {
    written[e.path] = e.text
    return { value: undefined }
  })
  on('process.run', (_, e) => {
    const args = e.argv.slice(3).join(' ')
    calls.push(args)
    const answer = (exitCode: number, stdout = '') =>
      ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    if (args === 'remote get-url origin') return answer(2)
    if (args === 'rev-parse --verify --quiet origin/feature/498-x') return answer(isOriginPresent ? 0 : 1, 'abc\n')
    if (args.startsWith('rev-parse')) return answer(1)
    if (args === 'ls-tree -r --name-only origin/feature/498-x -- .phased')
      return answer(0, '.phased/active/498-x/notes.md\n.phased/active/498-x/plan.md\n')
    if (args === 'show origin/feature/498-x:.phased/active/498-x/plan.md') return answer(0, PLAN)
    return answer(1)
  })

  await $.command.run(RUN)
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'fold:/src/anaci' })
  expect((await ui.findAll({ type: 'Svg' })).map(svg => svg.props.alt)).toContainEqual(expect.stringMatching(/^3 of 7 phases done/))
  expect(await ui.find({ type: 'Text', text: 'Certificate' })).toBeTruthy()
  expect(calls.some(args => args.includes('feature/400-old'))).toBe(false)

  await ui.press({ key: 'open:/src/anaci' })
  expect(await ui.find({ type: 'Text', text: /^Work themes · \d+$/ })).toBeTruthy()
  await ui.press({ key: 'theme:WP-03' })
  expect(await ui.find({ type: 'Text', text: '✓' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: '1 · A' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: '4 · Signature flow' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: '6 · Broken one' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: '7 · Waiting' })).toBeTruthy()
  for (const state of ['in-progress', 'failed', 'blocked']) expect(await ui.find({ type: 'Text', text: new RegExp(`^${state}$`) })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^done$/ })).toBeFalsy()
  expect((await ui.findAll({ type: 'Svg' })).map(svg => svg.props.alt)).toContainEqual(expect.stringMatching(/^3 of 7 phases done/))
  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await terminal.findAll({ type: 'Svg' })).toEqual([])
  expect(await terminal.find({ type: 'Text', text: '4 · Signature flow' })).toBeTruthy()
  await terminal.unmount()

  const board = written['/h/.claude/p2kit/desk.html']
  const marker = '<script type="application/json" id="data">'
  const embedded = JSON.parse(board.slice(board.indexOf(marker) + marker.length, board.indexOf('</script>')))
  const theme = embedded.projects[0].themes.find((w: { id: string }) => w.id === 'WP-03')
  expect(theme.delivery.phases.length).toBe(7)
  expect(theme.delivery.phases.map((ph: { title: string }) => ph.title)).toContain('Signature flow')
  expect(theme.delivery.phases.map((ph: { title: string }) => ph.title)).toContain('Broken one')
  expect(board).toContain('Work themes')

  isOriginPresent = false
  await $.command.run(RUN)
  expect(await ui.find({ type: 'Text', text: 'WP-03: branch feature/498-x not found' })).toBeTruthy()
  await ui.unmount()
})
