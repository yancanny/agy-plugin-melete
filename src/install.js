// 可逆的本地伴随桥接安装/卸载工具（仅操作用户 LaunchAgent 与 ~/.melete/antigravity 状态文件）。
// 绝不修改 Antigravity.app、Antigravity-Hans 或用户复盘报告（reviews/）。

import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { resolveDataRoot } from './store.js'

const execFileAsync = promisify(execFile)

export const PLIST_LABEL = 'io.melete.antigravity.bridge'

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_SCRIPT = join(PKG_ROOT, 'bin', 'melete-agy-bridge.js')

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

export function renderLaunchAgentPlist({
  nodePath = process.execPath,
  scriptPath = DEFAULT_SCRIPT,
  workingDirectory = PKG_ROOT,
  cdpPort = 58321,
  bridgePort = 53160,
  dataDir = resolveDataRoot(),
  logPath = join(homedir(), 'Library', 'Logs', 'melete-antigravity-bridge.log'),
  cloudEnabled = process.env.MELETE_ANTIGRAVITY_CLOUD === '1',
} = {}) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${escapeXml(PLIST_LABEL)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${escapeXml(nodePath)}</string>
    <string>${escapeXml(scriptPath)}</string>
    <string>start</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${escapeXml(workingDirectory)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>MELETE_CDP_PORT</key>
    <string>${escapeXml(String(cdpPort))}</string>
    <key>MELETE_BRIDGE_PORT</key>
    <string>${escapeXml(String(bridgePort))}</string>
    <key>MELETE_DATA_DIR</key>
    <string>${escapeXml(String(dataDir))}</string>
${cloudEnabled ? '    <key>MELETE_ANTIGRAVITY_CLOUD</key>\n    <string>1</string>' : ''}
${['MELETE_LITERT_MODEL', 'MELETE_LITERT_PYTHON']
    .filter(key => process.env[key])
    .map(key => `    <key>${key}</key>
    <string>${escapeXml(process.env[key])}</string>`)
    .join('\n')}
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>StandardOutPath</key>
  <string>${escapeXml(logPath)}</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(logPath)}</string>
</dict>
</plist>
`
}

function resolvePaths(options = {}) {
  const dataDir = resolveDataRoot(options.dataDir)
  const launchAgentsDir = resolve(options.launchAgentsDir || join(homedir(), 'Library', 'LaunchAgents'))
  const plistPath = join(launchAgentsDir, `${PLIST_LABEL}.plist`)
  const stateFile = join(dataDir, 'adapter-install.json')
  const pidFile = join(dataDir, 'bridge.pid')
  return { dataDir, launchAgentsDir, plistPath, stateFile, pidFile }
}

async function isBridgeProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return false
  try {
    process.kill(pid, 0)
  } catch {
    return false
  }
  try {
    const { stdout } = await execFileAsync('ps', ['-p', String(pid), '-o', 'command='])
    return stdout.includes('melete-agy-bridge')
  } catch {
    return false
  }
}

export async function readBridgePid(pidFile) {
  if (!existsSync(pidFile)) return null
  try {
    const raw = await readFile(pidFile, 'utf8')
    const parsed = JSON.parse(raw)
    return Number.isInteger(parsed?.pid) ? parsed : null
  } catch {
    return null
  }
}

export async function stopBridgeProcess(options = {}) {
  const { pidFile } = resolvePaths(options)
  const info = await readBridgePid(pidFile)
  let stopped = false
  if (info && await isBridgeProcessAlive(info.pid)) {
    try {
      process.kill(info.pid, 'SIGTERM')
      stopped = true
    } catch {}
  }
  await rm(pidFile, { force: true })
  return { stopped, pid: info?.pid ?? null }
}

async function readInstallState(stateFile) {
  try {
    return JSON.parse(await readFile(stateFile, 'utf8'))
  } catch {
    return null
  }
}

async function removeRuntime(dataDir, runtimeDir) {
  if (typeof runtimeDir !== 'string' || dirname(runtimeDir) !== dataDir) return
  if (!/^bridge-runtime-[A-Za-z0-9]{6}$/.test(basename(runtimeDir))) return
  await rm(runtimeDir, { recursive: true, force: true })
}

export async function installLocalAdapter(options = {}) {
  const { dataDir, launchAgentsDir, plistPath, stateFile } = resolvePaths(options)
  const cdpPort = Number(options.cdpPort ?? process.env.MELETE_CDP_PORT ?? 58321)
  const bridgePort = Number(options.bridgePort ?? process.env.MELETE_BRIDGE_PORT ?? 53160)
  const nodePath = options.nodePath || process.execPath
  const logPath = options.logPath || join(homedir(), 'Library', 'Logs', 'melete-antigravity-bridge.log')
  const previous = await readInstallState(stateFile)
  const cloudEnabled = process.env.MELETE_ANTIGRAVITY_CLOUD === undefined
    ? previous?.cloudEnabled === true
    : process.env.MELETE_ANTIGRAVITY_CLOUD === '1'

  await mkdir(launchAgentsDir, { recursive: true })
  await mkdir(dataDir, { recursive: true, mode: 0o700 })
  await mkdir(dirname(logPath), { recursive: true })

  const runtimeDir = await mkdtemp(join(dataDir, 'bridge-runtime-'))
  try {
    for (const entry of ['bin', 'src', 'lens', 'dist', 'assets', 'package.json', 'CHANGELOG.md', 'changelog']) {
      await cp(join(PKG_ROOT, entry), join(runtimeDir, entry), { recursive: true })
    }
  } catch (error) {
    await removeRuntime(dataDir, runtimeDir)
    throw error
  }
  const scriptPath = options.scriptPath || join(runtimeDir, 'bin', 'melete-agy-bridge.js')
  const workingDirectory = options.workingDirectory || runtimeDir

  const plistContent = renderLaunchAgentPlist({
    nodePath,
    scriptPath,
    workingDirectory,
    cdpPort,
    bridgePort,
    dataDir,
    logPath,
    cloudEnabled,
  })

  await writeFile(plistPath, plistContent, 'utf8')

  const installState = {
    label: PLIST_LABEL,
    installedAt: new Date().toISOString(),
    plistPath,
    cdpPort,
    bridgePort,
    dataDir,
    runtimeDir,
    scriptPath,
    cloudEnabled,
  }
  await writeFile(stateFile, JSON.stringify(installState, null, 2), 'utf8')

  let loaded = false
  if (options.load !== false && process.platform === 'darwin' && typeof process.getuid === 'function') {
    const domain = `gui/${process.getuid()}`
    let replacing = false
    try {
      await execFileAsync('launchctl', ['bootout', `${domain}/${PLIST_LABEL}`])
      replacing = true
    } catch {
      // 未加载时忽略
    }
    try {
      await execFileAsync('launchctl', ['bootstrap', domain, plistPath])
    } catch (error) {
      if (!replacing) throw error
      await delay(500)
      await execFileAsync('launchctl', ['bootstrap', domain, plistPath])
    }
    loaded = true
  }

  await removeRuntime(dataDir, previous?.runtimeDir)
  return {
    installed: true,
    loaded,
    plistPath,
    stateFile,
    dataDir,
    runtimeDir,
    cdpPort,
    bridgePort,
  }
}

export async function uninstallLocalAdapter(options = {}) {
  const { dataDir, plistPath, stateFile, pidFile } = resolvePaths(options)
  const previous = await readInstallState(stateFile)

  let unloaded = false
  if (options.load !== false && process.platform === 'darwin' && typeof process.getuid === 'function') {
    const domain = `gui/${process.getuid()}`
    try {
      await execFileAsync('launchctl', ['bootout', `${domain}/${PLIST_LABEL}`])
      unloaded = true
    } catch {
      // 未加载时忽略
    }
  }

  const stopRes = await stopBridgeProcess({ dataDir })
  await rm(plistPath, { force: true })
  await rm(stateFile, { force: true })
  await rm(pidFile, { force: true })
  await removeRuntime(dataDir, previous?.runtimeDir)

  return {
    uninstalled: true,
    unloaded,
    stoppedPid: stopRes.stopped ? stopRes.pid : null,
    plistPath,
    stateFile,
    dataDir,
  }
}

export async function getAdapterStatus(options = {}) {
  const { dataDir, plistPath, stateFile, pidFile } = resolvePaths(options)
  const installed = existsSync(plistPath)
  const saved = await readInstallState(stateFile)
  const pidInfo = await readBridgePid(pidFile)
  const running = pidInfo ? await isBridgeProcessAlive(pidInfo.pid) : false
  return {
    label: PLIST_LABEL,
    installed,
    plistPath,
    stateFile,
    dataDir,
    pid: running ? pidInfo.pid : null,
    running,
    cloudEnabled: saved?.cloudEnabled === true,
    cdpPort: pidInfo?.cdpPort ?? saved?.cdpPort ?? Number(options.cdpPort ?? process.env.MELETE_CDP_PORT ?? 58321),
    bridgePort: pidInfo?.port ?? saved?.bridgePort ?? Number(options.bridgePort ?? process.env.MELETE_BRIDGE_PORT ?? 53160),
  }
}
