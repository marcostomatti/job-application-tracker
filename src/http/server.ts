import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

import { createDependency, createService, type ServiceHandle } from '@open-tomato/service-express'
import { createLogger } from '@open-tomato/service-logger'
import { sql } from 'drizzle-orm'
import express from 'express'

import { requireApiAccess } from '../auth/access.ts'
import { GENERATED_KEY_LENGTH } from '../auth/api-key.ts'
import { parseAuthConfig, type AuthConfig } from '../auth/config.ts'
import { authRouter } from '../auth/routes.ts'
import { DEFAULT_BACKUP_DIR, startBackupSchedule, type BackupWiring } from '../backup/schedule.ts'
import { closeDb, getDb } from '../data/client.ts'
import { startExtensionFromEnv } from '../extension/startup.ts'
import type { ExtensionSocket } from '../extension/socket.ts'
import { startMcpListener, type McpListener } from '../mcp/http-listener.ts'
import { ALL_TOOLS } from '../mcp/tools/index.ts'
import { NotebookClient } from '../notebook/client.ts'
import { readNotebookConfig } from '../notebook/config.ts'
import { notebookStartup } from '../notebook/startup.ts'
import { mountRoutes } from './routes/index.ts'
import { postingTextRoutes } from './routes/posting-text.ts'

const MAX_PORT = 65_535

/**
 * The request budget per window. The chassis default is 100 a minute, and a board that loads
 * several routes at once, or is reloaded a few times in a row, would meet it and read a 429 as
 * a fault. 1,000 a minute is about 17 a second: far above one person's use, and still a bound.
 * The limit is not the defence against guessing the key, which is long and random.
 */
const RATE_LIMIT = { max: 1_000, windowMs: 60_000 } as const

/** Where `bun run build:web` writes the web app. */
const DEFAULT_WEB_DIST = resolve(import.meta.dir, '../web/dist')

/** The paths the web app draws itself, each answered with its `index.html`. */
const APP_PATHS = ['/', '/login', '/board', '/postings', '/texts', '/criteria', '/stats', '/tokens', '/settings']

export interface StartOptions {
  /** The port to listen on. Defaults to `PORT`, then 3000; under `NODE_ENV=test` with neither set, a free port. */
  readonly port?: number
  /** The directory holding the built web app. Defaults to `src/web/dist`; nothing is served when it does not exist. */
  readonly webDist?: string
  /**
   * Starts the backup schedule with these options. Left unset, the schedule runs in the default
   * `backups/` directory, except under `NODE_ENV=test`, where nothing is started so no test ever
   * spawns a dump. A test of the wiring passes its own, with a stand-in for `pg_dump`.
   */
  readonly backup?: BackupWiring
  /**
   * The port for the MCP server over HTTP. Defaults to `MCP_PORT`; with neither, no MCP
   * listener starts. 0 picks a free port, which a test reads back from the listener.
   */
  readonly mcpPort?: number
}

/** Thrown before anything is opened when neither an API key nor a login is configured. Its message carries no key. */
export class MissingApiKeyError extends Error {
  constructor() {
    super(
      'Neither API_KEY nor AUTH_MODE is set, so nothing could open /api and the service will not start. Run ' +
        '`bun run setApiKey --burn-after-reading` to write an API_KEY into .env, or set AUTH_MODE (see "Signing in" in the README).',
    )
    this.name = 'MissingApiKeyError'
  }
}

/**
 * The key clients may present, or `undefined` when only a login (and the tokens it mints) opens
 * `/api`. With neither, the service refuses to start, and never runs open, because
 * `createService` listens on every network interface and takes no host: with nothing checked,
 * every route (writes included) would be reachable from any machine on the network.
 */
function configuredApiKey(env: NodeJS.ProcessEnv, auth: AuthConfig): string | undefined {
  const key = env.API_KEY
  const hasKey = key !== undefined && key !== ''
  if (!hasKey && auth.mode === 'none') throw new MissingApiKeyError()
  return hasKey ? key : undefined
}

/** Refuses anything but a whole number from 1 to 65,535. `what` names the setting in the message. */
function assertPort(port: number, what: string): number {
  if (!Number.isInteger(port) || port < 1 || port > MAX_PORT) {
    throw new Error(`${what} must be a whole number from 1 to ${MAX_PORT}`)
  }
  return port
}

