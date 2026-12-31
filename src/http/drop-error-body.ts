import type { ErrorRequestHandler } from 'express'

/**
 * Takes the request's text off an error before the chassis logs it. The JSON parser puts the
 * whole unparsed body on the error it raises, and the chassis logs every field of an error, so a
 * sign-in with a stray comma would write the typed password to the log. The same error object is
 * passed on, because the chassis answers from its `status`, `type` and `expose`.
 */
export const dropErrorBody: ErrorRequestHandler = (error: unknown, _req, _res, next) => {
  if (typeof error === 'object' && error !== null && 'body' in error) delete error.body
  next(error)
}
