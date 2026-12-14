import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../dist/client.js', import.meta.url), 'utf8')
let module
const React = {
  Component: class {},
  createElement: (type, props, ...children) => ({ type, props, children }),
  useEffect() {},
  useRef: value => ({ current: value }),
  useMemo: fn => fn(),
  useState: value => [typeof value === 'function' ? value() : value, () => {}],
}
const window = { __ModuleLoader__: { load: definition => { module = definition } } }
const marker = '    // ---------- 注册 ----------'
runInNewContext(source.replace(marker, '    return { readingProgressView, generationStageView, makeT, TERMS };\n' + marker), {
  window, navigator: { language: 'en' },
})
const { readingProgressView, generationStageView, makeT, TERMS } = module.factory(() => React)

test('waiting page renders the real reading count and per-source counts', () => {
  const t = (key, vars) => key === 'readingProgress' ? `READ:${vars.done}/${vars.total}` : key
  const simple = readingProgressView({ reading: { done: 2, total: 5 } }, t)
  assert.equal(simple.line, 'READ:2/5')
  assert.equal(simple.sources, '')
  const multiple = readingProgressView({
    reading: { done: 1, total: 4, sources: [{ source: 'dsh', done: 1, total: 2 }, { source: 'codex', done: 0, total: 2 }] },
  }, t)
  assert.equal(multiple.line, 'READ:1/4')
  assert.equal(multiple.sources, 'DSH 1 / 2 · Codex 0 / 2')
  const empty = readingProgressView({}, t)
  assert.equal(empty.line, '')
  assert.equal(empty.sources, '')
  const zero = readingProgressView({ reading: { done: 3, total: 0 } }, t)
  assert.equal(zero.line, '')
  assert.equal(zero.sources, '')
  const t2 = key => ({ readingScanning: 'SCANNING', readingDigesting: 'DIGESTING' })[key] || key
  assert.equal(readingProgressView({ reading: { phase: 'scanning', done: 0, total: 0 } }, t2).line, 'SCANNING')
  assert.equal(readingProgressView({ reading: { phase: 'digesting', done: 5, total: 5 } }, t2).line, 'DIGESTING')
})

test('all nine interface languages have a reading progress line with both counts', () => {
  for (const lang of Object.keys(TERMS)) {
    const text = makeT(lang)('readingProgress', { done: 1, total: 2 })
    assert.notEqual(text, 'readingProgress')
    assert.match(text, /1/)
    assert.match(text, /2/)
    for (const key of ['readingScanning', 'readingDigesting', 'stageSummary']) {
      const localized = makeT(lang)(key)
      assert.notEqual(localized, key)
      assert.ok(localized.length > 0)
    }
  }
})

test('generation phase exposes each domain and the summary separately', () => {
  const t = key => key === 'stageSummary' ? 'SUMMARY' : key
  const stages = generationStageView({
    stages: { H: 'done', A: 'running', S: 'queued', I: 'queued', summary: 'queued' },
  }, 'en', t)
  assert.equal(stages.length, 5)
  assert.deepEqual(Array.from(stages, item => item.key), ['H', 'A', 'S', 'I', 'summary'])
  assert.deepEqual(Array.from(stages, item => item.state), ['done', 'running', 'queued', 'queued', 'queued'])
  assert.equal(stages[4].label, 'SUMMARY')
  assert.equal(generationStageView({}, 'en', t).length, 0)
})
