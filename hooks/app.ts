import type { EngineInterface } from 'claude-code'

// Where the Claude desktop app puts an artifact installed as an app, under the home folder: the bundle is named after
// the page's <title> (artifact/shell.html).
export const APP_BUNDLE = 'Applications/Claude Apps/p2kit desk.app'
// The user's own copy of the desktop app, written by the pm-app skill: `{ slug, url }`.
export const APP_LINK = '.claude/p2kit/app.json'

/**
 * Opens the p2kit desk desktop app when installed, else says how to get it: the link to install the user's copy, or the
 * skill that publishes one. Returns the line to show.
 */
export async function openApp($: EngineInterface): Promise<string> {
  const home = (await $.env.get('HOME')) ?? ''
  const bundle = `${home}/${APP_BUNDLE}`
  if (await $.fs.exists(bundle)) {
    const { exitCode, stderr } = await $.process.run(['open', bundle])
    return exitCode === 0 ? 'Opened the p2kit desk app.' : `the p2kit desk app did not open: ${stderr.trim()}`
  }
  const url = await readAppUrl($, home)
  // Install as app is offered only inside the Claude desktop app, so the link is shown, not opened in a browser.
  if (url) return `the p2kit desk app is not installed: open ${url} in the Claude desktop app and choose Install as app`
  return 'no p2kit desk app yet: run /p2kit:pm-app to publish your copy, then install it from the Claude desktop app'
}

async function readAppUrl($: EngineInterface, home: string): Promise<string | undefined> {
  try {
    const { url } = JSON.parse(await $.fs.read(`${home}/${APP_LINK}`)) as { url?: unknown }
    return typeof url === 'string' && url.startsWith('https://claude.ai/') ? url : undefined
  } catch {
    return undefined
  }
}
