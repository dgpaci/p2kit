// The p2kit desk app as the one app of the user's desk plugins: it mounts the desktop app pages of timesheet and
// forge-desk, when those plugins are there, each in a frame of its own with a filtered `desktop` API, and gathers their
// menu bar items into one. The mounted pages are not changed: they run as if installed on their own.
import type { Backend } from './engine'

/** The plugins whose desktop app the hub mounts, with where their page lies in the plugin. Only these: a mounted page runs
 *  with the hub's full access, so the list is closed. */
export const MOUNTABLE: Record<string, { label: string; pages: string[] }> = {
  timesheet: { label: 'Timesheet', pages: ['artifact/index.html'] },
  'forge-desk': { label: 'Forge desk', pages: ['artifact/dist/index.html', 'artifact/index.html'] },
}

export type MountedApp = { name: string; label: string; root: string; page: string }

const readJson = async (backend: Backend, path: string): Promise<any> => {
  try {
    return JSON.parse(await backend.readFile(path))
  } catch {
    return undefined
  }
}

/**
 * The plugin folders Claude Code loads: `CLAUDE_CODE_PLUGIN_DIRS` of ~/.claude/settings.json (a development checkout wins),
 * then the install paths of ~/.claude/plugins/installed_plugins.json.
 */
export async function getPluginRoots(backend: Backend): Promise<string[]> {
  const settings = await readJson(backend, `${backend.home}/.claude/settings.json`)
  const dirs = String(settings?.env?.CLAUDE_CODE_PLUGIN_DIRS ?? '').split(':').map(dir => dir.trim().replace(/^~(?=\/|$)/, backend.home)).filter(Boolean)
  const installed = await readJson(backend, `${backend.home}/.claude/plugins/installed_plugins.json`)
  const paths = Object.values(installed?.plugins ?? {}).flatMap(entries => (Array.isArray(entries) ? entries : []).map(entry => String(entry?.installPath ?? ''))).filter(Boolean)
  return [...new Set([...dirs, ...paths].map(path => path.replace(/\/$/, '')))]
}

/** The mountable apps found among the plugin roots, in MOUNTABLE order; the first root naming a plugin wins. */
export async function findApps(backend: Backend): Promise<MountedApp[]> {
  const found = new Map<string, MountedApp>()
  for (const root of await getPluginRoots(backend)) {
    const name = String((await readJson(backend, `${root}/.claude-plugin/plugin.json`))?.name ?? '')
    if (!(name in MOUNTABLE) || found.has(name)) continue
    for (const page of MOUNTABLE[name].pages) {
      if (await backend.exists(`${root}/${page}`)) {
        found.set(name, { name, label: MOUNTABLE[name].label, root, page: `${root}/${page}` })
        break
      }
    }
  }
  return Object.keys(MOUNTABLE).flatMap(name => (found.has(name) ? [found.get(name)!] : []))
}

// A menu bar item as a mounted page asks for it (the desktop API's TrayOptions, roughly).
export type TrayItem = { label?: string; type?: string; enabled?: boolean; checked?: boolean; href?: string; click?: (...args: unknown[]) => void; submenu?: TrayItem[] }
export type TrayAsk = { icon?: string; iconIsTemplate?: boolean; title?: string; toolTip?: string; menu?: TrayItem[]; click?: () => void }

/**
 * The one menu bar item of the hub from what each mounted page asked: their titles side by side, one submenu per app
 * holding its own menu (or its click), and `open` to bring up the desk. Menu bar titles hold 30 characters, tooltips 100.
 */
export function mergeTray(asks: { label: string; ask: TrayAsk | null }[], open: () => void, icon: string): TrayAsk {
  const live = asks.filter(entry => entry.ask)
  // A page's title that only repeats its app's name says nothing beside the others: the icon stands for it.
  const titleOf = (entry: { label: string; ask: TrayAsk | null }) => { const t = entry.ask!.title?.trim() ?? ''; return t === entry.label ? '' : t }
  const title = live.map(titleOf).filter(Boolean).join(' · ').slice(0, 30)
  const toolTip = live.map(entry => entry.ask!.toolTip ? `${entry.label}: ${entry.ask!.toolTip}` : '').filter(Boolean).join(' — ').slice(0, 100)
  const menu: TrayItem[] = [{ label: 'Open p2kit desk', click: open }]
  for (const entry of live) {
    const { label, ask } = entry
    const name = titleOf(entry) ? `${label} · ${titleOf(entry)}` : label
    if (ask!.menu?.length) menu.push({ label: name, submenu: ask!.menu })
    else if (ask!.click) menu.push({ label: name, click: ask!.click })
  }
  return { icon, iconIsTemplate: true, ...(title ? { title } : {}), ...(toolTip ? { toolTip } : {}), menu }
}

