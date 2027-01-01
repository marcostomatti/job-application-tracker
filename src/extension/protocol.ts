import { z } from 'zod'

/**
 * The messages the browser extension and the tracker send each other over the WebSocket. One
 * module for both ends: the server parses what the extension sends with these schemas, and the
 * extension bundle imports the same file to parse what comes back, so the two cannot drift.
 *
 * It imports nothing but zod, because the extension bundle includes it.
 */

/** The longest description the socket accepts, in characters: a posting is a few thousand, so this only bounds a runaway page. */
export const DESCRIPTION_MAX_CHARS = 100_000

/** The longest bearer token accepted in an `auth` message; real ones are far shorter. */
export const TOKEN_MAX_CHARS = 512

/** A short single line, trimmed, with no NUL (Postgres cannot store it). */
const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !value.includes('\u0000'), 'must not contain NUL')

const requestId = z.string().min(1).max(64)

/** What the LinkedIn apply control says, by the spec's matchers. */
export const APPLY_STATES = ['closed', 'external', 'easy', 'unknown'] as const
export type ApplyState = (typeof APPLY_STATES)[number]

/** A LinkedIn job id: the digits in `/jobs/view/<id>/`. */
export const LinkedInJobIdSchema = z.string().regex(/^\d{1,20}$/, 'must be the digits of a LinkedIn job id')

/** An http or https URL with no query string or fragment, which carry tracking parameters. */
const cleanUrl = z
  .url({ protocol: /^https?$/ })
  .max(2_048)
  .refine((value) => {
    const parsed = new URL(value)
    return parsed.search === '' && parsed.hash === ''
  }, 'must have no query string or fragment')

/** One posting as the extension read it from a LinkedIn job page. */
export const ExtractedPostingSchema = z.strictObject({
  source: z.literal('linkedin'),
  jobId: LinkedInJobIdSchema,
  title: line(300),
  company: line(200),
  description: z
    .string()
    .max(DESCRIPTION_MAX_CHARS)
    .refine((value) => !value.includes('\u0000'), 'must not contain NUL'),
  applyState: z.enum(APPLY_STATES),
  externalUrl: cleanUrl.optional(),
})
export type ExtractedPosting = z.infer<typeof ExtractedPostingSchema>

/** What the extension sends. The first message on a socket must be `auth`. */
export const ClientMessageSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('auth'), token: z.string().min(1).max(TOKEN_MAX_CHARS) }),
  z.strictObject({ type: z.literal('posting.extract'), requestId, posting: ExtractedPostingSchema }),
])
export type ClientMessage = z.infer<typeof ClientMessageSchema>

/** What happened to the posting on the tracker's side. */
export const EXTRACT_OUTCOMES = ['added', 'updated', 'known'] as const
export type ExtractOutcome = (typeof EXTRACT_OUTCOMES)[number]

/** What happened to the posting text in Open Notebook. */
/** `skipped`: the capture matched a posting by company and title only, so its text is not filed under that posting. */
export const NOTEBOOK_OUTCOMES = ['stored', 'unchanged', 'skipped', 'off', 'failed'] as const
export type NotebookOutcome = (typeof NOTEBOOK_OUTCOMES)[number]

/** How the posting was found: added new, by its `linkedin:<id>` key, or by company and title. */
export const MATCHES = ['new', 'key', 'role'] as const
export type Match = (typeof MATCHES)[number]

export const ExtractResultSchema = z.strictObject({
  outcome: z.enum(EXTRACT_OUTCOMES),
  matchedBy: z.enum(MATCHES),
  postingId: z.number().int(),
  postingKey: z.string(),
  originRecorded: z.boolean(),
  notebook: z.enum(NOTEBOOK_OUTCOMES),
})
export type ExtractResult = z.infer<typeof ExtractResultSchema>

/** Why the server refused or failed a message. The text never repeats what the client sent. */
export const ERROR_CODES = ['unauthorized', 'bad_request', 'conflict', 'not_found', 'internal', 'too_many'] as const
export type ErrorCode = (typeof ERROR_CODES)[number]

/** What the server sends. */
export const ServerMessageSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('auth.ok') }),
  z.strictObject({ type: z.literal('posting.extract.result'), requestId, result: ExtractResultSchema }),
  z.strictObject({
    type: z.literal('error'),
    requestId: requestId.optional(),
    code: z.enum(ERROR_CODES),
    message: z.string(),
  }),
])
export type ServerMessage = z.infer<typeof ServerMessageSchema>

/** WebSocket close codes in the private range (4000–4999) the server uses. */
export const CLOSE_CODES = {
  unauthorized: 4401,
  authTimeout: 4408,
  badRequest: 4400,
  tooMany: 4429,
} as const
