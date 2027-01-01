import type { ApplyState, ExtractedPosting } from '../../../src/extension/protocol.ts'
import { LINKEDIN_MATCHERS as M } from './matchers.ts'
import type { ElementView, PageView } from './page-view.ts'

/** What the reader found, before the user confirms it. Missing fields are named in `missing`. */
export interface LinkedInReading {
  readonly jobId: string | undefined
  readonly title: string
  readonly company: string
  readonly description: string
  readonly applyState: ApplyState
  readonly externalUrl: string | undefined
  readonly missing: readonly ('job id' | 'title' | 'company' | 'description')[]
}

/** The job id from the page path, or `undefined`. */
export function jobIdOf(url: string): string | undefined {
  try {
    return M.jobPath.exec(new URL(url).pathname)?.[1]
  } catch {
    return undefined
  }
}

/** The apply control by the spec's matcher: the external link's label, or a control reading `Apply` / `Easy Apply`. */
function applyControl(page: PageView): ElementView | undefined {
  return page
    .all('a,button')
    .find((element) => M.externalApplyLabel.test(element.attr('aria-label') ?? '') || M.applyText.test(element.text()))
}

export function applyStateOf(page: PageView): { state: ApplyState; control: ElementView | undefined } {
  if (M.closedText.test(page.bodyText())) return { state: 'closed', control: undefined }
  const control = applyControl(page)
  if (control === undefined) return { state: 'unknown', control }
  if (control.tag === 'a') return { state: 'external', control }
  return { state: M.easyText.test(control.text()) ? 'easy' : 'unknown', control }
}

function isLinkedInHost(hostname: string): boolean {
  return hostname === 'linkedin.com' || hostname.endsWith('.linkedin.com')
}

function withoutQuery(url: URL): string {
  return `${url.origin}${url.pathname}`
}

/**
 * The destination an external apply link points at, without its query string. A direct link is
 * used as it is; a LinkedIn redirect is searched for a query parameter whose value is an http(s)
 * URL off LinkedIn. The parameter's name is not known yet (an open question in the spec), so
 * any parameter is tried. `undefined` when nothing readable is there.
 */
export function destinationOf(href: string | null, pageUrl: string): string | undefined {
  if (href === null || href.trim() === '') return undefined
  let link: URL
  try {
    link = new URL(href, pageUrl)
  } catch {
    return undefined
  }
  if (link.protocol !== 'https:' && link.protocol !== 'http:') return undefined
  if (!isLinkedInHost(link.hostname)) return withoutQuery(link)
  for (const value of link.searchParams.values()) {
    try {
      const target = new URL(value)
      if ((target.protocol === 'https:' || target.protocol === 'http:') && !isLinkedInHost(target.hostname)) return withoutQuery(target)
    } catch {
      // Not a URL; try the next parameter.
    }
  }
  return undefined
}

/** One line of text, trimmed and with runs of space joined. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** The document title's parts, for LinkedIn's `Role | Company | LinkedIn` form (unverified fallback). */
function titleParts(title: string): string[] {
  return title.split('|').map(oneLine).filter((part) => part !== '')
}

function roleTitleOf(page: PageView): string {
  const heading = page.all('h1').map((element) => oneLine(element.text())).find((text) => text !== '')
  return heading ?? titleParts(page.title)[0] ?? ''
}

function companyOf(page: PageView): string {
  const link = page.all(M.companyLink).map((element) => oneLine(element.text())).find((text) => text !== '')
  const fromTitle = titleParts(page.title)
  return link ?? (fromTitle.length >= 3 ? (fromTitle[1] ?? '') : '')
}

/**
 * The full description: the first description box after the `About the job` heading. The page
 * holds the whole text and only clips it with CSS, so no click on "… more" is needed; the
 * toggle's own text is taken off the end.
 */
export function descriptionOf(page: PageView): string {
  const heading = page.all('h2').find((element) => M.aboutHeading.test(oneLine(element.text())))
  if (heading === undefined) return ''
  const box = page.all(M.descriptionBox).find((element) => element.follows(heading))
  if (box === undefined) return ''
  let text = box.text()
  for (const button of box.find(M.moreButton)) {
    const label = button.text().trim()
    if (label !== '' && text.trimEnd().endsWith(label)) text = text.trimEnd().slice(0, -label.length)
  }
  return text.replace(M.trailingMore, '').trim()
}

/** Reads a LinkedIn job page. It never clicks, types or opens anything. */
export function readLinkedInJob(page: PageView): LinkedInReading {
  const jobId = jobIdOf(page.url)
  const title = roleTitleOf(page)
  const company = companyOf(page)
  const description = descriptionOf(page)
  const { state, control } = applyStateOf(page)
  const externalUrl = state === 'external' ? destinationOf(control?.attr('href') ?? null, page.url) : undefined
  const missing = [
    ...(jobId === undefined ? (['job id'] as const) : []),
    ...(title === '' ? (['title'] as const) : []),
    ...(company === '' ? (['company'] as const) : []),
    ...(description === '' ? (['description'] as const) : []),
  ]
  return { jobId, title, company, description, applyState: state, externalUrl, missing }
}

/** The message body for the tracker, once the user has confirmed (or corrected) the title and company. */
export function toExtractedPosting(
  reading: LinkedInReading,
  confirmed: { readonly title: string; readonly company: string },
): ExtractedPosting | undefined {
  if (reading.jobId === undefined) return undefined
  return {
    source: 'linkedin',
    jobId: reading.jobId,
    title: confirmed.title.trim(),
    company: confirmed.company.trim(),
    description: reading.description,
    applyState: reading.applyState,
    ...(reading.externalUrl === undefined ? {} : { externalUrl: reading.externalUrl }),
  }
}
