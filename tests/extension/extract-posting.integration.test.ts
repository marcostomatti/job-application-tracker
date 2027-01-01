import { describe, expect, test } from 'bun:test'

import { findPostingByKey, findPostingByRole } from '../../src/data/repositories/posting-lookup.ts'
import { addPostings, getPosting } from '../../src/data/repositories/postings.ts'
import { listOrigins } from '../../src/data/repositories/provenance.ts'
import { addRegistryRows } from '../../src/data/repositories/registries.ts'
import { extractDepsFor } from '../../src/extension/dependencies.ts'
import { extractPosting } from '../../src/extension/extract-posting.ts'
import type { ExtractedPosting } from '../../src/extension/protocol.ts'
import { withMigratedScratchDatabase } from '../data/scratch-database.ts'

const POSTING: ExtractedPosting = {
  source: 'linkedin',
  jobId: '4000000001',
  title: 'Backend Engineer',
  company: 'Example AB',
  description: 'We build things.',
  applyState: 'external',
  externalUrl: 'https://careers.example.com/jobs/1-backend-engineer',
}

const quiet = { warn: () => undefined }

describe('posting lookups', () => {
  test('find a posting by key and by normalised company and role', async () => {
    const { byKey, byRole, missing } = await withMigratedScratchDatabase(async (db) => {
      await addPostings(db, [{ company: { name: 'Example AB' }, roleTitle: 'Backend Engineer', postingKey: 'linkedin:1' }])
      return {
        byKey: await findPostingByKey(db, 'linkedin:1'),
        byRole: await findPostingByRole(db, 'example ab', 'BACKEND engineer'),
        missing: await findPostingByKey(db, 'linkedin:2'),
      }
    })
    expect(byKey?.postingKey).toBe('linkedin:1')
    expect(byRole?.id).toBe(byKey?.id ?? -1)
    expect(missing).toBeNull()
  })
})

describe('extractPosting on the real repositories', () => {
  test('adds the posting unscored and with no stage, then reports known on a repeat', async () => {
    const outcome = await withMigratedScratchDatabase(async (db) => {
      const [route] = await addRegistryRows(db, 'route', [{ label: 'A job board' }])
      const deps = extractDepsFor(db, { linkedInRouteId: route?.id, notebookId: undefined }, undefined, quiet)
      const first = await extractPosting(deps, POSTING)
      const second = await extractPosting(deps, POSTING)
      const detail = await getPosting(db, first.postingId)
      const origins = await listOrigins(db, first.postingId)
      return { first, second, detail, origins, routeId: route?.id }
    })
    expect(outcome.first).toMatchObject({ outcome: 'added', postingKey: 'linkedin:4000000001', originRecorded: true, notebook: 'off' })
    expect(outcome.second).toMatchObject({ outcome: 'known', postingId: outcome.first.postingId, originRecorded: false })
    expect(outcome.detail.scores).toEqual([])
    expect(outcome.detail.latestStage).toBeNull()
    expect(outcome.detail.posting.priorityRank).toBeNull()
    expect(outcome.origins).toHaveLength(1)
    expect(outcome.origins[0]?.routeId).toBe(outcome.routeId ?? -1)
  })

  test('finds a posting an agent added under the derived key', async () => {
    const outcome = await withMigratedScratchDatabase(async (db) => {
      const [existing] = await addPostings(db, [{ company: { name: 'Example AB' }, roleTitle: 'Backend Engineer' }])
      const deps = extractDepsFor(db, { linkedInRouteId: undefined, notebookId: undefined }, undefined, quiet)
      return { existing, result: await extractPosting(deps, POSTING) }
    })
    expect(outcome.result).toMatchObject({ outcome: 'updated', matchedBy: 'role', notebook: 'skipped', postingId: outcome.existing?.id ?? -1 })
  })
})
