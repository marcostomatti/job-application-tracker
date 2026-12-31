/**
 * The part of a page the LinkedIn reader looks at. The content script adapts the live DOM to
 * it (`domPageView`); the tests adapt hand-written HTML, because Bun has no DOM.
 */
export interface ElementView {
  readonly tag: string
  attr(name: string): string | null
  /** The element's text as `innerText` gives it: line breaks kept. */
  text(): string
  /** Descendants matching a CSS selector, in document order. */
  find(selector: string): ElementView[]
  /** True when this element comes after `other` in document order. */
  follows(other: ElementView): boolean
}

export interface PageView {
  readonly url: string
  readonly title: string
  bodyText(): string
  /** Elements matching a CSS selector, in document order. */
  all(selector: string): ElementView[]
}

/** The DOM element behind each view, so `follows` can compare two of them. */
const elements = new WeakMap<ElementView, Element>()

function elementView(element: Element): ElementView {
  const view: ElementView = {
    tag: element.tagName.toLowerCase(),
    attr: (name) => element.getAttribute(name),
    text: () => (element instanceof HTMLElement ? element.innerText : (element.textContent ?? '')),
    find: (selector) => [...element.querySelectorAll(selector)].map(elementView),
    follows: (other) => {
      const before = elements.get(other)
      return before !== undefined && (before.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    },
  }
  elements.set(view, element)
  return view
}

/** The live page, for the content script. */
export function domPageView(doc: Document): PageView {
  return {
    url: doc.location.href,
    title: doc.title,
    bodyText: () => doc.body.innerText,
    all: (selector) => [...doc.querySelectorAll(selector)].map(elementView),
  }
}
