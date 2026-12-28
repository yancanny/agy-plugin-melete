// 复用图谱、提示词和报告格式。模型调用与保存由 Antigravity 适配层负责。
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { freeReviewPlainText, normalizeFreeReview } from './free-review.mjs'
import { aiLetterPlainText } from './ai-letter.js'
import { filterMemoryForExport } from './memory-space.js'

const LENS_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'lens', 'lens-for-chat.md')

export function loadLens() {
  const text = readFileSync(LENS_FILE, 'utf8')
  const version = /照见图谱\s+(\d+\.\d+\.\d+)/.exec(text)?.[1] ?? '0.0.0'
  return { text, version }
}

const MAXIM_BANK = {
  china: [
    { d: 'H1.1', text: '凡事预则立，不预则废。', from: '中国 · 《礼记·中庸》', enText: 'In all things, preparation brings success; without it, things fall apart.', enFrom: 'Ancient China · Book of Rites' },
    { d: 'H1.2', text: '天下难事，必作于易；天下大事，必作于细。', from: '中国 · 《道德经》', enText: 'Difficult things in the world begin from what is easy; great things begin from what is small.', enFrom: 'Ancient China · Tao Te Ching' },
    { d: 'H1.3', text: '辞达而已矣。', from: '中国 · 《论语·卫灵公》', enText: 'In words, it is enough that they convey the meaning.', enFrom: 'Ancient China · The Analects' },
    { d: 'H1.3', text: '工欲善其事，必先利其器。', from: '中国 · 《论语·卫灵公》', enText: 'A craftsman who wishes to do good work first sharpens his tools.', enFrom: 'Ancient China · The Analects' },
    { d: 'H1.4', text: '大匠诲人，必以规矩。', from: '中国 · 《孟子·告子上》', enText: 'A master craftsman teaches others by compass and square.', enFrom: 'Ancient China · Mencius' },
    { d: 'H1.4', text: '一张一弛，文武之道也。', from: '中国 · 《礼记·杂记下》', enText: 'Now taut, now relaxed — such is the way of Wen and Wu.', enFrom: 'Ancient China · Book of Rites' },
    { d: 'H2.1', text: '博学之，审问之，慎思之，明辨之。', from: '中国 · 《礼记·中庸》', enText: 'Study widely, question closely, think carefully, discern clearly.', enFrom: 'Ancient China · Book of Rites' },
    { d: 'H2.2', text: '尽信《书》，则不如无《书》。', from: '中国 · 《孟子·尽心下》', enText: 'To believe the book in every word is worse than having no book at all.', enFrom: 'Ancient China · Mencius' },
    { d: 'H2.2', text: '多闻阙疑，慎言其余。', from: '中国 · 《论语·为政》', enText: 'Hear much, set aside what is doubtful, and speak cautiously of the rest.', enFrom: 'Ancient China · The Analects' },
    { d: 'H2.3', text: '如切如磋，如琢如磨。', from: '中国 · 《诗经·卫风·淇奥》', enText: 'Like bone cut and smoothed, like jade carved and polished.', enFrom: 'Ancient China · Book of Odes' },
    { d: 'H2.4', text: '慎终如始，则无败事。', from: '中国 · 《道德经》', enText: 'Be as careful at the end as at the beginning, and nothing will go awry.', enFrom: 'Ancient China · Tao Te Ching' },
    { d: 'H3.3', text: '君子生非异也，善假于物也。', from: '中国 · 《荀子·劝学》', enText: 'The wise are no different by birth; they are skilled at borrowing the strength of things.', enFrom: 'Ancient China · Xunzi' },
    { d: 'H3.4', text: '物物而不物于物。', from: '中国 · 《庄子·山木》', enText: 'Make use of things, without being used by things.', enFrom: 'Ancient China · Zhuangzi' },
    { d: 'H4', text: '温故而知新，可以为师矣。', from: '中国 · 《论语·为政》', enText: 'Reviewing the old and learning the new — in this one finds a teacher.', enFrom: 'Ancient China · The Analects' },
    { d: 'A1', text: '君子和而不同。', from: '中国 · 《论语·子路》', enText: 'The noble harmonize without merely echoing.', enFrom: 'Ancient China · The Analects' },
    { d: 'A2', text: '知人者智，自知者明。', from: '中国 · 《道德经》', enText: 'Knowing others is wisdom; knowing oneself is clarity.', enFrom: 'Ancient China · Tao Te Ching' },
  ],
  greece: [
    { d: 'H1', text: '认识你自己。', from: '古希腊 · 德尔斐箴言', enText: 'Know thyself.', enFrom: 'Ancient Greece · Delphic Maxim' },
    { d: 'H1.1', text: '良好的开端，乃是事情的一半。', from: '古希腊 · 柏拉图《法律篇》', enText: 'The beginning is half of the whole.', enFrom: 'Ancient Greece · Plato, Laws' },
    { d: 'H2.2', text: '眼睛是比耳朵更准确的见证人。', from: '古希腊 · 赫拉克利特《残篇》', enText: 'Eyes are more accurate witnesses than ears.', enFrom: 'Ancient Greece · Heraclitus, Fragments' },
    { d: 'H2.3', text: '凡事皆有度。', from: '古希腊 · 德尔斐箴言', enText: 'Measure in all things.', enFrom: 'Ancient Greece · Delphic Maxim' },
    { d: 'A1', text: '能听进不同声音的人，方显明智。', from: '古希腊 · 欧里庇得斯', enText: 'Wise is the one who listens to more than one voice.', enFrom: 'Ancient Greece · Euripides' },
    { d: 'A2', text: '常怀省察之心，方知所行之路。', from: '古希腊 · 苏格拉底（《申辩篇》）', enText: 'An examined life illuminates the path ahead.', enFrom: 'Ancient Greece · Socrates, Apology' },
  ],
  rome: [
    { d: 'H1.1', text: '不知道驶向哪个港口的人，吹什么风都不顺。', from: '古罗马 · 塞涅卡《道德书简》', enText: 'If one does not know to which port one is sailing, no wind is favorable.', enFrom: 'Ancient Rome · Seneca, Letters' },
    { d: 'H1.4', text: '从容赶路。', from: '古罗马 · 奥古斯都箴言', enText: 'Make haste slowly.', enFrom: 'Ancient Rome · Augustus (Festina lente)' },
    { d: 'H2.2', text: '兼听双方之言。', from: '古罗马 · 塞涅卡《美狄亚》', enText: 'Hear the other side as well.', enFrom: 'Ancient Rome · Seneca, Medea' },
    { d: 'H3', text: '人随时可以退回自己的内心，那里最是安静。', from: '古罗马 · 马可·奥勒留《沉思录》', enText: 'Nowhere can one find a quieter retreat than in one’s own soul.', enFrom: 'Ancient Rome · Marcus Aurelius, Meditations' },
    { d: 'A1', text: '坦率的真话，胜过顺耳的赞美。', from: '古罗马 · 西塞罗《论友谊》', enText: 'Candid truth serves better than sweet flattery.', enFrom: 'Ancient Rome · Cicero, On Friendship' },
    { d: 'A2', text: '先分辨哪些事由自己做主，哪些事不由自己做主。', from: '古罗马 · 爱比克泰德《手册》', enText: 'Some things are up to us, and some things are not.', enFrom: 'Ancient Rome · Epictetus, Enchiridion' },
  ],
  egypt: [
    { d: 'H1.3', text: '好的言辞比绿宝石更难寻，却也能在磨石旁找到。', from: '古埃及 · 《普塔霍特普箴言》', enText: 'Good speech is more hidden than emerald, yet it may be found by the grindstones.', enFrom: 'Ancient Egypt · Maxims of Ptahhotep' },
    { d: 'H2.1', text: '静心倾听的人，能走进话语深处。', from: '古埃及 · 《普塔霍特普箴言》', enText: 'He who listens well enters into the heart of speech.', enFrom: 'Ancient Egypt · Maxims of Ptahhotep' },
    { d: 'H2.4', text: '掌舵之人，目光常在水流前方。', from: '古埃及 · 《阿蒙涅莫普教诲》', enText: 'The pilot keeps his eyes upon the waters ahead.', enFrom: 'Ancient Egypt · Instruction of Amenemope' },
    { d: 'A1', text: '心若如天平，便不会因轻重之言而倾斜。', from: '古埃及 · 《阿蒙涅莫普教诲》', enText: 'Let your heart be steady as the balance scales.', enFrom: 'Ancient Egypt · Instruction of Amenemope' },
    { d: 'A2', text: '对未曾亲眼核实的事，且留一分审慎。', from: '古埃及 · 《阿尼教诲》', enText: 'Keep a measure of caution for what you have not yet seen.', enFrom: 'Ancient Egypt · Instruction of Ani' },
  ],
  babylon: [
    { d: 'H1.2', text: '三股拧成的绳子，不易折断。', from: '古巴比伦 · 《吉尔伽美什史诗》', enText: 'A three-ply cord is not easily broken.', enFrom: 'Ancient Babylon · Epic of Gilgamesh' },
    { d: 'H1.4', text: '早早动身的人，会在日落前看清道路。', from: '古巴比伦 · 《苏美尔谚语》', enText: 'He who sets out early sees the road clearly before dusk.', enFrom: 'Ancient Mesopotamia · Sumerian Proverbs' },
    { d: 'H2.2', text: '未经称量的银子，还不算定数。', from: '古巴比伦 · 《苏美尔谚语》', enText: 'Silver unweighed is not yet a settled account.', enFrom: 'Ancient Mesopotamia · Sumerian Proverbs' },
    { d: 'H2.3', text: '泥板未干之前，字迹随时可以重修。', from: '古巴比伦 · 《苏美尔谚语》', enText: 'While the clay tablet is still moist, the script can be reshaped.', enFrom: 'Ancient Mesopotamia · Sumerian Proverbs' },
    { d: 'A', text: '言语如火，看清风向再添柴。', from: '古巴比伦 · 《阿希卡尔箴言》', enText: 'Words are like fire; know the wind before adding wood.', enFrom: 'Ancient Mesopotamia · Words of Ahiqar' },
  ],
  india: [
    { d: 'H1.1', text: '人心中怀着怎样的志向，便会走向怎样的行动。', from: '古印度 · 《奥义书》', enText: 'As is one’s deep resolve, so becomes one’s deed.', enFrom: 'Ancient India · Upanishads' },
    { d: 'H1.4', text: '专注于眼前的行动，心便安定。', from: '古印度 · 《薄伽梵歌》', enText: 'Set your heart upon the work at hand, and the mind stays steady.', enFrom: 'Ancient India · Bhagavad Gita' },
    { d: 'H2.2', text: '如金匠试金：先炼、先切、先磨，而后采信。', from: '古印度 · 《古印哲箴言》', enText: 'As a goldsmith tests gold by fire, cutting, and rubbing, so examine words before accepting them.', enFrom: 'Ancient India · Classical Maxim' },
    { d: 'H3.4', text: '智慧如缰绳，心意如骏马，御者清醒方能致远。', from: '古印度 · 《卡塔奥义书》', enText: 'Know the self as the rider, the intellect as the charioteer, and the mind as the reins.', enFrom: 'Ancient India · Katha Upanishad' },
    { d: 'A', text: '良匠制箭，使其笔直；智者调心，使其清明。', from: '古印度 · 《法句经》', enText: 'Fletchers straighten arrows; the wise steady their own minds.', enFrom: 'Ancient India · Dhammapada' },
  ],
  maya: [
    { d: 'H1.1', text: '愿所有人都站起来，不让一个人落在后面。', from: '玛雅 · 《波波尔·乌》', enText: 'Let all rise up, let no one be left behind.', enFrom: 'Maya · Popol Vuh' },
    { d: 'H2.1', text: '他们的目光看得很远，他们认识了世间的一切。', from: '玛雅 · 《波波尔·乌》', enText: 'Their sight reached far; they came to know all that is in the world.', enFrom: 'Maya · Popol Vuh' },
    { d: 'H4', text: '我们真心感谢你们，两次、三次地感谢！', from: '玛雅 · 《波波尔·乌》', enText: 'Truly we thank you, twice, three times!', enFrom: 'Maya · Popol Vuh' },
    { d: 'A2', text: '所有的月、所有的年、所有的日、所有的风，都在行走，也终将过去。', from: '玛雅 · 《楚马耶尔的奇兰·巴兰》', enText: 'Every moon, every year, every day, every wind walks on and passes away.', enFrom: 'Maya · Chilam Balam of Chumayel' },
  ],
  inca: [
    { d: 'H1.1', text: '莫偷盗，莫说谎，莫懒惰。', from: '古印加 · 三戒（Ama sua, ama llulla, ama quella）', enText: 'Do not steal, do not lie, do not be lazy.', enFrom: 'Inca · Triad (Ama sua, ama llulla, ama quella)' },
    { d: 'A1', text: '你在哪里？在上方，在下方，还是在四周？', from: '古印加 · 《维拉科查颂歌》', enText: 'Where are you? Above? Below? Or all around?', enFrom: 'Inca · Hymn to Viracocha' },
    { d: 'A', text: '今天我帮你，明天你帮我。', from: '安第斯 · 互惠传统（Ayni）', enText: 'Today for you, tomorrow for me.', enFrom: 'Andes · Tradition of ayni' },
  ],
}

