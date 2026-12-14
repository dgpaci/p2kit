// The p2kit desk desktop app: the loader and the board of hooks/, unchanged, inside a Claude artifact installed as an app.
// The mod's `$` is a shim over a small backend, the artifact's `desktop` API in the app and an in-memory one in the tests;
// it provides only the members loadProjects and renderBoard touch. Built into index.html by build.sh.
import { loadProjects } from '../hooks/project'
import { renderBoard } from '../hooks/board'
import { ActionError, runAction } from './actions'
import { getPluginRoots, LINKS } from './hub'
export { runAction } from './actions'
export { findApps, getPluginRoots, limitExec, makeMountedDesktop, mergeBadge, mergeTray, withMount } from './hub'

export type Backend = {
  home: string
  readFile(path: string): Promise<string>
  readdir(path: string): Promise<{ name: string; isDirectory: boolean }[]>
  exists(path: string): Promise<boolean>
  exec(command: string, options: { input?: string; timeout?: number }): Promise<{ stdout: string; stderr: string; code: number | null }>
}

const quote = (arg: string): string => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", `'\\''`)}'`)
// An installed app does not inherit the login shell's PATH: gh and git live under Homebrew.
const PATH = 'export PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH; '

export function makeEngine(backend: Backend, log: (line: string) => void = console.log): any {
  const run = async (argv: string[], options: { timeoutMs?: number } = {}) => {
    const { stdout, stderr, code } = await backend.exec(PATH + argv.map(quote).join(' '), { timeout: options.timeoutMs })
    return { exitCode: code ?? 1, stdout, stderr }
  }
  return {
    env: { get: async (name: string) => (name === 'HOME' ? backend.home : undefined) },
    clock: {
      now: async () => Date.now(),
      sleep: (ms: number, options: { signal?: AbortSignal } = {}) =>
        new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, ms)
          options.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('aborted')) })
        }),
    },
    fs: {
      read: (path: string) => backend.readFile(path),
      exists: (path: string) => backend.exists(path),
      list: async (path: string) =>
        (await backend.readdir(path)).map(entry => ({ name: entry.name, kind: entry.isDirectory ? 'dir' : 'file' })),
    },
    process: { run },
    // The artifact's CSP blocks fetch to other hosts: Forgejo is read with curl, the token on stdin, never in the command.
    http: {
      fetch: async (url: string, init: { headers?: Record<string, string> } = {}) => {
        const headers = Object.entries(init.headers ?? {}).map(([k, v]) => `${k}: ${v}`).join('\n')
        const { stdout, code } = await backend.exec(`${PATH}curl -sS -m 20 -H @- -w '\\n%{http_code}' ${quote(url)}`, { input: headers + '\n', timeout: 25000 })
        const cut = stdout.lastIndexOf('\n')
        const status = code === 0 ? Number(stdout.slice(cut + 1)) : 0
        return { ok: status >= 200 && status < 300, status, text: stdout.slice(0, cut) }
      },
    },
    ui: { log: (line: string) => log(line) },
  }
}

/** Loads every registered project and renders the board page, exactly as the mod writes ~/.claude/p2kit/desk.html. */
export async function buildDesk(backend: Backend, log?: (line: string) => void, forced = true): Promise<{ html: string; count: number; errors: string[] }> {
  const $ = makeEngine(backend, log)
  const { projects, errors } = await loadProjects($, forced)
  const html = renderBoard({ projects, refreshedAt: Date.now(), errors })
  return { html, count: projects.length, roots: projects.map(p => p.path), errors: [...errors, ...projects.flatMap(p => p.errors.map(e => `${p.name ?? p.path}: ${e}`))] }
}

