/**
 * The few Chrome extension APIs this extension calls, typed by hand. `@types/chrome` would cover
 * them all, but the PoC adds no dependency; widen this file as new APIs are used.
 */

declare namespace chrome {
  namespace runtime {
    interface MessageSender {
      readonly id?: string
      readonly tab?: tabs.Tab
    }
    const id: string
    const lastError: { readonly message?: string } | undefined
    const onInstalled: { addListener(callback: () => void): void }
    const onStartup: { addListener(callback: () => void): void }
    const onMessage: {
      addListener(
        callback: (message: unknown, sender: MessageSender, sendResponse: (response: unknown) => void) => boolean | undefined,
      ): void
    }
    function sendMessage(message: unknown): Promise<unknown>
    function openOptionsPage(): Promise<void>
  }

  namespace tabs {
    interface Tab {
      readonly id?: number
      readonly url?: string
    }
  }

  namespace action {
    const onClicked: { addListener(callback: (tab: tabs.Tab) => void): void }
    function disable(tabId?: number): Promise<void>
    function enable(tabId?: number): Promise<void>
  }

  namespace declarativeContent {
    /** A subset of Chrome's `events.UrlFilter`; it has no path-only regex field. */
    interface PageUrlFilter {
      readonly schemes?: readonly string[]
      readonly hostEquals?: string
      readonly originAndPathMatches?: string
      readonly urlMatches?: string
    }
    class PageStateMatcher {
      constructor(options: { pageUrl: PageUrlFilter })
    }
    class ShowAction {
      constructor()
    }
    interface Rule {
      readonly conditions: readonly PageStateMatcher[]
      readonly actions: readonly ShowAction[]
    }
    const onPageChanged: {
      removeRules(ruleIds: undefined, callback: () => void): void
      addRules(rules: readonly Rule[], callback?: () => void): void
    }
  }

  namespace scripting {
    function executeScript(injection: { target: { tabId: number }; files: readonly string[] }): Promise<unknown>
  }

  namespace storage {
    const local: {
      get(keys: readonly string[]): Promise<Record<string, unknown>>
      set(items: Record<string, unknown>): Promise<void>
    }
  }
}
