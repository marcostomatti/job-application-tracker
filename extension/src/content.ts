import { sourceFor } from './sources.ts'
import { Widget } from './widget/widget.ts'

/**
 * Injected by the background worker when the toolbar icon is clicked on a supported page; never
 * declared as a content script, so it runs nowhere else. A second click finds the widget from
 * the first (the isolated world keeps its globals) and removes it, which is the toggle.
 */

const KEY = '__jobTrackerWidget'

type Holder = { [KEY]?: Widget }

function toggle(): void {
  const holder = globalThis as Holder
  const existing = holder[KEY]
  if (existing !== undefined) {
    existing.remove()
    delete holder[KEY]
    return
  }
  const source = sourceFor(location.href)
  if (source === undefined) return
  holder[KEY] = new Widget(source)
}

toggle()
