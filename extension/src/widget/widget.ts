import type { ExtractResult } from '../../../src/extension/protocol.ts'
import { readLinkedInJob, toExtractedPosting, type LinkedInReading } from '../linkedin/extract.ts'
import { domPageView } from '../linkedin/page-view.ts'
import { WidgetResponseSchema, type WidgetRequest, type WidgetResponse } from '../messages.ts'
import type { Source, SourceAction } from '../sources.ts'
import { button, el } from './dom.ts'
import { applyStateWords, resultSentence } from './result-text.ts'
import { BRIEFCASE_SVG, WIDGET_CSS } from './styles.ts'

type View =
  | { readonly kind: 'collapsed' }
  | { readonly kind: 'menu' }
  | { readonly kind: 'preview'; readonly reading: LinkedInReading }
  | { readonly kind: 'sending' }
  | { readonly kind: 'done'; readonly result: ExtractResult }
  | { readonly kind: 'error'; readonly message: string }

export const HOST_ID = 'job-tracker-widget-host'

async function ask(request: WidgetRequest): Promise<WidgetResponse> {
  try {
    const parsed = WidgetResponseSchema.safeParse(await chrome.runtime.sendMessage(request))
    return parsed.success ? parsed.data : { ok: false, error: 'The extension sent an answer the widget cannot read.' }
  } catch {
    return { ok: false, error: 'The extension did not answer. Reload the page and try again.' }
  }
}

/**
 * The floating widget. It is drawn in a closed shadow root on its own host element, so the
 * page cannot style or read into it. It never submits, ticks or fills anything on the page:
 * the one action tonight reads the page and sends the reading to the tracker after the user
 * confirms the title and company.
 */
export class Widget {
  private readonly host: HTMLElement
  private readonly root: HTMLElement
  private readonly source: Source
  private view: View = { kind: 'collapsed' }

  constructor(source: Source) {
    this.source = source
    this.host = el('div', { attrs: { id: HOST_ID } })
    const shadow = this.host.attachShadow({ mode: 'closed' })
    shadow.append(el('style', { text: WIDGET_CSS }))
    this.root = el('div', { className: 'root' })
    shadow.append(this.root)
    document.documentElement.append(this.host)
    this.render()
  }

  remove(): void {
    this.host.remove()
  }

  private show(view: View): void {
    this.view = view
    this.render()
  }

  private render(): void {
    this.root.replaceChildren()
    if (this.view.kind !== 'collapsed') this.root.append(this.panel())
    const fab = el('button', { className: 'fab', attrs: { type: 'button', 'aria-label': 'Job tracker' } })
    // A fixed SVG string from this extension, not page content.
    fab.innerHTML = BRIEFCASE_SVG
    fab.setAttribute('aria-expanded', String(this.view.kind !== 'collapsed'))
    fab.addEventListener('click', () => this.show(this.view.kind === 'collapsed' ? { kind: 'menu' } : { kind: 'collapsed' }))
    this.root.append(fab)
  }

  private panel(): HTMLElement {
    const head = el('div', { className: 'head' }, [
      el('div', {}, [el('div', { className: 'title', text: 'Job tracker' }), el('div', { className: 'site', text: this.source.label })]),
      button('×', 'close', () => this.show({ kind: 'collapsed' })),
    ])
    head.lastElementChild?.setAttribute('aria-label', 'Close')
    return el('div', { className: 'panel', attrs: { role: 'dialog', 'aria-label': 'Job tracker' } }, [head, this.body()])
  }

  private body(): HTMLElement {
    switch (this.view.kind) {
      case 'collapsed':
      case 'menu':
        return el('div', { className: 'menu' }, this.source.actions.map((action) => this.menuItem(action)))
      case 'preview':
        return this.preview(this.view.reading)
      case 'sending':
        return el('div', { className: 'note', text: 'Sending to the tracker…' })
      case 'done':
        return el('div', {}, [
          el('div', { className: 'note ok', text: resultSentence(this.view.result) }),
          el('div', { className: 'row' }, [button('Back', 'secondary', () => this.show({ kind: 'menu' }))]),
        ])
      case 'error':
        return el('div', {}, [
          el('div', { className: 'note error', attrs: { role: 'alert' }, text: this.view.message }),
          el('div', { className: 'row' }, [
            button('Back', 'secondary', () => this.show({ kind: 'menu' })),
            button('Open options', 'secondary', () => void ask({ type: 'open-options' })),
          ]),
        ])
    }
  }

  private menuItem(action: SourceAction): HTMLElement {
    const ready = action.status === 'ready'
    const item = button(action.label, 'item', () => this.run(action), !ready)
    if (!ready) item.append(el('span', { className: 'soon', text: 'coming soon' }))
    return item
  }

  private run(action: SourceAction): void {
    if (action.id !== 'extract-posting') return
    this.show({ kind: 'preview', reading: readLinkedInJob(domPageView(document)) })
  }

  private preview(reading: LinkedInReading): HTMLElement {
    const titleInput = el('input', { attrs: { value: reading.title, 'aria-label': 'Title' } })
    const companyInput = el('input', { attrs: { value: reading.company, 'aria-label': 'Company' } })
    const facts = el('ul', { className: 'facts' }, [
      el('li', { text: `Apply: ${applyStateWords(reading.applyState)}` }),
      reading.externalUrl === undefined ? undefined : el('li', { text: `Destination: ${reading.externalUrl}` }),
      el('li', { text: `Description: ${reading.description.length.toLocaleString()} characters` }),
    ])
    const missing = reading.missing.filter((field) => field !== 'title' && field !== 'company')
    const warning =
      missing.length > 0
        ? el('div', { className: 'note warn', text: `Not found on the page: ${missing.join(', ')}. If the page is still loading, wait and try again.` })
        : reading.applyState === 'closed'
          ? el('div', { className: 'note warn', text: 'This posting is closed. It can still be saved; no stage is set.' })
          : undefined
    const save = button('Save to tracker', 'primary', () => void this.send(reading, titleInput.value, companyInput.value), reading.jobId === undefined)
    return el('div', {}, [
      el('label', { text: 'Title' }),
      titleInput,
      el('label', { text: 'Company' }),
      companyInput,
      facts,
      warning,
      el('div', { className: 'row' }, [save, button('Cancel', 'secondary', () => this.show({ kind: 'menu' }))]),
    ])
  }

  private async send(reading: LinkedInReading, title: string, company: string): Promise<void> {
    if (title.trim() === '' || company.trim() === '') return this.show({ kind: 'error', message: 'Fill in the title and the company first.' })
    const posting = toExtractedPosting(reading, { title, company })
    if (posting === undefined) return this.show({ kind: 'error', message: 'This page has no LinkedIn job id in its address.' })
    this.show({ kind: 'sending' })
    const response = await ask({ type: 'extract-posting', posting })
    if (!response.ok) return this.show({ kind: 'error', message: response.error })
    if (response.result === undefined) return this.show({ kind: 'error', message: 'The tracker sent no result.' })
    this.show({ kind: 'done', result: response.result })
  }
}
