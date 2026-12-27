import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBridgeServer } from '../src/host.js'
import { installMeleteAdapter } from '../src/renderer-adapter.js'
import { createStore } from '../src/store.js'
import { createSyntheticEnv } from './helpers/synthetic-dom.js'

async function waitFor(predicate) {
  for (let tries = 0; tries < 28 && !predicate(); tries++) {
    await new Promise(resolve => setTimeout(resolve, 25))
  }
}

function buildSyntheticDesktopDom(env, { withTitlebar = true, withHans = true, lang = 'zh', composerType = 'textarea' } = {}) {
  const { win, doc } = env
  doc.documentElement.setAttribute('lang', lang)

  const state = {
    newConvClicks: 0,
    enterPresses: 0,
    sendClicks: 0,
    formSubmits: 0,
    lastInputValue: '',
  }

  let titlebar = null
  let hansBtn = null
  if (withTitlebar) {
    titlebar = doc.createElement('header')
    titlebar.className = 'w-full flex items-center justify-between @container/titlebar'
    titlebar._rect = { top: 0, left: 0, right: win.innerWidth, bottom: 38, width: win.innerWidth, height: 38 }

    const leftBrand = doc.createElement('div')
    leftBrand.textContent = 'Antigravity'
    const rightGroup = doc.createElement('div')
    rightGroup.className = 'flex items-center justify-end'
    const actions = doc.createElement('div')
    actions.className = 'flex items-center'

    if (withHans) {
      hansBtn = doc.createElement('button')
      hansBtn.type = 'button'
      hansBtn.setAttribute('data-hans-titlebar', 'true')
      hansBtn.textContent = '中文'
      actions.appendChild(hansBtn)
    }

    const otherCtrl = doc.createElement('button')
    otherCtrl.type = 'button'
    otherCtrl.setAttribute('aria-label', 'Settings')
    otherCtrl.textContent = '⚙'
    actions.appendChild(otherCtrl)

    rightGroup.appendChild(actions)
    titlebar.appendChild(leftBrand)
    titlebar.appendChild(rightGroup)
    doc.body.appendChild(titlebar)
  }

  const shell = doc.createElement('div')
  shell.className = 'app-shell'

  const sidebar = doc.createElement('aside')
  sidebar._rect = { top: 38, left: 0, right: 240, bottom: 800, width: 240, height: 762 }
  const newConvBtn = doc.createElement('button')
  newConvBtn.type = 'button'
  newConvBtn.textContent = lang === 'zh' ? '新建对话' : 'New Conversation'
  newConvBtn.addEventListener('click', () => { state.newConvClicks++ })

  const customBtn = doc.createElement('a')
  customBtn.setAttribute('href', '/customizations')
  customBtn.textContent = lang === 'zh' ? '自定义' : 'Customizations'

  const projectsHdr = doc.createElement('div')
  projectsHdr.textContent = lang === 'zh' ? '项目' : 'Projects'

  const sidebarNav = doc.createElement('div')
  sidebarNav.setAttribute('data-testid', 'sidebar-navigation-items')
  sidebarNav.appendChild(newConvBtn)
  sidebarNav.appendChild(customBtn)
  sidebar.appendChild(sidebarNav)
  sidebar.appendChild(projectsHdr)

  const main = doc.createElement('main')
  main._rect = { top: 38, left: 240, right: win.innerWidth, bottom: 800, width: win.innerWidth - 240, height: 762 }

  const form = doc.createElement('form')
  form.addEventListener('submit', e => {
    e.preventDefault()
    state.formSubmits++
  })

  let composer
  if (composerType === 'textarea') {
    composer = doc.createElement('textarea')
    composer.setAttribute('placeholder', lang === 'zh' ? '输入消息…' : 'Ask anything…')
  } else {
    composer = doc.createElement('div')
    composer.setAttribute('contenteditable', 'true')
    composer.setAttribute('role', 'textbox')
  }

  composer.addEventListener('input', () => {
    state.lastInputValue = composerType === 'textarea' ? composer.value : composer.textContent
  })
  composer.addEventListener('keydown', e => {
    if (e.key === 'Enter') state.enterPresses++
  })

  const sendBtn = doc.createElement('button')
  sendBtn.type = 'submit'
  sendBtn.setAttribute('data-testid', 'send-button')
  sendBtn.textContent = 'Send'
  sendBtn.addEventListener('click', () => { state.sendClicks++ })

  form.appendChild(composer)
  form.appendChild(sendBtn)
  main.appendChild(form)

  shell.appendChild(sidebar)
  shell.appendChild(main)
  doc.body.appendChild(shell)

  return { titlebar, hansBtn, sidebar, customBtn, main, composer, newConvBtn, state }
}

