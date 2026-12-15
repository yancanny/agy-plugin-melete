// 双标题合同。错误只回报字段位置，避免把复盘正文写进工具日志。
const cardLists = {
  usage: r => r.usage,
  mirrors: r => r.mirrors,
  aiCards: r => r.aiCards,
  'ai_side.mirrors': r => r.ai_side?.mirrors,
  society: r => r.society,
  self: r => r.self,
  inner: r => r.inner,
};

const nonblank = value => typeof value === 'string' && value.trim().length > 0;
const singleLine = value => nonblank(value) && !/[\r\n\u2028\u2029]/u.test(value);
const comparable = value => value.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
const insufficientEvidence = /^(?:证据不足[，,]\s*尚不足以判断|insufficient evidence(?: to judge)?)$/iu;

// 明显的句子形式先用规则挡住；证据是否支持具体类型仍由撰写者核对。
const sentencePunctuation = /[。！？!?]|[.:：；;，,、]$/u;
const chineseSentence = /^(?:(?:你|我|用户|助手|AI)\s*)?(?:建议|应当|应该|请|务必|不妨|下次|最好|需要|可以试|先.{1,18}再|把|让|将这|在这次|这次|当时|刚刚|随后|为什么|怎样|如何|是否)|^(?:你|我|用户|助手|AI)\s*(?:在|于|曾|被|把|将|让|对|给|要求|主动|先|反复|决定|完成|修改|重写|核对|检查|提交|拒绝|选择|回答)|(?:是|属于|表现出)(?:一个|一种|一位)/iu;
const chineseTypeEnding = /(?:者|人|员|家|师|手|客|派|控|型|类型|伙伴|搭档|助手|角色|人格|性格|倾向|取向|模式|风格|特质|心态|状态|心理|习惯|作风|代理|顾问|队友|同伴)$/u;
const englishSentence = /^(?:please|try|consider|avoid|make sure|next time|do not|you should|you need to|we should|we need to|how to|why|should (?:we|you)|review|check|verify|use|keep|write|add|ask|start|stop)(?=\s|$)|^(?:(?:this time|then|yesterday)\b|(?:you|i|we)\s+|(?:the user|the assistant|ai)\s+(?:am|was|were|is|are|has|have|had|asked|checked|chose|made|changed|wrote|reviewed|rewrote|verified|updated|submitted|refused|decided|kept|completed|responded|should|must|will|can)\b)/iu;

function validateTitles(card) {
  const errors = [];
  const { eventTitle, title } = card;
  if (!singleLine(eventTitle) || eventTitle !== eventTitle.trim()) {
    errors.push('eventTitle 必须是无首尾空白的非空单行事件标题');
  }
  if (!singleLine(title)) {
    errors.push('title 必须是非空单行类型判断');
    return errors;
  }
  const judgment = title.trim();
  if (nonblank(eventTitle) && comparable(judgment) === comparable(eventTitle)) {
    errors.push('title 必须与 eventTitle 不同');
  } else if (!insufficientEvidence.test(judgment) && (
    sentencePunctuation.test(judgment) || englishSentence.test(judgment) ||
    (/[\p{Script=Han}]/u.test(judgment) && !/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(judgment) &&
      (chineseSentence.test(judgment) || !chineseTypeEnding.test(judgment)))
  )) {
    errors.push('title 请改成「程度或品质 + 角色或类型」的名词性判断');
  }
  return errors;
}

export function assembleBody(eventTitle, analysis) {
  return `${eventTitle}\n\n${analysis.trim()}`;
}

function hasAssembledBody(card) {
  if (!nonblank(card.body) || !nonblank(card.eventTitle)) return false;
  const body = card.body.trim();
  const prefix = `${card.eventTitle}\n\n`;
  if (!body.startsWith(prefix)) return false;
  const analysis = body.slice(prefix.length);
  return nonblank(analysis) && body === assembleBody(card.eventTitle, analysis);
}

export function inspectReview(review, { strict = false, assemble = false } = {}) {
  const errors = [];
  if (!review || typeof review !== 'object' || Array.isArray(review)) {
    return { errors: ['报告必须是 JSON 对象'], count: 0, legacy: false };
  }
  const cards = [];
  for (const [name, getList] of Object.entries(cardLists)) {
    const list = getList(review);
    if (list === undefined || list === null) continue;
    if (!Array.isArray(list)) {
      errors.push(`${name} 必须是卡片数组`);
      continue;
    }
    list.forEach((card, index) => cards.push({ card, location: `${name}[${index}]` }));
  }

  const legacy = !strict && !assemble && !cards.some(({ card }) => card && Object.hasOwn(card, 'eventTitle'));
  if (!legacy && !cards.length) errors.push('报告至少需要一张观察卡');
  const staged = [];
  for (const { card, location } of cards) {
    if (!card || typeof card !== 'object' || Array.isArray(card)) {
      errors.push(`${location} 必须是卡片对象`);
      continue;
    }
    if (legacy) continue;
    const issues = validateTitles(card);
    if (assemble) {
      if (!nonblank(card.analysis)) {
        issues.push('analysis 必须是非空分析正文');
      } else if (issues.length === 0) {
        const body = assembleBody(card.eventTitle, card.analysis);
        staged.push({ card, body });
      }
    } else if (!hasAssembledBody(card)) {
      issues.push('body 必须以逐字相同的 eventTitle 开头，接一个空行及非空分析正文');
    }
    errors.push(...issues.map(issue => `${location}.${issue}`));
  }
  if (errors.length === 0) {
    for (const { card, body } of staged) {
      card.body = body;
      delete card.analysis;
    }
  }
  return { errors, count: cards.length, legacy };
}

export function assertValidReview(review) {
  const { errors } = inspectReview(review);
  if (errors.length) throw new Error(errors.join('；'));
}

// 缩短分享稿时保留事件作为第一段。旧卡沿用原有回退顺序。
export function shareCardText(card, shortText = card.shareLine || card.line) {
  if (!nonblank(card.eventTitle)) return shortText || card.body || '';
  const summary = nonblank(shortText) ? shortText.trim() : '';
  const prefix = `${card.eventTitle}\n\n`;
  if (!summary || summary === card.eventTitle) return card.body;
  if (summary.startsWith(prefix)) return summary;
  return assembleBody(card.eventTitle, summary);
}
