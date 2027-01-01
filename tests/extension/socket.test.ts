import { afterEach, describe, expect, test } from 'bun:test'

import { NotFoundError } from '../../src/errors.ts'
import type { ExtractedPosting, ExtractResult, ServerMessage } from '../../src/extension/protocol.ts'
import { SOCKET_PATH, startExtensionSocket, type ExtensionSocket, type ExtensionSocketOptions } from '../../src/extension/socket.ts'

const ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop'
const GOOD_TOKEN = 'good-token-for-tests'

const POSTING: ExtractedPosting = {
  source: 'linkedin',
  jobId: '1234567890',
  title: 'Backend Engineer',
  company: 'Example AB',
  description: 'We build things.',
  applyState: 'external',
  externalUrl: 'https://careers.example.com/jobs/123-backend-engineer',
}

const RESULT: ExtractResult = { outcome: 'added', matchedBy: 'new', postingId: 7, postingKey: 'linkedin:1234567890', originRecorded: true, notebook: 'off' }

const silentLog = { info: () => undefined, error: () => undefined }

let running: ExtensionSocket | undefined

afterEach(async () => {
  await running?.stop()
  running = undefined
})

function start(overrides: Partial<ExtensionSocketOptions> = {}): ExtensionSocket {
  running = startExtensionSocket({
    port: 0,
    hostname: '127.0.0.1',
    allowedOrigins: undefined,
    authenticate: async (token) => token === GOOD_TOKEN,
    extract: async () => RESULT,
    log: silentLog,
    ...overrides,
  })
  return running
}

interface Client {
  readonly ws: WebSocket
  next(): Promise<ServerMessage>
  closed: Promise<number>
}

/** Opens a socket and queues what it receives, so a test can await each message in turn. */
async function connect(socket: ExtensionSocket, origin: string = ORIGIN): Promise<Client> {
  // Bun's WebSocket takes headers, which a browser's does not; the browser sets Origin itself.
  const ws = new WebSocket(`ws://127.0.0.1:${socket.port()}${SOCKET_PATH}`, { headers: { Origin: origin } } as never)
  const queue: ServerMessage[] = []
  const waiting: ((message: ServerMessage) => void)[] = []
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data)) as ServerMessage
    const waiter = waiting.shift()
    if (waiter) waiter(message)
    else queue.push(message)
  })
  const closed = new Promise<number>((resolve) => ws.addEventListener('close', (event) => resolve(event.code)))
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve())
    ws.addEventListener('error', () => reject(new Error('the socket did not open')))
  })
  return {
    ws,
    closed,
    next: () => {
      const queued = queue.shift()
      return queued ? Promise.resolve(queued) : new Promise((resolve) => waiting.push(resolve))
    },
  }
}

async function signedIn(socket: ExtensionSocket): Promise<Client> {
  const client = await connect(socket)
  client.ws.send(JSON.stringify({ type: 'auth', token: GOOD_TOKEN }))
  expect(await client.next()).toEqual({ type: 'auth.ok' })
  return client
}

describe('the extension socket upgrade', () => {
  test('refuses a path other than the socket path', async () => {
    const socket = start()
    const response = await fetch(`http://127.0.0.1:${socket.port()}/other`)
    expect(response.status).toBe(404)
  })

  test('refuses a web page origin before any credential is read', async () => {
    const socket = start()
    const response = await fetch(`http://127.0.0.1:${socket.port()}${SOCKET_PATH}`, {
      headers: { Origin: 'https://evil.example.com', Upgrade: 'websocket', Connection: 'Upgrade' },
    })
    expect(response.status).toBe(403)
  })

  test('refuses an extension origin outside a configured list', async () => {
    const socket = start({ allowedOrigins: ['chrome-extension://someotherextensionidxxxxxxxxxxx'] })
    const response = await fetch(`http://127.0.0.1:${socket.port()}${SOCKET_PATH}`, { headers: { Origin: ORIGIN } })
    expect(response.status).toBe(403)
  })
})