/**
 * The port from the caller, else `PORT`, else `undefined`; a port that is not a port number is
 * refused. With `undefined` the chassis picks: 3000, or a free port under `NODE_ENV=test`. The
 * chassis honours any port it is handed, even under test, so the default is left to it.
 * The MCP server's HTTP mode takes 8080 and 3001.
 */
function resolvePort(requested: number | undefined, env: NodeJS.ProcessEnv): number | undefined {
  if (requested !== undefined) return assertPort(requested, 'the port option')
  const raw = env.PORT
  if (raw === undefined || raw === '') return undefined
  return assertPort(Number(raw), 'PORT')
}

/** The MCP listener's port from the caller, else `MCP_PORT`, else `undefined` for no listener. */
export function resolveMcpPort(requested: number | undefined, env: NodeJS.ProcessEnv): number | undefined {
  if (requested !== undefined) {
    if (requested === 0) return 0
    return assertPort(requested, 'the mcpPort option')
  }
  const raw = env.MCP_PORT
  if (raw === undefined || raw === '') return undefined
  return assertPort(Number(raw), 'MCP_PORT')
}

/**
 * The notebook client the web panel reads posting texts with, or none when no notebook is
 * configured. It is not probed: a notebook that is down makes that one read fail, and the rest of
 * the web app is unaffected.
 */
function webNotebookClient(env: NodeJS.ProcessEnv): NotebookClient | undefined {
  const config = readNotebookConfig(env)
  return config.kind === 'on' ? new NotebookClient(config.config) : undefined
}

/**
 * Starts the MCP listener when a port is given, with every tool and, when a notebook is
 * configured and answers now, the notebook tools too. The notebook is probed once here, not
 * per session, so a client connecting never waits on it.
 */
async function startMcp(
  db: ReturnType<typeof getDb>,
  apiKey: string | undefined,
  port: number | undefined,
): Promise<McpListener | undefined> {
  if (port === undefined) return undefined
  const notebook = await notebookStartup(process.env)
  const tools = [...ALL_TOOLS, ...(notebook?.tools ?? [])]
  const listener = await startMcpListener({ db, apiKey, tools, port })
  const log = createLogger('mcp-http')
  log.info({ port: listener.port(), tools: tools.length }, 'MCP over HTTP is listening')
  if (notebook) log.info({ notebookTools: notebook.tools.length }, notebook.message)
  return listener
}

/**
 * Whether the key is shorter than one `setApiKey` makes. Short keys are allowed, because a
 * hand-edited `.env` is the user's to write and a floor is a policy choice, but a short key on
 * a service bound to every interface is worth a warning. Only the comparison is made here: the
 * key and its length are never returned or logged.
 */
function isShorterThanGenerated(key: string): boolean {
  return key.length < GENERATED_KEY_LENGTH
}

/**
 * The Postgres pool as a chassis dependency, so it is started before the server listens and
 * stopped after the server has drained. Starting it runs one query, so a database that is down
 * stops the service at startup and not at the first request. The chassis exits with only the
 * dependency's name in the log, so the failure is logged here, by code and never by message,
 * because a driver message can carry the connection's address.
 */
function postgresDependency(db: ReturnType<typeof getDb>): ReturnType<typeof createDependency> {
  return createDependency({
    name: 'postgres',
    client: db,
    onStart: async () => {
      try {
        await db.execute(sql`select 1`)
      } catch (error: unknown) {
        const code = (error as { code?: unknown }).code
        createLogger('server').error({ code: typeof code === 'string' ? code : 'unknown' }, 'database unreachable')
        await closeDb()
        throw new Error('the database is unreachable; check DATABASE_URL and that Postgres is running')
      }
    },
    onStop: closeDb,
  })
}

/**
 * The backup options to start the schedule with, or `undefined` for none. A caller's own win;
 * otherwise the defaults, except under `NODE_ENV=test`.
 */
export function backupOptionsFor(env: NodeJS.ProcessEnv, requested: BackupWiring | undefined): BackupWiring | undefined {
  if (requested !== undefined) return requested
  return env.NODE_ENV === 'test' ? undefined : {}
}

type BackupHandle = { stop(): Promise<void> }

/**
 * Starts the schedule and returns at once with the promise for its handle. It is not awaited
 * by the caller: the schedule's first check can run a full dump, and a cold start a fortnight
 * after the last backup must not hold the service back behind it. A schedule that cannot
 * start is logged by error name only, and the service runs without it.
 */