export function pickMaxim(m, idx = 0, seed = '', region = '', lang = 'zh') {
  if (m?.maxim && typeof m.maxim.text === 'string' && m.maxim.text.trim()) {
    return { text: m.maxim.text.trim(), from: typeof m.maxim.from === 'string' ? m.maxim.from.trim() : '' }
  }
  const home = MAXIM_BANK[region] ? region : (lang === 'zh' ? 'china' : 'greece')
  const others = Object.keys(MAXIM_BANK).filter(k => k !== home)
  const raw = `${seed}#${idx}#${m?.dimension || ''}#${m?.title || ''}`
  let h = 2166136261
  for (let i = 0; i < raw.length; i++) h = Math.imul(h ^ raw.charCodeAt(i), 16777619) >>> 0
  // 保证至少 50% 是用户所在地区最接近的古文化（偶数序号必选本土文化，奇数序号也有概率选本土）
  const useHome = (idx % 2 === 0) || (h % 4 === 0)
  const culture = useHome ? home : others[(h >>> 3) % others.length]
  const bank = MAXIM_BANK[culture] || MAXIM_BANK.china
  const code = (/^[A-Z]\d+(\.\d+)?/.exec(String(m?.dimension || '').trim()) || [''])[0]
  const shortCode = code.slice(0, 2)
  const domCode = code.slice(0, 1)
  const exact = code ? bank.filter(x => x.d === code) : []
  const mid = !exact.length && shortCode ? bank.filter(x => x.d === shortCode || x.d.startsWith(shortCode)) : []
  const broad = !exact.length && !mid.length && domCode ? bank.filter(x => x.d.startsWith(domCode)) : []
  const pool = exact.length ? exact : mid.length ? mid : broad.length ? broad : bank
  const item = pool[(h >>> 5) % pool.length]
  const isZh = lang === 'zh'
  return { text: isZh ? item.text : item.enText, from: isZh ? item.from : item.enFrom }
}

