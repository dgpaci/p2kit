import { expect, mock, test } from 'claude-code/testing'

// Two registered projects with a stage: Portal with an uncovered high risk (a red signal), Kit with nothing to act on.
const FILES: Record<string, string> = {
  '/h/.config/p2kit/projects.yaml': 'projects:\n  - path: /src/portal\n  - path: /src/kit\n',
  '/src/portal/.pm/project.yaml': 'name: Portal\nstatus: delivery\nstage: { current: 2, name: Build }\n',
  '/src/portal/.pm/work-packages/WP-01.md': '---\nid: WP-01\ntitle: Login\nstage: 2\nstatus: completed\n---\n',
  '/src/portal/.pm/work-packages/WP-02.md': '---\nid: WP-02\ntitle: Export\nstage: 2\nstatus: in-progress\n---\n',
  '/src/portal/.pm/registers/risks.yaml': 'risks:\n  - { id: R-1, title: API change, probability: high, impact: high, status: open }\n',
  '/src/portal/.pm/registers/lessons.yaml': "actions:\n  - { id: A-001, date: 2026-11-21, text: 'pair on the payment API' }\n",
  '/src/kit/.pm/project.yaml': 'name: Kit\nstatus: delivery\nstage: { current: 1, name: Start }\n',
  '/src/kit/.pm/work-packages/WP-01.md': '---\nid: WP-01\ntitle: Setup\nstage: 1\nstatus: in-progress\n---\n',
}
const DIRS: Record<string, string[]> = {
  '/src/portal/.pm': ['project.yaml', 'work-packages', 'registers'],
  '/src/portal/.pm/work-packages': ['WP-01.md', 'WP-02.md'],
  '/src/portal/.pm/registers': ['risks.yaml', 'lessons.yaml'],
  '/src/kit/.pm': ['project.yaml', 'work-packages'],
  '/src/kit/.pm/work-packages': ['WP-01.md'],
}
const RUN = { command: 'pm-desk', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } } as const
const pane = (surface: 'desktop' | 'terminal') => ({
  plugin: 'p2kit',
  component: 'Pane',
  requestId: 'p2kit-desk',
  surface,
  props: { title: 'Project desk', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const)

function mockDesk(on: Parameters<Parameters<typeof test>[1]>[1]) {
  mock.store(on)
  mock.clock(on)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('env.get', () => ({ value: '/h' }))
  on('fs.exists', (_, e) => ({ value: e.path in FILES || e.path in DIRS }))
  on('fs.read', (_, e) => ({ value: FILES[e.path] }))
  on('fs.list', (_, e) => ({
    value: (DIRS[e.path] ?? []).map(name => ({ name, kind: name.includes('.') ? 'file' as const : 'dir' as const, size: 0, mtimeMs: 0, isLink: false })),
  }))
  on('fs.write', () => ({ value: undefined }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
}

test('on Desktop the list draws one dim bordered card per project with an Svg stage bar, red only in the signals', async ($, on) => {
  // wf:contract: desktop mount of the list: one Svg with a non-empty alt per project with a stage bar, cards with borderStyle,
  // wf:contract: no ▓░ text bar; every card has a dim border, red only in the signal text; ▸ (`fold:<path>`) unfolds Open session.
  mockDesk(on)
  await $.command.run(RUN)
  const ui = await $.ui.mount(pane('desktop'))

  expect(await ui.find({ type: 'Text', text: 'Projects · 2' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'refresh' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'browser' })).toBeTruthy()
  const bars = (await ui.findAll({ type: 'Svg' })).map(svg => svg.props.alt)
  expect(bars).toEqual(['1 of 2 work packages completed', '0 of 1 work packages completed'])
  expect(await ui.find({ type: 'Text', text: /▓|░/ })).toBeFalsy()

  const cards = (await ui.findAll({ type: 'Box' })).filter(box => box.props.borderStyle)
  expect(cards.map(card => card.props.borderStyle)).toEqual(['round', 'round'])
  expect(cards.map(card => [card.props.borderColor, card.props.borderDimColor])).toEqual([[undefined, true], [undefined, true]])
  expect((await ui.find({ type: 'Text', text: '1 high risk' }))?.props.color).toBe('red')
  expect(await ui.find({ type: 'Text', text: 'nothing to act on' })).toBeTruthy()

  expect(await ui.find({ type: 'Button', key: 'session:/src/kit' })).toBeFalsy()
  await ui.press({ key: 'fold:/src/kit' })
  expect(await ui.find({ type: 'Button', key: 'session:/src/kit' })).toBeTruthy()
  await ui.press({ key: 'fold:/src/portal' })
  expect(await ui.find({ type: 'Button', key: 'session:/src/kit' })).toBeFalsy()
  expect(await ui.find({ type: 'Button', key: 'session:/src/portal' })).toBeTruthy()
  await ui.unmount()
})

test('in the terminal the list keeps the same lines without borders, Svg or Select, the stage bar as ▓░ text', async ($, on) => {
  // wf:contract: terminal mount of the list: no Svg, no Select, no Box with borderStyle; the ▓░ text bar present; the same keys.
  mockDesk(on)
  await $.command.run(RUN)
  const ui = await $.ui.mount(pane('terminal'))

  expect(await ui.findAll({ type: 'Svg' })).toHaveLength(0)
  expect(await ui.findAll({ type: 'Select' })).toHaveLength(0)
  expect((await ui.findAll({ type: 'Box' })).filter(box => box.props.borderStyle)).toHaveLength(0)
  expect(await ui.find({ type: 'Text', text: '▓▓▓▓▓░░░░░ 1/2 WP' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'open:/src/portal', text: 'Portal' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'fold:/src/portal' })).toBeTruthy()
  await ui.unmount()
})

test('on Desktop the project view reaches the other tabs through the More select, and Needs attention opens one row at a time', async ($, on) => {
  // wf:contract: desktop mount of the project view: a Select `tab:more` with the four options; ui.select on it switches the view;
  // wf:contract: a pressed Needs attention row shows its lines and the others stay folded. Registers picks one register through the
  // wf:contract: Select `register` (labels "<Register> · <sub>"), the first non-empty by default; ui.select on it shows that register's entries.
  mockDesk(on)
  await $.command.run(RUN)
  const ui = await $.ui.mount(pane('desktop'))
  await ui.press({ key: 'open:/src/portal' })

  expect(await ui.find({ type: 'Button', key: 'back', text: 'Projects' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'session' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'tab:recap', text: 'Overview' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'tab:wps', text: 'Work' })).toBeTruthy()
  const more = await ui.find({ type: 'Select', key: 'tab:more' })
  expect(more?.props.options.map((one: { value: string }) => one.value)).toEqual(['activity', 'documents', 'registers', 'metrics'])
  expect(await ui.find({ type: 'Button', key: 'tab:activity' })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: '1/2' })).toBeTruthy()

  expect(await ui.find({ type: 'Text', text: /R-1 \[9\] API change/ })).toBeFalsy()
  await ui.press({ key: 'fold:risks' })
  expect((await ui.find({ type: 'Text', text: /R-1 \[9\] API change/ }))?.props.color).toBe('red')
  expect(await ui.find({ type: 'Text', text: 'A-001 pair on the payment API' })).toBeFalsy()
  await ui.press({ key: 'fold:due' })
  expect(await ui.find({ type: 'Text', text: 'A-001 pair on the payment API' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /R-1 \[9\] API change/ })).toBeFalsy()

  await ui.select({ key: 'tab:more', value: 'registers' })
  const register = await ui.find({ type: 'Select', key: 'register' })
  expect(register?.props.options.map((one: { label: string }) => one.label)).toEqual(['Risks · 1 open', 'Lessons · 1 open actions'])
  expect(register?.props.value).toBe('risks')
  expect(await ui.find({ type: 'Text', text: /^API change$/ })).toBeTruthy()
  expect((await ui.find({ type: 'Select', key: 'tab:more' }))?.props.value).toBe('registers')
  await ui.select({ key: 'register', value: 'lessons' })
  expect(await ui.find({ type: 'Text', text: /^A-001 · pair on the payment API/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^API change$/ })).toBeFalsy()
  await ui.press({ key: 'tab:recap' })
  expect(await ui.find({ type: 'Select', key: 'register' })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: 'Needs attention' })).toBeTruthy()
  await ui.unmount()
})

