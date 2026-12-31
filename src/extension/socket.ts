import type { ServerWebSocket } from 'bun'

import { ArchivedError, ConflictError, NotFoundError } from '../errors.ts'
import type { Log } from '../logging.ts'
import { describeError } from '../mcp/result.ts'
import { originAllowed } from './config.ts'
import {
  ClientMessageSchema,
  CLOSE_CODES,
  type ErrorCode,
  type ExtractedPosting,
  type ExtractResult,
  type ServerMessage,
} from './protocol.ts'

/** The path the socket answers on; anything else is a 404. */
export const SOCKET_PATH = '/extension'

/** How long a socket may stay open before its `auth` message, in ms. */
export const DEFAULT_AUTH_TIMEOUT_MS = 5_000

/** The largest message accepted, in bytes. A description is capped at 100,000 characters, so this leaves room for UTF-8. */
const MAX_PAYLOAD_BYTES = 512 * 1024

/** A socket with no traffic for this long is closed by Bun, in seconds. */
const IDLE_TIMEOUT_SECONDS = 120

/**
 * The budget for auth attempts across the port: far above one person's use, and a bound on how
 * fast a guessed token can reach the database. Upgrades have a budget of their own (below), and
 * an upgrade from a refused origin spends neither, so a web page looping `new WebSocket(...)`
 * cannot lock the extension out.
 */
export const DEFAULT_SOCKET_RATE_LIMIT = { max: 120, windowMs: 60_000 } as const

/** The budget for upgrades from an allowed origin, across the port. */
const UPGRADE_RATE_LIMIT = { max: 600, windowMs: 60_000 } as const

/** The longest message read before sign-in, in characters: an `auth` envelope and a token fit well inside it. */
const MAX_PRE_AUTH_CHARS = 1_024

/** One fixed text for every refused credential, so a client never learns which check failed. */
const UNAUTHORIZED_TEXT = 'a valid API key or API token is required'

type SocketState = 'awaiting-auth' | 'checking' | 'open'

interface SocketData {
  state: SocketState
  timer: ReturnType<typeof setTimeout> | undefined
  /** Kept to check again before each action, so a token revoked mid-session stops working. Never logged. */
  token: string | undefined
}

export interface ExtensionSocketOptions {
  /** 0 picks a free port, which `port()` reports. */
  readonly port: number
  /** `undefined`: any `chrome-extension://` origin. */
  readonly allowedOrigins: readonly string[] | undefined
  /** True when the token is the `API_KEY` or a live API token. */
  authenticate(token: string): Promise<boolean>
  extract(posting: ExtractedPosting): Promise<ExtractResult>
  readonly log: Pick<Log, 'info' | 'error'>
  readonly authTimeoutMs?: number
  readonly rateLimit?: { readonly max: number; readonly windowMs: number }
  /** The address to bind. The caller passes `EXTENSION_WS_HOST`, which defaults to loopback. */
  readonly hostname: string
}

export interface ExtensionSocket {
  port(): number
  stop(): Promise<void>
}

/** A fixed-window count; `allow()` is false once the window's budget is spent. */
function fixedWindow(limit: { readonly max: number; readonly windowMs: number }): { allow(): boolean } {
  let windowStart = Date.now()
  let used = 0
  return {
    allow: () => {
      const now = Date.now()
      if (now - windowStart >= limit.windowMs) {
        windowStart = now
        used = 0
      }
      used += 1
      return used <= limit.max
    },
  }
}

function send(ws: ServerWebSocket<SocketData>, message: ServerMessage): void {
  ws.send(JSON.stringify(message))
}

function refuse(ws: ServerWebSocket<SocketData>, code: ErrorCode, message: string, closeCode: number): void {
  send(ws, { type: 'error', code, message })
  ws.close(closeCode, code)
}

/** The code a failure of the work is reported with; the message is `describeError`'s, as on the MCP surface. */
function codeOf(error: unknown): ErrorCode {
  if (error instanceof NotFoundError) return 'not_found'
  if (error instanceof ConflictError || error instanceof ArchivedError) return 'conflict'
  return 'internal'
}

/** The message text as JSON, or `undefined` when it is not text or not JSON. */
function parseJson(raw: string | Buffer): unknown {
  if (typeof raw !== 'string') return undefined
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return undefined
  }
}

function clearAuthTimer(ws: ServerWebSocket<SocketData>): void {
  if (ws.data.timer !== undefined) clearTimeout(ws.data.timer)
  ws.data.timer = undefined
}

/**
 * The WebSocket the browser extension talks to, on its own port. A browser cannot set an
 * `Authorization` header on a WebSocket, so the credential arrives in the first message
 * instead: `{ "type": "auth", "token": "…" }`, checked by the same function `/api` and the MCP
 * listener use. Before that message the socket accepts nothing else, a wrong token closes it
 * with 4401, and a socket that sends no `auth` within the timeout is closed with 4408. The
 * upgrade itself is refused unless the `Origin` is an allowed extension origin, so a web page
 * cannot open the socket from a user's browser even if it holds no token.
 *
 * The token is never logged and never echoed.
 */
