// Melete Antigravity 隔离本地存储：默认 ~/.melete/antigravity/，只读写当前数据目录，并阻止符号链接逃逸。
import { lstat, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { execFile } from 'node:child_process'
import { basename, dirname, join, resolve, sep, win32 } from 'node:path'
import { clearSessionCache } from './agy-digest-core.js'

export const DEFAULT_SETTINGS = Object.freeze({
  format: 2,
  language: 'auto', // auto = 跟随 Antigravity 界面语言
  style: 'auto', // auto = 按地区；greek | chinese | babylonian | indian | egyptian | roman | maya | inca
  occasionalSwitch: true,
  highlightsAndMaxims: true,
  enableFreeReview: true,
  enableAiLetter: true,
  enableMemorySpace: true,
  freeReviewMode: 'balanced',
  lastFreeForms: [],
  defaultDays: null, // null = 推荐年度，0 = 全部
  tempConversationPolicy: 'delete', // 云端复盘成功后：delete | archive | keep
  shareIncludeSelf: true,
  shareHideProjects: false,
  shareShowMoments: true,
  shareShowVerifiedSources: true,
  savedMethods: [],
})

const LANGS = new Set(['auto', 'zh', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'ru', 'pt'])
const STYLES = new Set(['auto', 'greek', 'chinese', 'babylonian', 'indian', 'egyptian', 'roman', 'maya', 'inca'])
const TEMP_CONVERSATION_POLICIES = new Set(['delete', 'archive', 'keep'])

/** 允许的数字、字母、点、下划线与连字符，禁止路径穿越。 */
export const SAFE_ID = /^[0-9A-Za-z][0-9A-Za-z._-]{2,79}$/
export const SAFE_FILENAME = /^(?!.*\.\.)[\p{L}\p{N}_.-]{1,140}$/u

export function resolveDataRoot(explicitDir) {
  if (typeof explicitDir === 'string' && explicitDir.trim()) {
    return resolve(explicitDir.trim())
  }
  if (typeof process.env.MELETE_DATA_DIR === 'string' && process.env.MELETE_DATA_DIR.trim()) {
    return resolve(process.env.MELETE_DATA_DIR.trim())
  }
  return join(homedir(), '.melete', 'antigravity')
}

function makeSymlinkError(detail = 'symlink-not-allowed') {
  return Object.assign(new Error(detail), { code: 'ESYMLINK', status: 403 })
}

function parseFrontmatter(markdown) {
  const text = String(markdown || '')
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)
  if (!match) return { attrs: {}, body: text }
  const attrs = {}
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line.trim())
    if (!kv) continue
    attrs[kv[1].toLowerCase()] = kv[2].trim().replace(/^['"]|['"]$/g, '')
  }
  return { attrs, body: text.slice(match[0].length) }
}

function extractMarkdownTitle(body, fallbackId) {
  const heading = /^\s*#\s+(.+?)\s*$/m.exec(body)
  return heading ? heading[1].trim() : fallbackId
}

function isSafeReportId(id) {
  const s = String(id ?? '')
  return SAFE_ID.test(s) && !s.includes('..') && !s.includes('/') && !s.includes('\\')
}

function resolveInside(dir, filename) {
  const base = resolve(dir)
  const target = resolve(base, filename)
  if (!target.startsWith(`${base}${sep}`)) {
    throw new Error('path escapes store directory')
  }
  return target
}

