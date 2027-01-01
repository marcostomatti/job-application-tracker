import { describe, expect, test } from 'bun:test'

import { pageUrlConditions, SOURCES, sourceFor } from '../../extension/src/sources.ts'

const UUID = '0b6f5e2a-1c3d-4e5f-8a9b-0c1d2e3f4a5b'

describe('sourceFor', () => {
  test.each([
    ['https://www.linkedin.com/jobs/view/4000000001/', 'linkedin-job'],
    ['https://www.linkedin.com/jobs/view/4000000001/?refId=x', 'linkedin-job'],
    ['https://job-boards.greenhouse.io/exampleab/jobs/1234567', 'greenhouse'],
    ['https://job-boards.eu.greenhouse.io/exampleab/jobs/1234567', 'greenhouse'],
    ['https://careers.example.com/jobs/1234567-backend-engineer', 'teamtailor'],
    [`https://jobs.ashbyhq.com/example-ab/${UUID}`, 'ashby'],
    [`https://jobs.lever.co/example-ab/${UUID}/apply`, 'lever'],
    [`https://jobs.eu.lever.co/example-ab/${UUID}`, 'lever'],
  ])('%s is %s', (url, id) => {
    expect(sourceFor(url)?.id).toBe(id as never)
  })

  test.each([
    'https://www.linkedin.com/feed/',
    'https://www.linkedin.com/jobs/search/?currentJobId=1',
    'https://www.linkedin.com.example.com/jobs/view/1/',
    'http://www.linkedin.com/jobs/view/1/',
    'https://careers.example.com/jobs/',
    'https://careers.example.com/about/jobs/12-x',
    'https://jobs.ashbyhq.com/example-ab',
    'chrome://extensions',
    'not a url',
  ])('%s is not supported', (url) => {
    expect(sourceFor(url)).toBeUndefined()
  })

  test('is undefined with no url, as for a tab the extension cannot see', () => {
    expect(sourceFor(undefined)).toBeUndefined()
  })
})

describe('the actions offered', () => {
  test('a LinkedIn job page offers Extract, and Save search as coming soon, but no form fill', () => {
    const actions = sourceFor('https://www.linkedin.com/jobs/view/1/')?.actions ?? []
    expect(actions.map((action) => [action.id, action.status])).toEqual([
      ['extract-posting', 'ready'],
      ['save-search', 'coming-soon'],
    ])
  })

  test('every form host offers only the form fill, as a placeholder', () => {
    for (const source of SOURCES.filter((entry) => entry.kind === 'form')) {
      expect(source.actions.map((action) => [action.id, action.status])).toEqual([['fill-form', 'coming-soon']])
    }
  })
})

describe('pageUrlConditions', () => {
  /** What Chrome matches `originAndPathMatches` against: the URL without query or fragment. */
  const originAndPath = (url: string): string => {
    const parsed = new URL(url)
    return `${parsed.origin}${parsed.pathname}`
  }
  const iconOn = (url: string): boolean =>
    pageUrlConditions().some((condition) => new RegExp(condition.originAndPathMatches).test(originAndPath(url)))

  test('uses only fields Chrome\'s UrlFilter has', () => {
    for (const condition of pageUrlConditions()) expect(Object.keys(condition).sort()).toEqual(['originAndPathMatches', 'schemes'])
  })

  test('has one condition per host, and one host-free condition for Teamtailor', () => {
    const conditions = pageUrlConditions()
    expect(conditions).toContainEqual({ schemes: ['https'], originAndPathMatches: '^https://www\\.linkedin\\.com/jobs/view/[0-9]+' })
    expect(conditions).toContainEqual({ schemes: ['https'], originAndPathMatches: '^https://[^/]+/jobs/[0-9]+-[a-z0-9-]+' })
  })

  test.each([
    'https://www.linkedin.com/jobs/view/4000000001/?refId=x',
    'https://job-boards.eu.greenhouse.io/exampleab/jobs/1234567',
    'https://careers.example.com/jobs/1234567-backend-engineer',
    `https://jobs.lever.co/example-ab/${UUID}`,
  ])('switches the icon on for %s, as sourceFor accepts it', (url) => {
    expect(sourceFor(url)).toBeDefined()
    expect(iconOn(url)).toBe(true)
  })

  test.each([
    'https://www.linkedin.com/feed/',
    'https://wwwxlinkedin.com/jobs/view/1/',
    'https://www.linkedin.com.example.com/jobs/view/1/',
    'https://careers.example.com/about/jobs/12-x',
  ])('leaves the icon off for %s', (url) => {
    expect(iconOn(url)).toBe(false)
  })

  test('uses no regex syntax RE2 lacks', () => {
    for (const source of SOURCES) expect(source.pathPattern).not.toMatch(/\(\?[=!<]|\\[1-9]/)
  })
})
