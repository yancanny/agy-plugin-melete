function isPrivateObservation(card) {
  const markers = [card?.dimension, card?.domain, card?.code]
  return markers.some(value => typeof value === 'string' &&
    /^(?:I(?:[1-6](?:\.\d+)?)?(?:$|[^A-Z0-9])|inner(?:$|[^a-z])|self(?:[-_ ]?(?:observation|reflection))?(?:$|[^a-z]))/i.test(value.trim())) ||
    [...markers, card?.title].some(value => typeof value === 'string' && /本心|自我观察|写给你自己的信/.test(value))
}

function isPublicObservation(card) {
  if (isPrivateObservation(card)) return false
  const dimension = String(card.dimension || '').trim()
  const code = String(card.code || '').trim()
  const declaredDomain = String(card.domain || '').trim().toUpperCase()
  const prefix = /^[HAS][1-5](?:\.\d+)?(?:$|[^A-Za-z0-9])/i
  return prefix.test(dimension) || prefix.test(code) || /^[HAS]$/.test(declaredDomain)
}

function escapeHtml(s) {
  if (typeof s !== 'string') return ''
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const array = value => Array.isArray(value) ? value.filter(item => item && typeof item === 'object') : []

const IGNORED_PROJECTS = new Set(['', '?', '未知项目', '未命名项目', 'unknown'])

function collectProjects(review, cards) {
  const projs = new Set()
  if (!review) return projs
  if (review.meta?.project) projs.add(String(review.meta.project).trim())
  if (Array.isArray(review.meta?.projects)) {
    review.meta.projects.forEach(p => p && projs.add(String(p).trim()))
  }
  if (Array.isArray(review.meta?.shareStats?.projects)) {
    review.meta.shareStats.projects.forEach(p => p && projs.add(String(p).trim()))
  }
  for (const m of cards) {
    for (const e of array(m.evidence)) {
      if (typeof e?.where === 'string') {
        const parts = e.where.split(/\s*·\s*/)
        if (parts.length >= 3) {
          const p = parts[1].trim()
          if (p && !IGNORED_PROJECTS.has(p)) projs.add(p)
        } else if (parts.length === 2) {
          const p = parts[0].trim()
          if (p && !/^\d{4}-\d{2}-\d{2}$/.test(p) && !IGNORED_PROJECTS.has(p)) projs.add(p)
        }
      }
    }
  }
  if (typeof review.who === 'string') {
    const m = /DSH[「(（]([^」)）]+)[」)）]/.exec(review.who)
    if (m && m[1]) projs.add(m[1].trim())
  }
  if (typeof review.scope === 'string') {
    const m = /范围[：:]\s*([^\s，,。]+?)(?:工作区|的|\s)/.exec(review.scope)
    if (m && m[1] && m[1].length >= 2 && m[1].length <= 25) projs.add(m[1].trim())
  }
  return new Set([...projs].filter(p => p.length >= 2 && !IGNORED_PROJECTS.has(p)))
}

function replaceProjectsSmoothly(text, projects = [], lang = 'zh') {
  if (typeof text !== 'string' || !text) return ''
  const isCjkPlaceholder = /^(?:zh|ja)/i.test(String(lang || 'zh'))
  const placeholder = isCjkPlaceholder ? '某项目' : 'a project'

  const uniqueProjects = [...new Set(
    [...(projects || [])].map(p => String(p || '').trim()).filter(p => p.length >= 2 && !IGNORED_PROJECTS.has(p) && p !== placeholder),
  )].sort((a, b) => b.length - a.length)

  const withKnownNames = uniqueProjects.length ? replaceKnownNames(text, uniqueProjects, placeholder) : text
  return withKnownNames.replace(/([在和与及对把从到给])(?:(?![在和与及对把从到给的了里中])\p{Script=Han}){2,10}(?:项目|工程|计划|工作区|研究中心)(?=[中里内])/gu, (_, prefix) =>
    prefix + placeholder)
}

function replaceKnownNames(text, uniqueProjects, placeholder) {
  const names = uniqueProjects.map(name => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const left = /^[A-Za-z0-9_]/.test(name) ? '(?<![A-Za-z0-9_])' : ''
    const right = /[A-Za-z0-9_]$/.test(name) ? '(?![A-Za-z0-9_])' : ''
    return left + escaped + right
  }).join('|')
  const quoted = ['「」', '“”', '""'].map(([left, right]) => left + '(?:' + names + ')' + right)
  return text.replace(new RegExp([...quoted, names].join('|'), 'gi'), placeholder)
}

