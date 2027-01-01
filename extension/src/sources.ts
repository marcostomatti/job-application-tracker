/**
 * The sites the extension works on, in one list. A site not matched here gets no widget, no
 * content script and a greyed-out toolbar icon. To add a source, add an entry: the toolbar rule
 * (`background.ts`) and the widget's menu (`content.ts`) are both built from this list.
 *
 * Each pattern is written for RE2, the regex engine Chrome's `declarativeContent` uses, so it
 * has no lookarounds or backreferences; the same pattern is used with JavaScript's engine here.
 */

/** Something the widget can offer. */
export type ActionId = 'extract-posting' | 'save-search' | 'fill-form'

/** Whether an action runs, or shows as a disabled placeholder. */
export type ActionStatus = 'ready' | 'coming-soon'

export interface SourceAction {
  readonly id: ActionId
  readonly label: string
  readonly status: ActionStatus
}

export type SourceId = 'linkedin-job' | 'greenhouse' | 'teamtailor' | 'ashby' | 'lever'

export interface Source {
  readonly id: SourceId
  readonly label: string
  /** `read` sources are pages to read a posting from; `form` sources hold application forms. */
  readonly kind: 'read' | 'form'
  /** Exact hosts, or `undefined` for any host (Teamtailor runs on company domains). */
  readonly hosts: readonly string[] | undefined
  /** Matched against the URL's path only, from its start. */
  readonly pathPattern: string
  readonly actions: readonly SourceAction[]
}

const FILL_FORM: SourceAction = { id: 'fill-form', label: 'Fill in form', status: 'coming-soon' }

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'

export const SOURCES: readonly Source[] = [
  {
    id: 'linkedin-job',
    label: 'LinkedIn job page',
    kind: 'read',
    hosts: ['www.linkedin.com'],
    pathPattern: '^/jobs/view/[0-9]+',
    actions: [
      { id: 'extract-posting', label: 'Extract job posting', status: 'ready' },
      { id: 'save-search', label: 'Save search', status: 'coming-soon' },
    ],
  },
  {
    id: 'greenhouse',
    label: 'Greenhouse form',
    kind: 'form',
    hosts: ['job-boards.greenhouse.io', 'job-boards.eu.greenhouse.io'],
    pathPattern: '^/[^/]+/jobs/[0-9]+',
    actions: [FILL_FORM],
  },
  {
    id: 'teamtailor',
    label: 'Teamtailor form',
    kind: 'form',
    hosts: undefined,
    pathPattern: '^/jobs/[0-9]+-[a-z0-9-]+',
    actions: [FILL_FORM],
  },
  {
    id: 'ashby',
    label: 'Ashby form',
    kind: 'form',
    hosts: ['jobs.ashbyhq.com'],
    pathPattern: `^/[^/]+/${UUID}`,
    actions: [FILL_FORM],
  },
  {
    id: 'lever',
    label: 'Lever form',
    kind: 'form',
    hosts: ['jobs.lever.co', 'jobs.eu.lever.co'],
    pathPattern: `^/[^/]+/${UUID}`,
    actions: [FILL_FORM],
  },
]

/** The source a URL belongs to, or `undefined`. Only https pages count. */
export function sourceFor(url: string | undefined, sources: readonly Source[] = SOURCES): Source | undefined {
  if (url === undefined) return undefined
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return undefined
  }
  if (parsed.protocol !== 'https:') return undefined
  return sources.find(
    (source) =>
      (source.hosts === undefined || source.hosts.includes(parsed.hostname)) && new RegExp(source.pathPattern).test(parsed.pathname),
  )
}

/**
 * One `declarativeContent` page-URL condition, as plain data. Chrome's `UrlFilter` has no
 * path-only regex, so the host and path go into `originAndPathMatches`, which is matched
 * against the URL without its query and fragment (and without a default port).
 */
export interface PageUrlCondition {
  readonly schemes: readonly string[]
  readonly originAndPathMatches: string
}

/** A host as a literal regex. */
function escapeHost(host: string): string {
  return host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** The source's path pattern with `^` dropped, so it can follow an origin pattern. */
function pathTail(source: Source): string {
  return source.pathPattern.startsWith('^') ? source.pathPattern.slice(1) : source.pathPattern
}

/** The page-URL conditions that switch the toolbar icon on: one per host, or one for any host. */
export function pageUrlConditions(sources: readonly Source[] = SOURCES): PageUrlCondition[] {
  return sources.flatMap((source) =>
    source.hosts === undefined
      ? [{ schemes: ['https'], originAndPathMatches: `^https://[^/]+${pathTail(source)}` }]
      : source.hosts.map((host) => ({ schemes: ['https'], originAndPathMatches: `^https://${escapeHost(host)}${pathTail(source)}` })),
  )
}
