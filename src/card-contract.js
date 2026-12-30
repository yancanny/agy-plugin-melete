// New card contract: the event line and the judgment are separate fields.
// `body` is always assembled here, never by the model.

export const EVENT_TITLE_RULE = [
  'eventTitle 只概括发生了什么：像原事件标题一样交代具体处境、动作、选择或后果，不把它写成对人的类型判断。',
  '它是独立的原事件句；body 不再由模型重复或搬运 eventTitle。',
].join('')

export const JUDGMENT_TITLE_RULE = [
  'title 是这张卡的核心结论或直白定义：让没看过原对话的人一眼看懂你在说谁、下什么判断，不复述 eventTitle。',
  '写成日常可读的短判断或定义短语，大多数控制在 6–18 个汉字（其他语言等量），直接点明特征、边界、反差或取舍。',
  '只写证据支持的程度；证据不足时直接写「证据不足，暂不下结论」（用输出语言表达）。',
  '不要写成问句、建议或祈使句，不带日期或会话序号；写进 title 的每个判断都要在本卡 evidence / judgment 里有依据。',
].join('')

export const CARD_BODY_RULE = [
  '模型输出的 body 只写分析正文，不要重复 eventTitle。',
  '保存前由代码把 eventTitle 作为第一段，空一行，再接这段分析正文；最终 body 的第一段必须逐字等于 eventTitle。',
  '正文第一句直接给出明确结论或定义，后面只跟 1–2 句最关键的事实依据（具体处境、动作或代价），把长背景与完整原话留给 evidence；整体克制利落，读起来一眼抓到重点。',
].join('')

const clean = value => String(value ?? '').replace(/\r\n?/g, '\n').trim()

export function composeCardBody(eventTitle, analysis) {
  const event = clean(eventTitle)
  const rest = clean(analysis)
  if (!event) return rest
  return rest ? `${event}\n\n${rest}` : event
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
  if (/\d{4}[-/.年]\d{1,2}/.test(judged) || /(?:^|\s)#\d+/.test(judged)) return 'title-event-detail'
  if ([...judged].length > 80) return 'title-too-long'
  if (retellsEvent(event, judged)) return 'title-retells-event'
  return ''
}
