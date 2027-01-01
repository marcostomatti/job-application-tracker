import { WidgetRequestSchema, type WidgetResponse } from './messages.ts'
import { loadSettings, type Settings } from './settings.ts'
import { TrackerClient, TrackerError } from './socket-client.ts'
import { pageUrlConditions, sourceFor } from './sources.ts'

/**
 * The service worker. It keeps the toolbar icon greyed out except on a supported page, injects
 * the widget into the active tab when the icon is clicked there, and holds the socket to the
 * tracker, so the token never enters the page.
 */

/** Greys the icon everywhere, then lets `declarativeContent` switch it on for the supported pages. */
function installIconRules(): void {
  void chrome.action.disable()
  chrome.declarativeContent.onPageChanged.removeRules(undefined, () => {
    const conditions = pageUrlConditions().map((pageUrl) => new chrome.declarativeContent.PageStateMatcher({ pageUrl }))
    chrome.declarativeContent.onPageChanged.addRules([{ conditions, actions: [new chrome.declarativeContent.ShowAction()] }])
  })
}

chrome.runtime.onInstalled.addListener(installIconRules)
chrome.runtime.onStartup.addListener(installIconRules)

// Clicking the icon injects the widget, which toggles itself if it is already there. The page is
// checked again here, so nothing is injected on a page off the list even if the icon was enabled.
chrome.action.onClicked.addListener((tab) => {
  if (tab.id === undefined || sourceFor(tab.url) === undefined) return
  void chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] })
})

let client: { readonly key: string; readonly client: TrackerClient } | undefined

/** One client per address and token; a change in the options starts a new one. */
function clientFor(settings: Settings): TrackerClient {
  const key = `${settings.serverUrl}\n${settings.token}`
  if (client?.key !== key) {
    client?.client.close()
    client = { key, client: new TrackerClient(settings.serverUrl, settings.token) }
  }
  return client.client
}

async function answer(message: unknown, sender: chrome.runtime.MessageSender): Promise<WidgetResponse> {
  // Only this extension's own content script, running in a tab, may ask.
  if (sender.id !== chrome.runtime.id || sender.tab === undefined) return { ok: false, error: 'This request is not from the widget.' }
  const parsed = WidgetRequestSchema.safeParse(message)
  if (!parsed.success) {
    const detail = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')
    return { ok: false, error: `The page reading is not complete: ${detail}` }
  }
  if (parsed.data.type === 'open-options') {
    await chrome.runtime.openOptionsPage()
    return { ok: true }
  }
  if (sourceFor(sender.tab.url)?.id !== 'linkedin-job') return { ok: false, error: 'Extract works only on a LinkedIn job page.' }
  const loaded = await loadSettings()
  if (!loaded.ok) return { ok: false, error: loaded.reason }
  try {
    return { ok: true, result: await clientFor(loaded.settings).extract(parsed.data.posting) }
  } catch (error: unknown) {
    return { ok: false, error: error instanceof TrackerError ? error.message : 'Something went wrong talking to the tracker.' }
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  void answer(message, sender).then(sendResponse)
  // True keeps the channel open for the asynchronous answer.
  return true
})
