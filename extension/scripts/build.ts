import { cp, mkdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { writeIcons } from './icons.ts'

/**
 * Builds the unpacked extension into `extension/dist`: the three scripts bundled as classic
 * scripts (a content script injected by file cannot be a module), the manifest, the options
 * page and the icons. Run it with `bun run build:extension` from the repository root.
 */

const root = resolve(import.meta.dir, '..')
const dist = join(root, 'dist')

await rm(dist, { recursive: true, force: true })
await mkdir(join(dist, 'icons'), { recursive: true })

const result = await Bun.build({
  entrypoints: ['background.ts', 'content.ts', 'options.ts'].map((name) => join(root, 'src', name)),
  outdir: dist,
  target: 'browser',
  format: 'iife',
  minify: false,
  sourcemap: 'none',
})
if (!result.success) {
  for (const log of result.logs) process.stderr.write(`${String(log)}\n`)
  process.exit(1)
}

await cp(join(root, 'manifest.json'), join(dist, 'manifest.json'))
await cp(join(root, 'src', 'options.html'), join(dist, 'options.html'))
await cp(join(root, 'icons', 'briefcase.svg'), join(dist, 'icons', 'briefcase.svg'))
await writeIcons(join(dist, 'icons'))

process.stdout.write(`built ${result.outputs.length} scripts and the icons into ${dist}\n`)
