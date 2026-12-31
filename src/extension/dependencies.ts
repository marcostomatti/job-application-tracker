import type { Db } from '../data/repositories/db.ts'
import { findPostingByKey, findPostingByRole } from '../data/repositories/posting-lookup.ts'
import { addPostings } from '../data/repositories/postings.ts'
import { listOrigins, recordOrigin } from '../data/repositories/provenance.ts'
import type { Log } from '../logging.ts'
import { unwrapSingleItem } from '../mcp/result.ts'
import type { NotebookClient } from '../notebook/client.ts'
import { postingText } from '../notebook/posting-text.ts'
import type { ExtensionConfig } from './config.ts'
import type { ExtractDeps, PostingTextStore } from './extract-posting.ts'

/** Today in the server's local time zone, as `YYYY-MM-DD`: the day a person would write. */
export function localDay(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

/**
 * The notebook side, through the same client and lookup the posting panel and
 * `notebook_posting_store` use: a source titled with the posting key, in one notebook.
 */
export function notebookTexts(client: NotebookClient, notebookId: string): PostingTextStore {
  return {
    latest: async (postingKey) => {
      const found = await postingText(client, postingKey)
      return found.configured ? found.text : null
    },
    store: async (postingKey, text) => {
      await client.addTextSource({ title: postingKey, content: text, notebookIds: [notebookId], embed: true })
    },
  }
}

/** The action's dependencies on the real repositories. */
export function extractDepsFor(
  db: Db,
  config: Pick<ExtensionConfig, 'linkedInRouteId' | 'notebookId'>,
  notebook: NotebookClient | undefined,
  log: Pick<Log, 'warn'>,
): ExtractDeps {
  return {
    findByKey: (key) => findPostingByKey(db, key),
    findByRole: (companyName, roleTitle) => findPostingByRole(db, companyName, roleTitle),
    add: async (input) => {
      try {
        const [created] = await addPostings(db, [input])
        if (!created) throw new Error('The posting insert returned no row.')
        return created
      } catch (error: unknown) {
        throw unwrapSingleItem(error)
      }
    },
    origins: (postingId) => listOrigins(db, postingId),
    recordOrigin: (input) => recordOrigin(db, input),
    linkedInRouteId: config.linkedInRouteId,
    texts: notebook !== undefined && config.notebookId !== undefined ? notebookTexts(notebook, config.notebookId) : undefined,
    today: () => localDay(),
    log,
  }
}
