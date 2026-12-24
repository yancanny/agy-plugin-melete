import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Script, runInNewContext } from 'node:vm'
import { loadSharedUiSource } from '../src/shared-ui.js'

const source = readFileSync(new URL('../dist/client.js', import.meta.url), 'utf8')
let module
let hookState = null
let hookIndex = 0
const React = {
  Component: class {},

  createElement: (type, props, ...children) => ({ type, props, children }),
  useEffect() {},
  useRef: value => ({ current: value }),
  useState(value) {
    const initial = () => typeof value === 'function' ? value() : value
    if (!hookState) return [initial(), () => {}]
    const i = hookIndex++
    if (!(i in hookState)) hookState[i] = initial()
    return [hookState[i], next => { hookState[i] = typeof next === 'function' ? next(hookState[i]) : next }]
  },
}
const window = { __ModuleLoader__: { load: definition => { module = definition } } }
const marker = '    // ---------- 主面板 ----------'
runInNewContext(source.replace(marker, '    return { ReviewCards, Mirror, buildShareData };\n' + marker), { window, navigator: { language: 'en' } })
const { ReviewCards, Mirror, buildShareData } = module.factory(() => React)

function nodes(parent) {
  if (!parent || typeof parent !== 'object') return []
  if (Array.isArray(parent)) return parent.flatMap(nodes)
  return [parent, ...(parent.children || []).flatMap(nodes)]
}

test('dual titles reach the card and concise share body keeps the event sentence first', () => {
  const eventTitle = '把编码交给 AI，把选题留给自己'
  const title = '高审慎、高自主的掌舵型协作者'
  const body = eventTitle + '\n\n你保留方向，只把可验证的执行交出去。'
  const m = { dimension: 'H1.1', eventTitle, title, body, evidence: [{ quote: '原话', where: 'a #1' }] }
  const rendered = nodes(Mirror({ m, t: k => k, lang: 'zh', style: 'greek', modern: true, onEvidence() {} }))
  assert.ok(rendered.some(n => n.type === 'h2' && JSON.stringify(n.children).includes(title)))
  assert.equal(rendered.filter(n => n.props?.className === 'mel-body').length, 2)
  const share = buildShareData({ meta: { generation: { stages: 2 } }, mirrors: [m] }, 'zh', {}, { concise: true })
  assert.equal(share.hCards[0].eventTitle, eventTitle)
  assert.equal(share.hCards[0].title, title)
  assert.ok(share.hCards[0].body.startsWith(eventTitle + '\n\n'))
})

function render(count, modern = true) {
  const mirrors = Array.from({ length: count }, (_, index) => ({
    dimension: 'H' + (index % 5 + 1), title: 'Synthetic card', body: 'Synthetic **review** details.',
    judgment: 'Synthetic basis.', counterHypothesis: 'Synthetic alternative.',
    evidence: [{ quote: 'Synthetic citation', where: 'abcdef12 #1' }],
  }))
  const props = {
    review: { meta: { id: 'synthetic', generation: modern ? { stages: 2 } : undefined }, mirrors },
    t: key => key, style: 'greek', lang: 'en',
  }
  hookState = []
  try {
    hookIndex = 0
    const tree = nodes(ReviewCards(props))
    const collabTab = tree.find(n => n.props?.id === 'mel-step-collab')
    if (collabTab?.props?.onClick) collabTab.props.onClick()
    hookIndex = 0
    return nodes(ReviewCards(props))
  } finally { hookState = null; hookIndex = 0 }
}

test('collaboration cards stay in one grid instead of a lead-and-tail span', () => {
  const cards = render(4).filter(node => node.props?.className?.includes('mel-cv-card'))
  assert.equal(cards.length, 4)
  assert.ok(cards.every(node => !String(node.props.className).includes('span')))
})

test('legacy report shows safe Prisma Max notice without crashing and keeps delete action', () => {
  let deleted = false
  const legacy = nodes(ReviewCards({
    review: { meta: { id: 'legacy-1' }, mirrors: [{ dimension: 'H1', title: 'Old card', body: 'Old **review** details.' }] },
    t: key => key, style: 'greek', lang: 'zh', onDelete: () => { deleted = true },
  }))
  assert.ok(legacy.some(node => node.props?.className === 'mel-card mel-empty mel-legacy-notice'))
  assert.match(JSON.stringify(legacy), /早期格式|Prisma Max/)
  const delBtn = legacy.find(node => node.type === 'button' && JSON.stringify(node.children).includes('删除这份旧记录'))
  assert.ok(delBtn)
  delBtn.props.onClick()
  assert.equal(deleted, true)
})


test('postcard excludes the old shared summary when the report contains the private domain', () => {
  const review = {
    mirrors: [{ dimension: 'H1.1', title: 'Public observation', body: 'Public moment.' },
      { dimension: 'H1.2', domain: 'self', title: 'Misfiled entry', body: 'Private material.' }],
    self: [{ dimension: 'I1.1', title: 'Private card' }],
    share: { headline: 'Private headline', lines: ['Private line'], practices: ['Private practice'] },
    question: 'Private question',
  }
  const data = buildShareData(review, 'en')
  assert.match(JSON.stringify(data), /Public observation/)
  assert.doesNotMatch(JSON.stringify(data), /Private|Misfiled/)
  assert.equal(buildShareData({ ...review, self: [], mirrors: [] }, 'en').headline, 'Me and AI over this period')
  assert.equal(buildShareData({ ...review, self: [], mirrors: [] }, 'en').coverEpigraph, 'Private headline')
  assert.notEqual(buildShareData({ ...review, self: [], mirrors: [], self_letter: 'Legacy letter' }, 'en').coverEpigraph, 'Private headline')
})


test('legacy private letter shows safe Prisma Max notice and never leaks letter body', () => {
  const tree = nodes(ReviewCards({
    review: { title: 'Legacy sample', self_letter: 'Synthetic letter body' },
    t: key => key, style: 'greek', lang: 'en',
  }))
  assert.ok(tree.some(node => node.props?.className === 'mel-card mel-empty mel-legacy-notice'))
  assert.doesNotMatch(JSON.stringify(tree), /Synthetic letter body/)
})

test('Antigravity can mount the current DSH client through its shared UI adapter', async () => {
  const source = await loadSharedUiSource()
  assert.equal(typeof new Script(source).runInNewContext(), 'function')
})

test('released citation links and context clicks stay intact, and no cross-card pager remains', () => {
  assert.match(source, /\.mel-cite-link \{/)
  assert.doesNotMatch(source, /mel-evidence-pager|aria-keyshortcuts': 'Arrow(?:Left|Right)/)
  assert.match(source, /onClick: ev => \{ ev\.stopPropagation\(\); setActiveWhere\(activeWhere === e\.where/)
})
