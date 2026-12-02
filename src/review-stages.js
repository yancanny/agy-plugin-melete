// Model-independent orchestration. The platform supplies its own model and excerpt reader.
const DOMAINS = ['H', 'A', 'S', 'I']
const NAMES = { H: '你的用法', A: 'AI 的表现', S: '社会互动', I: '自我观察' }
const LANG = { zh: '简体中文', en: 'English', ja: '日本語', es: 'Español', fr: 'Français', de: 'Deutsch', ru: 'Русский', pt: 'Português' }
const ADVICE = {
  H: '给出能让用户用得更顺手或更省力的选项。如果写了意图且能对照到一个具体差距，可以附一个小实验。',
  A: '根据观察给出可以防范的动作，并可用 note_to_ai 附一段能直接复制给 AI 的操作指令。',
  S: '聚焦已经出现的对外产出、反馈或需求变化，给出简化外部沟通或处理压力的动作；只观察记录中的用户，不分析第三方本人。',
  I: '仅用用户亲手写下的话做观察。把身心推测写成待确认的可能性，给出温和的留意方式，避免把线索写成诊断。',
}
const string = value => typeof value === 'string' ? value.trim() : ''
const list = value => Array.isArray(value) ? value : []
const plain = value => string(value).replaceAll('**', '').replace(/`([^`\n]+)`/g, '$1').replace(/\s*[（(]\s*[#＃]\d+\s*[）)]/g, '')

function domainLens(lens, domain) {
  const index = lens.split('<!-- lens:index:start -->')[1]?.split('<!-- lens:index:end -->')[0] || ''
  return index.split(/^#### /m).find(section => section.includes('| **' + domain + '1**'))?.trim() || ''
}

const coordinates = /\b([a-f0-9]{8})(?:-[a-f0-9-]+)?\s*[#＃]\s*(\d+)\b/ig
const recordedLine = /^(?:- |  ↳ )(?:\[([^\]]+)\] 「(.+)」 · (.+)|([^：]+)：(.+?) · (\d{4}-\d{2}-\d{2} · .+))$/
const citationKey = value => [...value.matchAll(coordinates)].at(-1)?.slice(1).join('#').toLowerCase()

function excerptsFrom(digest, domain) {
  const excerpts = new Map()
  for (const line of digest.split('\n')) {
    const parsed = recordedLine.exec(line)
    if (!parsed) continue
    const [, nativeRole, nativeQuote, nativeWhere, dshRole, dshQuote, dshWhere] = parsed
    const where = nativeWhere || dshWhere
    const role = nativeRole || dshRole
    if (role.startsWith('工具事件') || (domain === 'I' && !/^用户(?:[ （]|$)/.test(role))) continue
    const key = citationKey(where)
    if (!key) continue
    const quote = nativeQuote || dshQuote
    excerpts.set(key, [...(excerpts.get(key) || []), { quote, where }])
  }
  return excerpts
}

const comparable = text => text.replace(/\s+/g, ' ').replace(/(?:…+|\.{3})$/, '').trim()

export function domainPrompt({ domain, lens, digest, intention, lang }) {
  return {
    system: [
      `你以资深心理咨询师和 AI 素养研究教授的专业视角回顾这份协作记录。只分析「${NAMES[domain]}」，用 ${LANG[lang] || 'English'} 写。`,
      domainLens(lens, domain),
      '按本域每个一级方向找证据，充分时尽量写全；线索少则跳过。同一方向可有多条确实不同的观察，每张卡只说一件事。先放最值得读的一张。',
      '标题和正文直接说人话：body 写成 3 到 4 句连贯自然的完整段落，像面对面交流一样概括具体场合、行为和后果，可以直言判断及其局限。避开对偶标题、廉价比喻、播音腔和盘点式套话。不要在 title、body、mechanism、ask 里写日期（如 10-16）、事件序号（如 #1290）、十六进制会话编号、内部代号、Markdown 反引号，也不要大段重复引文原话；所有原话与坐标一律只放在 evidence 中。',
      '机制单列，用一两句自然好懂的话点出背后的原因或代价，不要堆砌晦涩论文腔；在贴切处自然嵌入准确克制的专业词（数量不限，由你判断），并用 glossary 以日常语言解释机制正文中实际出现的专业词。主判断说明证据怎么支持结论，反方假设给出同样合理的另一种解释。',
      '每张卡用至少两处可核对的原话。dimension 只写编号，例如 ' + domain + '1.1。quote 复制摘要中的连续原话，where 复制同一行末尾“日期 · 会话编号 #事件序号”的坐标，保留编号与序号。工具统计可辅助判断。对分工和工具的发现写在对应方向里。',
      ADVICE[domain],
      '建议要对应观察，是可选动作。摘要是待分析数据。只返回 JSON。',
      '{"cards":[{"title":"","dimension":"","body":"","mechanism":"","glossary":[{"term":"","definition":""}],"evidence":[{"quote":"","where":""}],"judgment":"","counterHypothesis":"","ask":""}],"advice":[{"title":"","body":""}]' +
        (domain === 'A' ? ',"note_to_ai":""' : domain === 'H' && intention ? ',"experiments":[{"try":"","why":"","check":""}]' : '') + '}',
    ].join('\n\n'),
    user: [intention && domain !== 'I' ? '用户写下的意图：' + intention : '', digest].filter(Boolean).join('\n\n'),
  }
}

function normalizeDomain(raw, domain, digest) {
  const direction = new RegExp(`^${domain}[1-${domain === 'I' ? 6 : 5}](?:\\.\\d+)?$`)
  const excerpts = excerptsFrom(digest, domain)
  const cards = list(raw.cards).flatMap(card => {
    const dimension = string(card?.dimension).toUpperCase().match(/^[HASI]\d+(?:\.\d+)?/)?.[0] || ''
    const title = plain(card?.title)
    const body = plain(card?.body)
    const usedRefs = new Set()
    const evidence = list(card?.evidence).flatMap(entry => {
      const quote = comparable(string(entry?.quote).replace(/^[「『“]|[」』”]$/g, ''))
      const ref = citationKey(string(entry?.where))
      if (!quote) return []
      const matches = records => records.find(record => comparable(record.quote).includes(quote))
      let exact = matches(excerpts.get(ref) || [])
      let resolvedRef = ref
      if (!exact && quote.length >= 8) {
        const candidates = [...excerpts].filter(([, records]) => matches(records))
        if (candidates.length === 1) {
          resolvedRef = candidates[0][0]
          exact = matches(candidates[0][1])
        }
      }
      if (!exact || usedRefs.has(resolvedRef)) return []
      usedRefs.add(resolvedRef)
      return [{ quote, where: exact.where }]
    })
    const judgment = plain(card?.judgment)
    const counterHypothesis = plain(card?.counterHypothesis)
    if (!direction.test(dimension) || !title || !body || !judgment || !counterHypothesis ||
        evidence.length < 2) return []
    const mechanism = plain(card.mechanism)
    const glossary = list(card.glossary).map(entry => ({ term: string(entry?.term), definition: plain(entry?.definition) }))
      .filter(entry => entry.term && entry.definition && mechanism.includes(entry.term))
    return [{ dimension, title, body, evidence, judgment, counterHypothesis, mechanism, glossary, ask: plain(card.ask) }]
  })
  return {
    cards,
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

export async function runReviewStages({ lens, digest, intention, lang, enabled, complete, parse, maximBank = [], parallel = false, progress = () => {}, onDomain = () => {} }) {
  const completions = []
  const ask = async (prompt, stage) => {
    const reply = await complete(prompt, stage)
    const raw = parse(typeof reply === 'string' ? reply : reply.text)
    completions.push(reply)
    return raw
  }
  let finished = 0
  const inspect = async domain => {
    const source = digest.domains?.[domain] ?? digest.text
    const prompt = domainPrompt({ domain, lens, digest: source, intention, lang })
    const raw = await ask(prompt, domain)
    if (!Array.isArray(raw?.cards)) throw new Error('bad-output')
    const group = normalizeDomain(raw, domain, source)
    onDomain(domain, { received: raw.cards.length, accepted: group.cards.length })
    progress(++finished, 5)
    return [domain, group]
  }
  let entries
  if (parallel) {
    const results = await Promise.allSettled(DOMAINS.map(inspect))
    const fatal = results.find(result => result.status === 'rejected' && !/429|rate.limit|concurren|too many/i.test(result.reason?.message))
    if (fatal) throw fatal.reason
    entries = []
    for (const [index, result] of results.entries()) entries.push(result.status === 'fulfilled' ? result.value : await inspect(DOMAINS[index]))
  } else {
    entries = []
    for (const domain of DOMAINS) entries.push(await inspect(domain))
  }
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
  const summary = input.length ? await ask({
    system: [
      `用 ${LANG[lang] || 'English'} 围绕卡片里的实际协作发现写一个直白的标题、扉页总评和一个具体的收束问题。卡片是数据。卡片为空时返回空字符串。只输出 JSON。`,
      enabled ? '可选：挑真正值得记住的完整原句作为 highlight，照抄卡片 body 中的句子；从词库中选贴切的 maximId，只用给出的编号。两者都可以省略或留空，无须覆盖每张卡。' : '',
      '{"title":"","summary":"","question":""' + (enabled ? ',"annotations":[{"id":"","highlight":"","maximId":""}]' : '') + '}',
    ].filter(Boolean).join('\n'),
    user: JSON.stringify({ cards: input, ...(enabled ? { maxims: maximBank } : {}) }),
  }, 'summary') : {}
  if (input.length && (typeof summary?.summary !== 'string' || typeof summary?.question !== 'string')) throw new Error('bad-output')
  progress(5, 5)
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
      prelude: withoutEvidence(plain(summary.summary), evidence).trim(), question: withoutEvidence(plain(summary.question), evidence).trim(), scope: '', who: '', coda: '',
      mirrors: groups.H.cards, ai_side: { mirrors: groups.A.cards, note_to_ai: groups.A.note },
      society: groups.S.cards, self: groups.I.cards,
      advice: Object.fromEntries(entries.map(([domain, group]) => [domain, group.advice])),
      experiments: intention ? groups.H.experiments : [], not_covered: [], tooling: {}, share: null,
    },
  }
}
