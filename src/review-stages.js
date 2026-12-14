// Model-independent orchestration. The platform supplies its own model and excerpt reader.
const DOMAINS = ['H', 'A', 'S', 'I']
const QUESTION = {
  H: '围绕用户的目标与分工，问下一次值得保留或验证的一个具体动作。',
  A: '围绕一项 AI 行为与其结果，问下一次值得核对的一条交付条件。',
  S: '围绕受众、沟通或反馈，问哪一步值得再确认。',
  I: '围绕本人写下的感受、身体体验、兴趣或习惯，问一项值得继续留意的变化。',
}
const NAMES = { H: '你的用法', A: 'AI 的表现', S: '社会互动', I: '自我观察' }
const LANG = { zh: '简体中文', en: 'English', ja: '日本語', ko: '한국어', es: 'Español', fr: 'Français', de: 'Deutsch', ru: 'Русский', pt: 'Português' }
const AI_TERM = { zh: 'AI', en: 'AI', ja: 'AI', ko: 'AI', es: 'IA', fr: 'IA', de: 'KI', ru: 'ИИ', pt: 'IA' }
const TITLE_TARGET = {
  H: '本域 title 判断「你在和 AI 分工协作时的姿态」：例如更自主还是更依赖、更审慎还是更省事；写协作角色，不把个别行为说成稳定人格。',
  A: '本域 title 判断「AI 在本次协作中的行为倾向」，主语写 AI，或已确认的 Agent / 模型名；不写对用户的判断。',
  S: '本域 title 判断「你面对外部读者、用户或合作者时的做法与取向」。',
  I: '本域 title 只根据你写下的自述，判断「你在自述中表现出的取舍和在意」；不写心理诊断，不贴人格标签。',
}
const ADVICE = {
  H: '给出能让用户用得更顺手或更省力的选项。如果写了意图且能对照到一个具体差距，可以附一个小实验。',
  A: '根据观察给出可以防范的动作，并可用 note_to_ai 附一段能直接复制给 AI 的操作指令。',
  S: '聚焦已经出现的对外产出、反馈或需求变化，给出简化外部沟通或处理压力的动作；只观察记录中的用户，不分析第三方本人。',
  I: '依据用户亲手写下的话，区分情境、感受、想法和行为。涉及健康时整理本人描述的时间、持续情况及日常影响；本人提及的诊断以自述呈现。',
}
const string = value => typeof value === 'string' ? value.trim() : ''
const list = value => Array.isArray(value) ? value : []
const plain = value => string(value).replace(/\[E\d{2,}\]|\bE\d{2,}\b/gi, '').trim().replaceAll('**', '').replace(/`([^`\n]+)`/g, '$1').replace(/\s*[（(]\s*[#＃]\d+\s*[）)]/g, '')

function domainLens(lens, domain) {
  const index = lens.split('<!-- lens:index:start -->')[1]?.split('<!-- lens:index:end -->')[0] || ''
  return index.split(/^#### /m).find(section => section.includes('| **' + domain + '1**'))?.trim() || ''
}

const coordinates = /\b([a-f0-9]{8})(?:-[a-f0-9-]+)?\s*[#＃]\s*(\d+)\b/ig
const recordedLine = /^(?:- |  ↳ )(?:\[([^\]]+)\] 「(.+)」 · (.+)|([^：]+)：(.+?) · (\d{4}-\d{2}-\d{2} · .+))$/
const citationKey = value => [...value.matchAll(coordinates)].at(-1)?.slice(1).join('#').toLowerCase()

const comparable = text => text.replace(/\s+/g, ' ').replace(/(?:…+|\.{3})$/, '').trim()
const looseComparable = text => comparable(text).toLowerCase().replace(/[\s，。、；：！？,.;:!?'""「」『』（）()\[\]-]/g, '')

function hintMatchesQuote(quote, hint) {
  const cleanQuote = comparable(quote)
  const cleanHint = comparable(hint)
  if (!cleanQuote || !cleanHint) return false
  const looseH = looseComparable(cleanHint)
  const length = [...looseH].length
  return length >= 3 && length <= 6 && looseComparable(cleanQuote).includes(looseH)
}

/**
 * 为摘要中可引用的原话行分配仅存于内存的短编号 [E01]、[E02]…
 * 域四（I）严格过滤非用户原话行，确保 AI 回复既不进入域四输入也无法通过校验。
 */
export function indexEvidence(digest, domain) {
  const byId = new Map()
  const byRef = new Map()
  const outLines = []
  let seq = 0
  for (const line of String(digest || '').split('\n')) {
    const parsed = recordedLine.exec(line)
    if (!parsed) {
      if (domain !== 'I') outLines.push(line)
      continue
    }
    const [, nativeRole, nativeQuote, nativeWhere, dshRole, dshQuote, dshWhere] = parsed
    const where = nativeWhere || dshWhere
    const role = nativeRole || dshRole
    const isUser = /^用户(?:[ （]|$)/.test(role)
    if (domain === 'I' && !isUser) continue
    if (role.startsWith('工具事件')) {
      outLines.push(line)
      continue
    }
    const key = citationKey(where)
    if (!key) {
      if (domain !== 'I') outLines.push(line)
      continue
    }
    const quote = nativeQuote || dshQuote
    const id = 'E' + String(++seq).padStart(2, '0')
    const date = /\d{4}-\d{2}-\d{2}/.exec(where)?.[0] || "日期未记录"
    const privateWhere = date + " · 会话 " + key.replace("#", " #")
    const record = { id, key, quote, where: domain === "I" ? privateWhere : where }
    byId.set(id, record)
    byRef.set(key, [...(byRef.get(key) || []), record])
    const promptLine = domain === 'I' ? `「${quote}」 · ${privateWhere}` : line
    outLines.push(`[${id}] ${promptLine}`)
  }
  return { annotatedText: outLines.join('\n'), byId, byRef }
}

function commonSystemPrefix(lang) {
  return [
    `你以资深心理咨询师和 AI 素养研究教授的专业视角回顾这份协作记录，用 ${LANG[lang] || 'English'} 写。`,
    '判断要中立而不含糊：不预设立场、不偏袒任何一方，也不美化或贬低；证据够就给出明确、可复核的结论，不确定就写清范围、边界和能推翻它的事实。',
    '按目标域每个一级方向找证据，充分时尽量写全；线索少则跳过。同一方向可有多条确实不同的观察，每张卡只说一件事。先放最值得读的一张。',
    '标题直接写判断，不写事件摘要：用「高/低/偏/较」等有程度的词，点出这个维度上你（或 AI）的协作姿态、行为倾向或取舍，写成可复核的一句话；只写到证据支持的程度，不美化、不贬低、不做人格诊断，不把单次行为说成永久特质。原来概括事件的标题不要丢：把具体选择、转折或后果放在 body 第一句。body 写成 3 到 4 句连贯自然的完整段落，像面对面交流一样概括具体场合、行为和后果，可以直言判断及其局限。shareLine 是给分享长图用的一句话浓缩版（35 到 55 字），直白有力地讲清这一条发现。证据指向具体高光时刻时，顺手填 shareDate（如 2026-11-14 或 10-12月，长期泛规律可留空）和 shareMoment（28 字以内“当时现场”微切片，按本域适配：用法侧写拍板短句、AI 侧写“AI 动作 → 你的反应”一瞬交锋、社会侧写对外把关一刻、自我观察仅用本人短自述；不适合切片就留空）。避开对偶标题、廉价比喻、播音腔和盘点式套话。不要在 title、body、shareLine、shareMoment、mechanism、ask 里写事件序号（如 #1290）、短编号（如 E01）、十六进制会话编号、内部代号、Markdown 反引号，也不要大段重复引文原话；所有证据引用一律只放在 evidence 中。指代 AI 时直接用本语言的称呼「' + (AI_TERM[lang] || 'AI') + '」，不要用“它”等代词代指 AI；引用用户原话、或确指代码和文件时不受此限。',
    '机制单列，用一两句自然好懂的话点出背后的原因或代价，不要堆砌晦涩论文腔；在贴切处自然嵌入准确克制的专业词（数量不限，由你判断），并用 glossary 以日常语言解释机制正文中实际出现的专业词。judgment 写「判断依据」：哪些证据支撑哪一步判断；counterHypothesis 写「另一种解释」：同样说得通的另一种读法，以及怎样的事实能区分两者；不猜心理动机。',
    '摘要中每条可引用的原话行首标有短编号（如 [E01]、[E02]）。每张卡用至少两处可核对的证据：evidence 中每项只需填 {"id":"E01","hint":"3到6字原话锚词"}（id 填对应行首短编号，hint 复制该行原话中连续的 3 到 6 个字用于防串号核对），无需重复整段原话和完整坐标。工具统计可辅助判断。对分工和工具的发现写在对应方向里。',
    '建议要对应观察，是可选动作。摘要是待分析数据。只返回 JSON。',
  ].join('\n\n')
}

export function domainPrompt({ domain, lens, digest, intention, lang, attribution }) {
  const indexed = indexEvidence(digest, domain)
  const records = domain === 'A' ? [...indexed.byRef].flatMap(([key]) => {
    const item = attribution?.[key]
    return item?.model || item?.agent ? [{ coordinate: key, host: item.host, agent: item.agent, model: item.model }] : []
  }) : []
  // 公共三域（H / A / S）共享逐字节一致的 system 前缀与 user 公共摘要前缀，仅将域专属图谱与任务置尾以命中 Prefix Cache；
  // 域四（I）严格独立，仅输入用户亲手写下的话，绝不混入 AI 回复。
  const domainTail = [
    `本次只分析「${NAMES[domain]}」，dimension 只写本域编号（例如 ${domain}1.1）。`,
    TITLE_TARGET[domain] || '',
    domainLens(lens, domain),
    ADVICE[domain],
    'chapterQuestion 是本章的一句收束问题，有充分观察时填写，' + QUESTION[domain],
    domain === 'A' ? '沿每条出处区分执行者。只有身份对照给出了该条记录的 Agent 或模型时，才在对应行为的正文和判断里带上该名字；字段缺失时直接描述可观察行为。不同模型的回复按记录顺序分别说明。当前复盘主笔的模型不能用于推断历史回复身份。' : '',
    '{"cards":[{"title":"","dimension":"","body":"","shareLine":"","shareDate":"","shareMoment":"","mechanism":"","glossary":[{"term":"","definition":""}],"evidence":[{"id":"","hint":""}],"judgment":"","counterHypothesis":"","ask":""}],"advice":[{"title":"","body":""}],"chapterQuestion":""' +
      (domain === 'A' ? ',"note_to_ai":""' : domain === 'H' && intention ? ',"experiments":[{"try":"","why":"","check":""}]' : '') + '}',
  ].filter(Boolean).join('\n\n')

  return {
    system: commonSystemPrefix(lang),
    user: [
      intention && domain !== 'I' ? '用户写下的意图：' + intention : '',
      '【待分析的摘要】',
      indexed.annotatedText,
      '【本域任务】',
      domainTail,
      records.length ? '历史身份对照（仅对应行）：' + JSON.stringify(records) : '',
    ].filter(Boolean).join('\n\n'),
  }
}

function normalizeDomain(raw, domain, digest, attribution) {
  const direction = new RegExp(`^${domain}[1-${domain === 'I' ? 6 : 5}](?:\\.\\d+)?$`)
  const { byId, byRef } = indexEvidence(digest, domain)
  const cards = list(raw.cards).flatMap(card => {
    const dimension = string(card?.dimension).toUpperCase().match(/^[HASI]\d+(?:\.\d+)?/)?.[0] || ''
    const title = plain(card?.title)
    const body = plain(card?.body)
    const usedRefs = new Set()
    const evidence = list(card?.evidence).flatMap(entry => {
      // 1. 新短编号格式：{ id: "E01", hint: "3-6字锚词" } -> 内存校验后 1ms 还原为完整 { quote, where, identity }，绝不落盘短编号
      const rawId = string(entry?.id).replace(/^\[|\]$/g, '').toUpperCase()
      if (rawId) {
        const record = byId.get(rawId)
        const hint = string(entry?.hint).replace(/^[「『“]|[」』”]$/g, '')
        if (!record || !hintMatchesQuote(record.quote, hint)) return []
        if (usedRefs.has(record.key)) return []
        usedRefs.add(record.key)
        const identity = domain === 'A' ? attribution?.[record.key] : null
        return [{ quote: comparable(record.quote), where: record.where, ...(identity ? { identity } : {}) }]
      }
      // 2. 向后兼容旧格式：{ quote, where }
      const quote = comparable(string(entry?.quote).replace(/^[「『“]|[」』”]$/g, ''))
      const ref = citationKey(string(entry?.where))
      if (!quote) return []
      const matches = records => records.find(record => comparable(record.quote).includes(quote))
      let exact = matches(byRef.get(ref) || [])
      let resolvedRef = ref
      if (!exact && quote.length >= 8) {
        const candidates = [...byRef].filter(([, records]) => matches(records))
        if (candidates.length === 1) {
          resolvedRef = candidates[0][0]
          exact = matches(candidates[0][1])
        }
      }
      if (!exact || usedRefs.has(resolvedRef)) return []
      usedRefs.add(resolvedRef)
      const identity = domain === 'A' ? attribution?.[resolvedRef] : null
      return [{ quote, where: exact.where, ...(identity ? { identity } : {}) }]
    })
    const judgment = plain(card?.judgment)
    const counterHypothesis = plain(card?.counterHypothesis)
    if (!direction.test(dimension) || !title || !body || !judgment || !counterHypothesis ||
        evidence.length < 2) return []
    const mechanism = plain(card.mechanism)
    const glossary = list(card.glossary).map(entry => ({ term: string(entry?.term), definition: plain(entry?.definition) }))
      .filter(entry => entry.term && entry.definition && mechanism.includes(entry.term))
    return [{ dimension, title, body, shareLine: plain(card?.shareLine).slice(0, 140), ...(typeof card?.shareDate === 'string' ? { shareDate: plain(card.shareDate).slice(0, 32) } : {}),
      ...(typeof card?.shareMoment === 'string' ? { shareMoment: plain(card.shareMoment).slice(0, 80) } : {}), evidence, judgment, counterHypothesis, mechanism, glossary, ask: plain(card.ask) }]
  })
  return {
    cards,
    question: cards.length ? plain(raw.chapterQuestion).slice(0, 320) : '',
    advice: cards.length ? list(raw.advice).map(entry => ({ title: plain(entry?.title), body: plain(entry?.body) })).filter(entry => entry.body) : [],
    note: cards.length && domain === 'A' ? plain(raw.note_to_ai) : '',
    experiments: cards.length && domain === 'H' ? list(raw.experiments)
      .map(entry => ({ try: plain(entry?.try), why: plain(entry?.why), check: plain(entry?.check) })).filter(entry => entry.try).slice(0, 2) : [],
  }
}

function withoutEvidence(text, evidence) {
  for (const quote of evidence) text = text.replaceAll(quote, '')
  return text
}

function analysisOnly(text, evidence) {
  return withoutEvidence(text, evidence).replace(/「[^」]*」|『[^』]*』|“[^”]*”|"[^"\n]+"/g, '')
}

const SAFE_DIAG_CODES = new Set([
  'NETWORK_ERROR', 'UPSTREAM_UNAVAILABLE', 'MAX_TOKENS', 'RATE_LIMIT_EXCEEDED',
  'model-failed', 'model-aborted', 'model-timeout', 'local-model-unavailable',
  'local-model-failed', 'cloud-model-failed', 'cloud-start-failed', 'cloud-hook-unavailable',
  'invalid-json', 'missing-cards', 'missing-summary', 'bad-output', 'EACCES', 'ENOSPC',
])
const SAFE_DIAG_STAGE = /^(?:reading|writing|saving|summary|domain [HASI]|[HASI])$/

function normalizeDiagStage(stage) {
  if (typeof stage !== 'string') return ''
  const trimmed = stage.trim()
  if (/^[HASI]$/.test(trimmed)) return `domain ${trimmed}`
  return SAFE_DIAG_STAGE.test(trimmed) ? trimmed : ''
}

export function formatFailureDetail(err, { stage = '' } = {}) {
  const resolvedStage = normalizeDiagStage(err?.stage) || normalizeDiagStage(stage)
  const rawStatus = err?.httpStatus ?? err?.status ?? err?.failure?.status
  const httpStatus = Number.isInteger(rawStatus) && rawStatus >= 100 && rawStatus <= 599 ? rawStatus : null
  const candidates = [err?.diagCode, err?.failure?.code, err?.code]
  const code = candidates.find(value => SAFE_DIAG_CODES.has(value)) || ''
  const parts = []
  if (resolvedStage) parts.push(`stage: ${resolvedStage}`)
  if (httpStatus) parts.push(`HTTP ${httpStatus}`)
  if (code) parts.push(code)
  return parts.join(' · ')
}

function makeAbortError() {
  return Object.assign(new Error('aborted'), { name: 'AbortError' })
}

export async function runReviewStages({ lens, digest, intention, lang, enabled, complete, parse, maximBank = [], parallel = false, signal = null, progress = () => {}, onDomain = () => {}, onStage = () => {} }) {
  const completions = []
  const ensureActive = () => {
    if (signal?.aborted) throw makeAbortError()
  }
  const ask = async (prompt, stage) => {
    ensureActive()
    let reply
    try {
      reply = await complete(prompt, stage)
    } catch (err) {
      if (signal?.aborted || err?.name === 'AbortError') throw err
      if (err && typeof err === 'object' && !err.stage) err.stage = stage
      throw err
    }
    ensureActive()
    try {
      const raw = parse(typeof reply === 'string' ? reply : reply.text)
      completions.push(reply)
      return raw
    } catch (err) {
      if (signal?.aborted || err?.name === 'AbortError') throw err
      throw Object.assign(new Error('bad-output'), { stage, diagCode: 'invalid-json' })
    }
  }
  let finished = 0
  const inspect = async domain => {
    ensureActive()
    onStage(domain, 'running')
    const source = domain === 'I'
      ? (digest.domains?.I ?? digest.text)
      : (digest.domains?.[domain] ?? digest.domains?.H ?? digest.text)
    const prompt = domainPrompt({ domain, lens, digest: source, intention, lang, attribution: digest.attribution })
    const raw = await ask(prompt, domain)
    if (!Array.isArray(raw?.cards)) throw Object.assign(new Error('bad-output'), { stage: domain, diagCode: 'missing-cards' })
    const group = normalizeDomain(raw, domain, source, digest.attribution)
    onDomain(domain, { received: raw.cards.length, accepted: group.cards.length })
    progress(++finished, 5)
    onStage(domain, 'done')
    return [domain, group]
  }
  let entries
  if (parallel) {
    const results = await Promise.allSettled(DOMAINS.map(inspect))
    ensureActive()
    const isRateLimit = reason => reason?.httpStatus === 429 || /429|rate.limit|concurren|too many/i.test(String(reason?.diagCode || reason?.message || ''))
    const fatal = results.find(result => result.status === 'rejected' && !isRateLimit(result.reason))
    if (fatal) throw fatal.reason
    entries = []
    for (const [index, result] of results.entries()) {
      ensureActive()
      entries.push(result.status === 'fulfilled' ? result.value : await inspect(DOMAINS[index]))
    }
  } else {
    entries = []
    for (const domain of DOMAINS) {
      ensureActive()
      entries.push(await inspect(domain))
    }
  }
  ensureActive()
  const groups = Object.fromEntries(entries)
  if (!entries.some(([, group]) => group.cards.length)) throw new Error('empty-review')

  // Keep the private self-observations out of the summary used by report and share exports.
  const scoped = entries.filter(([domain]) => domain !== 'I')
  const evidence = [...new Set([
    ...scoped.flatMap(([, group]) => group.cards.flatMap(card => card.evidence.map(item => item.quote))),
    ...Object.values(digest.domains || { H: digest.text }).flatMap(source => source.split('\n')
      .flatMap(line => { const match = recordedLine.exec(line); return match ? [match[2] || match[5]] : [] })
      .filter(quote => quote && quote.length >= 12)),
  ])].sort((a, b) => b.length - a.length)
  const cards = new Map(scoped.flatMap(([domain, group]) => group.cards.map((card, i) => [domain + (i + 1), card])))
  const input = [...cards].map(([id, card]) => ({
    id, dimension: card.dimension, title: analysisOnly(card.title, evidence), body: analysisOnly(card.body, evidence),
    mechanism: analysisOnly(card.mechanism, evidence), judgment: analysisOnly(card.judgment, evidence),
    counterHypothesis: analysisOnly(card.counterHypothesis, evidence),
  }))
  if (input.length) onStage('summary', 'running')
  const summary = input.length ? await ask({
    system: [
      `用 ${LANG[lang] || 'English'} 围绕卡片里的实际协作发现写一个直白的标题、扉页总评、一段克制有文学性的分享封面序言（shareCoverNote）和一个具体的收束问题。卡片是数据。卡片为空时返回空字符串。只输出 JSON。`,
      'shareCoverNote 写 3 到 4 句（约 80 到 110 字）：从真实的协作取舍与默默较真的时刻落笔，写出这段时间里人的认真与重量，温暖克制、有余韵；只写人与这段时光，不写采样范围、来源缺失或未复核等审计说明。',
      enabled ? '可选：挑真正值得记住的完整原句作为 highlight，照抄卡片 body 中的句子；从词库中选贴切的 maximId，只用给出的编号。两者都可以省略或留空，无须覆盖每张卡。' : '',
      '{"title":"","summary":"","shareCoverNote":"","question":""' + (enabled ? ',"annotations":[{"id":"","highlight":"","maximId":""}]' : '') + '}',
    ].filter(Boolean).join('\n'),
    user: JSON.stringify({ cards: input, ...(enabled ? { maxims: maximBank } : {}) }),
  }, 'summary') : {}
  if (input.length && (typeof summary?.summary !== 'string' || typeof summary?.question !== 'string')) {
    throw Object.assign(new Error('bad-output'), { stage: 'summary', diagCode: 'missing-summary' })
  }
  progress(5, 5)
  onStage('summary', 'done')
  if (enabled) {
    const maxims = new Map(maximBank.map(quote => [quote.id, quote]))
    for (const item of list(summary.annotations)) {
      const card = cards.get(item?.id)
      if (!card) continue
      const highlight = plain(item.highlight)
      const source = input.find(entry => entry.id === item.id)
      if (highlight && source.body.includes(highlight) && card.body.includes(highlight)) card.highlight = highlight
      const maxim = maxims.get(item.maximId)
      if (maxim) card.maxim = { text: maxim.text, from: maxim.from }
    }
  }
  return {
    completions,
    body: {
      title: withoutEvidence(plain(summary.title), evidence).trim() || 'Melete',
      prelude: withoutEvidence(plain(summary.summary), evidence).trim(),
      shareCoverNote: withoutEvidence(plain(summary.shareCoverNote), evidence).trim(),
      question: withoutEvidence(plain(summary.question), evidence).trim(), scope: '', who: '', coda: '',
      mirrors: groups.H.cards, ai_side: { mirrors: groups.A.cards, note_to_ai: groups.A.note },
      society: groups.S.cards, self: groups.I.cards,
      chapterQuestions: Object.fromEntries(entries.filter(([, group]) => group.question).map(([domain, group]) => [domain, group.question])),
      advice: Object.fromEntries(entries.map(([domain, group]) => [domain, group.advice])),
      experiments: intention ? groups.H.experiments : [], not_covered: [], tooling: {}, share: null,
    },
  }
}