function sanitizeExportText(s, projects = null, { hideProjects = false, lang = 'zh' } = {}) {
  if (typeof s !== 'string') return ''
  let out = s
    .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._+/=-]+/gi, '')
    .replace(/\b(?:sk|pk|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{10,}\b/g, '')
    .replace(/\b(?:api[_-]?key|access[_-]?token|password|secret)\s*["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '')
    .replace(/\[(?:邮箱|电话|密钥|长串|项目|出处|密码|私密|token|key|secret)[^\]]*\]/gi, '')
    .replace(/[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+/g, '')
    .replace(/(?:\+?\d{1,4}[-.\s]?)?(?:\(?\d{2,4}\)?[-.\s]?)?\d{3,4}[-.\s]?\d{3,5}\b/g, '')
    .replace(/\b[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\b/g, '')
    .replace(/\b[0-9a-fA-F]{6,}\b/g, '')
    .replace(/#\d+\b/g, '')
    .replace(/(?:[A-Za-z]:)?[\/\\~](?:[^\s\/\\:*?"<>|\r\n]+[\/\\])+[^\s\/\\:*?"<>|\r\n]*/g, '')

  if (hideProjects) {
    out = replaceProjectsSmoothly(out, projects, lang)
  }

  return out.replace(/\s+/g, ' ').trim()
}

function exportSourceNames(review) {
  const stats = review.meta?.shareStats?.models || review.meta?.stats?.models || []
  const events = (review.ai_side?.mirrors || []).flatMap(card => card.evidence || [])
  return [...new Set(['DSH', 'Codex', 'Antigravity', 'DeepSeek', 'Claude', 'Gemini', 'WorkBuddy',
    ...stats, review.meta?.by, review.meta?.model,
    ...events.flatMap(e => [e.identity?.model, e.identity?.agent, ...(e.identity?.timeline || []).map(item => item.model)]),
  ].flatMap(value => typeof value === 'string' ? [value, ...value.split('/')] : []).filter(value => value.length >= 2))]
    .sort((a, b) => b.length - a.length)
}

function withoutSourceNames(value, names) {
  if (typeof value !== 'string') return ''
  return names.reduce((text, name) => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const left = /^\w/.test(name) ? '(?<![A-Za-z0-9_])' : ''
    const right = /\w$/.test(name) ? '(?![A-Za-z0-9_])' : ''
    return text.replace(new RegExp(left + escaped + right, 'gi'), 'AI')
  }, value.replace(/(?<![A-Za-z0-9])(?:gpt|o[134]|gemini|claude|deepseek|codex|grok|qwen|llama|mistral)[._-][a-z0-9]+(?:[._-][a-z0-9]+)*/gi, 'AI'))
}

function verifiedSourceLabels(card) {
  return [...new Set((card.evidence || []).flatMap(e => {
    const info = e.identity
    if (!info || !['event', 'request'].includes(info.basis) || (!info.model && !info.agent) || e.who === 'user') return []
    return [[info.host || ({ dsh: 'DSH', codex: 'Codex' })[e.source], info.agent, info.model].filter(Boolean).join(' · ')]
  }))]
}

function sourceExportNote(zh, named) {
  return named
    ? (zh ? 'AI 生成的个人复盘。名称仅标明对应记录的来源，观察限于所选会话。Melete 独立整理，所提及的厂商未审核或背书。' : 'AI-generated personal review. Names identify the cited sources. Observations are limited to the selected sessions. Prepared independently by Melete, without review or endorsement by the providers named.')
    : (zh ? 'AI 生成的个人复盘，基于分享者选定的会话。' : 'AI-generated personal review of selected sessions.')
}

export function exportReviewHtml(review, { hideProjects = false, showVerifiedSources = false } = {}) {
  const meta = review.meta || {}
  const candidates = [
    ...array(review.mirrors), ...array(review.ai_side?.mirrors), ...array(review.society),
    ...array([review.tooling?.human, review.tooling?.ai, review.tooling?.society]),
  ]
  const allMirrors = candidates.filter(isPublicObservation)
  const privateCards = [
    ...array(review.self), ...array(review.inner),
    ...candidates.filter(isPrivateObservation),
  ]
  const projs = collectProjects(review, [...allMirrors, ...privateCards])
  const excerpts = new Set([...allMirrors, ...privateCards].flatMap(card => array(card.evidence).map(item => item.quote))
    .filter(quote => typeof quote === 'string' && quote.trim().length >= 8))
  const lang = typeof meta.lang === 'string' && /^[a-z]{2}(?:-[A-Za-z]{2,8})?$/.test(meta.lang) ? meta.lang : 'zh'
  const sourceNames = exportSourceNames(review)
  const clean = value => {
    if (typeof value !== 'string') return ''
    for (const quote of excerpts) value = value.replaceAll(quote, '')
    return escapeHtml(sanitizeExportText(withoutSourceNames(value, sourceNames), projs, { hideProjects, lang }))
  }
  const isZh = lang.startsWith('zh')
  const title = isZh ? 'Melete 复盘' : 'Melete Review'
  const range = /^\d{4}-\d{2}-\d{2} ~ \d{4}-\d{2}-\d{2}$/.test(meta.range) ? escapeHtml(meta.range) : clean(meta.range)
  const canUseSummary = meta.generation?.stages === 2 || !(privateCards.length ||
    [review.self, review.inner, review.self_letter].some(group => group && !Array.isArray(group)))

  const mirrorCards = allMirrors.map(m => {
    const dim = clean(m.dimension || '')
    const t = clean(m.title || '')
    const b = clean(m.body || m.seen)
    const q = clean(m.ask || m.question || '')
    const names = showVerifiedSources && /^A[1-5]/.test(m.dimension || '') ? verifiedSourceLabels(m) : []
    return `
    <article class="card">
      ${dim ? `<div class="kicker">${dim}</div>` : ''}
      ${t ? `<h3>${t}</h3>` : ''}
      ${b ? `<p class="body">${b}</p>` : ''}
      ${names.length ? `<p class="desc">${escapeHtml(names.join(' / '))}</p>` : ''}
      ${[m.mechanism, m.judgment, m.counterHypothesis].filter(Boolean).map(value => `<p>${clean(value)}</p>`).join('')}
      ${array(m.glossary).map(item => `<p><b>${clean(item.term)}</b> ${clean(item.definition)}</p>`).join('')}
      ${q ? `<blockquote class="q">${q}</blockquote>` : ''}
    </article>`
  }).join('')

  const advice = ['H', 'A', 'S'].flatMap(domain => array(review.advice?.[domain]).map(item =>
    `<article class="card"><h3>${clean(item.title)}</h3><p>${clean(item.body)}</p></article>`)).join('')
  const openQ = canUseSummary ? clean(review.question || review.questions?.[0]) : ''
  const prelude = canUseSummary ? clean(review.prelude) : ''
  const coda = canUseSummary ? clean(review.coda) : ''

  return `<!doctype html>
<html lang="${escapeHtml(lang)}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Melete</title>
<style>
:root{--bg:#f8f6f0;--card:#ffffff;--ink:#222120;--sub:#66625c;--line:rgba(0,0,0,0.08);--ac:#3a6a9a}
@media(prefers-color-scheme:dark){:root{--bg:#1a191c;--card:#242328;--ink:#ede9df;--sub:#a39d93;--line:rgba(255,255,255,0.1);--ac:#8fb0d2}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.7 system-ui,-apple-system,sans-serif;padding:40px 20px}
.wrap{overflow-wrap:anywhere;max-width:760px;margin:0 auto}
header{margin-bottom:36px;border-bottom:1px solid var(--line);padding-bottom:24px}
.brand{font-size:22px;font-weight:600;letter-spacing:0.04em}
.range{font-size:14px;color:var(--sub);margin:8px 0 16px}
h1{font-size:32px;line-height:1.3;margin:0 0 12px}
.prelude,.coda{color:var(--sub);font-size:16px;line-height:1.9;margin:16px 0 0}
.coda{margin:36px 0 0;text-align:center}
.desc{color:var(--sub);font-size:15px;margin:4px 0}
.cards{display:flex;flex-direction:column;gap:20px;margin-top:28px}
.card{overflow-wrap:anywhere;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:26px 28px;box-shadow:0 4px 16px rgba(0,0,0,0.03)}
.kicker{font-size:13px;letter-spacing:0.1em;text-transform:uppercase;color:var(--ac);margin-bottom:8px}
h3{font-size:20px;margin:0 0 12px}
.body{margin:0 0 16px;font-size:15px;line-height:1.75}
.q{margin:16px 0 0;padding:12px 18px;border-left:3px solid var(--ac);background:rgba(0,0,0,0.02);font-style:italic;color:var(--ink)}
.question-card{margin-top:24px;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:28px;text-align:center;font-size:18px}
footer{margin-top:48px;padding-top:24px;border-top:1px solid var(--line);font-size:13px;color:var(--sub);text-align:center}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div class="brand">Melete</div>
    <div class="range">${range}</div>
    <h1>${title}</h1>
    ${prelude ? `<p class="prelude">${prelude}</p>` : ''}
  </header>
  <main class="cards">
    ${mirrorCards}
    ${advice}
    ${openQ ? `<div class="question-card"><div class="kicker">${isZh ? '留给自己的问题' : 'An open question'}</div><p>${openQ}</p></div>` : ''}
  </main>
  ${coda ? `<p class="coda">${coda}</p>` : ''}
  <footer>
    <p>${escapeHtml(sourceExportNote(isZh, showVerifiedSources))}</p>
  </footer>
</div>
</body>
</html>`
}
