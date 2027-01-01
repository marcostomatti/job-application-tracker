/**
 * The matchers for a LinkedIn job page, in one place. Every one is an accessible attribute, a
 * test id or visible text: LinkedIn's class names are generated per deploy, so none is used.
 *
 * The text patterns are for LinkedIn's English interface. To read another interface language,
 * add its wording to the pattern (for example the heading's translation), not a second code path.
 */
export const LINKEDIN_MATCHERS = {
  /** Page text that says the posting is closed. */
  closedText: /no longer accepting applications/i,
  /** The external apply link's accessible name. */
  externalApplyLabel: /apply on company website/i,
  /** The visible text of an apply control: `Apply` or `Easy Apply`. */
  applyText: /^\s*(easy )?apply\s*$/i,
  easyText: /easy/i,
  /** The `h2` above the description. */
  aboutHeading: /^about the job$/i,
  /** The description box, the first one after the heading. */
  descriptionBox: '[data-testid="expandable-text-box"]',
  /** The "… more" toggle inside the box, whose text is stripped. */
  moreButton: '[data-testid="expandable-text-button"]',
  /** A trailing "… more" left in the text. */
  trailingMore: /\n?…\s*more\s*$/i,
  /** A link to the employer's LinkedIn page; the first one on the page is the top card's (unverified). */
  companyLink: 'a[href*="/company/"]',
  /** The job id in the page path. */
  jobPath: /^\/jobs\/view\/(\d+)/,
} as const