export function createStore(rootDir = resolveDataRoot(), options = {}) {
  const ROOT = resolve(rootDir)
  const REVIEWS = join(ROOT, 'reviews')
  const SHARES = join(ROOT, 'shares')
  const SETTINGS = join(ROOT, 'settings.json')
  const allowCustomDelete = Boolean(options.allowCustomDelete)

  async function assertSafeDirectory(dirPath, parentRealPath = null) {
    let st
    try {
      st = await lstat(dirPath)
    } catch (err) {
      if (err?.code === 'ENOENT') return null
      throw err
    }
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw makeSymlinkError()
    }
    const real = await realpath(dirPath)
    if (parentRealPath) {
      const expected = join(parentRealPath, basename(dirPath))
      if (real !== expected && !real.startsWith(`${parentRealPath}${sep}`)) {
        throw makeSymlinkError()
      }
    }
    return real
  }

  async function assertSafeReviewsDir() {
    const realRoot = await assertSafeDirectory(ROOT)
    if (!realRoot) return null
    const realReviews = await assertSafeDirectory(REVIEWS, realRoot)
    if (!realReviews) return null
    return { realRoot, realReviews }
  }

  async function assertSafeReportFile(filePath, realReviews) {
    let st
    try {
      st = await lstat(filePath)
    } catch (err) {
      if (err?.code === 'ENOENT') return null
      throw err
    }
    if (st.isSymbolicLink() || !st.isFile()) {
      throw makeSymlinkError()
    }
    const realFile = await realpath(filePath)
    if (!realFile.startsWith(`${realReviews}${sep}`)) {
      throw makeSymlinkError()
    }
    return { realFile, stat: st }
  }

  async function readSettings() {
    try {
      const realRoot = await assertSafeDirectory(ROOT)
      if (!realRoot) return { ...DEFAULT_SETTINGS }
      const st = await lstat(SETTINGS)
      if (st.isSymbolicLink() || !st.isFile()) return { ...DEFAULT_SETTINGS }
      const realSettings = await realpath(SETTINGS)
      if (!realSettings.startsWith(`${realRoot}${sep}`)) return { ...DEFAULT_SETTINGS }
      const raw = JSON.parse(await readFile(realSettings, 'utf8'))
      const settings = { ...DEFAULT_SETTINGS, ...raw, format: DEFAULT_SETTINGS.format }
      if (raw.format !== DEFAULT_SETTINGS.format && raw.defaultDays === 30) settings.defaultDays = null
      return settings
    } catch {
      return { ...DEFAULT_SETTINGS }
    }
  }

  async function saveSettings(patch) {
    const next = { ...(await readSettings()) }
    if (patch && typeof patch === 'object') {
      if (LANGS.has(patch.language)) next.language = patch.language
      if (patch.style !== undefined && !STYLES.has(patch.style)) throw new Error('bad-style')
      if (STYLES.has(patch.style)) next.style = patch.style
      if (typeof patch.highlightsAndMaxims === 'boolean') next.highlightsAndMaxims = patch.highlightsAndMaxims
      if (typeof patch.enableFreeReview === 'boolean') next.enableFreeReview = patch.enableFreeReview
      if (typeof patch.enableAiLetter === 'boolean') next.enableAiLetter = patch.enableAiLetter
      if (typeof patch.enableMemorySpace === 'boolean') next.enableMemorySpace = patch.enableMemorySpace
      if (patch.freeReviewMode === 'balanced' || patch.freeReviewMode === 'flagship') next.freeReviewMode = patch.freeReviewMode
      if (Array.isArray(patch.lastFreeForms)) {
        next.lastFreeForms = [...new Set(patch.lastFreeForms.filter(id => typeof id === 'string' && /^[a-z0-9_-]{1,32}$/i.test(id)))].slice(0, 4)
      }
      if (typeof patch.occasionalSwitch === 'boolean') next.occasionalSwitch = patch.occasionalSwitch
      if (typeof patch.checkUpdatesOnOpen === 'boolean') next.checkUpdatesOnOpen = patch.checkUpdatesOnOpen
      if (patch.defaultDays === null) next.defaultDays = null
      else if ([7, 30, 90, 365, 0].includes(patch.defaultDays)) next.defaultDays = patch.defaultDays
      if (patch.tempConversationPolicy !== undefined) {
        if (!TEMP_CONVERSATION_POLICIES.has(patch.tempConversationPolicy)) throw new Error('bad-temp-conversation-policy')
        next.tempConversationPolicy = patch.tempConversationPolicy
      }
      if (typeof patch.shareIncludeSelf === 'boolean') next.shareIncludeSelf = patch.shareIncludeSelf
      if (typeof patch.shareHideProjects === 'boolean') next.shareHideProjects = patch.shareHideProjects
      if (typeof patch.shareShowMoments === 'boolean') next.shareShowMoments = patch.shareShowMoments
      if (typeof patch.shareShowVerifiedSources === 'boolean') next.shareShowVerifiedSources = patch.shareShowVerifiedSources
      if (Array.isArray(patch.savedMethods)) {
        next.savedMethods = [...new Set(patch.savedMethods.filter(id => typeof id === 'string' && /^[a-z0-9-]{1,80}$/i.test(id)))].slice(0, 300)
      }
    }
    const existingRoot = await assertSafeDirectory(ROOT)
    if (!existingRoot) await mkdir(ROOT, { recursive: true })
    const realRoot = await assertSafeDirectory(ROOT)
    try {
      const st = await lstat(SETTINGS)
      if (st.isSymbolicLink()) throw makeSymlinkError()
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err
    }
    await writeFile(resolveInside(realRoot, 'settings.json'), JSON.stringify(next, null, 2))
    return next
  }

  async function readMarkdownMeta(realFilePath, st, id) {
    const raw = await readFile(realFilePath, 'utf8')
    const { attrs, body } = parseFrontmatter(raw)
    const createdAt = attrs.createdat || attrs.date || st.mtime.toISOString()
    return {
      body,
      meta: {
        id,
        format: 'markdown',
        createdAt,
        range: attrs.range || '',
        lens: attrs.lens || '',
      },
      title: attrs.title || extractMarkdownTitle(body, id),
    }
  }

  async function listReviews() {
    const dirs = await assertSafeReviewsDir()
    if (!dirs) return []
    const files = await readdir(dirs.realReviews)
    const entries = new Map()

    for (const f of files) {
      if (!f.endsWith('.json')) continue
      const id = f.slice(0, -5)
      if (!isSafeReportId(id)) continue
      try {
        const filePath = resolveInside(dirs.realReviews, f)
        const safe = await assertSafeReportFile(filePath, dirs.realReviews)
        if (!safe) continue
        const r = JSON.parse(await readFile(safe.realFile, 'utf8'))
        if (!r || typeof r !== 'object' || Array.isArray(r)) continue
        entries.set(id, {
          id,
          format: 'json',
          hasMarkdown: files.includes(`${id}.md`),
          createdAt: r.meta?.createdAt ?? safe.stat.mtime.toISOString(),
          range: r.meta?.range ?? '',
          rangeKind: r.meta?.rangeKind,
          title: r.title ?? '',
          domainCounts: {
            human: Array.isArray(r.mirrors) ? r.mirrors.length : 0,
            ai: Array.isArray(r.ai_side?.mirrors) ? r.ai_side.mirrors.length : 0,
            society: Array.isArray(r.society) ? r.society.length : 0,
          },
        })
      } catch {
        // 符号链接或损坏文件跳过，绝不泄露目录外内容
      }
    }

    for (const f of files) {
      if (!f.endsWith('.md')) continue
      const id = f.slice(0, -3)
      if (!isSafeReportId(id) || entries.has(id)) continue
      try {
        const filePath = resolveInside(dirs.realReviews, f)
        const safe = await assertSafeReportFile(filePath, dirs.realReviews)
        if (!safe) continue
        const md = await readMarkdownMeta(safe.realFile, safe.stat, id)
        entries.set(id, {
          id,
          format: 'markdown',
          hasMarkdown: true,
          createdAt: md.meta.createdAt,
          range: md.meta.range,
          title: md.title,
        })
      } catch {
        // 符号链接或损坏文件跳过
      }
    }

    return [...entries.values()].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  }

  async function readReview(id) {
    if (!isSafeReportId(id)) return null
    const cleanId = String(id)
    const dirs = await assertSafeReviewsDir()
    if (!dirs) return null

    const jsonPath = resolveInside(dirs.realReviews, `${cleanId}.json`)
    const safeJson = await assertSafeReportFile(jsonPath, dirs.realReviews)
    if (safeJson) {
      try {
        const parsed = JSON.parse(await readFile(safeJson.realFile, 'utf8'))
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return { ...parsed, meta: { ...parsed.meta, id: cleanId }, format: 'json' }
        }
      } catch {}
    }

    const mdPath = resolveInside(dirs.realReviews, `${cleanId}.md`)
    const safeMd = await assertSafeReportFile(mdPath, dirs.realReviews)
    if (safeMd) {
      try {
        const md = await readMarkdownMeta(safeMd.realFile, safeMd.stat, cleanId)
        return {
          format: 'markdown',
          meta: md.meta,
          title: md.title,
          markdown: md.body.trim(),
        }
      } catch {
        return null
      }
    }

    return null
  }

  async function saveReview(review, markdown) {
    const id = review?.meta?.id
    if (!isSafeReportId(id)) throw new Error('bad review id')
    if (!existsSync(ROOT)) await mkdir(ROOT, { recursive: true })
    const realRoot = await assertSafeDirectory(ROOT)
    if (!existsSync(REVIEWS)) await mkdir(REVIEWS, { recursive: true })
    const realReviews = await assertSafeDirectory(REVIEWS, realRoot)

    const jsonPath = resolveInside(realReviews, `${id}.json`)
    const mdPath = resolveInside(realReviews, `${id}.md`)
    for (const p of [jsonPath, mdPath]) {
      try {
        const st = await lstat(p)
        if (st.isSymbolicLink()) throw makeSymlinkError()
      } catch (err) {
        if (err?.code !== 'ENOENT') throw err
      }
    }
    await writeFile(jsonPath, JSON.stringify(review, null, 2), { mode: 0o600 })
    if (typeof markdown === 'string') {
      await writeFile(mdPath, markdown, { mode: 0o600 })
    }
  }

  async function updateReviewFields(id, assign) {
    if (!isSafeReportId(id)) return false
    const dirs = await assertSafeReviewsDir()
    if (!dirs) return false
    const jsonPath = resolveInside(dirs.realReviews, `${id}.json`)
    const safe = await assertSafeReportFile(jsonPath, dirs.realReviews)
    if (!safe) return false
    const review = JSON.parse(await readFile(safe.realFile, 'utf8'))
    if (!review || typeof review !== 'object' || Array.isArray(review)) return false
    if (assign(review) === false) return false
    await writeFile(jsonPath, JSON.stringify(review, null, 2), { mode: 0o600 })
    return true
  }

  async function updateReviewStatue(id, statueId) {
    if (!/^[a-z0-9-]{1,40}$/.test(String(statueId))) return false
    return updateReviewFields(id, review => { review.statueId = statueId })
  }

  async function updateReviewAiLetter(id, aiLetter) {
    if (!aiLetter || typeof aiLetter !== 'object' || Array.isArray(aiLetter)) return false
    return updateReviewFields(id, review => { review.aiLetter = aiLetter })
  }

  async function updateReviewMemory(id, memory) {
    if (!memory || typeof memory !== 'object' || Array.isArray(memory)) return false
    return updateReviewFields(id, review => { review.memory = memory })
  }

  async function updateReviewMemoryEdits(id, memoryEdits) {
    if (!memoryEdits || typeof memoryEdits !== 'object' || Array.isArray(memoryEdits)) return false
    return updateReviewFields(id, review => { review.memoryEdits = memoryEdits })
  }

  async function deleteReview(id) {
    if (!isSafeReportId(id)) return false
    const cleanId = String(id)
    const dirs = await assertSafeReviewsDir()
    if (!dirs) return false
    const jsonPath = resolveInside(dirs.realReviews, `${cleanId}.json`)
    const mdPath = resolveInside(dirs.realReviews, `${cleanId}.md`)
    const files = []
    for (const p of [jsonPath, mdPath]) {
      try {
        const st = await lstat(p)
        if (st.isSymbolicLink()) throw makeSymlinkError()
        files.push(p)
      } catch (err) {
        if (err?.code !== 'ENOENT') throw err
      }
    }
    for (const file of files) await rm(file, { force: true })
    return files.length > 0
  }

  async function writeDiagnostics(info) {
    if (!existsSync(ROOT)) await mkdir(ROOT, { recursive: true })
    const realRoot = await assertSafeDirectory(ROOT)
    await writeFile(resolveInside(realRoot, 'last-error.json'), JSON.stringify(info, null, 2))
  }

  async function deleteAll() {
    const target = resolve(ROOT)
    const defaultIsolatedSuffix = `${sep}.melete${sep}antigravity`
    if (resolve(homedir()) === target || resolve(homedir(), '.melete') === target) {
      throw new Error('refusing to delete unexpected path')
    }
    if (!allowCustomDelete && !target.endsWith(defaultIsolatedSuffix)) {
      throw new Error('refusing to delete unexpected path')
    }
    const realRoot = await assertSafeDirectory(target)
    if (target === resolveDataRoot()) clearSessionCache()
    if (!realRoot) return
    for (const name of ['reviews', 'shares', 'cache', 'settings.json', 'last-error.json']) {
      await rm(resolveInside(realRoot, name), { recursive: true, force: true })
    }
  }

  async function findShareFile(filename) {
    if (typeof filename !== 'string' || !SAFE_FILENAME.test(filename)) return null
    const realRoot = await assertSafeDirectory(ROOT)
    const realShares = realRoot && await assertSafeDirectory(SHARES, realRoot)
    if (!realShares) return null
    const safe = await assertSafeReportFile(resolveInside(realShares, filename), realShares)
    return safe?.realFile || null
  }

  async function ensureShareDirectory() {
    if (!existsSync(ROOT)) await mkdir(ROOT, { recursive: true })
    const realRoot = await assertSafeDirectory(ROOT)
    if (!existsSync(SHARES)) await mkdir(SHARES, { recursive: true })
    return assertSafeDirectory(SHARES, realRoot)
  }

  async function saveShareFile({ filename, data, isBase64 = false }) {
    if (typeof filename !== 'string' || !SAFE_FILENAME.test(filename)) throw new Error('bad filename')
    const realShares = await ensureShareDirectory()
    const fullPath = resolveInside(realShares, filename)
    try {
      const st = await lstat(fullPath)
      if (st.isSymbolicLink()) throw makeSymlinkError()
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err
    }
    if (isBase64) {
      const clean = data.replace(/^data:[^;]+;base64,/, '')
      await writeFile(fullPath, Buffer.from(clean, 'base64'))
    } else {
      await writeFile(fullPath, data, 'utf8')
    }
    return fullPath
  }

  return {
    ROOT,
    REVIEWS,
    SHARES,
    SETTINGS,
    readSettings,
    saveSettings,
    listReviews,
    readReview,
    saveReview,
    updateReviewStatue,
    updateReviewAiLetter,
    updateReviewMemory,
    updateReviewMemoryEdits,
    deleteReview,
    writeDiagnostics,
    deleteAll,
    saveShareFile,
    ensureShareDirectory,
    findShareFile,
  }
}

