import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PLIST_LABEL, getAdapterStatus, installLocalAdapter, uninstallLocalAdapter } from '../src/install.js'

test('installLocalAdapter and uninstallLocalAdapter are cleanly reversible and preserve isolated reviews', async () => {
  const tmpRoot = mkdtempSync(join(tmpdir(), 'melete-install-'))
  const launchAgentsDir = join(tmpRoot, 'LaunchAgents')
  const dataDir = join(tmpRoot, 'data')
  const reviewsDir = join(dataDir, 'reviews')
  const logPath = join(tmpRoot, 'logs', 'bridge.log')

  mkdirSync(reviewsDir, { recursive: true })
  const savedReport = join(reviewsDir, '2026-11-30-keep.json')
  writeFileSync(savedReport, '{"meta":{"id":"2026-11-30-keep"}}')

  try {
    const installed = await installLocalAdapter({
      launchAgentsDir,
      dataDir,
      logPath,
      cdpPort: 58321,
      bridgePort: 53160,
      load: false,
    })

    assert.equal(installed.installed, true)
    assert.equal(installed.loaded, false)
    assert.ok(existsSync(installed.plistPath))
    assert.ok(existsSync(installed.stateFile))
    assert.ok(existsSync(join(installed.runtimeDir, 'bin', 'melete-agy-bridge.js')))
    assert.ok(existsSync(join(installed.runtimeDir, 'CHANGELOG.md')))
    assert.ok(existsSync(join(installed.runtimeDir, 'changelog', 'ko.md')))

    const plistXml = readFileSync(installed.plistPath, 'utf8')
    assert.ok(plistXml.includes(`<string>${PLIST_LABEL}</string>`))
    assert.ok(plistXml.includes('<string>58321</string>'))
    assert.ok(plistXml.includes('<string>53160</string>'))

    const statusDuring = await getAdapterStatus({ launchAgentsDir, dataDir })
    assert.equal(statusDuring.installed, true)
    assert.equal(statusDuring.running, false)

    const uninstalled = await uninstallLocalAdapter({ launchAgentsDir, dataDir, load: false })
    assert.equal(uninstalled.uninstalled, true)
    assert.equal(existsSync(installed.plistPath), false)
    assert.equal(existsSync(installed.stateFile), false)
    assert.equal(existsSync(installed.runtimeDir), false)
    assert.ok(existsSync(savedReport), 'uninstall must preserve isolated user review reports')

    const statusAfter = await getAdapterStatus({ launchAgentsDir, dataDir })
    assert.equal(statusAfter.installed, false)
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true })
  }
})

test('plugin.json preserves native Antigravity plugin detail entry and starter prompts', () => {
  const manifest = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'))
  assert.equal(manifest.name, 'melete')
  assert.equal(manifest.displayName, 'Melete')
  assert.ok(Array.isArray(manifest.suggestedPrompts))
  assert.equal(manifest.suggestedPrompts.length, 3)
})
