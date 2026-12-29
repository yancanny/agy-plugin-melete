import { readFileSync } from 'node:fs'
import { renderMeleteReviewHtml } from './review-html-renderer.mjs'
import { buildCoverMeta, normalizeFreeReview, normalizeModelIdentity, selectFreeReviewForExport } from './free-review.mjs'
import { filterMemoryForExport } from './memory-space.js'
import { sanitizeGiftSvg } from './ai-letter.js'

let cachedMethods = null
function loadMethods() {
  if (cachedMethods !== null) return cachedMethods
  try {
    cachedMethods = JSON.parse(readFileSync(new URL('../lens/methods.json', import.meta.url), 'utf8'))
  } catch {
    cachedMethods = []
  }
  return cachedMethods
}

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
  if (Array.isArray(review.meta?.stats?.shareStats?.projects)) {
    review.meta.stats.shareStats.projects.forEach(p => p && projs.add(String(p).trim()))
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

  return out
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function exportSourceNames(review) {
  const stats = review.meta?.stats?.models || review.meta?.stats?.shareStats?.models || []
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

const EXPORT_I18N = {
  zh: {
    title: 'Melete 复盘',
    H: ['你的用法', '你怎样把事交给 AI、怎样拍板与留白', '优化建议'],
    A: ['AI 的表现', '它是否诚实、守分寸、能止损、听劝', '风险防范'],
    S: ['社会互动', '你们一起产出的东西，怎样走向他人与世界', '外部应对'],
    noteNamed: '由你选用的 AI 生成的个人复盘。名称仅标明对应记录的来源，观察限于所选会话。Melete 独立整理，所提及的厂商未审核或背书。',
    noteAnon: '由你选用的 AI 生成的个人复盘，基于分享者选定的会话。',
  },
  en: {
    title: 'Melete Review',
    H: ['How you use AI', 'How you steer, verify, and collaborate', 'Workflow suggestions'],
    A: ['How AI performed', 'Delivery, honesty, boundaries, and steering', 'Risk & guardrails'],
    S: ['Social interaction', 'How your joint work meets other people', 'Outward collaboration'],
    noteNamed: 'Generated by the AI you chose. Names identify the cited sources. Observations are limited to the selected sessions. Prepared independently by Melete, without review or endorsement by the providers named.',
    noteAnon: 'Generated by the AI you chose, based on selected sessions.',
  },
  ja: {
    title: 'Melete 感想戦',
    H: ['あなたの使い方', 'AI への任せ方、判断、余白の取り方', '改善のヒント'],
    A: ['AI の振る舞い', '誠実さ、節度、歯止め、軌道修正', 'リスク対策'],
    S: ['社会との関わり', 'AI と作ったものが外の世界へどう届くか', '外向きの協働'],
    noteNamed: '選択した AI によって生成された個人の振り返りです。記載の名称は出典の識別のみで、各提供元による審査や推奨を意味しません。',
    noteAnon: '選択された会話に基づき、選択した AI によって生成された個人振り返りです。',
  },
  ko: {
    title: 'Melete 복기',
    H: ['당신의 사용법', 'AI에게 일을 맡기고 결정하며 여백을 두는 방식', '작업 개선 제안'],
    A: ['AI의 모습', '정직함, 선 지키기, 멈춤, 피드백 수용', '위험 대비'],
    S: ['사회적 상호작용', 'AI와 만든 결과물이 바깥세상과 만나는 방식', '대외 협업'],
    noteNamed: '선택한 AI가 생성한 개인 복기입니다. 표기된 이름은 출처 식별용이며 해당 제공사의 검토나 보증을 뜻하지 않습니다.',
    noteAnon: '선택한 대화를 바탕으로 선택한 AI가 생성한 개인 복기입니다.',
  },
  es: {
    title: 'Melete Análisis',
    H: ['Cómo usas la IA', 'Cómo diriges, verificas y colaboras', 'Sugerencias de flujo'],
    A: ['Desempeño de la IA', 'Entrega, honestidad, límites y respuesta', 'Riesgos y resguardos'],
    S: ['Interacción social', 'Cómo llega a otros lo que produces con la IA', 'Colaboración externa'],
    noteNamed: 'Generado por la IA que elegiste. Los nombres solo identifican las fuentes citadas, sin revisión ni respaldo de los proveedores.',
    noteAnon: 'Generado por la IA que elegiste sobre las sesiones seleccionadas.',
  },
  fr: {
    title: 'Melete Débrief',
    H: ['Votre usage de l’IA', 'Comment vous orientez, vérifiez et collaborez', 'Pistes d’amélioration'],
    A: ['Comportement de l’IA', 'Fiabilité, honnêteté, limites et écoute', 'Risques et garde-fous'],
    S: ['Interaction sociale', 'Comment vos productions rencontrent le monde', 'Collaboration externe'],
    noteNamed: 'Généré par l’IA que vous avez choisie. Les noms identifient uniquement les sources citées, sans validation des fournisseurs.',
    noteAnon: 'Généré par l’IA que vous avez choisie à partir des sessions sélectionnées.',
  },
  de: {
    title: 'Melete Nachlese',
    H: ['Deine KI-Nutzung', 'Wie du steuerst, prüfst und zusammenarbeitest', 'Ablauf-Hinweise'],
    A: ['Verhalten der KI', 'Lieferung, Ehrlichkeit, Grenzen und Korrektur', 'Risiken & Leitplanken'],
    S: ['Gesellschaftliche Wirkung', 'Wie gemeinsame Ergebnisse nach außen wirken', 'Zusammenarbeit nach außen'],
    noteNamed: 'Erstellt von der von dir gewählten KI. Namen benennen nur die zitierten Quellen ohne Prüfung oder Empfehlung der Anbieter.',
    noteAnon: 'Erstellt von der von dir gewählten KI auf Basis ausgewählter Sitzungen.',
  },
  ru: {
    title: 'Melete Разбор',
    H: ['Как вы работаете с ИИ', 'Как вы направляете, проверяете и сотрудничаете', 'Рекомендации'],
    A: ['Поведение ИИ', 'Честность, границы, точность и реакция на правки', 'Риски и защита'],
    S: ['Взаимодействие с миром', 'Как совместные результаты выходят к другим людям', 'Внешняя работа'],
    noteNamed: 'Создано выбранным вами ИИ. Названия указывают лишь на источники без проверки или одобрения провайдеров.',
    noteAnon: 'Создано выбранным вами ИИ по выбранным сессиям.',
  },
  pt: {
    title: 'Melete Análise',
    H: ['Como você usa a IA', 'Como você conduz, verifica e colabora', 'Sugestões de fluxo'],
    A: ['Desempenho da IA', 'Entrega, honestidade, limites e ajustes', 'Riscos e cuidados'],
    S: ['Interação social', 'Como o que vocês produzem alcança outras pessoas', 'Colaboração externa'],
    noteNamed: 'Gerado pela IA que você escolheu. Os nomes identificam apenas as fontes citadas, sem revisão ou endosso dos provedores.',
    noteAnon: 'Gerado pela IA que você escolheu com base nas sessões selecionadas.',
  },
}

function exportDict(lang) {
  const code = String(lang || 'en').slice(0, 2).toLowerCase()
  return EXPORT_I18N[code] || EXPORT_I18N.en
}

function sourceExportNote(lang, named) {
  const d = exportDict(lang)
  return named ? d.noteNamed : d.noteAnon
}

export function exportReviewHtml(review, { hideProjects = false, showVerifiedSources = false, includeSelf = true, style = '', sculpturePng = '' } = {}) {
  const meta = review.meta || {}
  const candidates = [
    ...array(review.mirrors), ...array(review.ai_side?.mirrors), ...array(review.society),
    ...array([review.tooling?.human, review.tooling?.ai, review.tooling?.society]),
  ]
  const allMirrors = candidates.filter(isPublicObservation)
  const privateCards = [
    ...array(review.self),
    ...candidates.filter(isPrivateObservation),
  ].filter(card => card && typeof card === 'object')
  const privateTraits = array(review.portraitTraits)
  const projs = collectProjects(review, [...allMirrors, ...privateCards])
  const excerpts = new Set([...allMirrors, ...privateCards, ...privateTraits].flatMap(card => array(card.evidence).map(item => item.quote))
    .filter(quote => typeof quote === 'string' && quote.trim().length >= 8))
  const lang = typeof meta.lang === 'string' && /^[a-z]{2}(?:-[A-Za-z]{2,8})?$/.test(meta.lang) ? meta.lang : 'zh'
  const sourceNames = exportSourceNames(review)
  const cleanText = value => {
    if (typeof value !== 'string') return ''
    for (const quote of excerpts) value = value.replaceAll(quote, '')
    return withoutSourceNames(sanitizeExportText(value, projs, { hideProjects, lang }), sourceNames)
  }
  const cleanEvidence = value => withoutSourceNames(sanitizeExportText(value, projs, { hideProjects, lang }), sourceNames)
  const d = exportDict(lang)
  const title = d.title
  const range = /^\d{4}-\d{2}-\d{2} ~ \d{4}-\d{2}-\d{2}$/.test(meta.range) ? meta.range : cleanText(meta.range)
  const canUseSummary = includeSelf || meta.generation?.stages === 2 || !(privateCards.length ||
    (review.self && !Array.isArray(review.self)))

  const mapCard = m => {
    const names = showVerifiedSources && /^A[1-5]/.test(m.dimension || '') ? verifiedSourceLabels(m) : []
    return {
      dimension: cleanText(m.dimension || ''),
      eventTitle: cleanText(m.eventTitle || ''),
      title: cleanText(m.title || ''),
      body: cleanText(m.body || m.seen || ''),
      mechanism: cleanText(m.mechanism || ''),
      judgment: cleanText(m.judgment || ''),
      counterHypothesis: cleanText(m.counterHypothesis || ''),
      polarity: ['critical', 'mixed', 'positive'].includes(m.polarity) ? m.polarity : '',
      position: cleanText(m.position || ''),
      gain: cleanText(m.gain || ''),
      cost: cleanText(m.cost || ''),
      perspective: cleanText(m.perspective || ''),
      signals: Array.isArray(m.signals) ? m.signals.map(s => cleanText(s)).filter(Boolean).slice(0, 4) : [],
      source: names.map(name => sanitizeExportText(name, projs, { hideProjects, lang })).filter(Boolean).join(' / '),
      ask: cleanText(m.ask || m.question || ''),
      glossary: array(m.glossary).map(item => ({ term: cleanText(item.term), definition: cleanText(item.definition) })).filter(g => g.term && g.definition),
      evidence: array(m.evidence).map(item => ({
        quote: cleanEvidence(item.quote || ''),
        where: cleanEvidence(item.where || ''),
      })).filter(item => item.quote),
      readings: array(m.readings).map(item => ({
        by: typeof item?.by === 'string' ? item.by : '',
        text: cleanEvidence(typeof item === 'string' ? item : item?.text || ''),
      })).filter(item => item.text),
    }
  }

  const hCards = [...array(review.mirrors), ...array([review.tooling?.human])].filter(isPublicObservation).map(mapCard)
  const aCards = [...array(review.ai_side?.mirrors), ...array([review.tooling?.ai])].filter(isPublicObservation).map(mapCard)
  const sCards = [...array(review.society), ...array([review.tooling?.society])].filter(isPublicObservation).map(mapCard)
  const mapAdvice = d => array(review.advice?.[d]).map(item => ({ title: cleanText(item.title), body: cleanText(item.body) })).filter(a => a.title || a.body)

  const domains = [
    {
      id: 'H', name: d.H[0], sub: d.H[1], adviceTitle: d.H[2],
      cards: hCards, advice: mapAdvice('H'),
      question: cleanText(review.chapterQuestions?.H || ''),
      ...(review.domainProfiles?.H ? { profile: review.domainProfiles.H } : {}),
    },
    {
      id: 'A', name: d.A[0], sub: d.A[1], adviceTitle: d.A[2],
      cards: aCards, advice: mapAdvice('A'),
      noteToAi: cleanText(review.ai_side?.note_to_ai || ''),
      question: cleanText(review.chapterQuestions?.A || ''),
      ...(review.domainProfiles?.A ? { profile: review.domainProfiles.A } : {}),
    },
    {
      id: 'S', name: d.S[0], sub: d.S[1], adviceTitle: d.S[2],
      cards: sCards, advice: mapAdvice('S'),
      question: cleanText(review.chapterQuestions?.S || ''),
      ...(review.domainProfiles?.S ? { profile: review.domainProfiles.S } : {}),
    },
  ]

  const openQ = canUseSummary ? cleanText(review.question || review.questions?.[0] || '') : ''
  const prelude = canUseSummary ? cleanText(review.prelude || '') : ''
  const coda = canUseSummary ? cleanText(review.coda || '') : ''
  const monthlyPulse = Array.isArray(meta.rhythmDetail?.monthly_intensity) ? meta.rhythmDetail.monthly_intensity : []
  const anchorTime = cleanText(meta.rhythmDetail?.anchor_moment || '')

  const experiments = meta.intention && Array.isArray(review.experiments)
    ? review.experiments.filter(e => e?.try).map(e => ({ try: cleanText(e.try), why: cleanText(e.why || ''), check: cleanText(e.check || '') }))
    : []
  const recentUpdate = review.recentUpdate ? {
    year: review.recentUpdate.year,
    title: cleanText(review.recentUpdate.title || ''),
    range: /^\d{4}-\d{2}-\d{2} ~ \d{4}-\d{2}-\d{2}$/.test(review.recentUpdate.range || '') ? review.recentUpdate.range : cleanText(review.recentUpdate.range || ''),
    summary: cleanText(review.recentUpdate.summary || ''),
    stats: review.recentUpdate.stats || null,
  } : null

  const selfAdviceParts = [
    ...mapAdvice('I').map(a => [a.title, a.body].filter(Boolean).join('：')),
  ].filter(Boolean)
  const selfCards = includeSelf ? privateCards.map(mapCard) : []
  const selfQuestion = includeSelf ? cleanText(review.chapterQuestions?.I || '') : ''
  const portraitPlacards = includeSelf ? privateTraits.slice(0, 8).map(tr => ({
    slot: cleanText(tr.slot || ''),
    badge: cleanText(tr.badge || ''),
    title: cleanText(tr.title || ''),
    blurb: cleanText(tr.blurb || ''),
    altRead: cleanText(tr.altRead || ''),
    hasHealthCue: Boolean(tr.hasHealthCue),
    evidence: array(tr.evidence).slice(0, 2).map(e => ({ quote: cleanEvidence(e?.quote || ''), where: cleanEvidence(e?.where || '') })).filter(e => e.quote),
  })).filter(tr => tr.title && tr.blurb) : []
  const selfDomain = includeSelf && (selfCards.length || portraitPlacards.length || selfAdviceParts.length || selfQuestion)
    ? {
        cards: selfCards,
        placards: portraitPlacards,
        adviceText: selfAdviceParts.join('\n\n'),
        question: selfQuestion,
      }
    : null
  const rawMemory = filterMemoryForExport(review, { includeSelf })
  const memorySpace = rawMemory ? {
    source: rawMemory.source,
    headline: (canUseSummary || rawMemory.source === 'curated') ? cleanText(rawMemory.headline || '') : '',
    lead: (canUseSummary || rawMemory.source === 'curated') ? cleanText(rawMemory.lead || '') : '',
    threads: array(rawMemory.threads).map(th => ({
      title: cleanText(th.title || ''),
      span: cleanText(th.span || ''),
      status: cleanText(th.status || ''),
      summary: cleanText(th.summary || ''),
      pinned: Boolean(th.pinned),
      userNote: includeSelf ? cleanText(th.userNote || '') : '',
      beats: array(th.beats).map(b => ({
        date: cleanText(b.date || ''),
        label: cleanText(b.label || ''),
        note: cleanText(b.note || ''),
        evidence: array(b.evidence).slice(0, 1).map(e => ({ quote: cleanEvidence(e?.quote || ''), where: cleanEvidence(e?.where || '') })).filter(e => e.quote),
      })),
    })).filter(th => th.title),
    drawers: array(rawMemory.drawers).map(dr => ({
      title: cleanText(dr.title || ''),
      span: cleanText(dr.span || ''),
      status: cleanText(dr.status || ''),
      summary: cleanText(dr.summary || ''),
      outcome: cleanText(dr.outcome || ''),
      pinned: Boolean(dr.pinned),
      userNote: includeSelf ? cleanText(dr.userNote || '') : '',
      evidence: array(dr.evidence).slice(0, 1).map(e => ({ quote: cleanEvidence(e?.quote || ''), where: cleanEvidence(e?.where || '') })).filter(e => e.quote),
    })).filter(dr => dr.title),
    scraps: array(rawMemory.scraps).map(sc => ({
      title: cleanText(sc.title || ''),
      note: cleanText(sc.note || ''),
      kind: cleanText(sc.kind || ''),
      date: cleanText(sc.date || ''),
      userNote: includeSelf ? cleanText(sc.userNote || '') : '',
      evidence: array(sc.evidence).slice(0, 1).map(e => ({ quote: cleanEvidence(e?.quote || ''), where: cleanEvidence(e?.where || '') })).filter(e => e.quote),
    })).filter(sc => sc.title || sc.note),
    openEnds: array(rawMemory.openEnds).map(oe => ({
      title: cleanText(oe.title || ''),
      where: cleanText(oe.where || ''),
      note: cleanText(oe.note || ''),
      userNote: includeSelf ? cleanText(oe.userNote || '') : '',
    })).filter(oe => oe.title),
  } : null
  const rawLetter = review.aiLetter && typeof review.aiLetter === 'object' ? review.aiLetter : null
  const canIncludeLetter = Boolean(rawLetter && (includeSelf || rawLetter.scope === 'public'))
  const aiLetter = canIncludeLetter ? {
    scope: rawLetter.scope === 'public' ? 'public' : 'full',
    title: cleanText(rawLetter.title || ''),
    dateLine: cleanText(rawLetter.dateLine || ''),
    toneTag: cleanText(rawLetter.toneTag || ''),
    salutation: cleanText(rawLetter.salutation || ''),
    blocks: array(rawLetter.blocks).map(b => {
      if (!b || typeof b !== 'object') return null
      if (b.kind === 'divider') return { kind: 'divider' }
      if (b.kind === 'list') return { kind: 'list', items: array(b.items).map(x => cleanEvidence(x)).filter(Boolean) }
      return { kind: b.kind || 'p', text: cleanEvidence(b.text || ''), ...(b.note ? { note: cleanEvidence(b.note) } : {}) }
    }).filter(Boolean),
    closingQuestion: cleanEvidence(rawLetter.closingQuestion || ''),
    signoff: cleanEvidence(rawLetter.signoff || ''),
    ps: cleanEvidence(rawLetter.ps || ''),
    highlights: array(rawLetter.highlights).map(hl => ({
      phrase: cleanText(hl.phrase || ''),
      quote: cleanEvidence(hl.quote || ''),
      where: cleanEvidence(hl.where || ''),
      alt: cleanText(hl.alt || ''),
    })).filter(hl => hl.phrase && hl.quote),
    gifts: array(rawLetter.gifts).map(g => {
      const svg = sanitizeGiftSvg(g?.svg || '')
      const name = cleanText(g?.name || '')
      const why = cleanText(g?.why || '')
      const quotePhrase = cleanText(g?.quotePhrase || '')
      return (name && why && svg) ? { name, why, ...(quotePhrase ? { quotePhrase } : {}), svg } : null
    }).filter(Boolean).slice(0, 4),
    colophon: rawLetter.colophon && showVerifiedSources
      ? normalizeModelIdentity(rawLetter.colophon, s => sanitizeExportText(s, projs, { hideProjects, lang }))
      : null,
  } : null
  const validSculpturePng = (includeSelf && typeof sculpturePng === 'string' && sculpturePng.length <= 1600000 && /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$/.test(sculpturePng))
    ? sculpturePng : ''
  const methodIdeas = array(review.methodIdeas).map(idea => {
    const kind = ['workflow', 'skill', 'technique', 'template', 'tool'].includes(String(idea?.kind || '').toLowerCase()) ? String(idea.kind).toLowerCase() : ''
    const steps = array(idea?.steps).map(x => cleanText(x || '').slice(0, 48)).filter(Boolean).slice(0, 3)
    const highlights = array(idea?.highlights).map(x => cleanText(x || '').slice(0, 120)).filter(Boolean).slice(0, 3)
    const advantages = array(idea?.advantages).map(x => cleanText(x || '').slice(0, 120)).filter(Boolean).slice(0, 3)
    const effect = cleanText(idea?.effect || '').slice(0, 200)
    const cost = cleanText(idea?.cost || '').slice(0, 40)
    const before = cleanText(idea?.before || '').slice(0, 180)
    const after = cleanText(idea?.after || '').slice(0, 180)
    return {
      name: cleanText(idea.name || ''),
      ...(kind ? { kind } : {}),
      why: cleanText(idea.why || ''),
      try: cleanText(idea.try || ''),
      ...(effect ? { effect } : {}),
      ...(cost ? { cost } : {}),
      ...(steps.length >= 2 ? { steps } : {}),
      ...(before ? { before } : {}),
      ...(after ? { after } : {}),
      ...(highlights.length ? { highlights } : {}),
      ...(advantages.length ? { advantages } : {}),
      url: /^https?:\/\//i.test(String(idea.url || '')) ? String(idea.url).slice(0, 600) : '',
    }
  }).filter(idea => idea.name && idea.why)

  const cover = buildCoverMeta(review, lang)
  const selectedFree = selectFreeReviewForExport(review, { includeSelf })
  const freeReview = selectedFree ? normalizeFreeReview(selectedFree, cleanText) : null
  if (freeReview?.selfPortrait && selectedFree?.selfPortrait?.modelIdentity) {
    const rawId = selectedFree.selfPortrait.modelIdentity
    if (showVerifiedSources) {
      const preserved = normalizeModelIdentity(rawId, s => sanitizeExportText(s, projs, { hideProjects, lang }))
      if (preserved) freeReview.selfPortrait.modelIdentity = preserved
    } else {
      const minimal = normalizeModelIdentity({
        ...(rawId.generatedAt ? { generatedAt: rawId.generatedAt } : {}),
        ...(rawId.writerRole ? { writerRole: rawId.writerRole } : {}),
        basis: 'unknown',
      })
      if (minimal) freeReview.selfPortrait.modelIdentity = minimal
      else delete freeReview.selfPortrait.modelIdentity
    }
  }

  return renderMeleteReviewHtml({
    lang,
    style: style || meta.style || '',
    title,
    range: range || cover.subtitleDate,
    prelude,
    coda,
    question: openQ,
    monthlyPulse,
    anchorTime,
    domains,
    ...(review.domainProfiles && typeof review.domainProfiles === 'object' ? {
      domainProfiles: Object.fromEntries(['H', 'A', 'S'].flatMap(k => {
        const p = review.domainProfiles[k]
        if (!p || !p.archetype) return []
        return [[k, {
          archetype: cleanText(p.archetype),
          ...(p.code ? { code: cleanText(p.code) } : {}),
          ...(p.tagline ? { tagline: cleanText(p.tagline) } : {}),
          ...(Array.isArray(p.traits) ? { traits: p.traits.map(x => cleanText(x)).filter(Boolean).slice(0, 3) } : {}),
          ...(Array.isArray(p.axes) ? { axes: p.axes.map(ax => ({ left: cleanText(ax.left), right: cleanText(ax.right), place: ax.place })).filter(ax => ax.left && ax.right && ax.place).slice(0, 3) } : {}),
          ...(p.pattern ? { pattern: { family: p.pattern.family, density: p.pattern.density, seed: p.pattern.seed } } : {}),
        }]]
      })),
    } : {}),
    memorySpace,
    aiLetter,
    selfDomain,
    sculpturePng: validSculpturePng,
    freeReview,
    showVerifiedSources,
    experiments,
    recentUpdate,
    methods: loadMethods(),
    methodIdeas,
    footerNote: sourceExportNote(lang, showVerifiedSources),
    promoFooterYear: cover.footerYear,
  })
}
