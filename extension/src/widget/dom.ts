/**
 * A tiny element builder. Text from the page or the tracker is always set as `textContent`, never
 * as HTML, so nothing read from a page can run inside the widget.
 */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { className?: string; text?: string; attrs?: Record<string, string> } = {},
  children: readonly (Node | undefined)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (props.className !== undefined) node.className = props.className
  if (props.text !== undefined) node.textContent = props.text
  for (const [name, value] of Object.entries(props.attrs ?? {})) node.setAttribute(name, value)
  for (const child of children) if (child !== undefined) node.append(child)
  return node
}

export function button(text: string, className: string, onClick: () => void, disabled = false): HTMLButtonElement {
  const node = el('button', { className, text, attrs: { type: 'button' } })
  node.disabled = disabled
  node.addEventListener('click', onClick)
  return node
}
