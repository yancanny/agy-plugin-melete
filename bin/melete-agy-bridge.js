#!/usr/bin/env node
// Melete Antigravity 本地伴随桥接 CLI：start | stop | status | install | uninstall

import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createCdpInjector } from '../src/cdp-injector.js'
import { createBridgeServer } from '../src/host.js'
import { getAdapterStatus, installLocalAdapter, stopBridgeProcess, uninstallLocalAdapter } from '../src/install.js'
import { createNativeCloudModel } from '../src/native-review.js'
import { resolveDataRoot } from '../src/store.js'

function parseArgs(argv) {
  const args = argv.slice(2)
  const cmd = args.find(a => !a.startsWith('-')) || 'start'
  const opts = { cmd, load: true }

  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--help' || a === '-h') opts.cmd = 'help'
    else if (a === '--no-load') opts.load = false
    else if (a === '--cdp-port' && args[i + 1]) opts.cdpPort = Number(args[++i])
    else if (a.startsWith('--cdp-port=')) opts.cdpPort = Number(a.split('=')[1])
    else if (a === '--bridge-port' && args[i + 1]) opts.bridgePort = Number(args[++i])
    else if (a.startsWith('--bridge-port=')) opts.bridgePort = Number(a.split('=')[1])
    else if (a === '--data-dir' && args[i + 1]) opts.dataDir = args[++i]
    else if (a.startsWith('--data-dir=')) opts.dataDir = a.split('=')[1]
  }
  return opts
}

function printHelp() {
  console.log(`Usage: melete-agy-bridge <command> [options]

Commands:
  start       Start loopback HTTP bridge and attach-only CDP injector
  stop        Stop running bridge process
  status      Show install and runtime status
  install     Install user LaunchAgent for auto-start (reversible)
  uninstall   Unload and remove LaunchAgent (preserves ~/.melete/antigravity/reviews)

Options:
  --cdp-port <port>     Loopback CDP port to attach (default: 58321)
  --bridge-port <port>  Loopback HTTP bridge port (default: 53160)
  --data-dir <path>     Isolated data directory (default: ~/.melete/antigravity)
  --no-load             Write/remove plist without calling launchctl
`)
}

async function runStart(opts) {
  const dataDir = resolveDataRoot(opts.dataDir)
  const cdpPort = Number(opts.cdpPort ?? process.env.MELETE_CDP_PORT ?? 58321)
  const bridgePort = Number(opts.bridgePort ?? process.env.MELETE_BRIDGE_PORT ?? 53160)

  const nativeCloud = process.env.MELETE_ANTIGRAVITY_CLOUD === '1' ? createNativeCloudModel() : undefined
  const bridge = await createBridgeServer({ port: bridgePort, dataDir, nativeCloud })
  const injector = createCdpInjector({
    cdpPort,
    bridge,
    logger: msg => console.log(msg),
  })

  await mkdir(dataDir, { recursive: true, mode: 0o700 })
  const hookLocator = join(dataDir, 'cloud-hook-node')
  const hookInfo = join(dataDir, 'cloud-hook.json')
  if (nativeCloud) {
    await writeFile(hookInfo, JSON.stringify({ port: bridge.port, token: bridge.hookToken }), { mode: 0o600 })
    await writeFile(hookLocator, process.execPath + '\n', { mode: 0o600 })
  }
  const pidFile = join(dataDir, 'bridge.pid')
  await writeFile(pidFile, JSON.stringify({
    pid: process.pid,
    port: bridge.port,
    cdpPort,
    startedAt: new Date().toISOString(),
  }, null, 2), 'utf8')

  await injector.start()
  console.log(`[agy-plugin-melete] local bridge listening on ${bridge.url} (CDP attach port ${cdpPort})`)

  let closing = false
  const shutdown = async () => {
    if (closing) return
    closing = true
    try { await injector.stop() } catch {}
    try { await bridge.close() } catch {}
    try {
      if (nativeCloud) {
        await rm(hookLocator, { force: true })
        await rm(hookInfo, { force: true })
      }
      await rm(pidFile, { force: true })
    } catch {}
    process.exit(0)
  }

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

async function main() {
  const opts = parseArgs(process.argv)
  if (opts.cmd === 'help') {
    printHelp()
    return
  }
  if (opts.cmd === 'install') {
    const res = await installLocalAdapter(opts)
    console.log(JSON.stringify(res, null, 2))
    return
  }
  if (opts.cmd === 'uninstall') {
    const res = await uninstallLocalAdapter(opts)
    console.log(JSON.stringify(res, null, 2))
    return
  }
  if (opts.cmd === 'status') {
    const res = await getAdapterStatus(opts)
    console.log(JSON.stringify(res, null, 2))
    return
  }
  if (opts.cmd === 'stop') {
    const res = await stopBridgeProcess(opts)
    console.log(JSON.stringify(res, null, 2))
    return
  }
  if (opts.cmd === 'start') {
    await runStart(opts)
    return
  }
  console.error(`Unknown command: ${opts.cmd}`)
  printHelp()
  process.exitCode = 1
}

main().catch(err => {
  console.error('[agy-plugin-melete] error:', err.message)
  process.exit(1)
})