export function reviewMaxims(lang) {
  return Object.entries(MAXIM_BANK).flatMap(([culture, entries]) => entries.map((quote, index) => ({
    id: culture + '-' + index,
    text: lang === 'zh' ? quote.text : quote.enText,
    from: lang === 'zh' ? quote.from : quote.enFrom,
  }))).filter(quote => quote.text && quote.from)
}

/**
 * 输出被截断时的修复：退回到最后一个"完整的值"结束的位置，再按顺序补上缺的括号。
 * 能救回已经写完的几面镜子；救不回就照常报错。
 */
function repairJson(s) {
  const stack = []
  let inStr = false
  let esc = false
  let lastSafe = -1
  let safeStack = []
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (inStr) {
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') inStr = true
    else if (c === '{' || c === '[') stack.push(c)
    else if (c === '}' || c === ']') {
      stack.pop()
      lastSafe = i
      safeStack = [...stack]
    } else if (c === ',' && stack.length) {
      lastSafe = i - 1
      safeStack = [...stack]
    }
  }
  if (lastSafe < 0) return null
  const closers = safeStack.reverse().map(c => (c === '{' ? '}' : ']')).join('')
  return s.slice(0, lastSafe + 1).replace(/,\s*$/, '') + closers
}

export function extractJson(text) {
  const fenced = /```(?:json)?\s*([\s\S]*?)(?:```|$)/.exec(text)
  const body = fenced ? fenced[1] : text
  const start = body.indexOf('{')
  if (start < 0) throw new Error('model returned no JSON')
  const tail = body.slice(start)
  const end = tail.lastIndexOf('}')
  if (end >= 0) {
    try { return JSON.parse(tail.slice(0, end + 1)) } catch { /* 可能被截断，下面再试 */ }
  }
  const repaired = repairJson(tail)
  if (repaired) {
    try { return JSON.parse(repaired) } catch { /* 修不好 */ }
  }
  throw new Error('model returned no JSON')
}

