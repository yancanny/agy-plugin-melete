#!/usr/bin/env node
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { adaptDshClient, GALLERY_ASSETS } from '../src/shared-ui.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const source = process.argv[2] || join(homedir(), '.dsh/profiles/desktop/node_modules/dsh-plugin-melete')
const client = await readFile(join(source, 'dist/client.js'), 'utf8')
adaptDshClient(client)
await build({
  stdin: {
    contents: "export { default as React } from 'react'; export { createRoot } from 'react-dom/client';",
    resolveDir: root,
  },
  outfile: join(root, 'dist/react-runtime.js'),
  bundle: true, minify: true, platform: 'browser', format: 'iife',
  globalName: 'MeleteReactRuntime', legalComments: 'eof',
  define: { 'process.env.NODE_ENV': '"production"' },
})
await writeFile(join(root, 'dist/client.js'), client)
for (const name of ['review-stages.js', 'review-export.js']) {
  await copyFile(join(source, 'src', name), join(root, 'src', name))
}
await copyFile(join(source, 'lens/lens-for-chat.md'), join(root, 'lens/lens-for-chat.md'))
for (const name of GALLERY_ASSETS) await copyFile(join(source, 'assets', name), join(root, 'assets', name))
for (const name of ['react', 'react-dom', 'scheduler']) {
  await copyFile(join(root, 'node_modules', name, 'LICENSE'), join(root, 'dist', name + '.LICENSE'))
}