export function revealCommand(filePath, platform = process.platform, fileExists = existsSync(filePath)) {
  if (typeof filePath !== 'string' || !filePath) return null
  const isDir = fileExists && (() => { try { return statSync(filePath).isDirectory() } catch { return false } })()
  const dir = isDir ? filePath : dirname(filePath)
  if (platform === 'darwin') {
    if (fileExists && !isDir) return { cmd: 'open', args: ['-R', filePath] }
    if (isDir || existsSync(dir)) return { cmd: 'open', args: [dir] }
    return null
  }
  if (platform === 'win32') {
    if (fileExists && !isDir) return { cmd: 'explorer.exe', args: [`/select,${win32.normalize(filePath)}`] }
    if (isDir || existsSync(dir)) return { cmd: 'explorer.exe', args: [win32.normalize(dir)] }
    return null
  }
  if (isDir || existsSync(dir)) return { cmd: 'xdg-open', args: [dir] }
  return null
}

export function revealInFinder(filePath) {
  const spec = revealCommand(filePath)
  if (!spec) return false
  execFile(spec.cmd, spec.args, () => {})
  return true
}

const defaultStore = createStore(resolveDataRoot())

export const ROOT = defaultStore.ROOT
export const SHARES = defaultStore.SHARES
export const readSettings = (...args) => defaultStore.readSettings(...args)
export const saveSettings = (...args) => defaultStore.saveSettings(...args)
export const listReviews = (...args) => defaultStore.listReviews(...args)
export const readReview = (...args) => defaultStore.readReview(...args)
export const saveReview = (...args) => defaultStore.saveReview(...args)
export const deleteReview = (...args) => defaultStore.deleteReview(...args)
export const writeDiagnostics = (...args) => defaultStore.writeDiagnostics(...args)
export const deleteAll = (...args) => defaultStore.deleteAll(...args)
export const saveShareFile = (...args) => defaultStore.saveShareFile(...args)
