import type { Origin } from '../entities/provenance.ts'
import { ConflictError } from '../errors.ts'
import type { Log } from '../logging.ts'
import type { PostingInput } from '../schemas/postings.ts'
import type { OriginInput } from '../schemas/provenance.ts'
import type { ExtractedPosting, ExtractResult, Match, NotebookOutcome } from './protocol.ts'

/** The minimum of a stored posting this action reads. */
export interface PostingRow {
  readonly id: number
  readonly postingKey: string
}

/** Where the posting text goes; absent when no notebook is configured or no notebook id is set. */
export interface PostingTextStore {
  /** The newest stored text for this key, or `null` when there is none. */
  latest(postingKey: string): Promise<string | null>
  store(postingKey: string, text: string): Promise<void>
}

/**
 * What the action needs from the tracker. `dependencies.ts` wires these to the repositories the
 * MCP tools use, so a capture follows the same dedupe and conflict rules as `posting_add`.
 */
export interface ExtractDeps {
  findByKey(postingKey: string): Promise<PostingRow | null>
  findByRole(companyName: string, roleTitle: string): Promise<PostingRow | null>
  add(input: PostingInput): Promise<PostingRow>
  origins(postingId: number): Promise<readonly Pick<Origin, 'touchedOn' | 'note'>[]>
  recordOrigin(input: OriginInput): Promise<unknown>
  readonly linkedInRouteId: number | undefined
  readonly texts: PostingTextStore | undefined
  /** Today as `YYYY-MM-DD`. */
  today(): string
  readonly log: Pick<Log, 'warn'>
}

/** The key a LinkedIn capture gets: `linkedin:<job id>`, which a posting link pattern can open. */
export function linkedInPostingKey(jobId: string): string {
  return `linkedin:${jobId}`
}

/** The job page's own address, rebuilt from the id so no tracking parameter is stored. */
export function linkedInJobUrl(jobId: string): string {
  return `https://www.linkedin.com/jobs/view/${jobId}/`
}

/** The start of every origin note this action writes for one job, which is how a repeat is found. */
function notePrefix(jobId: string): string {
  return `LinkedIn job ${jobId} via`
}

function originNote(posting: ExtractedPosting): string {
  const destination = posting.externalUrl === undefined ? '' : `; destination ${posting.externalUrl}`
  return `${notePrefix(posting.jobId)} the browser extension; apply ${posting.applyState}${destination}`
}

/** The text stored in the notebook: a short header, then the description as the page shows it. */
export function postingTextOf(posting: ExtractedPosting): string {
  const lines = [
    `${posting.title} at ${posting.company}`,
    `LinkedIn: ${linkedInJobUrl(posting.jobId)}`,
    `Apply: ${posting.applyState}${posting.externalUrl === undefined ? '' : ` ${posting.externalUrl}`}`,
  ]
  return `${lines.join('\n')}\n\n${posting.description.trim()}`
}

/** The posting already stored for this capture, and how it was found, or `null`. */
async function findExisting(deps: ExtractDeps, posting: ExtractedPosting): Promise<{ row: PostingRow; matchedBy: Match } | null> {
  const byKey = await deps.findByKey(linkedInPostingKey(posting.jobId))
  if (byKey !== null) return { row: byKey, matchedBy: 'key' }
  const byRole = await deps.findByRole(posting.company, posting.title)
  return byRole === null ? null : { row: byRole, matchedBy: 'role' }
}

/**
 * The posting this capture is, added when it is new. A posting with the same company and title
 * is the same role by the repository's own unique key, so it is reused rather than refused;
 * `matchedBy` says so, because two LinkedIn jobs can share a title.
 */
async function findOrAdd(deps: ExtractDeps, posting: ExtractedPosting): Promise<{ row: PostingRow; matchedBy: Match }> {
  const existing = await findExisting(deps, posting)
  if (existing !== null) return existing
  try {
    const row = await deps.add({ company: { name: posting.company }, roleTitle: posting.title, postingKey: linkedInPostingKey(posting.jobId) })
    return { row, matchedBy: 'new' }
  } catch (error: unknown) {
    // Another capture of the same posting won the race: read the row it wrote.
    if (!(error instanceof ConflictError)) throw error
    const raced = await findExisting(deps, posting)
    if (raced === null) throw error
    return raced
  }
}

/** The text as compared with the stored copy: line endings and outer whitespace do not count. */
function comparable(text: string): string {
  return text.replace(/\r\n?/g, '\n').trim()
}

/** Records one origin per job per day, so clicking Extract twice does not log two sightings. */
async function recordSighting(deps: ExtractDeps, postingId: number, posting: ExtractedPosting): Promise<boolean> {
  const today = deps.today()
  const prefix = notePrefix(posting.jobId)
  const seen = await deps.origins(postingId)
  if (seen.some((entry) => entry.touchedOn === today && (entry.note ?? '').startsWith(prefix))) return false
  await deps.recordOrigin({
    postingId,
    routeId: deps.linkedInRouteId ?? null,
    touchedOn: today,
    note: originNote(posting),
  })
  return true
}

/**
 * Stores the text when it differs from the newest copy. A notebook failure is logged by name
 * and reported as `failed`; it does not undo the posting, which is already the record.
 */
async function storeText(deps: ExtractDeps, postingKey: string, posting: ExtractedPosting): Promise<NotebookOutcome> {
  if (deps.texts === undefined) return 'off'
  const text = postingTextOf(posting)
  try {
    const latest = await deps.texts.latest(postingKey)
    if (latest !== null && comparable(latest) === comparable(text)) return 'unchanged'
    await deps.texts.store(postingKey, text)
    return 'stored'
  } catch (error: unknown) {
    deps.log.warn({ reason: error instanceof Error ? error.name : 'unknown' }, 'the posting text was not stored')
    return 'failed'
  }
}

/**
 * Pulls one LinkedIn posting into the tracker: adds it, or finds the one it already is; records
 * how it arrived; and stores its text in the notebook. It writes no stage, no score, no
 * question answer and no priority rank, so the posting waits on the board, unscored.
 */
export async function extractPosting(deps: ExtractDeps, posting: ExtractedPosting): Promise<ExtractResult> {
  const { row, matchedBy } = await findOrAdd(deps, posting)
  const originRecorded = await recordSighting(deps, row.id, posting)
  // A match by title alone may be another job with the same title, so its text is not filed
  // under that posting; the widget says so and the user decides.
  const notebook = matchedBy === 'role' ? 'skipped' : await storeText(deps, row.postingKey, posting)
  const changed = originRecorded || notebook === 'stored'
  return {
    outcome: matchedBy === 'new' ? 'added' : changed ? 'updated' : 'known',
    matchedBy,
    postingId: row.id,
    postingKey: row.postingKey,
    originRecorded,
    notebook,
  }
}
