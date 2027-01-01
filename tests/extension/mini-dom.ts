import type { ElementView, PageView } from '../../extension/src/linkedin/page-view.ts'

/**
 * A small HTML reader for the extension's tests, because Bun has no DOM. It reads the
 * hand-written fixtures in `fixtures/`, not arbitrary HTML: tags, quoted attributes, text, a few
 * entities and void elements. Selectors are a comma list of `tag`, `[attr="v"]`, `[attr*="v"]`
 * and `tag[attr…]`, which is all the LinkedIn reader asks for. `text()` imitates `innerText`:
 * whitespace in text runs is joined, and block elements and `<br>` start new lines.
 */

interface Node {
  readonly tag: string
  readonly attrs: ReadonlyMap<string, string>
  readonly children: (Node | string)[]
  readonly order: number
}

const VOID = new Set(['br', 'img', 'meta', 'link', 'input', 'hr', 'source'])
const BLOCK = new Set(['p', 'div', 'li', 'ul', 'ol', 'h1', 'h2', 'h3', 'section', 'article', 'main', 'header', 'body'])
const PARAGRAPH = new Set(['p', 'h1', 'h2', 'h3'])

function decode(text: string): string {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&hellip;/g, '…')
    .replace(/&amp;/g, '&')
}

function parse(html: string): Node {
  let order = 0
  const root: Node = { tag: '#root', attrs: new Map(), children: [], order: order++ }
  const stack: Node[] = [root]
  const token = /<!--[\s\S]*?-->|<!doctype[^>]*>|<\/([a-z0-9]+)\s*>|<([a-z0-9]+)((?:\s+[a-z-]+(?:="[^"]*")?)*)\s*\/?>|([^<]+)/gi
  for (const match of html.matchAll(token)) {
    const [whole, closing, opening, attrText, text] = match
    const top = stack[stack.length - 1]
    if (top === undefined) throw new Error('unbalanced fixture')
    if (text !== undefined) top.children.push(decode(text))
    else if (closing !== undefined) {
      if (top.tag !== closing.toLowerCase()) throw new Error(`fixture closes ${closing} inside ${top.tag}`)
      stack.pop()
    } else if (opening !== undefined) {
      const attrs = new Map<string, string>()
      for (const [, name, value] of (attrText ?? '').matchAll(/([a-z-]+)(?:="([^"]*)")?/gi)) {
        if (name !== undefined) attrs.set(name.toLowerCase(), decode(value ?? ''))
      }
      const node: Node = { tag: opening.toLowerCase(), attrs, children: [], order: order++ }
      top.children.push(node)
      if (!VOID.has(node.tag) && !whole.endsWith('/>')) stack.push(node)
    }
  }
  return root
}

type Compound = { readonly tag: string | undefined; readonly attrs: readonly { name: string; op: '=' | '*='; value: string }[] }

function parseSelector(selector: string): Compound[] {
  return selector.split(',').map((part) => {
    const trimmed = part.trim()
    const tag = /^[a-z0-9]+/i.exec(trimmed)?.[0]?.toLowerCase()
    const attrs = [...trimmed.matchAll(/\[([a-z-]+)(\*?=)"([^"]*)"\]/gi)].map(([, name, op, value]) => ({
      name: (name ?? '').toLowerCase(),
      op: op === '*=' ? ('*=' as const) : ('=' as const),
      value: value ?? '',
    }))
    return { tag, attrs }
  })
}

function matches(node: Node, compounds: readonly Compound[]): boolean {
  return compounds.some(
    (compound) =>
      (compound.tag === undefined || compound.tag === node.tag) &&
      compound.attrs.every((attr) => {
        const actual = node.attrs.get(attr.name)
        if (actual === undefined) return false
        return attr.op === '=' ? actual === attr.value : actual.includes(attr.value)
      }),
  )
}

function descendants(node: Node): Node[] {
  return node.children.flatMap((child) => (typeof child === 'string' ? [] : [child, ...descendants(child)]))
}

/**
 * Text with `innerText`'s line breaks, roughly: enough for the fixtures. Block edges ask for one
 * break and paragraph edges for two; breaks next to each other count once, at the larger size.
 */
function innerText(node: Node): string {
  const parts: (string | number)[] = []
  const walk = (current: Node): void => {
    if (current.tag === 'br') return void parts.push('\n')
    const breaks = PARAGRAPH.has(current.tag) ? 2 : BLOCK.has(current.tag) ? 1 : 0
    if (breaks > 0) parts.push(breaks)
    for (const child of current.children) {
      if (typeof child === 'string') parts.push(child.replace(/\s+/g, ' '))
      else walk(child)
    }
    if (breaks > 0) parts.push(breaks)
  }
  walk(node)
  let text = ''
  let pending = 0
  for (const part of parts) {
    if (typeof part === 'number') {
      pending = Math.max(pending, part)
      continue
    }
    if (part.trim() === '' && part !== '\n') {
      if (pending === 0) text += part
      continue
    }
    if (pending > 0) {
      text = text.trimEnd() + '\n'.repeat(pending)
      pending = 0
      text += part.trimStart()
    } else {
      text += part
    }
  }
  return text
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .trim()
}

function view(node: Node): ElementView {
  return {
    tag: node.tag,
    attr: (name) => node.attrs.get(name) ?? null,
    text: () => innerText(node),
    find: (selector) => descendants(node).filter((child) => matches(child, parseSelector(selector))).map(trackedView),
    follows: (other) => node.order > orderOf(other),
  }
}

const orders = new WeakMap<ElementView, number>()

function orderOf(element: ElementView): number {
  return orders.get(element) ?? Number.POSITIVE_INFINITY
}

function trackedView(node: Node): ElementView {
  const made = view(node)
  orders.set(made, node.order)
  return made
}

/** A page view over a fixture, at the given address. */
export function fixturePage(html: string, url: string): PageView {
  const root = parse(html)
  const all = descendants(root)
  const titleNode = all.find((node) => node.tag === 'title')
  const body = all.find((node) => node.tag === 'body') ?? root
  return {
    url,
    title: titleNode === undefined ? '' : innerText(titleNode),
    bodyText: () => innerText(body),
    all: (selector) => all.filter((node) => matches(node, parseSelector(selector))).map(trackedView),
  }
}
