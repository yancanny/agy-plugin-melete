import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSyntheticEnv } from './helpers/synthetic-dom.js'
import { installMeleteAdapter } from '../src/renderer-adapter.js'
import { createStore } from '../src/store.js'

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

function makeAdapter(env, fetch) {
  const nav = env.doc.createElement('div')
  nav.setAttribute('data-testid', 'sidebar-navigation-items')
  env.doc.body.appendChild(nav)
  return installMeleteAdapter(env.win, env.doc, {
    fetch: fetch || (async () => { throw new Error('unexpected-fetch') }),
  })
}

function addConversation(env, id, { confirmDelete = false, archiveFails = false } = {}) {
  const counts = { deleteClicks: 0, archiveClicks: 0, confirmClicks: 0, cancelClicks: 0 }
  const row = env.doc.createElement('div')
  row.setAttribute('data-testid', 'conversation-row-sidebar')
  row.setAttribute('data-cascade-id', id)
  row.textContent = 'Synthetic conversation ' + id.slice(0, 8)

  const archive = env.doc.createElement('button')
  archive.setAttribute('data-testid', 'conversation-archive-button')
  archive.textContent = 'Archive conversation'
  archive.addEventListener('click', () => {
    counts.archiveClicks++
    if (archiveFails) throw new Error('archive-failed')
    row.remove()
  })
  row.appendChild(archive)

  const kebab = env.doc.createElement('button')
  kebab.setAttribute('data-testid', 'conversation-kebab')
  kebab.addEventListener('click', () => {
    const item = env.doc.createElement('div')
    item.setAttribute('role', 'menuitem')
    item.setAttribute('data-testid', 'conversation-delete-menu-item')
    item.textContent = 'Delete'
    item.addEventListener('click', () => {
      counts.deleteClicks++
      item.remove()
      if (!confirmDelete) {
        row.remove()
        return
      }
      const dialog = env.doc.createElement('div')
      dialog.setAttribute('role', 'dialog')
      const cancel = env.doc.createElement('button')
      cancel.textContent = '取消'
      cancel.addEventListener('click', () => { counts.cancelClicks++; dialog.remove() })
      const confirm = env.doc.createElement('button')
      confirm.setAttribute('data-testid', 'confirm-delete-conversation')
      confirm.textContent = '删除'
      confirm.addEventListener('click', () => { counts.confirmClicks++ })
      dialog.appendChild(cancel)
      dialog.appendChild(confirm)
      env.doc.body.appendChild(dialog)
    })
    env.doc.body.appendChild(item)
  })
  row.appendChild(kebab)
  env.doc.body.appendChild(row)
  return { row, counts }
}

test('cleanup deletes only the supplied new conversations by default', async () => {
  const env = createSyntheticEnv()
  const adapter = makeAdapter(env)
  const id = '12345678-1234-1234-1234-123456789abc'
  const old = '22345678-1234-1234-1234-123456789abc'
  const current = addConversation(env, id)
  const historical = addConversation(env, old)
  try {
    await adapter.cleanupTemporaryConversations({ ids: [id], policy: 'delete' })
    assert.equal(current.row.parentElement, null)
    assert.equal(historical.row.parentElement, env.doc.body)
    assert.equal(current.counts.deleteClicks, 1)
    assert.equal(current.counts.archiveClicks, 0)
    assert.equal(historical.counts.deleteClicks, 0)
    assert.equal(historical.counts.archiveClicks, 0)
  } finally {
    adapter.teardown()
  }
})

test('a host delete confirmation falls back to silent archive and is remembered', async () => {
  const env = createSyntheticEnv()
  const adapter = makeAdapter(env)
  const first = '12345678-1234-1234-1234-123456789abc'
  const second = '22345678-1234-1234-1234-123456789abc'
  const a = addConversation(env, first, { confirmDelete: true })
  const b = addConversation(env, second, { confirmDelete: true })
  try {
    await adapter.cleanupTemporaryConversations({ ids: [first, second], policy: 'delete' })
    assert.equal(a.row.parentElement, null)
    assert.equal(b.row.parentElement, null)
    assert.equal(a.counts.deleteClicks, 1)
    assert.equal(a.counts.cancelClicks, 1)
    assert.equal(a.counts.confirmClicks, 0)
    assert.equal(a.counts.archiveClicks, 1)
    assert.equal(b.counts.deleteClicks, 0)
    assert.equal(b.counts.archiveClicks, 1)
    assert.equal(env.doc.querySelector('[data-testid="confirm-delete-conversation"]'), null)
  } finally {
    adapter.teardown()
  }
})

test('archive and keep policies are honored', async () => {
  const env = createSyntheticEnv()
  const adapter = makeAdapter(env)
  const archived = '12345678-1234-1234-1234-123456789abc'
  const kept = '22345678-1234-1234-1234-123456789abc'
  const a = addConversation(env, archived)
  const b = addConversation(env, kept)
  try {
    await adapter.cleanupTemporaryConversations({ ids: [archived], policy: 'archive' })
    await adapter.cleanupTemporaryConversations({ ids: [kept], policy: 'keep' })
    assert.equal(a.row.parentElement, null)
    assert.equal(a.counts.archiveClicks, 1)
    assert.equal(a.counts.deleteClicks, 0)
    assert.equal(b.row.parentElement, env.doc.body)
    assert.equal(b.counts.archiveClicks, 0)
    assert.equal(b.counts.deleteClicks, 0)
  } finally {
    adapter.teardown()
  }
})

test('failed jobs and cleanup failures never throw or touch a conversation', async () => {
  const env = createSyntheticEnv()
  const adapter = makeAdapter(env, async () => { throw new Error('unreachable-state') })
  const id = '12345678-1234-1234-1234-123456789abc'
  const item = addConversation(env, id, { archiveFails: true })
  try {
    adapter.maybeCleanupTemporaryConversations({ state: 'error', reviewId: 'failed', conversationIds: [id] })
    await delay(50)
    assert.equal(item.counts.deleteClicks, 0)
    assert.equal(item.counts.archiveClicks, 0)
    assert.equal(item.row.parentElement, env.doc.body)
    await assert.doesNotReject(() => adapter.cleanupTemporaryConversations({ ids: [id], policy: 'archive' }))
    assert.equal(item.counts.archiveClicks, 2)
    assert.equal(item.row.parentElement, env.doc.body)
  } finally {
    adapter.teardown()
  }
})

test('temp conversation policy defaults to delete and rejects values outside the whitelist', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'melete-temp-policy-'))
  try {
    const store = createStore(dir, { allowCustomDelete: true })
    assert.equal((await store.readSettings()).tempConversationPolicy, 'delete')
    assert.equal((await store.saveSettings({ tempConversationPolicy: 'archive' })).tempConversationPolicy, 'archive')
    await assert.rejects(store.saveSettings({ tempConversationPolicy: 'wipe' }), /bad-temp-conversation-policy/)
    assert.equal((await store.readSettings()).tempConversationPolicy, 'archive')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
