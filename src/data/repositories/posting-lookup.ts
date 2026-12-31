import { and, eq } from 'drizzle-orm'

import { company, normaliseName, posting } from '../schema/postings.ts'
import type { Db } from './db.ts'
import type { Posting } from './postings.ts'

/** The posting with this key, or `null`. */
export async function findPostingByKey(db: Db, postingKey: string): Promise<Posting | null> {
  const [found] = await db.select().from(posting).where(eq(posting.postingKey, postingKey)).limit(1)
  return found ?? null
}

/**
 * The posting for this role at this employer with no disambiguator, or `null`. Both names are
 * compared in their normalised form, the same one the unique key on `posting` uses, so this
 * finds exactly the row an add of the same role would collide with.
 */
export async function findPostingByRole(db: Db, companyName: string, roleTitle: string): Promise<Posting | null> {
  const [found] = await db
    .select({ posting })
    .from(posting)
    .innerJoin(company, eq(company.id, posting.companyId))
    .where(
      and(
        eq(company.nameNorm, normaliseName(companyName)),
        eq(posting.roleNorm, normaliseName(roleTitle)),
        eq(posting.disambiguator, ''),
      ),
    )
    .limit(1)
  return found?.posting ?? null
}
