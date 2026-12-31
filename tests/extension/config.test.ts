import { describe, expect, test } from 'bun:test'

import { originAllowed, readExtensionConfig } from '../../src/extension/config.ts'

describe('readExtensionConfig', () => {
  test('is off with no port', () => {
    expect(readExtensionConfig({})).toBeUndefined()
    expect(readExtensionConfig({ EXTENSION_WS_PORT: '  ' })).toBeUndefined()
  })

  test('reads every setting', () => {
    const config = readExtensionConfig({
      EXTENSION_WS_PORT: '3002',
      EXTENSION_WS_HOST: '0.0.0.0',
      EXTENSION_ORIGINS: 'chrome-extension://aaa, chrome-extension://bbb',
      EXTENSION_LINKEDIN_ROUTE_ID: '4',
      EXTENSION_NOTEBOOK_ID: 'notebook:abc',
    })
    expect(config).toEqual({
      port: 3002,
      hostname: '0.0.0.0',
      allowedOrigins: ['chrome-extension://aaa', 'chrome-extension://bbb'],
      linkedInRouteId: 4,
      notebookId: 'notebook:abc',
    })
  })

  test('binds loopback and leaves the optional settings undefined by default', () => {
    expect(readExtensionConfig({ EXTENSION_WS_PORT: '3002' })).toEqual({
      port: 3002,
      hostname: '127.0.0.1',
      allowedOrigins: undefined,
      linkedInRouteId: undefined,
      notebookId: undefined,
    })
  })

  test('refuses a port that is not a port, without repeating it', () => {
    expect(() => readExtensionConfig({ EXTENSION_WS_PORT: 'abc' })).toThrow('EXTENSION_WS_PORT')
    expect(() => readExtensionConfig({ EXTENSION_WS_PORT: '70000' })).toThrow('EXTENSION_WS_PORT')
  })

  test('refuses an origin that is not an extension origin', () => {
    expect(() => readExtensionConfig({ EXTENSION_WS_PORT: '1', EXTENSION_ORIGINS: 'https://example.com' })).toThrow(
      'EXTENSION_ORIGINS',
    )
  })

  test('refuses a route id that is not a whole number', () => {
    expect(() => readExtensionConfig({ EXTENSION_WS_PORT: '1', EXTENSION_LINKEDIN_ROUTE_ID: 'x' })).toThrow(
      'EXTENSION_LINKEDIN_ROUTE_ID',
    )
  })
})

describe('originAllowed', () => {
  test('with no list, allows any extension origin and nothing else', () => {
    expect(originAllowed('chrome-extension://abc', undefined)).toBe(true)
    expect(originAllowed('https://www.example.com', undefined)).toBe(false)
    expect(originAllowed('null', undefined)).toBe(false)
    expect(originAllowed(null, undefined)).toBe(false)
  })

  test('with a list, allows only its entries', () => {
    expect(originAllowed('chrome-extension://abc', ['chrome-extension://abc'])).toBe(true)
    expect(originAllowed('chrome-extension://xyz', ['chrome-extension://abc'])).toBe(false)
  })
})
