// New card contract: the event line and the judgment are separate fields.
// `body` is always assembled here, never by the model.

export const EVENT_TITLE_RULE = [
  'eventTitle 只概括发生了什么：像原事件标题一样交代具体处境、动作、选择或后果，不把它写成对人的类型判断。',
  '它是独立的原事件句；body 不再由模型重复或搬运 eventTitle。',
].join('')

export const JUDGMENT_TITLE_RULE = [
  'title 是新的判断标题：给这次协作里的这个人或 AI 一个类型称呼，判断其呈现出的本质、心理、固定人格、行为类型或长期倾向。',
  '目标形态是「[程度/品质] + [角色/类型]」的名词性类型判断，例如「高自主、高审慎、高版本治理意识的控制型 AI 协作者」。',
  '允许判断本质、心理、固定人格和长期行为类型；仍须基于证据、写明程度与边界，不美化、不贬低、不夸大。',
  '只写证据支持的程度；证据不足可以写「证据不足，尚不足以判断」（用输出语言表达）。',
  '不要写成事件摘要、建议、祈使句、问句或半句；不要机械套「高 X、高 Y」，不硬凑标签；通常 1–3 个核心特质，目标约 15–25 个汉字（其他语言等量）。',
  '避免对偶标题、廉价比喻、播音腔和盘点套话；不要用泛泛褒义词凑数，写进 title 的每个品质都要在本卡 evidence / judgment 里有依据。',
  '四域对象：H=你和 AI 协作时呈现的角色、本质或行为方式；A=AI 的行为类型与实际倾向；S=你面对外部读者、合作者时的行事类型；I=从你自述里可见的取舍、在意与性格/心理状态。',
].join('')

export const CARD_BODY_RULE = [
  '模型输出的 body 只写分析正文，不要重复 eventTitle。',
  '保存前由代码把 eventTitle 作为第一段，空一行，再接这段分析正文；最终 body 的第一段必须逐字等于 eventTitle。',
  '分析正文用具体处境、动作、数字、范围或代价来说明判断，不能只贴标签；正文要能独立读懂。',
].join('')

const clean = value => String(value ?? '').replace(/\r\n?/g, '\n').trim()

export function composeCardBody(eventTitle, analysis) {
  const event = clean(eventTitle)
  const rest = clean(analysis)
  if (!event) return rest
  return rest ? `${event}\n\n${rest}` : event
}

export function splitCardBody(body) {
  const text = clean(body)
  const at = text.indexOf('\n\n')
  if (at < 0) return { eventTitle: text, analysis: '' }
  return { eventTitle: text.slice(0, at).trim(), analysis: text.slice(at + 2).trim() }
}

export function bodyMatchesEventTitle(eventTitle, body) {
  const event = clean(eventTitle)
  const text = clean(body)
  const prefix = event + '\n\n'
  return Boolean(event) && text.startsWith(prefix) && text.slice(prefix.length).trim().length > 0 &&
    !text.slice(prefix.length).startsWith('\n')
}

function titleComparable(value) {
  return clean(value).replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase()
}

function bigrams(text) {
  const chars = [...text]
  if (chars.length < 2) return []
  return chars.slice(0, -1).map((ch, i) => ch + chars[i + 1])
}

function retellsEvent(eventTitle, title) {
  const event = titleComparable(eventTitle)
  const judged = titleComparable(title)
  if (!event || !judged) return false
  if (judged.length >= 6 && event.includes(judged)) return true
  const a = bigrams(event), b = bigrams(judged)
  if (!a.length || !b.length) return false
  const pool = new Map()
  for (const g of a) pool.set(g, (pool.get(g) || 0) + 1)
  let overlap = 0
  for (const g of b) {
    const left = pool.get(g) || 0
    if (left > 0) { overlap++; pool.set(g, left - 1) }
  }
  return (2 * overlap) / (a.length + b.length) >= 0.62
}

// Returns an error code, or '' when the pair is usable for a new card.
export function titleIssue(eventTitle, title) {
  const event = clean(eventTitle)
  const judged = clean(title)
  if (!event) return 'missing-event-title'
  if (!judged) return 'missing-title'
  if (titleComparable(event) === titleComparable(judged)) return 'title-equals-event'
  if (/[?？]$/.test(judged) || /^(?:为什么|为何|怎么|如何|是否|能否|可否)\b/.test(judged)) return 'title-question'
  if (/^(?:请|建议|应该|应当|不妨|试试|试着|尝试|务必|记得|不要|别|需要|可以)|^(?:please|try|consider|you should|you must|start|begin|use|ask|write|avoid)\b/i.test(judged)) return 'title-advice'
  if (/^(?:你|您)(?:会|更|在|已|曾|常|总|把|用|倾向|选择|做|做|没有|不)/.test(judged) ||
      /^(?:他|她|它|AI|助手)(?:在|会|能|已|曾|常|总|把|用|更|较|倾向|选择|不)/.test(judged) ||
      /^(?:你|您)(?:的)?(?:表现|做法|方式)/.test(judged)) return 'title-behavior-sentence'
  if (/\d{4}[-/.年]\d{1,2}/.test(judged) || /(?:^|\s)#\d+/.test(judged)) return 'title-event-detail'
  if ([...judged].length > 80) return 'title-too-long'
  if (retellsEvent(event, judged)) return 'title-retells-event'
  return ''
}
