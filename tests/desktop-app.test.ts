import { expect, test } from 'claude-code/testing'

import { makeDesk } from '../artifact/engine'
import { runAction } from '../artifact/actions'
import { openApp } from '../hooks/app'

const HOME = '/h'
const ROOT = '/h/proj'
const WP = (id: string, extra = '') => `---\nid: ${id}\ntitle: Work ${id}\nproduct: work-package\nstage: 1\nstatus: authorized\n${extra}---\n\n# ${id}\n`

/** An in-memory home with one registered project; git and every other command fail, so no forge is read. */
function setUpHome() {
  const files: Record<string, string> = {
    [`${HOME}/.config/p2kit/projects.yaml`]: 'projects:\n  - path: ~/proj\n',
    [`${ROOT}/.pm/project.yaml`]: 'name: Proj\nstage: { current: 1 }\n',
    [`${ROOT}/.pm/work-packages/WP-01.md`]: WP('WP-01', 'horizon: now\nrank: 1\n'),
    [`${ROOT}/.pm/work-packages/WP-02.md`]: WP('WP-02'),
  }
  const isDir = (path: string) => Object.keys(files).some(f => f.startsWith(`${path}/`))
  const backend = {
    home: HOME,
    readFile: async (path: string) => {
      if (!(path in files)) throw new Error(`ENOENT: ${path}`)
      return files[path]
    },
    readdir: async (path: string) => [...new Set(Object.keys(files).filter(f => f.startsWith(`${path}/`)).map(f => f.slice(path.length + 1).split('/')[0]))]
      .map(name => ({ name, isDirectory: isDir(`${path}/${name}`) })),
    exists: async (path: string) => path in files || isDir(path),
    exec: async () => ({ stdout: '', stderr: 'not here', code: 1 }),
    writeFile: async (path: string, text: string) => { files[path] = text },
    mkdir: async () => {},
    rename: async (from: string, to: string) => { files[to] = files[from]; delete files[from] },
    open: async () => {},
  }
  return { files, backend }
}

const post = (body: unknown) => ({ method: 'POST', body: JSON.stringify(body) })

test('the app serves the board with its bridge and answers the helper routes it does not have with 501', async () => {
  const { backend } = setUpHome()
  const desk = makeDesk(backend)
  await desk.refresh(false)
  expect(desk.state.count).toBe(1)
  const page = await desk.route('/')
  expect(page.body).toContain('window.P2KIT_SERVER = {"token":"app"}')
  expect(page.body).toContain('parent.p2kitDesk.fetch')
  // The board's navigation calls replaceState('#route'), which throws in a srcdoc frame unless the bridge rewrites it.
  expect(page.body).toContain('about:srcdoc')
  expect(JSON.parse((await desk.route('/desk.json')).body).refreshedAt).toBe(desk.state.refreshedAt)
  expect((await desk.route('/clock', post({}))).status).toBe(501)
  expect((await desk.route('/session', post({}))).status).toBe(501)
})

test('a link clicked in the board opens in the browser, a /doc link as the document rendered by the plugin; others stay', async () => {
  const { files, backend } = setUpHome()
  files[`${HOME}/.claude/settings.json`] = JSON.stringify({ env: { CLAUDE_CODE_PLUGIN_DIRS: '/dev/p2kit' } })
  files['/dev/p2kit/.claude-plugin/plugin.json'] = JSON.stringify({ name: 'p2kit' })
  files['/dev/p2kit/server/doc_page.py'] = ''
  files[`${ROOT}/.pm/brief.md`] = '# Brief\n'
  const urls: string[] = [], opened: string[] = [], commands: string[] = []
  const desk = makeDesk({
    ...backend,
    exec: async (command: string) => { commands.push(command); return { stdout: command.includes('python3') ? '<html>brief</html>' : '', stderr: '', code: command.includes('python3') ? 0 : 1 } },
    open: async (path: string) => { opened.push(path) },
    openUrl: async (url: string) => { urls.push(url) },
  })
  await desk.refresh(false)
  expect((await desk.route('/')).body).toContain("parent.p2kitHub?.openLink(h)")
  expect(desk.openLink('https://hub.genro.com/softwell/x/pulls/46')).toBe(true)
  expect(urls).toEqual(['https://hub.genro.com/softwell/x/pulls/46'])
  expect(desk.openLink(`/doc?path=${encodeURIComponent(`${ROOT}/.pm/brief.md`)}`)).toBe(true)
  await new Promise(resolve => setTimeout(resolve, 0))
  const page = `${HOME}/.claude/p2kit/docs/h_proj_.pm_brief.md.html`
  expect(commands.find(c => c.includes('python3'))).toContain(' /dev/p2kit/server /h/proj/.pm/brief.md')
  expect(files[page]).toBe('<html>brief</html>')
  expect(opened).toEqual([page])
  // A document outside the registered projects is taken but never read; a file link or a route keeps its own handler.
  expect(desk.openLink(`/doc?path=${encodeURIComponent('/etc/x.md')}`)).toBe(true)
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(opened).toEqual([page])
  expect(desk.openLink('file:///h/proj/.pm/pid.md')).toBe(false)
  expect(desk.openLink('#/h/proj')).toBe(false)
})