export function startExtensionSocket(opts: ExtensionSocketOptions): ExtensionSocket {
  const budget = fixedWindow(opts.rateLimit ?? DEFAULT_SOCKET_RATE_LIMIT)
  const upgrades = fixedWindow(UPGRADE_RATE_LIMIT)
  const authTimeoutMs = opts.authTimeoutMs ?? DEFAULT_AUTH_TIMEOUT_MS

  async function onAuth(ws: ServerWebSocket<SocketData>, token: string): Promise<void> {
    ws.data.state = 'checking'
    clearAuthTimer(ws)
    if (!budget.allow()) return refuse(ws, 'too_many', 'too many attempts; try again in a minute', CLOSE_CODES.tooMany)
    let ok = false
    try {
      ok = await opts.authenticate(token)
    } catch (error: unknown) {
      opts.log.error({ reason: error instanceof Error ? error.name : 'unknown' }, 'the credential check failed')
      return refuse(ws, 'internal', 'internal error', CLOSE_CODES.unauthorized)
    }
    if (!ok) return refuse(ws, 'unauthorized', UNAUTHORIZED_TEXT, CLOSE_CODES.unauthorized)
    ws.data.state = 'open'
    ws.data.token = token
    send(ws, { type: 'auth.ok' })
  }

  /** True when the socket's token is still good; a revoked or rotated one closes the socket. */
  async function stillAuthorized(ws: ServerWebSocket<SocketData>): Promise<boolean> {
    const token = ws.data.token
    let ok = false
    try {
      ok = token !== undefined && (await opts.authenticate(token))
    } catch (error: unknown) {
      opts.log.error({ reason: error instanceof Error ? error.name : 'unknown' }, 'the credential check failed')
    }
    if (!ok) refuse(ws, 'unauthorized', UNAUTHORIZED_TEXT, CLOSE_CODES.unauthorized)
    return ok
  }

  async function onExtract(ws: ServerWebSocket<SocketData>, requestId: string, posting: ExtractedPosting): Promise<void> {
    if (!(await stillAuthorized(ws))) return
    try {
      const result = await opts.extract(posting)
      send(ws, { type: 'posting.extract.result', requestId, result })
    } catch (error: unknown) {
      const code = codeOf(error)
      if (code === 'internal') opts.log.error({ reason: error instanceof Error ? error.name : 'unknown' }, 'an extract failed')
      send(ws, { type: 'error', requestId, code, message: describeError(error).message })
    }
  }

  function onMessage(ws: ServerWebSocket<SocketData>, raw: string | Buffer): void {
    // Before sign-in, a long message is refused before it is parsed.
    if (ws.data.state !== 'open' && (typeof raw !== 'string' || raw.length > MAX_PRE_AUTH_CHARS)) {
      return refuse(ws, 'unauthorized', UNAUTHORIZED_TEXT, CLOSE_CODES.unauthorized)
    }
    const parsed = ClientMessageSchema.safeParse(parseJson(raw))
    if (ws.data.state !== 'open') {
      // Before the credential is accepted, only one `auth` message is read; anything else closes.
      if (ws.data.state === 'checking' || !parsed.success || parsed.data.type !== 'auth') {
        return refuse(ws, 'unauthorized', UNAUTHORIZED_TEXT, CLOSE_CODES.unauthorized)
      }
      void onAuth(ws, parsed.data.token)
      return
    }
    if (!parsed.success) {
      // The issue paths and messages only, never the received values.
      const detail = parsed.error.issues.map((issue) => `${issue.path.join('.') || 'message'}: ${issue.message}`).join('; ')
      send(ws, { type: 'error', code: 'bad_request', message: detail })
      return
    }
    if (parsed.data.type === 'auth') {
      send(ws, { type: 'error', code: 'bad_request', message: 'this socket is already signed in' })
      return
    }
    void onExtract(ws, parsed.data.requestId, parsed.data.posting)
  }

  const server = Bun.serve({
    port: opts.port,
    hostname: opts.hostname,
    fetch(req, srv) {
      if (new URL(req.url).pathname !== SOCKET_PATH) return new Response('not found', { status: 404 })
      // The origin first, so a refused page spends no budget.
      if (!originAllowed(req.headers.get('origin'), opts.allowedOrigins)) return new Response('forbidden', { status: 403 })
      if (!upgrades.allow()) return new Response('too many requests', { status: 429, headers: { 'Retry-After': '60' } })
      const data: SocketData = { state: 'awaiting-auth', timer: undefined, token: undefined }
      if (srv.upgrade(req, { data })) return undefined
      return new Response('a WebSocket upgrade is required', { status: 426 })
    },
    websocket: {
      data: {} as SocketData,
      maxPayloadLength: MAX_PAYLOAD_BYTES,
      idleTimeout: IDLE_TIMEOUT_SECONDS,
      open(ws) {
        ws.data.timer = setTimeout(() => {
          if (ws.data.state === 'awaiting-auth') refuse(ws, 'unauthorized', UNAUTHORIZED_TEXT, CLOSE_CODES.authTimeout)
        }, authTimeoutMs)
      },
      message: onMessage,
      close(ws) {
        clearAuthTimer(ws)
      },
    },
  })

  return {
    port: () => server.port ?? opts.port,
    // Not awaited: Bun's promise for a forced stop can stay pending after the server itself
    // closed a socket (seen on Bun 1.3), and the listener is closed synchronously either way.
    stop: async () => {
      void server.stop(true)
    },
  }
}
