import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { destinationOf, jobIdOf, readLinkedInJob, toExtractedPosting } from '../../extension/src/linkedin/extract.ts'
import { ExtractedPostingSchema } from '../../src/extension/protocol.ts'
import { fixturePage } from './mini-dom.ts'

const JOB_URL = 'https://www.linkedin.com/jobs/view/4000000001/?refId=abc&trackingId=xyz'

function page(name: string, url = JOB_URL) {
  return fixturePage(readFileSync(join(import.meta.dir, 'fixtures', name), 'utf8'), url)
}

describe('readLinkedInJob on an external-apply page', () => {
  const reading = readLinkedInJob(page('linkedin-external.html'))

  test('reads the job id, title and company', () => {
    expect(reading.jobId).toBe('4000000001')
    expect(reading.title).toBe('Backend Engineer')
    expect(reading.company).toBe('Example AB')
    expect(reading.missing).toEqual([])
  })

  test('classifies the apply control as external and keeps the destination without its query', () => {
    expect(reading.applyState).toBe('external')
    expect(reading.externalUrl).toBe('https://careers.example.com/jobs/123-backend-engineer')
  })

  test('takes the description box after the heading, not the first box on the page', () => {
    expect(reading.description).toStartWith('Example AB builds tools for small teams.')
    expect(reading.description).not.toContain('promoted card')
    expect(reading.description).not.toContain('made-up company')
  })

  test('keeps line breaks and drops the "… more" toggle text', () => {
    expect(reading.description).toContain('What you will do:\n')
    expect(reading.description).toContain('Design and run backend services\nWork with the product team')
    expect(reading.description).toEndWith('Read more at careers.example.com.')
    expect(reading.description).not.toContain('more…')
    expect(reading.description).not.toMatch(/…\s*more$/)
  })

  test('becomes a message the server schema accepts', () => {
    const posting = toExtractedPosting(reading, { title: reading.title, company: reading.company })
    expect(ExtractedPostingSchema.safeParse(posting).success).toBe(true)
  })

  test('uses the corrected title and company the user confirmed', () => {
    const posting = toExtractedPosting(reading, { title: '  Senior Backend Engineer ', company: 'Example AB (Group)' })
    expect(posting).toMatchObject({ title: 'Senior Backend Engineer', company: 'Example AB (Group)' })
  })
})

describe('readLinkedInJob on other apply states', () => {
  test('an Easy Apply button reads as easy, with no destination', () => {
    const reading = readLinkedInJob(page('linkedin-easy.html'))
    expect(reading.applyState).toBe('easy')
    expect(reading.externalUrl).toBeUndefined()
    expect(reading.description).toBe('Count things carefully.')
  })

  test('a closed posting reads as closed and still yields its text', () => {
    const reading = readLinkedInJob(page('linkedin-closed.html'))
    expect(reading.applyState).toBe('closed')
    expect(reading.description).toBe('Keep the platform up.')
  })

  test('a page that has not rendered falls back to the document title and names what is missing', () => {
    const reading = readLinkedInJob(page('linkedin-bare.html'))
    expect(reading.applyState).toBe('unknown')
    expect(reading.title).toBe('Site Reliability Engineer')
    expect(reading.company).toBe('Example AB')
    expect(reading.missing).toEqual(['description'])
  })

  test('a page off the job path has no job id, so no message is built', () => {
    const reading = readLinkedInJob(page('linkedin-easy.html', 'https://www.linkedin.com/jobs/search/'))
    expect(reading.missing).toContain('job id')
    expect(toExtractedPosting(reading, { title: 'x', company: 'y' })).toBeUndefined()
  })
})

describe('jobIdOf', () => {
  test('reads the digits from the path and ignores the query', () => {
    expect(jobIdOf('https://www.linkedin.com/jobs/view/123/?currentJobId=999')).toBe('123')
    expect(jobIdOf('https://www.linkedin.com/jobs/collections/')).toBeUndefined()
    expect(jobIdOf('not a url')).toBeUndefined()
  })
})

describe('destinationOf', () => {
  const base = 'https://www.linkedin.com/jobs/view/1/'

  test('keeps a direct external link without its query or fragment', () => {
    expect(destinationOf('https://careers.example.com/jobs/1-x?gh_src=abc#apply', base)).toBe('https://careers.example.com/jobs/1-x')
  })

  test('finds the target in a LinkedIn redirect, whatever the parameter is called', () => {
    const href = 'https://www.linkedin.com/redir/?dest=https%3A%2F%2Fjobs.example.com%2Fa%2Fb%3Futm_source%3Dx'
    expect(destinationOf(href, base)).toBe('https://jobs.example.com/a/b')
  })

  test('returns nothing for a redirect that only points back at LinkedIn', () => {
    expect(destinationOf('https://www.linkedin.com/redir/?url=https%3A%2F%2Fwww.linkedin.com%2Ffeed', base)).toBeUndefined()
  })

  test('refuses a javascript: link and an empty one', () => {
    expect(destinationOf('javascript:alert(1)', base)).toBeUndefined()
    expect(destinationOf('', base)).toBeUndefined()
    expect(destinationOf(null, base)).toBeUndefined()
  })
})
