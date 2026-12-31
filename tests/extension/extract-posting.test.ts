import { describe, expect, test } from 'bun:test'

import { ConflictError } from '../../src/errors.ts'
import { localDay } from '../../src/extension/dependencies.ts'
import {
  extractPosting,
  postingTextOf,
  type ExtractDeps,
  type PostingRow,
  type PostingTextStore,
} from '../../src/extension/extract-posting.ts'
import type { ExtractedPosting } from '../../src/extension/protocol.ts'
import type { PostingInput } from '../../src/schemas/postings.ts'
import type { OriginInput } from '../../src/schemas/provenance.ts'

const TODAY = '2026-01-15'

const POSTING: ExtractedPosting = {
  source: 'linkedin',
  jobId: '1234567890',
  title: 'Backend Engineer',
  company: 'Example AB',
  description: 'We build things.\n\nYou will help.',
  applyState: 'external',
  externalUrl: 'https://careers.example.com/jobs/123-backend-engineer',
}

interface Fake {
  readonly deps: ExtractDeps
  readonly added: PostingInput[]
  readonly origins: OriginInput[]
  readonly stored: { key: string; text: string }[]
  readonly warnings: object[]
}

interface FakeOptions {
  byKey?: PostingRow
  byRole?: PostingRow
  addThrows?: unknown
  afterRace?: PostingRow
  priorOrigins?: { touchedOn: string; note: string | null }[]
  texts?: 'off' | 'on' | 'broken'
  latestText?: string | null
}

function fake(options: FakeOptions = {}): Fake {
  const added: PostingInput[] = []
  const origins: OriginInput[] = []
  const stored: { key: string; text: string }[] = []
  const warnings: object[] = []
  let raced = false
  const store: PostingTextStore = {
    latest: async () => {
      if (options.texts === 'broken') throw new Error('notebook down')
      return options.latestText ?? null
    },
    store: async (key, text) => {
      stored.push({ key, text })
    },
  }
  const deps: ExtractDeps = {
    findByKey: async () => (raced ? options.afterRace ?? null : options.byKey ?? null),
    findByRole: async () => (raced ? null : options.byRole ?? null),
    add: async (input) => {
      if (options.addThrows !== undefined) {
        raced = true
        throw options.addThrows
      }
      added.push(input)
      return { id: 11, postingKey: input.postingKey ?? 'derived' }
    },
    origins: async () => options.priorOrigins ?? [],
    recordOrigin: async (input) => {
      origins.push(input)
      return input
    },
    linkedInRouteId: 3,
    texts: options.texts === 'off' ? undefined : store,
    today: () => TODAY,
    log: { warn: (context) => warnings.push(context) },
  }
  return { deps, added, origins, stored, warnings }
}

describe('extractPosting for a new posting', () => {
  test('adds it under the linkedin key, records the origin and stores the text', async () => {
    const f = fake()
    const result = await extractPosting(f.deps, POSTING)
    expect(result).toEqual({ outcome: 'added', matchedBy: 'new', postingId: 11, postingKey: 'linkedin:1234567890', originRecorded: true, notebook: 'stored' })
    expect(f.added).toEqual([{ company: { name: 'Example AB' }, roleTitle: 'Backend Engineer', postingKey: 'linkedin:1234567890' }])
    expect(f.origins).toEqual([
      {
        postingId: 11,
        routeId: 3,
        touchedOn: TODAY,
        note: 'LinkedIn job 1234567890 via the browser extension; apply external; destination https://careers.example.com/jobs/123-backend-engineer',
      },
    ])
    expect(f.stored).toEqual([{ key: 'linkedin:1234567890', text: postingTextOf(POSTING) }])
  })

  test('never passes a stage, a score, an answer or a priority rank', async () => {
    const f = fake()
    await extractPosting(f.deps, POSTING)
    expect(Object.keys(f.added[0] ?? {}).sort()).toEqual(['company', 'postingKey', 'roleTitle'])
  })

  test('says notebook off when no notebook is configured', async () => {
    const f = fake({ texts: 'off' })
    expect((await extractPosting(f.deps, POSTING)).notebook).toBe('off')
  })

  test('keeps the posting when the notebook fails, and logs only the error name', async () => {
    const f = fake({ texts: 'broken' })
    const result = await extractPosting(f.deps, POSTING)
    expect(result).toMatchObject({ outcome: 'added', notebook: 'failed' })
    expect(f.warnings).toEqual([{ reason: 'Error' }])
  })

  test('reads the row another capture wrote when it wins the race', async () => {
    const f = fake({ addThrows: new ConflictError('posting_key', 'linkedin:1234567890'), afterRace: { id: 5, postingKey: 'linkedin:1234567890' } })
    const result = await extractPosting(f.deps, POSTING)
    expect(result).toMatchObject({ outcome: 'updated', postingId: 5 })
  })

  test('rethrows a failure that is not a conflict', async () => {
    const f = fake({ addThrows: new Error('connection lost') })
    await expect(extractPosting(f.deps, POSTING)).rejects.toThrow('connection lost')
  })
})

