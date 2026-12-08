#!/usr/bin/env node
// Inspect a local Skill or verify a checkout obtained by the caller. No network or install writes.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const commitPattern = /^[a-f0-9]{40}$/i
const versionPattern = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/
const official = 'https://github.com/yancanny/melete-skill'

function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return null }
}

export function inspectLocalSkill(path) {
  const dir = resolve(path)
  const manifest = readJson(join(dir, 'manifest.json'))
  const exported = readJson(join(dir, 'references/lens/export/lens.json'))?.version
  const lensVersion = versionPattern.test(exported ?? '') ? exported : null
  const verifiedIdentity = Boolean(
    manifest?.name === 'melete'
    && versionPattern.test(manifest.skill_version ?? '')
    && commitPattern.test(manifest.commit ?? '')
    && lensVersion && manifest.lens_version === lensVersion
  )
  return {
    dir,
    lensVersion,
    skillVersion: verifiedIdentity ? manifest.skill_version : '未核实',
    verifiedIdentity,
    upstreamBase: verifiedIdentity && manifest.commit_scope === 'upstream_base' ? manifest.commit : null,
  }
}

export function verifyGitHubCheckout(path, repository = official, expectedCommit) {
  if (!path || !commitPattern.test(expectedCommit ?? '') || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(repository)) return null
  try {
    const dir = realpathSync(path)
    const git = (...args) => execFileSync('git', ['-C', dir, ...args], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    if (realpathSync(git('rev-parse', '--show-toplevel')) !== dir) return null
    if (git('remote', 'get-url', 'origin').replace(/\.git$/, '') !== repository) return null
    if (git('rev-parse', 'HEAD').toLowerCase() !== expectedCommit.toLowerCase()) return null
    if (git('status', '--porcelain', '--untracked-files=all', '--ignored=matching')) return null
    const files = new Set()
    for (const line of git('ls-tree', '-rz', 'HEAD').split('\0').filter(Boolean)) {
      const match = /^100(?:644|755) blob ([a-f0-9]{40})\t(.+)$/.exec(line)
      if (!match) return null
      const [, sha, relativePath] = match
      const file = join(dir, relativePath)
      if (!lstatSync(file).isFile() || realpathSync(file) !== file) return null
      const bytes = readFileSync(file)
      const digest = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
      if (digest !== sha) return null
      files.add(relativePath)
    }
    const required = ['SKILL.md', 'references/range.md', 'references/report-template.md',
      'references/lens/export/lens.json', 'references/lens/export/lens-for-chat.md']
    if (!required.every(path => files.has(path))) return null
    const identity = inspectLocalSkill(dir)
    if (!identity.lensVersion) return null
    return {
      source: 'github', repository, commit: expectedCommit.toLowerCase(), dir,
      lensVersion: identity.lensVersion,
      skillVersion: identity.verifiedIdentity ? identity.skillVersion : '未标注',
    }
  } catch { return null }
}

function main() {
  const args = process.argv.slice(2)
  const option = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined
  const local = inspectLocalSkill(option('--dir') || dirname(dirname(fileURLToPath(import.meta.url))))
  if (args.includes('--inspect')) {
    console.log(JSON.stringify(local, null, 2))
    return
  }
  const github = option('--source') === 'github'
  // The caller resolves the requested GitHub ref first, then passes the resulting commit.
  const remote = github && !args.includes('--offline')
    ? verifyGitHubCheckout(option('--candidate-dir'), option('--repository'), option('--commit'))
    : null
  const allowed = !github || Boolean(remote) || args.includes('--allow-fallback')
  console.log(JSON.stringify({
    readHistoryAllowed: allowed,
    activeRule: allowed ? remote || { source: 'local', ...local, upstreamChecked: false } : null,
    installedState: 'unchanged',
    ...(!remote ? { note: '未核对上游' } : {}),
  }, null, 2))
  if (!allowed) process.exitCode = 2
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