test('in the terminal the project view draws the More tabs as buttons, with no Select, Svg or border', async ($, on) => {
  // wf:contract: terminal mount of the project view: buttons tab:activity, tab:documents, tab:registers, tab:metrics; no Select. Board and
  // wf:contract: Registers draw no Select and no Svg either: the registers are buttons `register:<id>`.
  mockDesk(on)
  await $.command.run(RUN)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'open:/src/portal' })

  for (const id of ['activity', 'documents', 'registers', 'metrics']) expect(await ui.find({ type: 'Button', key: `tab:${id}` })).toBeTruthy()
  expect(await ui.findAll({ type: 'Select' })).toHaveLength(0)
  expect(await ui.findAll({ type: 'Svg' })).toHaveLength(0)
  expect((await ui.findAll({ type: 'Box' })).filter(box => box.props.borderStyle)).toHaveLength(0)
  await ui.press({ key: 'tab:registers' })
  expect(await ui.find({ type: 'Button', key: 'register:risks', text: 'Risks · 1 open' })).toBeTruthy()
  await ui.press({ key: 'register:lessons' })
  expect(await ui.find({ type: 'Text', text: /^A-001 · pair on the payment API/ })).toBeTruthy()
  expect(await ui.findAll({ type: 'Select' })).toHaveLength(0)
  expect(await ui.findAll({ type: 'Svg' })).toHaveLength(0)
  await ui.press({ key: 'tab:board' })
  expect(await ui.findAll({ type: 'Select' })).toHaveLength(0)
  expect(await ui.findAll({ type: 'Svg' })).toHaveLength(0)
  await ui.unmount()
})
