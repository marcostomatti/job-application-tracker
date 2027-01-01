import { bearerCredentialOf } from '../auth/access.ts'
import type { Db } from '../data/repositories/db.ts'
import type { Log } from '../logging.ts'
import { NotebookClient } from '../notebook/client.ts'
import { readNotebookConfig } from '../notebook/config.ts'
import { readExtensionConfig } from './config.ts'
import { extractDepsFor } from './dependencies.ts'
import { extractPosting } from './extract-posting.ts'
import { startExtensionSocket, type ExtensionSocket } from './socket.ts'

/**
 * Starts the extension socket when `EXTENSION_WS_PORT` is set, else returns `undefined`. The
 * token check is `bearerCredentialOf`, the one `/api` and the MCP listener use, so the API_KEY
 * and every minted, unrevoked API token open it, and nothing else does.
 */
export function startExtensionFromEnv(
  db: Db,
  apiKey: string | undefined,
  env: Record<string, string | undefined>,
  log: Pick<Log, 'info' | 'warn' | 'error'>,
): ExtensionSocket | undefined {
  const config = readExtensionConfig(env)
  if (config === undefined) return undefined
  const notebookConfig = readNotebookConfig(env)
  const notebook = notebookConfig.kind === 'on' ? new NotebookClient(notebookConfig.config) : undefined
  const deps = extractDepsFor(db, config, notebook, log)
  const socket = startExtensionSocket({
    port: config.port,
    hostname: config.hostname,
    allowedOrigins: config.allowedOrigins,
    authenticate: async (token) => (await bearerCredentialOf(`Bearer ${token}`, db, apiKey)) !== undefined,
    extract: (posting) => extractPosting(deps, posting),
    log,
  })
  log.info(
    {
      port: socket.port(),
      host: config.hostname,
      origins: config.allowedOrigins === undefined ? 'any extension' : config.allowedOrigins.length,
      notebookTexts: deps.texts !== undefined,
      routeSet: config.linkedInRouteId !== undefined,
    },
    'the extension socket is listening',
  )
  return socket
}
