// License notice: Author-owned code from v0.4.0 is MITNC-1.0 (see LICENSE); prior contributions co-authored by Clever530 (c74b7a5) remain Apache-2.0 (see LICENSE-APACHE-2.0 & NOTICE) with subsequent modifications noted per Apache-2.0 §4(b).
import { randomBytes } from 'node:crypto'
import { readFile, realpath, stat } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { sessionsRoot } from './agy-digest-core.js'
import { extractJson, hasReviewContent } from './review.js'

export const reviewMarker = /^(?:<USER_REQUEST>\s*)?MELETE_REVIEW_REQUEST ([a-f0-9]{32})\b/
const guid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

async function readReply(conversationId, ticket) {
  const root = await realpath(sessionsRoot())
  const logDir = join(root, conversationId, '.system_generated', 'logs')
  for (const file of ['transcript_full.jsonl', 'transcript.jsonl']) {
    try {
      const path = await realpath(join(logDir, file))
      const info = await stat(path)
      if (!path.startsWith(root + sep) || !info.isFile() || info.size > 8 * 1024 * 1024) continue
      let latest
      let verified = false
      for (const line of (await readFile(path, 'utf8')).split('\n')) {
        if (!line.trim()) continue
        const row = JSON.parse(line)
        if (row.type === 'USER_INPUT') {
          verified = typeof row.content === 'string' && row.content.trimStart().match(reviewMarker)?.[1] === ticket
          latest = undefined
        }
        if (row.type === 'PLANNER_RESPONSE' && typeof row.content === 'string' && row.content.trim()) latest = row
      }
      const parsed = verified && latest && !latest.content.includes('<truncated ') ? extractJson(latest.content) : null
      if (parsed && (hasReviewContent(parsed) || Array.isArray(parsed.cards) || typeof parsed.summary === 'string')) {
        const { input_tokens: input, output_tokens: output, cache_read_tokens: cached } = latest
        const count = n => Number.isSafeInteger(n) && n >= 0
        const usage = count(input) && count(output) && input + output > 0
          ? { input, output, ...(count(cached) ? { cached } : {}) }
          : undefined
        return { text: latest.content, usage, ...(typeof latest.model === 'string' && latest.model.trim() ? { responseModel: latest.model.trim().slice(0, 120) } : {}) }
      }
    } catch {}
  }
  throw new Error('bad-output')
}

export function createNativeCloudModel({ reply = readReply, handshakeMs = 15_000, timeoutMs = 8 * 60 * 1000 } = {}) {
  const tickets = new Map()

  return {
    label: 'Antigravity',
    kind: 'antigravity-cloud',
    available: async () => true,
    dispatch() {
      return randomBytes(16).toString('hex')
    },
    complete(prompt, ticket, { signal } = {}) {
      return new Promise((resolve, reject) => {
        if (signal?.aborted) {
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
          return
        }
        const finish = (fn, value) => {
          signal?.removeEventListener('abort', onAbort)
          fn(value)
        }
        const onAbort = () => {
          const entry = tickets.get(ticket)
          if (entry) {
            clearTimeout(entry.timer)
            tickets.delete(ticket)
          }
          finish(reject, Object.assign(new Error('aborted'), { name: 'AbortError' }))
        }
        signal?.addEventListener('abort', onAbort, { once: true })
        const timer = setTimeout(() => {
          tickets.delete(ticket)
          finish(reject, Object.assign(new Error('cloud-hook-unavailable'), { diagCode: 'cloud-hook-unavailable' }))
        }, handshakeMs)
        timer.unref()
        tickets.set(ticket, {
          prompt,
          resolve: value => finish(resolve, value),
          reject: err => finish(reject, err),
          timer,
        })
      })
    },
    async onHook({ event, ticket, conversationId, modelName, terminationReason }) {
      const active = tickets.get(ticket)
      if (!active || !guid.test(conversationId) || (active.conversationId && active.conversationId !== conversationId)) {
        return { ok: false }
      }
      if (event === 'pre') {
        if (active.conversationId) return { ok: true }
        clearTimeout(active.timer)
        active.timer = setTimeout(() => {
          tickets.delete(ticket)
          active.reject(new Error('model-timeout'))
        }, timeoutMs)
        active.timer.unref()
        active.conversationId = conversationId
        active.modelName = typeof modelName === 'string' ? modelName.slice(0, 120) : this.label
        return { ok: true, prompt: active.prompt }
      }
      if (event !== 'stop' || active.conversationId !== conversationId) return { ok: false }

      clearTimeout(active.timer)
      tickets.delete(ticket)
      if (!['NO_TOOL_CALL', 'model_stop'].includes(terminationReason)) {
        const safeCode = terminationReason === 'MAX_TOKENS' ? terminationReason : 'cloud-model-failed'
        active.reject(Object.assign(new Error('cloud-model-failed'), { diagCode: safeCode }))
        return { ok: true }
      }
      // Antigravity may flush its final transcript step slightly after Stop.
      for (let attempt = 0; attempt < 8; attempt++) {
        try {
          const output = await reply(conversationId, ticket)
          const outObj = typeof output === 'string' ? { text: output } : output
          const respModel = typeof outObj.responseModel === 'string' && outObj.responseModel.trim() ? outObj.responseModel.trim() : ''
          const hookModel = active.modelName && active.modelName !== this.label ? active.modelName : ''
          const chosenModel = respModel || hookModel || this.label
          active.resolve({
            ...outObj,
            model: chosenModel,
            modelId: respModel || hookModel || '',
            displayName: chosenModel,
            host: 'Antigravity',
            modelBasis: respModel ? 'response' : (hookModel ? 'host-selected' : 'platform-only'),
            conversationId,
          })
          return { ok: true }
        } catch {
          if (attempt < 7) await delay(150)
        }
      }
      active.reject(new Error('bad-output'))
      return { ok: true }
    },
    cancel(ticket) {
      const active = tickets.get(ticket)
      if (!active || active.conversationId) return
      clearTimeout(active.timer)
      tickets.delete(ticket)
      active.reject(new Error('cloud-start-failed'))
    },
  }
}
