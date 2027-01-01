import { z } from 'zod'

/** The address the options page starts with: the socket on this machine, on the README's port. */
export const DEFAULT_SERVER_URL = 'ws://localhost:3002/extension'

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** A `ws://` or `wss://` address with no user, password, query or fragment. */
export const ServerUrlSchema = z
  .string()
  .trim()
  .refine((value) => {
    try {
      const url = new URL(value)
      return (url.protocol === 'ws:' || url.protocol === 'wss:') && url.username === '' && url.password === '' && url.search === '' && url.hash === ''
    } catch {
      return false
    }
  }, 'must be a ws:// or wss:// address with no user, password or query')

export const SettingsSchema = z.object({
  serverUrl: ServerUrlSchema,
  token: z.string().trim().min(1, 'the token is empty').max(512),
})

export type Settings = z.infer<typeof SettingsSchema>

/** True when the token would cross a network in clear text: `ws://` to a host that is not this machine. */
export function sendsTokenInClear(serverUrl: string): boolean {
  try {
    const url = new URL(serverUrl)
    return url.protocol === 'ws:' && !LOOPBACK_HOSTS.has(url.hostname) && !url.hostname.endsWith('.localhost')
  } catch {
    return false
  }
}

const KEYS = ['serverUrl', 'token'] as const

/** The stored settings, or the reason they cannot be used yet. */
export async function loadSettings(): Promise<{ ok: true; settings: Settings } | { ok: false; reason: string }> {
  const stored = await chrome.storage.local.get(KEYS)
  const parsed = SettingsSchema.safeParse(stored)
  if (parsed.success) return { ok: true, settings: parsed.data }
  return { ok: false, reason: 'Set the tracker address and token in the extension options first.' }
}

export async function saveSettings(settings: Settings): Promise<void> {
  await chrome.storage.local.set({ serverUrl: settings.serverUrl, token: settings.token })
}
