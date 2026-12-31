import { describe, expect, test } from 'bun:test'
import { inflateSync } from 'node:zlib'

import { colourAt, encodePng, ICON_SIZES, rasterise } from '../../extension/scripts/icons.ts'
import { DEFAULT_SERVER_URL, sendsTokenInClear, SettingsSchema } from '../../extension/src/settings.ts'
import { applyStateWords, resultSentence } from '../../extension/src/widget/result-text.ts'

describe('SettingsSchema', () => {
  test('accepts the default address with a token', () => {
    expect(SettingsSchema.safeParse({ serverUrl: DEFAULT_SERVER_URL, token: 'abc' }).success).toBe(true)
  })

  test.each([
    'http://localhost:3002/extension',
    'ws://user:pass@localhost:3002/extension',
    'ws://localhost:3002/extension?token=abc',
    'not a url',
  ])('refuses %s', (serverUrl) => {
    expect(SettingsSchema.safeParse({ serverUrl, token: 'abc' }).success).toBe(false)
  })

  test('refuses an empty token', () => {
    expect(SettingsSchema.safeParse({ serverUrl: DEFAULT_SERVER_URL, token: '  ' }).success).toBe(false)
  })
})

describe('sendsTokenInClear', () => {
  test('warns only for ws:// to another machine', () => {
    expect(sendsTokenInClear('ws://localhost:3002/extension')).toBe(false)
    expect(sendsTokenInClear('ws://127.0.0.1:3002/extension')).toBe(false)
    expect(sendsTokenInClear('wss://tracker.example.com/extension')).toBe(false)
    expect(sendsTokenInClear('ws://tracker.example.com/extension')).toBe(true)
  })
})

describe('the briefcase icon', () => {
  test('is transparent in the corners and coloured in the body and clasp', () => {
    expect(colourAt(1, 1)).toBeUndefined()
    expect(colourAt(20, 100)).toEqual([0x2f, 0x64, 0x96])
    expect(colourAt(64, 70)).toEqual([0xf2, 0xc1, 0x4e])
    // The gap inside the handle.
    expect(colourAt(64, 36)).toBeUndefined()
  })

  test.each([...ICON_SIZES])('encodes a %ipx PNG whose pixels decode back', (size) => {
    const pixels = rasterise(size)
    const file = encodePng(size, pixels)
    expect([...file.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const view = new DataView(file.buffer, file.byteOffset)
    expect(view.getUint32(16)).toBe(size)
    expect(view.getUint32(20)).toBe(size)
    const idatLength = view.getUint32(33)
    const rows = inflateSync(file.subarray(41, 41 + idatLength))
    expect(rows.length).toBe(size * (size * 4 + 1))
    expect(rows[0]).toBe(0)
  })
})

describe('the widget text', () => {
  test('says what happened and that the posting waits unscored', () => {
    const sentence = resultSentence({ outcome: 'added', matchedBy: 'new', postingId: 12, postingKey: 'linkedin:1', originRecorded: true, notebook: 'stored' })
    expect(sentence).toBe('Added as posting 12. The full text is stored in Open Notebook. It waits on the board, unscored.')
    expect(resultSentence({ outcome: 'known', matchedBy: 'key', postingId: 3, postingKey: 'k', originRecorded: false, notebook: 'off' })).toStartWith(
      'Already known as posting 3',
    )
  })

  test('words each apply state', () => {
    expect(applyStateWords('external')).toBe('on the company website')
    expect(applyStateWords('closed')).toContain('closed')
  })
})
