import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBridgeServer } from '../src/host.js'
import { createLocalReviews } from '../src/local-review.js'
import { createNativeCloudModel } from '../src/native-review.js'
import { installMeleteAdapter } from '../src/renderer-adapter.js'
import { adaptDshClient } from '../src/shared-ui.js'
import { createStore } from '../src/store.js'
import { createSyntheticEnv } from './helpers/synthetic-dom.js'

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

async function waitFor(predicate, tries = 40) {
  for (let i = 0; i < tries; i++) {
    if (predicate()) return true
    await delay(15)
  }
  return false
}

function buildHostDom(env, initialModel = 'Synthetic Model Alpha') {
  const { win, doc } = env
  doc.documentElement.setAttribute('lang', 'zh')

  const sidebar = doc.createElement('aside')
  const nav = doc.createElement('div')
  nav.setAttribute('data-testid', 'sidebar-navigation-items')
  const customLink = doc.createElement('a')
  customLink.setAttribute('href', '/customizations')
  customLink.textContent = '自定义'
  nav.appendChild(customLink)
  sidebar.appendChild(nav)
  doc.body.appendChild(sidebar)

  const main = doc.createElement('main')
  const inputBox = doc.createElement('div')
  inputBox.setAttribute('data-testid', 'agent-input-box')
  const trigger = doc.createElement('button')
  trigger.type = 'button'
  trigger.setAttribute('data-testid', 'model-selector-trigger')
  trigger.setAttribute('aria-expanded', 'false')
  trigger.textContent = initialModel
  trigger._rect = { top: 600, left: 260, right: 440, bottom: 628, width: 180, height: 28 }
  inputBox.appendChild(trigger)
  main.appendChild(inputBox)
  doc.body.appendChild(main)

  return { sidebar, main, inputBox, trigger }
}

function createMockSharedMount() {
  const events = []
  let latestApi = null
  const mountShared = (container, options) => {
    let displayedModel = null
    let mounted = true
    const capsule = container.ownerDocument.createElement('button')
    capsule.type = 'button'
    capsule.className = 'mel-capsule-btn is-model'
    capsule.addEventListener('click', () => {
      options.openModelSelector?.()
    })
    container.appendChild(capsule)

    const updateCapsule = next => {
      displayedModel = next
      capsule.textContent = `Antigravity · ${next || '未连接'}`
      events.push(next)
    }

    const loadState = async () => {
      const res = await options.fetch('/melete/state')
      const data = await res.json()
      if (mounted && displayedModel === null) {
        updateCapsule(data.model)
      }
      return data
    }

    void loadState()

    latestApi = {
      getDisplayedModel: () => displayedModel,
      getCapsuleText: () => capsule.textContent,
      fetchState: async () => {
        const res = await options.fetch('/melete/state')
        return res.json()
      },
      clickSwitch: () => capsule.click(),
      setLocale() {},
      setModel(next) {
        updateCapsule(next)
      },
      unmount() {
        mounted = false
      },
    }
    return latestApi
  }
  return { mountShared, events, getApi: () => latestApi }
}

