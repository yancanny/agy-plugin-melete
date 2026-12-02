import assert from 'node:assert/strict'
import test from 'node:test'
import { summarizeAiSignals } from '../src/agy-digest-core.js'

test('AI evidence has a bounded budget and preserves surrounding turns and pivots', () => {
  const fixture = {
    user: [{ seq: 3, text: '先停一下，再核对输入。' }],
    ai: [
      { seq: 1, text: 'I will generate a new draft.' },
      { seq: 4, text: 'I stopped and will check the inputs.' },
      { seq: 7, text: 'I will inspect the original. However, I can use the backup. ' + 'Synthetic passage. '.repeat(40) },
    ],
    failures: [{ seq: 6, text: 'Synthetic tool error.' }],
  }
  const format = (_session, item, label, text) => `[${label}] ${text} 1234abcd #${item.seq}`
  const result = summarizeAiSignals([fixture], 650, format, String)
  assert.ok(result.text.length <= 650)
  assert.match(result.text, /AI 此前.*#1\n.*用户纠偏\/打断.*#3\n.*AI 随后.*#4/)
  assert.match(result.text, /AI 此前.*#4\n.*工具事件.*#6\n.*AI 随后.*#7/)
  assert.match(result.text, /AI 开头.*inspect.*#7\n.*AI 转折.*However.*#7/)
  assert.deepEqual([...result.sessions], [fixture])
})