function startBackups(db: ReturnType<typeof getDb>, wiring: BackupWiring | undefined): Promise<BackupHandle | undefined> {
  if (wiring === undefined) return Promise.resolve(undefined)
  return startBackupSchedule({ ...wiring, db: wiring.db ?? db, outDir: wiring.outDir ?? DEFAULT_BACKUP_DIR }).catch((error: unknown) => {
    const log = wiring.logger ?? createLogger('backup')
    log.error({ reason: error instanceof Error ? error.name : 'unknown' }, 'the backup schedule did not start')
    return undefined
  })
}

/**
 * Starts the internal HTTP service: the chassis (health, body parser, rate limit, error
 * handler), the `/auth` routes, the credential check on `/api`, the 24 routes, and the web
 * bundle when one exists.
 *
 * Auth is only `requireApiAccess` (the API key, a minted token, or a session cookie). The
 * chassis's `auth` is left unset and `ctx.requireAuth` is never mounted,
 * because with no auth service configured the chassis's `requireAuth` allows every request.
 * `cors` is unset too: the app and the API share one origin and one port.
 */
export async function startService(opts: StartOptions = {}): Promise<ServiceHandle> {
  // Both are read before anything opens, so a wrong setting stops the start with its own message.
  const auth = parseAuthConfig(process.env)
  const apiKey = configuredApiKey(process.env, auth)
  const port = resolvePort(opts.port, process.env)
  const mcpPort = resolveMcpPort(opts.mcpPort, process.env)
  const webDist = opts.webDist ?? DEFAULT_WEB_DIST
  const db = getDb()

  const service = await createService({
    serviceId: 'job-application-tracker',
    port,
    // A taken port stops the start, as it did before the chassis learned to fall back to the next
    // free one: the board is bookmarked at one address, and a service on another looks down.
    strictPort: true,
    rateLimit: RATE_LIMIT,
    dependencies: [postgresDependency(db)],
    register: (app, { logger }) => {
      if (apiKey !== undefined && isShorterThanGenerated(apiKey)) {
        logger.warn(
          'API_KEY is shorter than the keys `bun run setApiKey` makes, and the service listens on every ' +
            'network interface; run `bun run setApiKey --burn-after-reading` to replace it with a strong one.',
        )
      }
      app.use('/auth', authRouter(db, auth))
      app.use('/api', requireApiAccess(db, apiKey))
      mountRoutes(app, db, postingTextRoutes(webNotebookClient(process.env)))
      if (existsSync(webDist)) {
        app.use(express.static(webDist))
        // The app routes in the browser, so a reload on /tokens or /stats gets the page and not a 404.
        // The bundle directory is the `root`, not part of the path: `send` refuses a path with a
        // dot-folder in it (a clone under `.claude/worktrees`, say) and would answer 404.
        app.get(APP_PATHS, (_req, res) => res.sendFile('index.html', { root: webDist }))
      } else {
        logger.info({ webDist: 'absent' }, 'no web bundle found; serving the API only')
      }
    },
  })
  let mcp: McpListener | undefined
  let extension: ExtensionSocket | undefined
  try {
    mcp = await startMcp(db, apiKey, mcpPort)
    // Off unless EXTENSION_WS_PORT is set; see src/extension/config.ts.
    extension = startExtensionFromEnv(db, apiKey, process.env, createLogger('extension'))
  } catch (error: unknown) {
    await mcp?.stop().catch(() => undefined)
    // A port that is taken stops the start, as a taken web port does, instead of running half.
    // The start's own error is the one rethrown, even when the cleanup fails too.
    await service.stop().catch(() => undefined)
    throw error
  }
  // Started once the server is listening, and not awaited (see `startBackups`).
  const backups = startBackups(db, backupOptionsFor(process.env, opts.backup))
  return {
    ...service,
    // The schedule and the MCP sessions stop first, while the pool they use is still open.
    // Each step runs even when an earlier one throws, so the web port and the pool always close.
    stop: async () => {
      try {
        await (await backups)?.stop()
      } finally {
        try {
          await extension?.stop().catch(() => undefined)
          await mcp?.stop()
        } finally {
          await service.stop()
        }
      }
    },
  }
}

if (import.meta.main) {
  startService().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    process.exit(1)
  })
}