/** The Dock badge from the mounted pages' badges, side by side; 24 characters at most. */
export const mergeBadge = (badges: string[]): string => badges.filter(Boolean).join('·').slice(0, 24)

/** Under the artifact's 32 shared slots, with room for the menu bar item, a menu and a few spawns. */
export const MAX_COMMANDS = 16

/**
 * `exec` queued so that at most `max` commands run at once. Every command of the app, the desk's and the mounted pages',
 * goes through one such queue, since they all draw on the same 32 slots of the artifact: past them `exec` fails EAGAIN.
 */
export function limitExec<A extends unknown[], R>(exec: (...args: A) => Promise<R>, max = MAX_COMMANDS): (...args: A) => Promise<R> {
  let running = 0
  const waiting: (() => void)[] = []
  return async (...args: A) => {
    if (running >= max) await new Promise<void>(resolve => waiting.push(resolve))
    running++
    try {
      return await exec(...args)
    } finally {
      running--
      waiting.shift()?.()
    }
  }
}

export type HubCalls = { select(name: string): void; tray(name: string, ask: TrayAsk | null): void; badge(name: string, text: string): void }

/**
 * The `desktop` API a mounted page sees: files, commands, permissions and the rest go to the hub's own; the window, the
 * Dock icon and the application menu stay the hub's (asked, they do nothing); show brings the page's tab up; the menu bar
 * item and the badge are handed to the hub, which merges them.
 */
export function makeMountedDesktop(desktop: any, name: string, hub: HubCalls, exec?: (...args: any[]) => Promise<any>): any {
  const done = async () => undefined
  return {
    install: { state: async () => 'installed', request: async () => 'installed' },
    permissions: desktop.permissions,
    fs: desktop.fs,
    // The hub's shared queue, when given: a mounted page's commands count against the same slots as the desk's.
    childProcess: exec ? { exec, spawn: (...args: any[]) => desktop.childProcess.spawn(...args) } : desktop.childProcess,
    pty: desktop.pty,
    os: desktop.os,
    shell: desktop.shell,
    screen: desktop.screen,
    notification: desktop.notification,
    globalShortcut: desktop.globalShortcut,
    Menu: { setApplicationMenu: done, popup: (template: unknown) => desktop.Menu.popup(template) },
    window: {
      setOptions: async (options: object) => ({ applied: 'now', reloading: false, options }),
      getOptions: () => desktop.window.getOptions(),
      place: () => desktop.window.getBounds().then((b: { width: number; height: number }) => ({ width: b.width, height: b.height })),
      show: async () => { hub.select(name); await desktop.window.show() },
      hide: done,
      getBounds: () => desktop.window.getBounds(),
      setBounds: done,
      print: () => desktop.window.print(),
      setIgnoreMouseEvents: done,
      setVisibleOnAllWorkspaces: done,
    },
    app: {
      dock: {
        setIcon: async () => ({ written: false }),
        setBadge: async (text: string) => { hub.badge(name, String(text ?? '')); return true },
        setProgress: async () => false,
        setMenu: async () => false,
      },
    },
    tray: {
      set: async (ask: TrayAsk) => { hub.tray(name, ask); return true },
      remove: async () => { hub.tray(name, null) },
    },
  }
}

/**
 * The app opens in the browser only the links clicked in its own page, not in the srcdoc frames of the desk and the mounted
 * pages: a click there on a link to the web, or to a new tab, goes to the hub's `openLink`, which says whether it took it.
 * Caught on the way down, since the board's links stop the click from rising; a link openLink leaves keeps its own handler.
 */
export const LINKS = "document.addEventListener('click',e=>{const a=e.target instanceof Element&&e.target.closest('a[href]');" +
  "if(!a)return;const h=a.getAttribute('href');if((a.target==='_blank'||/^https?:/i.test(h))&&parent.p2kitHub?.openLink(h))e.preventDefault()},true)"

/** A mounted page with what it needs injected first: `claude.use('desktop')` answering the filtered API, the srcdoc
 *  fix for history.replaceState (see engine.ts BRIDGE), and its links opened by the hub. */
export function withMount(html: string, name: string): string {
  const inject = `<script>{const n=${JSON.stringify(name)};window.claude={use:k=>k==='desktop'?Promise.resolve(parent.p2kitHub.desktopFor(n)):parent.claude.use(k)};` +
    `${LINKS};` +
    "const rs=history.replaceState.bind(history);history.replaceState=(s,t,u)=>{try{rs(s,t,u)}catch(e){try{rs(s,t,'about:srcdoc'+(typeof u==='string'&&u.startsWith('#')?u:''))}catch(e2){}}}}</script>"
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, match => `${match}\n${inject}`) : inject + html
}