describe('extractPosting for a posting the tracker has', () => {
  test('finds it by key and reports updated when it records a new sighting', async () => {
    const f = fake({ byKey: { id: 2, postingKey: 'linkedin:1234567890' }, latestText: postingTextOf(POSTING) })
    const result = await extractPosting(f.deps, POSTING)
    expect(result).toEqual({ outcome: 'updated', matchedBy: 'key', postingId: 2, postingKey: 'linkedin:1234567890', originRecorded: true, notebook: 'unchanged' })
    expect(f.added).toEqual([])
  })

  test('finds one added another way by company and role, says so, and files no text under it', async () => {
    const f = fake({ byRole: { id: 9, postingKey: 'example ab/backend engineer' } })
    const result = await extractPosting(f.deps, POSTING)
    expect(result).toMatchObject({ outcome: 'updated', matchedBy: 'role', postingId: 9, postingKey: 'example ab/backend engineer', notebook: 'skipped' })
    expect(f.stored).toEqual([])
  })

  test('counts a stored copy with other line endings and trailing space as unchanged', async () => {
    const f = fake({
      byKey: { id: 2, postingKey: 'linkedin:1234567890' },
      latestText: `${postingTextOf(POSTING).replace(/\n/g, '\r\n')}\n  `,
    })
    expect((await extractPosting(f.deps, POSTING)).notebook).toBe('unchanged')
  })

  test('does not take another job\'s sighting for this one when one id starts the other', async () => {
    const f = fake({
      byKey: { id: 2, postingKey: 'linkedin:1234567890' },
      priorOrigins: [{ touchedOn: TODAY, note: 'LinkedIn job 12345678901 via the browser extension; apply easy' }],
    })
    expect((await extractPosting(f.deps, POSTING)).originRecorded).toBe(true)
  })

  test('reports known when it was seen today and the text is unchanged', async () => {
    const f = fake({
      byKey: { id: 2, postingKey: 'linkedin:1234567890' },
      priorOrigins: [{ touchedOn: TODAY, note: 'LinkedIn job 1234567890 via the browser extension; apply easy' }],
      latestText: postingTextOf(POSTING),
    })
    const result = await extractPosting(f.deps, POSTING)
    expect(result).toEqual({ outcome: 'known', matchedBy: 'key', postingId: 2, postingKey: 'linkedin:1234567890', originRecorded: false, notebook: 'unchanged' })
    expect(f.origins).toEqual([])
    expect(f.stored).toEqual([])
  })

  test('records a new sighting on another day', async () => {
    const f = fake({
      byKey: { id: 2, postingKey: 'linkedin:1234567890' },
      priorOrigins: [{ touchedOn: '2026-01-01', note: 'LinkedIn job 1234567890 via the browser extension; apply easy' }],
      latestText: postingTextOf(POSTING),
    })
    expect((await extractPosting(f.deps, POSTING)).originRecorded).toBe(true)
  })

  test('stores a new copy when the text changed', async () => {
    const f = fake({
      byKey: { id: 2, postingKey: 'linkedin:1234567890' },
      priorOrigins: [{ touchedOn: TODAY, note: 'LinkedIn job 1234567890 via the browser extension; apply easy' }],
      latestText: 'an older text',
    })
    expect(await extractPosting(f.deps, POSTING)).toMatchObject({ outcome: 'updated', notebook: 'stored', originRecorded: false })
  })
})

describe('postingTextOf', () => {
  test('puts a header with the clean job address before the description', () => {
    expect(postingTextOf(POSTING)).toBe(
      'Backend Engineer at Example AB\n' +
        'LinkedIn: https://www.linkedin.com/jobs/view/1234567890/\n' +
        'Apply: external https://careers.example.com/jobs/123-backend-engineer\n\n' +
        'We build things.\n\nYou will help.',
    )
  })
})

describe('localDay', () => {
  test('writes the local date with padded month and day', () => {
    expect(localDay(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05')
  })
})
