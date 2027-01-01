import { DEFAULT_SERVER_URL, SettingsSchema, saveSettings, sendsTokenInClear } from './settings.ts'

/** The options page: the socket address and the token, saved to `chrome.storage.local`. */

function input(id: string): HTMLInputElement {
  const found = document.getElementById(id)
  if (!(found instanceof HTMLInputElement)) throw new Error(`the options page has no input #${id}`)
  return found
}

const serverUrl = input('serverUrl')
const token = input('token')
const status = document.getElementById('status')
const form = document.getElementById('form')

function say(text: string, kind: 'ok' | 'warn' | 'error'): void {
  if (status === null) return
  status.textContent = text
  status.className = kind === 'ok' ? '' : kind
}

async function load(): Promise<void> {
  const stored = await chrome.storage.local.get(['serverUrl', 'token'])
  serverUrl.value = typeof stored.serverUrl === 'string' ? stored.serverUrl : DEFAULT_SERVER_URL
  // The token is never shown again; an empty field with a placeholder means one is saved.
  if (typeof stored.token === 'string' && stored.token !== '') token.placeholder = 'saved (type to replace)'
}

form?.addEventListener('submit', (event) => {
  event.preventDefault()
  void (async () => {
    const stored = await chrome.storage.local.get(['token'])
    const typed = token.value.trim()
    const parsed = SettingsSchema.safeParse({ serverUrl: serverUrl.value, token: typed !== '' ? typed : stored.token })
    if (!parsed.success) return say(parsed.error.issues.map((issue) => issue.message).join('; '), 'error')
    await saveSettings(parsed.data)
    token.value = ''
    token.placeholder = 'saved (type to replace)'
    if (sendsTokenInClear(parsed.data.serverUrl)) {
      return say('Saved. Warning: ws:// to another machine sends the token unencrypted; use wss://.', 'warn')
    }
    say('Saved.', 'ok')
  })()
})

void load()