describe('the extension socket handshake', () => {
  test('accepts the right token with auth.ok', async () => {
    const socket = start()
    const client = await signedIn(socket)
    client.ws.close()
  })

  test('closes with 4401 on a wrong token, and the message does not echo it', async () => {
    const socket = start()
    const client = await connect(socket)
    client.ws.send(JSON.stringify({ type: 'auth', token: 'wrong-token-value' }))
    const message = await client.next()
    expect(message).toMatchObject({ type: 'error', code: 'unauthorized' })
    expect(JSON.stringify(message)).not.toContain('wrong-token-value')
    expect(await client.closed).toBe(4401)
  })

  test('closes with 4401 when the first message is not auth, and never runs the work', async () => {
    let calls = 0
    const socket = start({ extract: async () => { calls += 1; return RESULT } })
    const client = await connect(socket)
    client.ws.send(JSON.stringify({ type: 'posting.extract', requestId: 'r1', posting: POSTING }))
    expect(await client.next()).toMatchObject({ type: 'error', code: 'unauthorized' })
    expect(await client.closed).toBe(4401)
    expect(calls).toBe(0)
  })

  test('closes with 4408 when no auth arrives in time', async () => {
    const socket = start({ authTimeoutMs: 50 })
    const client = await connect(socket)
    expect(await client.closed).toBe(4408)
  })

  test('closes with 4429 once the auth budget is spent', async () => {
    const socket = start({ rateLimit: { max: 1, windowMs: 60_000 } })
    const first = await signedIn(socket)
    first.ws.close()
    const second = await connect(socket)
    second.ws.send(JSON.stringify({ type: 'auth', token: GOOD_TOKEN }))
    expect(await second.next()).toMatchObject({ type: 'error', code: 'too_many' })
    expect(await second.closed).toBe(4429)
  })

  test('a page origin refused at the upgrade spends no auth budget', async () => {
    const socket = start({ rateLimit: { max: 1, windowMs: 60_000 } })
    for (let attempt = 0; attempt < 5; attempt++) {
      const response = await fetch(`http://127.0.0.1:${socket.port()}${SOCKET_PATH}`, { headers: { Origin: 'https://evil.example.com' } })
      expect(response.status).toBe(403)
    }
    const client = await signedIn(socket)
    client.ws.close()
  })

  test('refuses a long message before sign-in without parsing it', async () => {
    let checks = 0
    const socket = start({ authenticate: async () => { checks += 1; return true } })
    const client = await connect(socket)
    client.ws.send(JSON.stringify({ type: 'auth', token: 'x'.repeat(5_000) }))
    expect(await client.next()).toMatchObject({ type: 'error', code: 'unauthorized' })
    expect(await client.closed).toBe(4401)
    expect(checks).toBe(0)
  })

  test('a credential check that throws closes the socket without saying why', async () => {
    const socket = start({ authenticate: async () => { throw new Error('db down at 10.0.0.1') } })
    const client = await connect(socket)
    client.ws.send(JSON.stringify({ type: 'auth', token: GOOD_TOKEN }))
    const message = await client.next()
    expect(message).toMatchObject({ type: 'error', code: 'internal', message: 'internal error' })
    expect(await client.closed).toBe(4401)
  })
})

describe('the extension socket once signed in', () => {
  test('answers an extract with its result and request id', async () => {
    const seen: ExtractedPosting[] = []
    const socket = start({ extract: async (posting) => { seen.push(posting); return RESULT } })
    const client = await signedIn(socket)
    client.ws.send(JSON.stringify({ type: 'posting.extract', requestId: 'r1', posting: POSTING }))
    expect(await client.next()).toEqual({ type: 'posting.extract.result', requestId: 'r1', result: RESULT })
    expect(seen).toEqual([POSTING])
    client.ws.close()
  })

  test('a token revoked after sign-in closes the socket at the next request, and the work never runs', async () => {
    let revoked = false
    let calls = 0
    const socket = start({
      authenticate: async (token) => token === GOOD_TOKEN && !revoked,
      extract: async () => { calls += 1; return RESULT },
    })
    const client = await signedIn(socket)
    revoked = true
    client.ws.send(JSON.stringify({ type: 'posting.extract', requestId: 'r1', posting: POSTING }))
    expect(await client.next()).toMatchObject({ type: 'error', code: 'unauthorized' })
    expect(await client.closed).toBe(4401)
    expect(calls).toBe(0)
  })

  test('refuses a malformed posting by field, and keeps the socket open', async () => {
    const socket = start()
    const client = await signedIn(socket)
    client.ws.send(JSON.stringify({ type: 'posting.extract', requestId: 'r1', posting: { ...POSTING, jobId: 'not-digits' } }))
    const message = await client.next()
    expect(message).toMatchObject({ type: 'error', code: 'bad_request' })
    expect(JSON.stringify(message)).toContain('posting.jobId')
    client.ws.send(JSON.stringify({ type: 'posting.extract', requestId: 'r2', posting: POSTING }))
    expect(await client.next()).toMatchObject({ type: 'posting.extract.result', requestId: 'r2' })
    client.ws.close()
  })

  test('refuses an external URL that still carries a query string', async () => {
    const socket = start()
    const client = await signedIn(socket)
    const posting = { ...POSTING, externalUrl: 'https://careers.example.com/jobs/1?utm_source=x' }
    client.ws.send(JSON.stringify({ type: 'posting.extract', requestId: 'r1', posting }))
    expect(await client.next()).toMatchObject({ type: 'error', code: 'bad_request' })
    client.ws.close()
  })

  test('reports a known tracker error by code and its own message', async () => {
    const socket = start({ extract: async () => { throw new NotFoundError('route', 99) } })
    const client = await signedIn(socket)
    client.ws.send(JSON.stringify({ type: 'posting.extract', requestId: 'r1', posting: POSTING }))
    expect(await client.next()).toMatchObject({ type: 'error', requestId: 'r1', code: 'not_found' })
    client.ws.close()
  })

  test('reports an unexpected failure as internal, with no detail', async () => {
    const socket = start({ extract: async () => { throw new Error('secret detail') } })
    const client = await signedIn(socket)
    client.ws.send(JSON.stringify({ type: 'posting.extract', requestId: 'r1', posting: POSTING }))
    const message = await client.next()
    expect(message).toMatchObject({ type: 'error', requestId: 'r1', code: 'internal' })
    expect(JSON.stringify(message)).not.toContain('secret detail')
    client.ws.close()
  })
})