test('mounts only in the sidebar and leaves a competing extension in place', async () => {
  const env = createSyntheticEnv({ lang: 'zh' })
  const dom = buildSyntheticDesktopDom(env, { withTitlebar: true, withHans: true, lang: 'zh' })
  const obsolete = env.doc.createElement('button')
  obsolete.id = 'melete-agy-titlebar-entry'
  dom.titlebar.appendChild(obsolete)
  const adapter = installMeleteAdapter(env.win, env.doc, {})

  try {
    const entry = env.doc.getElementById('melete-agy-sidebar-entry')
    const nav = dom.customBtn.parentElement
    assert.ok(entry)
    assert.equal(entry.textContent, '复盘')
    assert.equal(env.doc.getElementById('melete-agy-titlebar-entry'), null)
    const css = env.doc.getElementById('melete-agy-styles').textContent
    assert.match(css, /#melete-agy-panel \{[^}]*z-index: 40/s)
    assert.match(css, /#melete-agy-panel:not\(\.melete-shared-panel\) \.mel-card/)

    const powertools = env.doc.createElement('button')
    powertools.textContent = 'Powertools'
    nav.insertBefore(powertools, dom.customBtn.nextSibling)
    await new Promise(resolve => setTimeout(resolve, 60))
    assert.equal(dom.customBtn.nextSibling, powertools)
    assert.equal(powertools.nextSibling, entry)

    entry.click()
    assert.equal(entry.getAttribute('aria-expanded'), 'true')
    assert.ok(env.doc.getElementById('melete-agy-panel').querySelector('[data-melete-action="start-review"]'))
    entry.click()
    assert.equal(entry.getAttribute('aria-expanded'), 'false')
    assert.equal(powertools.nextSibling, entry)

    dom.customBtn.textContent = 'Personnalisation'
    env.doc.documentElement.setAttribute('lang', 'fr-FR')
    await waitFor(() => entry.textContent === 'Débrief')
    assert.equal(entry.textContent, 'Débrief')
    assert.equal(entry.getAttribute('aria-label'), 'Melete Débrief')
  } finally {
    adapter.teardown()
  }
})

test('shared panel uses the dark palette on open and follows host appearance changes', async () => {
  const env = createSyntheticEnv()
  buildSyntheticDesktopDom(env)
  env.doc.body.className = 'theme-standalone dark dark-theme theme-dark'
  const adapter = installMeleteAdapter(env.win, env.doc, {
    mountShared: () => ({ setLocale() {}, unmount() {} }),
  })

  try {
    adapter.openPanel()
    const panel = env.doc.getElementById('melete-agy-panel')
    assert.ok(panel.classList.contains('melete-dark'))
    assert.ok(panel.hasAttribute('data-ds-dark-theme'))

    env.doc.body.className = 'theme-standalone'
    await waitFor(() => !panel.hasAttribute('data-ds-dark-theme'))
    assert.ok(!panel.hasAttribute('data-ds-dark-theme'))
    assert.ok(!panel.classList.contains('melete-dark'))

    env.doc.documentElement.setAttribute('data-color-scheme', 'dark')
    await waitFor(() => panel.hasAttribute('data-ds-dark-theme'))
    assert.ok(panel.hasAttribute('data-ds-dark-theme'))
    assert.ok(panel.classList.contains('melete-dark'))
  } finally {
    adapter.teardown()
  }
})

test('a cloud review preserves an existing project draft before navigation', async () => {
  const env = createSyntheticEnv()
  const dom = buildSyntheticDesktopDom(env, { composerType: 'contenteditable' })
  env.win.location.pathname = '/conversation/synthetic'
  const newChat = env.doc.createElement('a')
  newChat.setAttribute('href', '/')
  let navigated = false
  newChat.addEventListener('click', () => { navigated = true })
  dom.customBtn.parentElement.appendChild(newChat)
  dom.composer.parentElement.setAttribute('data-testid', 'agent-input-box')
  dom.composer.textContent = 'Synthetic draft'
  let requested = false
  const adapter = installMeleteAdapter(env.win, env.doc, {
    bridgeUrl: 'http://127.0.0.1:53160',
    fetch: async url => {
      const path = new URL(url).pathname
      if (path === '/melete/state') return Response.json({ localModel: { kind: 'antigravity-cloud' } })
      if (path === '/melete/review') requested = true
      throw new Error('unexpected route')
    },
  })
  try {
    await adapter.openPanel()
    await adapter.startReview()
    assert.equal(navigated, false)
    assert.equal(dom.composer.textContent, 'Synthetic draft')
    assert.equal(requested, false)
    assert.equal(adapter.getState().startError, 'existing-draft')
  } finally {
    adapter.teardown()
  }
})

test('end-to-end panel: empty state, isolated JSON + Markdown reader, XSS safety, and in-panel job and independent language', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'melete-e2e-'))
  const store = createStore(dir, { allowCustomDelete: true })
  const appOrigin = 'http://127.0.0.1:58565'
  let ready = false
  let digestInput
  const modelPrompts = []
  const bridge = await createBridgeServer({
    port: 0, store, allowedOrigins: [appOrigin],
    localModel: {
      label: 'Synthetic on-device model',
      available: async () => ready,
      complete: async prompt => {
        modelPrompts.push(prompt)
        if (modelPrompts.length === 5) return JSON.stringify({ title: '新生成的合成复盘', summary: 'Synthetic summary', question: '' })
        if (modelPrompts.length === 6) return JSON.stringify({ title: '这段协作的纹理', blocks: [{ type: 'prose', text: '这两周里，你总是在动手之前先把边界写清楚。' }] })
        if (modelPrompts.length !== 1) return JSON.stringify({ cards: [] })
        return JSON.stringify({ cards: [{ eventTitle: '先把任务说清楚', title: '清晰交代型协作者', dimension: 'H1.1', body: 'Synthetic analysis.',
          judgment: 'A clear request.', counterHypothesis: 'It may be a one-off.',
          evidence: [{ quote: 'First request', where: '会话 aabbccdd #1' }, { quote: 'Second request', where: '会话 aabbccdd #2' }],
        }] })
      },
    },
    digest: range => {
      digestInput = range
      return { text: '- [用户 #1] 「First request」 · 会话 aabbccdd #1\n- [用户 #2] 「Second request」 · 会话 aabbccdd #2', stats: { withUserInput: 1, sampledSessions: 1 } }
    },
  })
  const fromApp = (url, opts) => fetch(url, { ...opts, headers: { ...opts.headers, Origin: appOrigin } })

  try {
    // 1. Empty state against real loopback bridge
    const envEmpty = createSyntheticEnv({ lang: 'zh', href: `${appOrigin}/#t=synth` })
    const domEmpty = buildSyntheticDesktopDom(envEmpty, { withTitlebar: true, withHans: true, lang: 'zh', composerType: 'textarea' })
    const adapterEmpty = installMeleteAdapter(envEmpty.win, envEmpty.doc, {
      bridgeUrl: bridge.url,
      token: bridge.token,
      fetch: fromApp,
    })

    const entryBtn = envEmpty.doc.getElementById('melete-agy-sidebar-entry')
    entryBtn.click()
    envEmpty.doc.querySelector('[data-melete-page="history"]').click()
    await new Promise(r => setTimeout(r, 40))

    const panel = envEmpty.doc.getElementById('melete-agy-panel')
    assert.ok(panel.classList.contains('melete-open'))
    assert.ok(panel.classList.contains('melete-surface-mounted'))
    assert.ok(domEmpty.main.contains(panel), 'panel should be integrated inside main content surface')
    assert.equal(domEmpty.main.getAttribute('data-melete-host-surface'), 'true')
    assert.ok(panel.querySelector('[data-melete-empty-state="true"]'), 'empty state should render when 0 reviews')

    panel.querySelector('[data-melete-action="start-review-empty"]').click()
    await waitFor(() => adapterEmpty.getState().startError === 'local-model-unavailable')
    assert.equal(panel.classList.contains('melete-open'), true)
    assert.match(panel.querySelector('[data-melete-review-status]').textContent, /模型未就绪/u)
    assert.equal(digestInput, undefined)
    assert.equal(domEmpty.state.newConvClicks, 0)
    assert.equal(domEmpty.state.sendClicks, 0)
    assert.equal((await store.listReviews()).length, 0)
    adapterEmpty.teardown()

    // 2. Seed synthetic JSON report (with XSS attempt & Domain 4 sealed) + standalone Markdown report
    await store.saveReview({
      meta: { id: '2026-11-30-synth', createdAt: '2026-11-30T20:00:00Z', range: '最近 30 天', lens: '0.4.0' },
      title: '双周协作回顾',
      prelude: '这两周你先写计划再动手。',
      scope: '仅合成测试样本',
      who: 'Synthetic reviewer',
      mirrors: [
        {
          title: '先立边界再委派 <img src=x onerror=alert(1)>',
          dimension: 'H1.1 掌舵',
          seen: '偏：先定验证标准再交由代理执行',
          body: '你在多步任务前会把 **边界条件和验收方式** 写明。',
          evidence: [{ quote: '先验证官方扩展点再写适配层', where: '2026-11-30 · 合成会话 #1' }],
          readings: [{ by: 'you', text: '可能想先确认可逆性再动工' }],
          ask: '哪些步骤其实可以先跑个小样例再写全？',
          maxim: { text: '凡事预则立，不预则废。', from: '中国 · 《礼记》' },
        },
      ],
      ai_side: {
        mirrors: [
          {
            title: '按计划逐步交付',
            dimension: 'A1.1 交付',
            body: '代理先回报阻塞再继续。',
            evidence: [],
            readings: [],
          },
        ],
        note_to_ai: '先读文档再动手。',
      },
      society: [],
      self_letter: '合成测试密信正文，不应默认展开。',
      question: '下周想保留哪条习惯？',
      experiments: [{ try: '继续先写检查清单', why: '减少返工', check: '下次看返工次数' }],
    })

    writeFileSync(
      join(store.REVIEWS, '2026-11-20-notes.md'),
      '---\nrange: 最近 7 天\ncreatedAt: 2026-11-20T09:00:00Z\n---\n# 十一月随记\n\n> 合成 Markdown 报告\n\n- **第一条**：保持本地独立保存\n',
    )

    ready = true
    const envRead = createSyntheticEnv({ lang: 'zh', href: `${appOrigin}/#t=synth2` })
    const domRead = buildSyntheticDesktopDom(envRead, { withTitlebar: true, withHans: true, lang: 'zh', composerType: 'contenteditable' })
    const adapterRead = installMeleteAdapter(envRead.win, envRead.doc, {
      bridgeUrl: bridge.url,
      token: bridge.token,
      fetch: fromApp,
    })

    envRead.doc.getElementById('melete-agy-sidebar-entry').click()
    await new Promise(r => setTimeout(r, 60))

    envRead.doc.querySelector('[data-melete-page="history"]').click()
    await new Promise(resolve => setTimeout(resolve, 50))
    const p2 = envRead.doc.getElementById('melete-agy-panel')
    const histItems = p2.querySelectorAll('[data-melete-review-id]')
    assert.equal(histItems.length, 2)
    assert.equal(histItems[0].getAttribute('data-melete-review-id'), '2026-11-30-synth')

    // XSS payload must be escaped as text, never parsed into an <img> tag
    assert.equal(p2.querySelectorAll('img').length, 0)
    // Highlight **...** renders into <mark>
    const marks = p2.querySelectorAll('mark.mel-hl')
    assert.equal(marks.length, 1)
    assert.equal(marks[0].textContent, '边界条件和验收方式')

    // Switch to Self domain -> sealed by default, self_letter hidden until clicked
    p2.querySelector('[data-melete-domain="self"]').click()
    const envelope = p2.querySelector('[data-melete-self-envelope="true"]')
    assert.ok(envelope)
    assert.ok(!envelope.textContent.includes('合成测试密信正文'))
    p2.querySelector('[data-melete-action="unlock-self"]').click()
    assert.ok(p2.querySelector('[data-melete-self-envelope="true"]').textContent.includes('合成测试密信正文'))

    // Switch to standalone Markdown report
    p2.querySelector('[data-melete-review-id="2026-11-20-notes"]').click()
    await new Promise(r => setTimeout(r, 40))
    const mdReport = p2.querySelector('[data-melete-markdown-report="true"]')
    assert.ok(mdReport)
    assert.ok(mdReport.textContent.includes('十一月随记'))
    assert.doesNotMatch(mdReport.textContent, /createdAt:|range:/i)
    assert.ok(mdReport.querySelector('strong')?.textContent === '第一条')

    p2.querySelector('[data-melete-page="home"]').click()
    const intent = p2.querySelector('textarea')
    intent.value = '想学会新东西'
    intent.dispatchEvent(new envRead.win.Event('input', { bubbles: true }))
    p2.querySelector('[data-melete-action="start-review"]').click()
    await waitFor(() => p2.textContent.includes('新生成的合成复盘'))
    assert.equal(digestInput.kind, 'year')
    assert.equal(modelPrompts.length, 8)
    assert.match(modelPrompts[0].user, /想学会新东西/)
    assert.match(modelPrompts[0].user, /你的用法/)
    assert.equal(domRead.state.newConvClicks, 0)
    assert.equal(domRead.state.sendClicks, 0)
    assert.match(p2.textContent, /新生成的合成复盘/)
    const generated = adapterRead.getState().activeReview
    assert.deepEqual(generated.meta.sources, ['antigravity'])
    assert.equal(generated.self_letter, undefined)

    p2.querySelector('[data-melete-page="settings"]').click()
    const locale = p2.querySelector('[data-melete-language]')
    locale.value = 'en'
    locale.dispatchEvent(new envRead.win.Event('change', { bubbles: true }))
    await waitFor(() => p2.textContent.includes('Language settings'))
    assert.match(p2.textContent, /Language settings/)
    assert.equal(envRead.doc.getElementById('melete-agy-sidebar-entry').textContent, '复盘')
    assert.equal((await store.readSettings()).language, 'en')

    // Re-open and close with Escape -> restores focus to the sidebar button
    await adapterRead.openPanel()
    envRead.doc.dispatchEvent(new envRead.win.KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    assert.equal(p2.classList.contains('melete-open'), false)
    assert.equal(envRead.doc.activeElement, envRead.doc.getElementById('melete-agy-sidebar-entry'))

    adapterRead.teardown()
    assert.equal(envRead.doc.getElementById('melete-agy-sidebar-entry'), null)
    assert.equal(envRead.doc.getElementById('melete-agy-panel'), null)
  } finally {
    await bridge.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('mounts cleanly when customizations is nested inside a horizontal plugin row', () => {
  const env = createSyntheticEnv({ lang: 'zh' })
  const dom = buildSyntheticDesktopDom(env, { lang: 'zh' })
  const nav = dom.customBtn.parentElement
  dom.customBtn.remove()

  const row = env.doc.createElement('div')
  row.className = 'flex items-center group/plugin-row'
  dom.customBtn.className = 'flex flex-1 items-center gap-2 px-2 py-1'
  const powertools = env.doc.createElement('a')
  powertools.setAttribute('href', '/powertools')
  powertools.textContent = 'Powertools'
  row.appendChild(dom.customBtn)
  row.appendChild(powertools)
  nav.appendChild(row)

  const adapter = installMeleteAdapter(env.win, env.doc, {})
  try {
    const entry = env.doc.getElementById('melete-agy-sidebar-entry')
    assert.ok(entry)
    assert.equal(entry.parentElement, nav)
    assert.equal(row.nextSibling, entry)
    assert.equal(entry.textContent, '复盘')
    assert.equal(entry.className.includes('flex-1'), false)
    assert.ok(entry.className.includes('items-center'))
  } finally {
    adapter.teardown()
  }
})

test('mounts after horizontal plugin row when sidebar-navigation-items marker is absent', () => {
  const env = createSyntheticEnv({ lang: 'zh' })
  const dom = buildSyntheticDesktopDom(env, { lang: 'zh' })
  const nav = dom.customBtn.parentElement
  nav.removeAttribute('data-testid')
  dom.customBtn.remove()

  const row = env.doc.createElement('div')
  row.className = 'flex items-center group/plugin-row'
  dom.customBtn.className = 'flex items-center gap-2 px-2 py-1'
  row.appendChild(dom.customBtn)
  dom.sidebar.insertBefore(row, nav.nextSibling)

  const adapter = installMeleteAdapter(env.win, env.doc, {})
  try {
    const entry = env.doc.getElementById('melete-agy-sidebar-entry')
    assert.ok(entry)
    assert.equal(entry.parentElement, dom.sidebar)
    assert.equal(row.nextSibling, entry)
    assert.equal(entry.textContent, '复盘')
  } finally {
    adapter.teardown()
  }
})

test('falls back to automations anchor when customizations link is missing', () => {
  const env = createSyntheticEnv({ lang: 'en' })
  const dom = buildSyntheticDesktopDom(env, { lang: 'en' })
  const nav = dom.customBtn.parentElement
  dom.customBtn.remove()

  const auto = env.doc.createElement('a')
  auto.setAttribute('href', '/automations')
  auto.className = 'flex items-center gap-2 px-2 py-1'
  auto.textContent = 'Automations'
  nav.appendChild(auto)

  const adapter = installMeleteAdapter(env.win, env.doc, {})
  try {
    const entry = env.doc.getElementById('melete-agy-sidebar-entry')
    assert.ok(entry)
    assert.equal(entry.parentElement, nav)
    assert.equal(entry.textContent, 'Review')
    assert.ok(entry.className.includes('px-2'))
  } finally {
    adapter.teardown()
  }
})

test('detects Powertools language and marks Melete UI with translate="no"', async () => {
  const env = createSyntheticEnv({ lang: 'en' })
  const dom = buildSyntheticDesktopDom(env, { lang: 'en' })
  dom.customBtn.textContent = 'Customizations'
  env.win.__agyLocalization = { language: 'zh-CN' }

  const adapter = installMeleteAdapter(env.win, env.doc, {})
  try {
    const entry = env.doc.getElementById('melete-agy-sidebar-entry')
    assert.ok(entry)
    assert.equal(entry.textContent, '复盘')
    assert.equal(entry.getAttribute('translate'), 'no')

    await adapter.openPanel()
    const panel = env.doc.getElementById('melete-agy-panel')
    assert.ok(panel)
    assert.equal(panel.getAttribute('translate'), 'no')

    env.win.__agyLocalization = { language: 'en' }
    dom.customBtn.textContent = 'Customizations '
    await waitFor(() => entry.textContent === 'Review')
    assert.equal(entry.textContent, 'Review')
    assert.equal(entry.getAttribute('translate'), 'no')

    // Native Chinese sidebar wins even when Powertools reports stale 'en'
    dom.customBtn.textContent = '插件'
    await waitFor(() => entry.textContent === '复盘')
    assert.equal(entry.textContent, '复盘')
  } finally {
    adapter.teardown()
  }
})
