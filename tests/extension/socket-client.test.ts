import { afterEach, describe, expect, test } from 'bun:test'

import { parseServerMessage, TrackerClient, TrackerError } from '../../extension/src/socket-client.ts'
import type { ExtractedPosting, ExtractResult } from '../../src/extension/protocol.ts'
import { SOCKET_PATH, startExtensionSocket, type ExtensionSocket } from '../../src/extension/socket.ts'

const ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop'
const TOKEN = 'client-test-token'

const POSTING: ExtractedPosting = {
  source: 'linkedin',
  jobId: '4000000001',
  title: 'Backend Engineer',
  company: 'Example AB',
  description: 'We build things.',
  applyState: 'easy',
}

const RESULT: ExtractResult = { outcome: 'added', matchedBy: 'new', postingId: 1, postingKey: 'linkedin:4000000001', originRecorded: true, notebook: 'off' }

let server: ExtensionSocket | undefined
const clients: TrackerClient[] = []

afterEach(async () => {
  for (const client of clients.splice(0)) client.close()
  await server?.stop()
  server = undefined
})

function startServer(extract: (posting: ExtractedPosting) => Promise<ExtractResult> = async () => RESULT): string {
  server = startExtensionSocket({
    port: 0,
    hostname: '127.0.0.1',
    allowedOrigins: [ORIGIN],
    authenticate: async (token) => token === TOKEN,
    extract,
    log: { info: () => undefined, error: () => undefined },
  })
  return `ws://127.0.0.1:${server.port()}${SOCKET_PATH}`
}

/** Bun's WebSocket with the Origin a browser would send for the extension. */
const fromExtension = (url: string): WebSocket => new WebSocket(url, { headers: { Origin: ORIGIN } } as never)

function client(url: string, token = TOKEN): TrackerClient {
  const made = new TrackerClient(url, token, fromExtension)
  clients.push(made)
  return made
}

async function failure(promise: Promise<unknown>): Promise<TrackerError> {
  const caught = await promise.then(
    () => undefined,
    (error: unknown) => error,
  )
  if (!(caught instanceof TrackerError)) throw new Error('expected a TrackerError')
  return caught
}

describe('TrackerClient against the real socket', () => {
  test('signs in and returns the result', async () => {
    const url = startServer()
    expect(await client(url).extract(POSTING)).toEqual(RESULT)
  })

  test('sends two requests over one socket', async () => {
    let calls = 0
    const url = startServer(async () => ({ ...RESULT, postingId: ++calls }))
    const tracker = client(url)
    expect((await tracker.extract(POSTING)).postingId).toBe(1)
    expect((await tracker.extract(POSTING)).postingId).toBe(2)
  })

  test('a wrong token is an unauthorized error that says to check the options', async () => {
    const url = startServer()
    const error = await failure(client(url, 'wrong').extract(POSTING))
    expect(error.kind).toBe('unauthorized')
    expect(error.message).toContain('options')
  })

  test('a server that is not running is unreachable, and names the address', async () => {
    const url = startServer()
    await server?.stop()
    server = undefined
    const error = await failure(client(url).extract(POSTING))
    expect(error.kind).toBe('unreachable')
    expect(error.message).toContain(url)
  })

  test('a refused posting carries the tracker reason', async () => {
    const url = startServer(async () => {
      throw new Error('hidden')
    })
    const error = await failure(client(url).extract(POSTING))
    expect(error.kind).toBe('refused')
    expect(error.message).toContain('internal error')
  })

  test('a web page origin cannot open the socket', async () => {
    const url = startServer()
    const fromPage = new TrackerClient(url, TOKEN, (address) => new WebSocket(address, { headers: { Origin: 'https://www.example.com' } } as never))
    clients.push(fromPage)
    expect((await failure(fromPage.extract(POSTING))).kind).toBe('unreachable')
  })
})

describe('parseServerMessage', () => {
  test('drops anything the schema does not accept', () => {
    expect(parseServerMessage('{"type":"auth.ok"}')).toEqual({ type: 'auth.ok' })
    expect(parseServerMessage('{"type":"other"}')).toBeUndefined()
    expect(parseServerMessage('not json')).toBeUndefined()
    expect(parseServerMessage(new ArrayBuffer(2))).toBeUndefined()
  })
})