const arr = v => (Array.isArray(v) ? v : [])
const str = v => (typeof v === 'string' ? v : '')

function cleanPrivacyText(s) {
  if (typeof s !== 'string') return ''
  return s
    .replace(/\[(?:邮箱|电话|密钥|长串|项目|出处|密码|私密|token|key|secret)[^\]]*\]/gi, '')
    .replace(/[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+/g, '')
    .replace(/(?:\+?\d{1,4}[-.\s]?)?(?:\(?\d{2,4}\)?[-.\s]?)?\d{3,4}[-.\s]?\d{3,5}\b/g, '')
    .replace(/\b[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\b/g, '')
    .replace(/\b[0-9a-fA-F]{6,}\b/g, '')
    .replace(/#\d+\b/g, '')
    .replace(/(?:[A-Za-z]:)?[\/\\~](?:[^\s\/\\:*?"<>|\r\n]+[\/\\])+[^\s\/\\:*?"<>|\r\n]*/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function cleanMirror(m) {
  return {
    eventTitle: str(m?.eventTitle),
    title: str(m?.title),
    body: str(m?.body),
    dimension: str(m?.dimension),
    seen: str(m?.seen),
    evidence: arr(m?.evidence).map(e => ({ quote: str(e?.quote), where: str(e?.where) })).filter(e => e.quote),
    readings: arr(m?.readings)
      .map(r => (typeof r === 'string' ? { by: '', text: r } : { by: ['you', 'ai', 'thing'].includes(r?.by) ? r.by : '', text: str(r?.text) }))
      .filter(r => r.text),
    ask: str(m?.ask),
    maxim: m?.maxim && str(m.maxim.text) ? { text: str(m.maxim.text), from: str(m.maxim.from) } : null,
  }
}

function cleanShare(s) {
  if (!s || typeof s !== 'object') return null
  return {
    headline: cleanPrivacyText(str(s.headline)),
    lines: arr(s.lines).map(str).map(cleanPrivacyText).filter(Boolean).slice(0, 3),
    practices: arr(s.practices).map(str).map(cleanPrivacyText).filter(Boolean).slice(0, 3),
    moment: cleanPrivacyText(str(s.moment)),
    split: {
      mine: arr(s.split?.mine).map(str).map(cleanPrivacyText).filter(Boolean).slice(0, 3),
      ai: arr(s.split?.ai).map(str).map(cleanPrivacyText).filter(Boolean).slice(0, 3),
    },
    ai_note: cleanPrivacyText(str(s.ai_note)),
    closing: cleanPrivacyText(str(s.closing)),
  }
}

/** 把模型的输出整理成固定的结构；缺的字段补空，多余的字段丢掉。 */
export function normalize(raw, opts = {}) {
  const { region = '', lang = 'zh', seed = '' } = opts
  let seq = 0
  const withMaxim = m => {
    const c = cleanMirror(m)
    if (!c.maxim) c.maxim = pickMaxim(c, seq++, seed || str(raw?.title), region, lang)
    else seq++
    return c
  }
  const allowedMirror = m => m.title && !/^I\d/i.test(m.dimension)
  const toolMirror = (value, domain) => {
    const mirror = cleanMirror(value)
    return mirror.title && mirror.evidence.length >= 2 && mirror.dimension.startsWith(domain) ? withMaxim(mirror) : null
  }
  return {
    title: str(raw?.title),
    prelude: str(raw?.prelude),
    scope: str(raw?.scope),
    who: str(raw?.who),
    mirrors: arr(raw?.mirrors).map(cleanMirror).filter(allowedMirror).map(withMaxim),
    ai_side: {
      mirrors: arr(raw?.ai_side?.mirrors).map(cleanMirror).filter(allowedMirror).map(withMaxim),
      note_to_ai: str(raw?.ai_side?.note_to_ai),
    },
    society: arr(raw?.society).map(cleanMirror).filter(allowedMirror).map(withMaxim),
    tooling: {
      human: toolMirror(raw?.tooling?.human, 'H'),
      ai: toolMirror(raw?.tooling?.ai, 'A'),
      society: toolMirror(raw?.tooling?.society, 'S'),
    },
    question: str(raw?.question),
    coda: str(raw?.coda),
    experiments: arr(raw?.experiments).map(e => ({ try: str(e?.try), why: str(e?.why), check: str(e?.check) })).filter(e => e.try).slice(0, 2),
    methodIdeas: arr(raw?.methodIdeas).map(idea => ({
      name: str(idea?.name).slice(0, 120), why: str(idea?.why).slice(0, 360),
      try: str(idea?.try).slice(0, 360), url: /^https?:\/\//i.test(str(idea?.url)) ? str(idea.url).slice(0, 600) : '',
    })).filter(idea => idea.name && idea.why).slice(0, 5),
    not_covered: arr(raw?.not_covered).map(str).filter(Boolean).slice(0, 6),
    share: cleanShare(raw?.share),
  }
}

export function hasReviewContent(review) {
  const mirrors = [review?.mirrors, review?.ai_side?.mirrors, review?.society]
  return mirrors.some(group => Array.isArray(group) && group.some(mirror => str(mirror?.title))) ||
    ['human', 'ai', 'society'].some(domain => str(review?.tooling?.[domain]?.title))
}

function mirrorMd(m) {
  const lines = [`### ${m.title}`, '']
  if (m.dimension) lines.push(`- 维度：${m.dimension}`)
  if (m.body) lines.push('', m.highlight ? m.body.replace(m.highlight, '**' + m.highlight + '**') : m.body, '')
  if (m.seen) lines.push(`- 简单说：${m.seen}`)
  if (m.mechanism) lines.push('', m.mechanism, '')
  for (const term of m.glossary || []) lines.push(`- ${term.term}：${term.definition}`)
  if (m.judgment) lines.push(`- 判断依据 / Basis for the judgment: ${m.judgment}`)
  if (m.counterHypothesis) lines.push(`- 另一种解释 / Another explanation: ${m.counterHypothesis}`)
  for (const e of m.evidence || []) {
    const identity = [e.identity?.host, e.identity?.agent, e.identity?.model].filter(Boolean).join(' · ')
    lines.push(`- 出处：「${e.quote}」 · ${e.where}${identity ? ' · ' + identity : ''}`)
  }
  const byName = { you: '你的动机', ai: 'AI 的动机', thing: '事情本身的因素', '': '可能的动机' }
  for (const r of m.readings || []) lines.push(`- ${byName[r.by ?? '']}：${typeof r === 'string' ? r : r.text}`)
  if (m.ask) lines.push(`- ${m.ask}`)
  if (m.maxim?.text) lines.push(`- 名言：「${m.maxim.text}」${m.maxim.from ? `—— ${m.maxim.from}` : ''}`)
  lines.push('')
  return lines.join('\n')
}

/** 给人看的 Markdown 版本；和 JSON 存在一起，不依赖插件也能打开。 */
export function toMarkdown(review) {
  const { meta } = review
  const out = [
    '---',
    `format: ${meta.format}`,
    `lens: ${meta.lens}`,
    `range: ${meta.range}`,
    `by: ${meta.by}`,
    `sources: [${meta.sources.join(', ')}]`,
    '---',
    '',
    `# ${review.title || 'Melete'}`,
    '',
    `> ${review.scope}`,
    ...(Number.isInteger(meta.stats?.sampledSessions) && Number.isInteger(meta.stats.withUserInput) ? [
      meta.lang === 'zh'
        ? `> 所选范围内有 ${meta.stats.withUserInput} 段会话，复盘参考了其中 ${meta.stats.sampledSessions} 段的片段。`
        : `> This review used excerpts from ${meta.stats.sampledSessions} of ${meta.stats.withUserInput} conversations in the selected range.`,
    ] : []),
    `> ${review.who}`,
    '',
    ...(review.prelude ? [review.prelude, ''] : []),
  ]
  const mem = filterMemoryForExport(review, { includeSelf: true })
  if (mem) {
    out.push('## 记忆空间 / Memory space', '')
    if (mem.headline) out.push(`### ${mem.headline}`, '')
    if (mem.lead) out.push(mem.lead, '')
    for (const th of mem.threads || []) {
      out.push(`- **${th.title}**${th.span ? `（${th.span}）` : ''}：${th.summary}${th.userNote ? ` · 注：${th.userNote}` : ''}`)
      for (const b of th.beats || []) out.push(`  - ${b.date ? b.date + ' · ' : ''}${b.label}${b.note ? '：' + b.note : ''}`)
    }
    for (const dr of mem.drawers || []) out.push(`- [支线] **${dr.title}**${dr.span ? `（${dr.span}）` : ''}：${dr.summary}${dr.userNote ? ` · 注：${dr.userNote}` : ''}`)
    for (const wk of mem.works || []) out.push(`- [成品] **${wk.title}**${wk.date ? `（${wk.date}）` : ''}：${wk.outcome}${wk.userNote ? ` · 注：${wk.userNote}` : ''}`)
    for (const st of mem.stages || []) out.push(`- [阶段] ${st.when ? `${st.when} · ` : ''}**${st.word}**${st.note ? `：${st.note}` : ''}`)
    for (const sc of mem.scraps || []) out.push(`- [小笺] **${sc.title}**：${sc.note}${sc.userNote ? ` · 注：${sc.userNote}` : ''}`)
    for (const oe of mem.openEnds || []) out.push(`- [未完] **${oe.title}**${oe.where ? `（${oe.where}）` : ''}：${oe.note}`)
    out.push('')
  }
  if (review.domainProfiles && typeof review.domainProfiles === 'object') {
    const dpLines = ['H', 'A', 'S'].flatMap(k => {
      const p = review.domainProfiles[k]
      if (!p?.archetype) return []
      return [`- **${k} · ${p.archetype}**${p.code ? `（${p.code}）` : ''}${p.tagline ? `：${p.tagline}` : ''}`]
    })
    if (dpLines.length) out.push('## 三域定调 / Domain Profiles', '', ...dpLines, '')
  }
  out.push(...review.mirrors.map(mirrorMd))
  if (review.ai_side.mirrors.length || review.ai_side.note_to_ai) {
    out.push('## AI', '', ...review.ai_side.mirrors.map(mirrorMd))
    if (review.ai_side.note_to_ai) out.push(`> ${review.ai_side.note_to_ai}`, '')
  }
  if (review.society.length) out.push('## Society', '', ...review.society.map(mirrorMd))
  const tools = Object.values(review.tooling || {}).filter(Boolean)
  if (tools.length) out.push('## Tools', '', ...tools.map(mirrorMd))

  for (const [domain, items] of Object.entries(review.advice || {})) {
    if (domain === 'I' || !items.length) continue
    const headings = meta.lang === 'zh'
      ? { H: '优化建议', A: '风险防范', S: '外部应对', I: '健康与心理提示' }
      : { H: 'Using AI more easily', A: 'Risk prevention', S: 'Working with others', I: 'Health and wellbeing' }
    out.push('## ' + headings[domain], '', ...items.flatMap(item => [item.title ? '### ' + item.title : '', item.body, '']))
  }
  for (const [domain, label] of Object.entries({ H: '你的用法 / How you use AI', A: 'AI 的表现 / How AI performed', S: '社会互动 / Social interaction' })) {
    if (review.chapterQuestions?.[domain]) out.push(`## ${label} · ?`, '', review.chapterQuestions[domain], '')
  }
  if (review.question) out.push('## ?', '', review.question, '')
  if (review.experiments.length) {
    out.push('## Try', '')
    for (const e of review.experiments) out.push(`- ${e.try}（${e.why}）→ ${e.check}`)
    out.push('')
  }
  if (review.share) {
    out.push('## 分享文案 (Share)', '')
    if (review.share.headline) out.push(`> ${review.share.headline}`, '')
    if (review.share.lines?.length) out.push(...review.share.lines.map(line => `> ${line}`), '')
    if (review.share.practices?.length) out.push(...review.share.practices.map(p => `- 做法：${p}`))
    if (review.share.moment) out.push(`- 瞬间：${review.share.moment}`)
    if (review.share.closing) out.push(`- 落款：${review.share.closing}`)
    out.push('')
  }
  if (review.coda) out.push(review.coda, '')
  if (Array.isArray(review.methodIdeas) && review.methodIdeas.length) {
    out.push('## 方法想法 (Method ideas)', '')
    for (const idea of review.methodIdeas) {
      out.push(`- ${idea.name}：${idea.why}${idea.try ? ' · ' + idea.try : ''}${idea.url ? ' · ' + idea.url : ''}`)
    }
    out.push('')
  }
  if (meta.nativeUsage) {
    const { input, output, cached, calls, totalCalls } = meta.nativeUsage
    const partial = calls && calls !== totalCalls ? ` · ${calls}/${totalCalls}` : ''
    out.push(meta.lang === 'zh'
      ? `实测 token · 输入 ${input} · 输出 ${output}${cached > 0 ? ' · 缓存读取 ' + cached : ''}${partial}`
      : `Measured tokens · input ${input} · output ${output}${cached > 0 ? ' · cache read ' + cached : ''}${partial}`, '')
  }
  if (review.aiLetter && review.aiLetter.scope === 'public') {
    const letterText = aiLetterPlainText(review.aiLetter)
    if (letterText) out.push('', '## AI 的信 / Letter from AI', '', letterText, '')
  }
  out.push('---', `✉ 本心 · ${meta.lens}`)
  if ((review.aiLetter && review.aiLetter.scope !== 'public') || review.portraitTraits?.length || review.self?.length || review.advice?.I?.length || review.chapterQuestions?.I || review.self_letter) {
    out.push('', '## 自我观察 / Self-observation', '')
    if (review.aiLetter && review.aiLetter.scope !== 'public') {
      const letterText = aiLetterPlainText(review.aiLetter)
      if (letterText) out.push('### AI 的信 / Letter from AI', '', letterText, '')
    }
    if (Array.isArray(review.portraitTraits) && review.portraitTraits.length) {
      out.push('### 观展侧影 / Portrait placards', '', ...review.portraitTraits.map(tr => `- **${tr.title}**（${tr.slot}）：${tr.blurb}${tr.altRead ? ' / ' + tr.altRead : ''}`), '')
    }
    out.push(...(review.self || []).map(mirrorMd))
    if (review.self_letter) out.push(review.self_letter, '')
    for (const item of review.advice?.I || []) out.push(item.title ? '### ' + item.title : '', item.body, '')
    if (review.chapterQuestions?.I) out.push(review.chapterQuestions.I, '')
  }
  if (review.freeReview) {
    const freeText = freeReviewPlainText(normalizeFreeReview(review.freeReview))
    if (freeText) out.push('', '## 自由复盘 / Free reflection', '', freeText, '')
  }
  return out.join('\n')
}
