import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../src/renderer-adapter.js', import.meta.url), 'utf8')
const start = source.indexOf('  function hasNativeTicket(')
const end = source.indexOf('  async function sendNativeTicket(', start)
const ticket = '0123456789abcdef0123456789abcdef'

test('native dispatch rechecks the ticket before sending and clears only its cancelled draft', async () => {
  assert.ok(start >= 0 && end > start)
  for (const [job, expectedSends] of [
    [{ runId: 1, state: 'cancelled' }, 0],
    [{ runId: 2, state: 'writing', ticket }, 0],
    [{ runId: 1, state: 'writing', ticket }, 1],
  ]) {
    let sends = 0
    let staged = false
    const editor = { textContent: '', focus() {} }
    const send = { disabled: false, getAttribute: () => '', click() { sends++ } }
    const project = { textContent: 'No project', getAttribute: () => '' }
    const box = { querySelector: selector => selector.includes('contenteditable') ? editor
      : selector.includes('project-selector') ? project : send }
    const doc = {
      querySelector: selector => selector === 'nav' ? { querySelector: () => ({ click() {} }) }
        : selector.includes('contenteditable') ? editor : box,
      execCommand(command, _flag, text) {
        if (command === 'insertText') staged = true
        editor.textContent = command === 'insertText' ? text : ''
        return true
      },
    }
    const win = {
      location: { pathname: '/' },
      setTimeout: callback => queueMicrotask(callback),
      getSelection: () => ({ selectAllChildren: element => assert.equal(element, editor) }),
    }
    const dispatch = runInNewContext(source.slice(start, end) + '\ndispatchNativeReview', {
      win, doc, SIDEBAR_NAV: 'nav', disposed: false, state: {},
      closePanel() {}, ensureSidebarEntry() {},
      async apiGet(route) {
        assert.equal(route, '/melete/job')
        assert.match(editor.textContent, /^MELETE_REVIEW_REQUEST /)
        return job
      },
    })
    assert.equal(await dispatch(ticket, 1), Boolean(expectedSends))
    assert.equal(staged, true)
    assert.equal(sends, expectedSends)
    if (!expectedSends) assert.equal(editor.textContent, '')
  }
})
