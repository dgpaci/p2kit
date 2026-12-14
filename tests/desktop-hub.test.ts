import { expect, test } from 'claude-code/testing'

import { findApps, limitExec, makeMountedDesktop, mergeBadge, mergeTray, withMount } from '../artifact/hub'

const HOME = '/h'

function memoryBackend(files: Record<string, string>) {
  const isDir = (path: string) => Object.keys(files).some(f => f.startsWith(`${path}/`))
  return {
    home: HOME,
    readFile: async (path: string) => {
      if (!(path in files)) throw new Error(`ENOENT: ${path}`)
      return files[path]
    },
    readdir: async () => [],
    exists: async (path: string) => path in files || isDir(path),
    exec: async () => ({ stdout: '', stderr: '', code: 1 }),
  }
}

test('the hub mounts only timesheet and forge-desk, found in the dev plugin dirs first, then the installed plugins', async () => {
  const backend = memoryBackend({
    [`${HOME}/.claude/settings.json`]: JSON.stringify({ env: { CLAUDE_CODE_PLUGIN_DIRS: '/dev/forge-desk:/dev/p2kit:~/other' } }),
    [`${HOME}/.claude/plugins/installed_plugins.json`]: JSON.stringify({ plugins: {
      'timesheet@market': [{ installPath: '/cache/timesheet/1.0' }],
      'forge-desk@market': [{ installPath: '/cache/forge-desk/1.0' }],
    } }),
    '/dev/forge-desk/.claude-plugin/plugin.json': JSON.stringify({ name: 'forge-desk' }),
    '/dev/forge-desk/artifact/dist/index.html': '<html>',
    '/dev/p2kit/.claude-plugin/plugin.json': JSON.stringify({ name: 'p2kit' }),
    '/dev/p2kit/artifact/index.html': '<html>',
    [`${HOME}/other/.claude-plugin/plugin.json`]: JSON.stringify({ name: 'stranger' }),
    [`${HOME}/other/artifact/index.html`]: '<html>',
    '/cache/timesheet/1.0/.claude-plugin/plugin.json': JSON.stringify({ name: 'timesheet' }),
    '/cache/timesheet/1.0/artifact/index.html': '<html>',
    '/cache/forge-desk/1.0/.claude-plugin/plugin.json': JSON.stringify({ name: 'forge-desk' }),
    '/cache/forge-desk/1.0/artifact/dist/index.html': '<html>',
  })
  expect(await findApps(backend)).toEqual([
    { name: 'timesheet', label: 'Timesheet', root: '/cache/timesheet/1.0', page: '/cache/timesheet/1.0/artifact/index.html' },
    { name: 'forge-desk', label: 'Forge desk', root: '/dev/forge-desk', page: '/dev/forge-desk/artifact/dist/index.html' },
  ])
  expect(await findApps(memoryBackend({}))).toEqual([])
})

test('one menu bar item: the titles side by side, one submenu per app, a name-only title left to the icon', async () => {
  const open = () => {}
  const merged = mergeTray([
    { label: 'Timesheet', ask: { title: '0:42', toolTip: 'Clock running on anaci', menu: [{ label: 'Stop' }] } },
    { label: 'Forge desk', ask: { title: '3', toolTip: '3 waiting on you', menu: [{ label: 'Refresh now' }] } },
  ], open, 'data:icon')
  expect(merged).toEqual({
    icon: 'data:icon', iconIsTemplate: true, title: '0:42 · 3', toolTip: 'Timesheet: Clock running on anaci — Forge desk: 3 waiting on you',
    menu: [
      { label: 'Open p2kit desk', click: open },
      { label: 'Timesheet · 0:42', submenu: [{ label: 'Stop' }] },
      { label: 'Forge desk · 3', submenu: [{ label: 'Refresh now' }] },
    ],
  })
  const idle = mergeTray([{ label: 'Timesheet', ask: { title: 'Timesheet', menu: [{ label: 'Open Timesheet' }] } }, { label: 'Forge desk', ask: null }], open, 'i')
  expect(idle.title).toBeUndefined()
  expect(idle.menu.map(item => item.label)).toEqual(['Open p2kit desk', 'Timesheet'])
  expect(mergeBadge(['', '3', '1'])).toBe('3·1')
})

test('a mounted page keeps files, commands and permissions, but the window, Dock icon, badge and menu bar go to the hub', async () => {
  const calls: string[] = []
  const desktop = {
    fs: { readFile: async () => 'x' }, childProcess: {}, os: {}, permissions: { state: async () => 'granted' },
    window: { show: async () => { calls.push('show') }, getBounds: async () => ({ width: 10, height: 20 }) },
    Menu: { popup: async () => {} },
  }
  const hub = { select: (name: string) => calls.push(`select ${name}`), tray: (name: string, ask: unknown) => calls.push(`tray ${name} ${JSON.stringify(ask)}`), badge: (name: string, text: string) => calls.push(`badge ${name} ${text}`) }
  const mounted = makeMountedDesktop(desktop, 'timesheet', hub)
  expect(mounted.fs).toBe(desktop.fs)
  expect(mounted.permissions).toBe(desktop.permissions)
  expect(await mounted.install.state()).toBe('installed')
  expect((await mounted.window.setOptions({ width: 1 })).reloading).toBe(false)
  expect(await mounted.app.dock.setIcon('data:')).toEqual({ written: false })
  await mounted.window.show()
  await mounted.app.dock.setBadge('2')
  await mounted.tray.set({ title: '0:42' })
  await mounted.tray.remove()
  expect(calls).toEqual(['select timesheet', 'show', 'badge timesheet 2', 'tray timesheet {"title":"0:42"}', 'tray timesheet null'])
})

test('a mounted page gets claude.use answering the filtered desktop and the srcdoc history fix, first in its head', async () => {
  const page = withMount('<!doctype html><html><head><title>T</title></head><body></body></html>', 'forge-desk')
  expect(page.indexOf('parent.p2kitHub.desktopFor(n)')).toBeLessThan(page.indexOf('<title>'))
  expect(page).toContain('const n="forge-desk"')
  expect(page).toContain('about:srcdoc')
  // Its links go to the hub, which opens them in the browser: the app does not for a link clicked inside a frame.
  expect(page).toContain('parent.p2kitHub?.openLink(h)')
})

test('every command of the app waits its turn in one queue, so the 32 slots of the artifact are never exceeded', async () => {
  let running = 0, peak = 0
  const release: (() => void)[] = []
  const exec = limitExec(async (n: number) => {
    running++; peak = Math.max(peak, running)
    await new Promise<void>(resolve => release.push(resolve))
    running--
    return n
  }, 3)
  const all = Promise.all(Array.from({ length: 10 }, (_, n) => exec(n)))
  while (release.length || running) { await new Promise(r => setTimeout(r, 0)); release.shift()?.() }
  expect(await all).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  expect(peak).toBe(3)
  const shared = async () => 'ok'
  const mounted = makeMountedDesktop({ childProcess: { exec: async () => 'direct' } }, 'forge-desk', { select() {}, tray() {}, badge() {} }, shared)
  expect(await mounted.childProcess.exec('gh api x')).toBe('ok')
})
