export { exportReviewHtml } from './review-export.js'
import { findLogs, readSession, redact } from './agy-digest-core.js'

const nonPrivateMirrors = review => [
  ...(Array.isArray(review.mirrors) ? review.mirrors : []),
  ...(Array.isArray(review.ai_side?.mirrors) ? review.ai_side.mirrors : []),
  ...(Array.isArray(review.society) ? review.society : []),
  review.tooling?.human,
  review.tooling?.ai,
  review.tooling?.society,
].filter(m => {
  if (!m || !/^[HAST]\d+(?:\b|\.)/i.test(String(m.dimension || '').trim())) return false
  return !/^I/i.test(String(m.domain || '').trim()) && !/^I/i.test(String(m.code || '').trim()) &&
    !/本心/.test([m.title, m.domain, m.dimension].join(' '))
})

export function contextForReview(review, where) {
  const privateCards = Array.isArray(review.self) ? review.self : []
  const quoted = [...nonPrivateMirrors(review), ...privateCards].flatMap(m => m.evidence || [])
    .find(e => e?.where === where && typeof e.quote === 'string')
  if (!quoted) return { found: false }
  const ref = /\b([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}|[a-f\d]{8})\s*[#＃]\s*(\d+)\b/i.exec(where)
  const dateRange = /^(\d{4}-\d{2}-\d{2})\s*~\s*(\d{4}-\d{2}-\d{2})$/.exec(review.meta?.range || '')
  const fallback = { found: true, items: [{ who: '摘录', seq: ref ? Number(ref[2]) : '', text: redact(quoted.quote).slice(0, 350), isTarget: true }] }
  if (!ref || !dateRange) return fallback

  const files = findLogs().filter(log => log.id.toLowerCase().startsWith(ref[1].toLowerCase()))
  if (files.length !== 1) return fallback
  const bounds = review.meta?.rangeBounds
  const since = Number.isSafeInteger(bounds?.since) ? bounds.since : new Date(dateRange[1] + 'T00:00:00').getTime()
  const endOfDay = new Date(dateRange[2] + 'T23:59:59.999').getTime()
  const savedAt = Date.parse(review.meta?.createdAt)
  const until = Number.isSafeInteger(bounds?.until) ? bounds.until : Math.min(endOfDay, Number.isFinite(savedAt) ? savedAt : endOfDay)
  if (!Number.isFinite(since) || !Number.isFinite(until) || since > until) return fallback
  const session = readSession(files[0].file, files[0].id, {}, { since, until, cloud: true })
  if (!session) return fallback
  const items = [
    ...session.user.map(item => ({ ...item, who: '用户' })),
    ...session.ai.map(item => ({ ...item, who: 'AI' })),
  ].sort((a, b) => Number(a.step) - Number(b.step))
  const index = items.findIndex(item => Number(item.step) === Number(ref[2]))
  const excerpt = redact(quoted.quote).replace(/\s+/g, ' ').replace(/[…]+$/, '').trim()
  if (index === -1 || !excerpt || !redact(items[index].text).replace(/\s+/g, ' ').includes(excerpt)) return fallback
  return {
    found: true,
    items: items.slice(Math.max(index - 2, 0), index + 3).map(item => ({
      who: item.who, seq: item.step, text: redact(item.text).slice(0, 350), isTarget: item === items[index],
    })),
  }
}
