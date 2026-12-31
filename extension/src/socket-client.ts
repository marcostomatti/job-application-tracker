import { CLOSE_CODES, ServerMessageSchema, type ExtractedPosting, type ExtractResult, type ServerMessage } from '../../src/extension/protocol.ts'

/** How long to wait for the socket to open and accept the token, in ms. */
export const CONNECT_TIMEOUT_MS = 5_000

/** How long to wait for the tracker to answer one request, in ms. */
export const REQUEST_TIMEOUT_MS = 20_000

/** A failure the widget shows as it is: each message says what to check. */
export type TrackerErrorKind = 'unreachable' | 'unauthorized' | 'refused' | 'timeout'

export class TrackerError extends Error {
  readonly kind: TrackerErrorKind

  constructor(kind: TrackerErrorKind, message: string) {
    super(message)
    this.name = 'TrackerError'
    this.kind = kind
  }
}

export type OpenSocket = (url: string) => WebSocket

interface Pending {
  resolve(result: ExtractResult): void
  reject(error: Error): void
  timer: ReturnType<typeof setTimeout>
}

function unreachable(url: string): TrackerError {
  return new TrackerError(
    'unreachable',
    `Could not reach the tracker at ${url}. Check that \`bun run serve\` is running with EXTENSION_WS_PORT set, and that the address in the options is right.`,
  )
}

const UNAUTHORIZED = new TrackerError('unauthorized', 'The tracker refused the token. Check the token in the extension options.')

/**
 * One signed-in socket to the tracker, opened on first use and opened again after it closes.
 * The token is sent as the first message, because a browser WebSocket cannot carry an
 * `Authorization` header; the server closes the socket if that message is wrong.
 */
export class TrackerClient {
  private socket: WebSocket | undefined
  private ready: Promise<WebSocket> | undefined
  private readonly pending = new Map<string, Pending>()
  private nextId = 1

  private readonly url: string
  private readonly token: string
  private readonly open: OpenSocket

  constructor(url: string, token: string, open: OpenSocket = (address) => new WebSocket(address)) {
    this.url = url
    this.token = token
    this.open = open
  }

  /** Sends one posting and resolves with what the tracker did with it. */
  async extract(posting: ExtractedPosting): Promise<ExtractResult> {
    const socket = await this.connect()
    const requestId = `r${this.nextId++}`
    return new Promise<ExtractResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId)
        reject(new TrackerError('timeout', 'The tracker did not answer in time. Try again.'))
      }, REQUEST_TIMEOUT_MS)
      this.pending.set(requestId, { resolve, reject, timer })
      try {
        socket.send(JSON.stringify({ type: 'posting.extract', requestId, posting }))
      } catch {
        // The socket closed between connecting and sending.
        clearTimeout(timer)
        this.pending.delete(requestId)
        reject(unreachable(this.url))
      }
    })
  }

  close(): void {
    this.socket?.close()
  }

  private connect(): Promise<WebSocket> {
    if (this.ready !== undefined) return this.ready
    const attempt = this.handshake()
    this.ready = attempt
    // A failed attempt is forgotten, so the next request tries again.
    attempt.catch(() => {
      if (this.ready === attempt) this.ready = undefined
    })
    return attempt
  }

  private handshake(): Promise<WebSocket> {
    return new Promise<WebSocket>((resolve, reject) => {
      let socket: WebSocket
      try {
        socket = this.open(this.url)
      } catch {
        reject(unreachable(this.url))
        return
      }
      let signedIn = false
      const timer = setTimeout(() => {
        reject(new TrackerError('timeout', 'The tracker did not accept the connection in time.'))
        socket.close()
      }, CONNECT_TIMEOUT_MS)
      socket.addEventListener('open', () => socket.send(JSON.stringify({ type: 'auth', token: this.token })))
      socket.addEventListener('message', (event) => {
        const message = parseServerMessage(event.data)
        if (message === undefined) return
        if (!signedIn && message.type === 'auth.ok') {
          signedIn = true
          clearTimeout(timer)
          this.socket = socket
          resolve(socket)
          return
        }
        if (!signedIn && message.type === 'error') {
          clearTimeout(timer)
          reject(message.code === 'unauthorized' ? UNAUTHORIZED : new TrackerError('refused', message.message))
          return
        }
        this.settle(message)
      })
      socket.addEventListener('close', (event) => {
        clearTimeout(timer)
        if (this.socket === socket) this.socket = undefined
        this.ready = undefined
        if (!signedIn) reject(event.code === CLOSE_CODES.unauthorized ? UNAUTHORIZED : unreachable(this.url))
        this.failAll(unreachable(this.url))
      })
    })
  }

  private settle(message: ServerMessage): void {
    if (message.type === 'auth.ok') return
    const entry = message.requestId === undefined ? undefined : this.pending.get(message.requestId)
    if (entry === undefined || message.requestId === undefined) return
    this.pending.delete(message.requestId)
    clearTimeout(entry.timer)
    if (message.type === 'posting.extract.result') entry.resolve(message.result)
    else entry.reject(new TrackerError('refused', `The tracker refused the posting: ${message.message}`))
  }

  private failAll(error: Error): void {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer)
      entry.reject(error)
      this.pending.delete(id)
    }
  }
}

/** A server message, or `undefined` for anything the schema does not accept. */
export function parseServerMessage(data: unknown): ServerMessage | undefined {
  if (typeof data !== 'string') return undefined
  try {
    const parsed = ServerMessageSchema.safeParse(JSON.parse(data))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}
