/**
 * The extension socket's settings, read from the environment. The socket is off unless
 * `EXTENSION_WS_PORT` is set, the same way the MCP listener is off without `MCP_PORT`.
 *
 * - `EXTENSION_WS_PORT`: the port the socket listens on. Unset or empty: no socket.
 * - `EXTENSION_WS_HOST`: the address the socket binds. Unset: `127.0.0.1`, this machine only.
 *   Set `0.0.0.0` to reach it from other machines, behind TLS (`wss://`), since the token is
 *   the first message on the socket.
 * - `EXTENSION_ORIGINS`: a comma-separated list of origins allowed to open the socket, such as
 *   `chrome-extension://<id>`. Unset: any `chrome-extension://` origin is allowed, and the
 *   bearer token is still required. Set it once the extension's id is known.
 * - `EXTENSION_LINKEDIN_ROUTE_ID`: the id of the route (in the route registry) a LinkedIn
 *   capture is recorded under. Unset: the origin names no route, and its note says LinkedIn.
 * - `EXTENSION_NOTEBOOK_ID`: the Open Notebook notebook that posting texts are stored in.
 *   Unset, or no notebook configured: texts are not stored.
 */
export interface ExtensionConfig {
  readonly port: number
  readonly hostname: string
  /** `undefined` means any `chrome-extension://` origin. */
  readonly allowedOrigins: readonly string[] | undefined
  readonly linkedInRouteId: number | undefined
  readonly notebookId: string | undefined
}

const MAX_PORT = 65_535
/** Loopback by default: the extension and the tracker usually share one machine. */
export const DEFAULT_HOST = '127.0.0.1'
const EXTENSION_SCHEME = 'chrome-extension://'

function positiveInt(raw: string, what: string): number {
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1) throw new Error(`${what} must be a whole number above 0`)
  return value
}

function portOf(raw: string): number {
  if (raw === '0') return 0
  const value = positiveInt(raw, 'EXTENSION_WS_PORT')
  if (value > MAX_PORT) throw new Error(`EXTENSION_WS_PORT must be at most ${MAX_PORT}`)
  return value
}

function originsOf(raw: string | undefined): readonly string[] | undefined {
  if (raw === undefined || raw.trim() === '') return undefined
  const origins = raw.split(',').map((entry) => entry.trim()).filter((entry) => entry !== '')
  for (const origin of origins) {
    if (!origin.startsWith(EXTENSION_SCHEME)) {
      throw new Error(`each EXTENSION_ORIGINS entry must start with ${EXTENSION_SCHEME}`)
    }
  }
  return origins
}

function blankToUndefined(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim()
  return trimmed === undefined || trimmed === '' ? undefined : trimmed
}

/**
 * The socket's settings, or `undefined` when `EXTENSION_WS_PORT` is not set. A setting that is
 * present and wrong throws, so the service stops at startup with the setting's name; no message
 * repeats the value it refused.
 */
export function readExtensionConfig(env: Record<string, string | undefined>): ExtensionConfig | undefined {
  const rawPort = blankToUndefined(env.EXTENSION_WS_PORT)
  if (rawPort === undefined) return undefined
  const rawRoute = blankToUndefined(env.EXTENSION_LINKEDIN_ROUTE_ID)
  return {
    port: portOf(rawPort),
    hostname: blankToUndefined(env.EXTENSION_WS_HOST) ?? DEFAULT_HOST,
    allowedOrigins: originsOf(env.EXTENSION_ORIGINS),
    linkedInRouteId: rawRoute === undefined ? undefined : positiveInt(rawRoute, 'EXTENSION_LINKEDIN_ROUTE_ID'),
    notebookId: blankToUndefined(env.EXTENSION_NOTEBOOK_ID),
  }
}

/** Whether a socket opened from `origin` may proceed to authenticate. */
export function originAllowed(origin: string | null, allowed: readonly string[] | undefined): boolean {
  if (origin === null) return false
  if (allowed === undefined) return origin.startsWith(EXTENSION_SCHEME)
  return allowed.includes(origin)
}