test('a .pm/ action is previewed, then written on its confirm, with the rules of hooks/edits.ts', async () => {
  const { files, backend } = setUpHome()
  const desk = makeDesk(backend)
  await desk.refresh(false)
  const before = files[`${ROOT}/.pm/work-packages/WP-02.md`]
  const answer = JSON.parse((await desk.route('/action', post({ project: ROOT, kind: 'wp-place', target: 'WP-02', horizon: 'now' }))).body)
  expect(answer.preview.summary).toBe('Place WP-02 in Now at rank 2')
  expect(files[`${ROOT}/.pm/work-packages/WP-02.md`]).toBe(before)
  const applied = JSON.parse((await desk.route('/action', post({ project: ROOT, kind: 'wp-place', target: 'WP-02', horizon: 'now', confirm: answer.hash }))).body)
  expect(applied).toEqual({ applied: true, done: ['written'], summary: 'Place WP-02 in Now at rank 2', scope: 'pm' })
  expect(files[`${ROOT}/.pm/work-packages/WP-02.md`]).toContain('horizon: now\nrank: 2\n')
  const refused = await desk.route('/action', post({ project: ROOT, kind: 'wp-place', target: 'WP-02', horizon: 'soon' }))
  expect([refused.status, JSON.parse(refused.body).error]).toEqual([400, 'horizon is now, next or later'])
})

test('a confirm on a file changed since the preview writes nothing; forge actions and unregistered projects are refused', async () => {
  const { files, backend } = setUpHome()
  const roots = [ROOT]
  const request = { project: ROOT, kind: 'log-add', type: 'note', text: 'written by the app' }
  const { hash } = (await runAction(backend, roots, request)) as { hash: string }
  files[`${ROOT}/.pm/registers/daily-log.yaml`] = 'entries:\n'
  await expect(runAction(backend, roots, { ...request, confirm: hash })).rejects.toThrow('changed since the preview: look at it again')
  await expect(runAction(backend, roots, { project: ROOT, kind: 'assign', number: 1, login: 'x', op: 'add' })).rejects.toThrow('assign: not in the desktop app yet')
  await expect(runAction(backend, roots, { project: '/elsewhere', kind: 'wp-status', target: 'WP-01', value: 'completed' })).rejects.toThrow('not a registered project')
  await runAction(backend, roots, { ...request, confirm: ((await runAction(backend, roots, request)) as { hash: string }).hash })
  expect(files[`${ROOT}/.pm/registers/daily-log.yaml`]).toContain("text: 'written by the app'")
})

/** A fake engine for openApp: an in-memory home and a log of the commands run. */
function fakeEngine(files: Record<string, string>, exitCode = 0) {
  const runs: string[][] = []
  const $ = {
    env: { get: async () => HOME },
    fs: { exists: async (path: string) => path in files, read: async (path: string) => files[path] ?? '' },
    process: { run: async (argv: string[]) => { runs.push(argv); return { exitCode, stdout: '', stderr: exitCode ? 'no app' : '' } } },
  }
  return { $: $ as never, runs }
}

test('🖥 opens the installed app, else gives the link to install the user\'s copy, else points at pm-app', async () => {
  const bundle = `${HOME}/Applications/Claude Apps/p2kit desk.app`
  const link = `${HOME}/.claude/p2kit/app.json`
  const installed = fakeEngine({ [bundle]: '' })
  expect(await openApp(installed.$)).toBe('Opened the p2kit desk app.')
  expect(installed.runs).toEqual([['open', bundle]])
  expect(await openApp(fakeEngine({ [bundle]: '' }, 1).$)).toBe('the p2kit desk app did not open: no app')
  const published = fakeEngine({ [link]: JSON.stringify({ slug: 'abc', url: 'https://claude.ai/artifact/abc' }) })
  expect(await openApp(published.$)).toBe('the p2kit desk app is not installed: open https://claude.ai/artifact/abc in the Claude desktop app and choose Install as app')
  expect(published.runs).toEqual([])
  const foreign = fakeEngine({ [link]: JSON.stringify({ slug: 'abc', url: 'https://example.com/x' }) })
  expect(await openApp(foreign.$)).toBe('no p2kit desk app yet: run /p2kit:pm-app to publish your copy, then install it from the Claude desktop app')
})