export type WritableBackend = Backend & {
  writeFile(path: string, text: string): Promise<void>
  mkdir(path: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  open(path: string): Promise<void>
  openUrl(url: string): Promise<void>
}

// The board finds its server in a script starting exactly so (hooks/board.ts fetchDesk), and reaches it with fetch.
const SERVER_TAG = 'window.P2KIT_SERVER = '
// In a srcdoc frame a relative URL resolves against the parent page, so the board's history.replaceState('#route') throws a
// SecurityError and its navigation stops before draw(): the route is set on about:srcdoc instead.
const BRIDGE = "{const real=window.fetch;window.fetch=(u,o)=>typeof u==='string'&&u.startsWith('/')?parent.p2kitDesk.fetch(u,o):real(u,o);" +
  "const rs=history.replaceState.bind(history);history.replaceState=(s,t,u)=>{try{rs(s,t,u)}catch(e){try{rs(s,t,'about:srcdoc'+(typeof u==='string'&&u.startsWith('#')?u:''))}catch(e2){}}}}"
const withBridge = (html: string): string =>
  html.replace('<head>', () => `<head>\n<script>${SERVER_TAG}{"token":"app"}</script>\n<script>${BRIDGE}${LINKS}</script>`)

// Renders a project's Markdown document with the desk helper's own renderer, server/doc_page.py of the p2kit plugin.
const RENDER_DOC = 'import sys; sys.path.insert(0, sys.argv[1]); from doc_page import document_page; ' +
  "p = sys.argv[2]; sys.stdout.write(document_page(p, open(p, encoding='utf-8').read()))"

/**
 * The desk helper's routes, answered in the app: `/` and `/desk.json` from the last read, `/action` for the .pm/-only
 * actions, `/open` through the system; what needs the helper (clock, sessions, timesheet, commit) answers 501.
 */
export function makeDesk(backend: WritableBackend, log?: (line: string) => void) {
  let html = '', roots: string[] = [], refreshedAt = '', errors: string[] = [], count = 0, reading: Promise<void> | null = null
  const refresh = (forced: boolean) => (reading ??= (async () => {
    try {
      const desk = await buildDesk(backend, log, forced)
      html = withBridge(desk.html); roots = desk.roots; errors = desk.errors; count = desk.count
      refreshedAt = new Date().toISOString()
    } finally { reading = null }
  })())
  const json = (status: number, body: unknown) => ({ status, type: 'application/json', body: JSON.stringify(body) })
  async function route(path: string, init: { method?: string; body?: string } = {}) {
    const method = (init.method ?? 'GET').toUpperCase()
    const body = init.body ? JSON.parse(init.body) : {}
    if (method === 'GET') {
      if (path === '/') return { status: 200, type: 'text/html', body: html }
      if (path === '/desk.json') return json(200, { refreshedAt })
      if (path === '/clock') return json(200, { clock: null, today: {} })
      if (path === '/catchup') return json(200, { projects: {} })
      if (path === '/health') return json(200, { ok: true })
      return json(404, { error: 'not in the desktop app yet' })
    }
    if (path === '/action') {
      try {
        const answer = await runAction(backend, roots, body)
        if ('applied' in answer) void refresh(false).catch(error => log?.(String(error)))
        return json(200, answer)
      } catch (error) {
        return json(error instanceof ActionError ? 400 : 500, { error: error instanceof Error ? error.message : String(error) })
      }
    }
    if (path === '/open') { await backend.open(String(body.path ?? '')); return json(200, { ok: true }) }
    if (path === '/presence') return json(200, { ok: true })
    return json(501, { error: `${path.slice(1)}: not in the desktop app yet — it needs the desk helper` })
  }
  // A Markdown document of a registered project, rendered as the helper's /doc page into ~/.claude/p2kit/docs and opened in
  // the browser; the .md itself, in its own app, when the plugin's renderer cannot be found or fails.
  async function openDocument(path: string) {
    if (!/\.md$/i.test(path) || path.split('/').includes('..') || !roots.some(root => path.startsWith(`${root}/`))) return
    const p2kit = (await Promise.all((await getPluginRoots(backend)).map(async root => (await backend.exists(`${root}/server/doc_page.py`)) && /"name"\s*:\s*"p2kit"/.test(await backend.readFile(`${root}/.claude-plugin/plugin.json`).catch(() => '')) ? root : ''))).find(Boolean)
    const page = p2kit ? await backend.exec(`${PATH}python3 -c ${quote(RENDER_DOC)} ${quote(`${p2kit}/server`)} ${quote(path)}`, { timeout: 15000 }) : null
    if (!page || page.code !== 0) { log?.(`p2kit doc ${path}: ${page?.stderr || 'no renderer'}`); return backend.open(path) }
    const dir = `${backend.home}/.claude/p2kit/docs`
    const file = `${dir}/${path.replace(/^\//, '').replace(/[^\w.-]+/g, '_').slice(-150)}.html`
    await backend.mkdir(dir)
    await backend.writeFile(file, page.stdout)
    await backend.open(file)
  }
  /** Opens a link clicked in the board or a mounted page: a web link in the browser, the board's /doc link as a rendered
   *  document. Answers whether it took the link, at once; the opening runs on. */
  const openLink = (href: string): boolean => {
    const doc = /^\/doc\?path=(.*)$/.exec(href)
    const opening = /^https?:\/\//i.test(href) ? backend.openUrl(href) : doc ? openDocument(decodeURIComponent(doc[1])) : null
    opening?.catch(error => log?.(`p2kit link ${href}: ${error instanceof Error ? error.message : error}`))
    return !!opening
  }
  return {
    refresh,
    route,
    openLink,
    get state() { return { html, count, errors, refreshedAt } },
    fetch: async (path: string, init?: { method?: string; body?: string }) => {
      const answer = await route(path.split('?')[0], init)
      return new Response(answer.body, { status: answer.status, headers: { 'Content-Type': answer.type } })
    },
  }
}
