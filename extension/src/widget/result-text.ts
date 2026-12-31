import type { ExtractResult } from '../../../src/extension/protocol.ts'

/** The sentence the widget shows for a tracker result. */
export function resultSentence(result: ExtractResult): string {
  const head =
    result.outcome === 'added'
      ? `Added as posting ${result.postingId}.`
      : result.outcome === 'updated'
        ? `Already in the tracker as posting ${result.postingId}; updated.`
        : `Already known as posting ${result.postingId}; nothing new to record.`
  const notebook = {
    stored: 'The full text is stored in Open Notebook.',
    unchanged: 'The text in Open Notebook is unchanged.',
    skipped:
      `It matched by company and title only (key ${result.postingKey}), so the text was not stored; check it is the same job.`,
    off: 'Open Notebook is not set up, so the text was not stored.',
    failed: 'Open Notebook did not answer, so the text was not stored.',
  }[result.notebook]
  return `${head} ${notebook} It waits on the board, unscored.`
}

/** The apply state in words. */
export function applyStateWords(state: string): string {
  return (
    { closed: 'closed (no longer accepting applications)', external: 'on the company website', easy: 'Easy Apply on LinkedIn', unknown: 'not found' }[
      state
    ] ?? state
  )
}
