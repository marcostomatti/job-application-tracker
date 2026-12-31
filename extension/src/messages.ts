import { z } from 'zod'

import { ExtractedPostingSchema, ExtractResultSchema } from '../../src/extension/protocol.ts'

/** What the widget asks the background worker for. */
export const WidgetRequestSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('extract-posting'), posting: ExtractedPostingSchema }),
  z.strictObject({ type: z.literal('open-options') }),
])
export type WidgetRequest = z.infer<typeof WidgetRequestSchema>

/** What the background worker answers. `error` is a sentence the widget shows as it is. */
export const WidgetResponseSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), result: ExtractResultSchema.optional() }),
  z.strictObject({ ok: z.literal(false), error: z.string() }),
])
export type WidgetResponse = z.infer<typeof WidgetResponseSchema>