test('cloud model sync: Melete switch, direct host switch, cancel, rapid switches, close/reopen, and hidden trigger filtering', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'melete-model-sync-'))
  const store = createStore(dir)
  const origin = 'http://127.0.0.1:41999'
  const nativeCloud = createNativeCloudModel()
  const bridge = await createBridgeServer({
    port: 0,
    store,
    nativeCloud,
    allowedOrigins: [origin],
    localModel: nativeCloud,
  })

  let adapter = null
  try {
    const env = createSyntheticEnv()
    const { win, doc } = env
    const { main, inputBox, trigger } = buildHostDom(env, 'Synthetic Model A')

    // Insert an earlier hidden trigger from an inactive conversation pane.
    const hiddenWrap = doc.createElement('div')
    hiddenWrap.style.display = 'none'
    const staleTrigger = doc.createElement('button')
    staleTrigger.type = 'button'
    staleTrigger.setAttribute('data-testid', 'model-selector-trigger')
    staleTrigger.textContent = 'Stale Hidden Model'
    hiddenWrap.appendChild(staleTrigger)
    main.insertBefore(hiddenWrap, inputBox)

    let triggerClicks = 0
    let staleClicks = 0
    staleTrigger.addEventListener('click', () => { staleClicks++ })
    trigger.addEventListener('click', () => {
      triggerClicks++
      trigger.setAttribute('aria-expanded', 'true')
    })

    const shared = createMockSharedMount()
    adapter = installMeleteAdapter(win, doc, {
      bridgeUrl: bridge.url,
      token: bridge.token,
      fetch: (url, init = {}) => globalThis.fetch(url, {
        ...init,
        headers: { ...(init.headers || {}), Origin: origin },
      }),
      mountShared: shared.mountShared,
    })

    adapter.openPanel()
    assert.ok(await waitFor(() => shared.getApi()?.getDisplayedModel() === 'Synthetic Model A'),
      'initial model should read visible trigger instead of earlier hidden trigger')
    assert.equal((await shared.getApi().fetchState()).model, 'Synthetic Model A')

    // 1. Switch from inside Melete (A -> B)
    shared.getApi().clickSwitch()
    assert.equal(triggerClicks, 1, 'Melete switch should click the visible host trigger')
    assert.equal(staleClicks, 0, 'Melete switch must not click hidden trigger')
    trigger.textContent = 'Synthetic Model B'
    trigger.setAttribute('aria-expanded', 'false')
    doc._notifyMutation({ target: trigger, type: 'characterData' })
    assert.ok(await waitFor(() => shared.getApi().getDisplayedModel() === 'Synthetic Model B'),
      'open Melete panel should update automatically after host confirms switch to B')
    assert.equal((await shared.getApi().fetchState()).model, 'Synthetic Model B')

    // 2. Cancel selection (open selector then press Escape without changing model)
    shared.getApi().clickSwitch()
    assert.equal(trigger.getAttribute('aria-expanded'), 'true')
    doc.dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault() {} })
    assert.equal(adapter.getState().open, true, 'Escape while host model menu is expanded should not close Melete panel')
    trigger.setAttribute('aria-expanded', 'false')
    doc._notifyMutation({ target: trigger, type: 'attributes', attributeName: 'aria-expanded' })
    await delay(50)
    assert.equal(shared.getApi().getDisplayedModel(), 'Synthetic Model B', 'cancelling selection must preserve current model')

    // 3. Direct host switch (B -> A) while Melete panel is open
    trigger.textContent = 'Synthetic Model A'
    doc._notifyMutation({ target: trigger, type: 'characterData' })
    assert.ok(await waitFor(() => shared.getApi().getDisplayedModel() === 'Synthetic Model A'),
      'direct host switch should update open Melete panel')

    // 4. Rapid consecutive switches (A -> B -> C -> B)
    trigger.textContent = 'Synthetic Model B'
    doc._notifyMutation({ target: trigger, type: 'characterData' })
    trigger.textContent = 'Synthetic Model C'
    doc._notifyMutation({ target: trigger, type: 'characterData' })
    trigger.textContent = 'Synthetic Model B'
    doc._notifyMutation({ target: trigger, type: 'characterData' })
    assert.ok(await waitFor(() => shared.getApi().getDisplayedModel() === 'Synthetic Model B'),
      'rapid consecutive switches should settle on final model B')

    // 5. Close panel, switch in host while closed (B -> A), then reopen panel
    adapter.closePanel()
    trigger.textContent = 'Synthetic Model A'
    doc._notifyMutation({ target: trigger, type: 'characterData' })
    adapter.openPanel()
    assert.ok(await waitFor(() => shared.getApi().getDisplayedModel() === 'Synthetic Model A'),
      'reopening panel should display model switched while closed')

    // 6. Host temporarily cannot confirm model (trigger hidden/absent) -> generic fallback, not stale specific model
    trigger.hidden = true
    doc._notifyMutation({ target: trigger, type: 'attributes', attributeName: 'hidden' })
    assert.ok(await waitFor(() => shared.getApi().getDisplayedModel() === 'Antigravity'),
      'missing/hidden host trigger must fall back to generic status label instead of stale model name')
    assert.equal((await shared.getApi().fetchState()).model, 'Antigravity')

    // Restore visible trigger
    trigger.hidden = false
    trigger.textContent = 'Synthetic Model B'
    doc._notifyMutation({ target: trigger, type: 'attributes', attributeName: 'hidden' })
    assert.ok(await waitFor(() => shared.getApi().getDisplayedModel() === 'Synthetic Model B'))

  } finally {
    adapter?.teardown()
    bridge.server.closeAllConnections?.()
    await bridge.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('slow /melete/state response cannot overwrite a newer confirmed host model', async () => {
  const env = createSyntheticEnv()
  const { win, doc } = env
  const { trigger } = buildHostDom(env, 'Synthetic Model A')

  const pendingResponses = []
  const customFetch = () => new Promise(resolve => {
    pendingResponses.push(resolve)
  })

  const shared = createMockSharedMount()
  const adapter = installMeleteAdapter(win, doc, {
    bridgeUrl: 'http://127.0.0.1:53160',
    token: 'synthetic-token',
    fetch: customFetch,
    mountShared: shared.mountShared,
  })

  adapter.openPanel()
  assert.ok(await waitFor(() => pendingResponses.length === 1))

  // Start a second /melete/state request after host switches to Model B.
  trigger.textContent = 'Synthetic Model B'
  const secondStatePromise = shared.getApi().fetchState()
  assert.ok(await waitFor(() => pendingResponses.length === 2))

  // Resolve the newer request FIRST.
  pendingResponses[1]({
    ok: true,
    status: 200,
    json: async () => ({
      localModel: { available: true, model: 'Antigravity', kind: 'antigravity-cloud' },
      job: { state: 'idle' },
      reviews: [],
      settings: { language: 'zh' },
    }),
  })
  const secondState = await secondStatePromise
  assert.equal(secondState.model, 'Synthetic Model B')

  // Now resolve the older, slower request with stale localModel payload while host is on B.
  pendingResponses[0]({
    ok: true,
    status: 200,
    json: async () => ({
      localModel: { available: true, model: 'Antigravity', kind: 'antigravity-cloud' },
      job: { state: 'idle' },
      reviews: [],
      settings: { language: 'zh' },
    }),
  })
  await delay(50)
  assert.equal(shared.getApi().getDisplayedModel(), 'Synthetic Model B',
    'slow /melete/state response must not revert to an older model')

  adapter.teardown()
})

test('local LiteRT mode ignores host cloud model selector and reports local checkpoint label', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'melete-litert-sync-'))
  const store = createStore(dir)
  const origin = 'http://127.0.0.1:41998'
  const localModel = {
    label: 'gemma4-26b',
    available: async () => true,
    complete: async () => '{}',
  }
  const bridge = await createBridgeServer({
    port: 0,
    store,
    allowedOrigins: [origin],
    localModel,
  })

  let adapter = null
  try {
    const env = createSyntheticEnv()
    const { win, doc } = env
    const { trigger } = buildHostDom(env, 'Cloud Model Should Be Ignored')

    const shared = createMockSharedMount()
    adapter = installMeleteAdapter(win, doc, {
      bridgeUrl: bridge.url,
      token: bridge.token,
      fetch: (url, init = {}) => globalThis.fetch(url, {
        ...init,
        headers: { ...(init.headers || {}), Origin: origin },
      }),
      mountShared: shared.mountShared,
    })

    adapter.openPanel()
    assert.ok(await waitFor(() => shared.getApi()?.getDisplayedModel() === 'gemma4-26b'))
    assert.equal((await shared.getApi().fetchState()).model, 'gemma4-26b')

    // Host cloud selector changes must not overwrite local LiteRT model.
    trigger.textContent = 'Another Cloud Model'
    doc._notifyMutation({ target: trigger, type: 'characterData' })
    await delay(50)
    assert.equal(shared.getApi().getDisplayedModel(), 'gemma4-26b')
    assert.equal((await shared.getApi().fetchState()).model, 'gemma4-26b')

  } finally {
    adapter?.teardown()
    bridge.server.closeAllConnections?.()
    await bridge.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('shared UI adapter wires live hostModel subscription and openSelector into DSH client', async () => {
  const { readFileSync } = await import('node:fs')
  const clientSource = readFileSync(new URL('../dist/client.js', import.meta.url), 'utf8')
  const adapted = adaptDshClient(clientSource)
  assert.match(adapted, /hostModel\.subscribe/)
  assert.match(adapted, /hostModel\.openSelector/)
})

test('synthetic cloud review records the actual switched model confirmed by native hook in meta.by', async () => {
  const where = i => '2026-12-10 · 会话 1234abcd #' + i
  const quote = i => 'Synthetic user line ' + i
  const digest = {
    stats: { withUserInput: 1, sampledSessions: 1 },
    text: [1, 2].map(i => `- [用户 #${i}] 「${quote(i)}」 · ${where(i)}`).join('\n'),
  }
  const replies = new Map()
  const model = createNativeCloudModel({ reply: async id => replies.get(id), handshakeMs: 1000 })
  let saved = null
  const task = createLocalReviews({
    model,
    digest: () => digest,
    store: {
      readSettings: async () => ({ highlightsAndMaxims: false, enableMemorySpace: false, enableAiLetter: false, enableFreeReview: false }),
      saveReview: async value => { saved = value },
    },
  })

  const start = await task.start({ range: { kind: 'all' }, lang: 'zh' })
  assert.equal(start.status, 202)
  const seen = new Set()
  const switchedModel = 'Synthetic Model B'
  for (let i = 0; i < 5; i++) {
    let ticket = null
    assert.ok(await waitFor(() => {
      const value = task.job().ticket
      if (value && !seen.has(value)) {
        ticket = value
        return true
      }
      return false
    }, 80))
    seen.add(ticket)
    const id = '22345678-1234-1234-1234-123456789ab' + i
    const pre = await model.onHook({ event: 'pre', ticket, conversationId: id, modelName: switchedModel })
    assert.equal(pre.ok, true)
    const firstCard = {
      dimension: 'H1',
      eventTitle: 'Two checks saved time',
      title: 'Verification-minded collaborator',
      body: 'The checks saved time.',
      judgment: 'The two requests list checks.',
      counterHypothesis: 'It may have followed a familiar process.',
      evidence: [1, 2].map(idx => ({ where: where(idx), quote: quote(idx) })),
    }
    replies.set(id, {
      text: JSON.stringify(i === 4
        ? { title: 'Synthetic title', summary: 'Synthetic summary.', question: 'What changed?' }
        : { cards: i === 0 ? [firstCard] : [] }),
      usage: { input: 20, output: 10 },
    })
    const stop = await model.onHook({ event: 'stop', ticket, conversationId: id, terminationReason: 'NO_TOOL_CALL' })
    assert.equal(stop.ok, true)
  }

  assert.ok(await waitFor(() => task.job().state === 'done', 80))
  assert.equal(saved?.meta?.by, switchedModel, 'saved report meta.by must attribute the actual model confirmed by native hook')
})
