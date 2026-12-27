// License notice: Author-owned code from v0.4.0 is MITNC-1.1 (see LICENSE); prior contributions co-authored by Clever530 (c74b7a5) remain Apache-2.0 (see LICENSE-APACHE-2.0 & NOTICE) with subsequent modifications noted per Apache-2.0 §4(b).
// Antigravity 桌面端薄渲染器适配层（零外部依赖，可独立注入浏览器渲染器，也可在合成 DOM 中直接测试）。
// 职责：
// 1. 在 Antigravity 的原生侧栏挂载复盘入口。
// 2. 点击入口直接在主内容区内嵌打开（或贴合主内容区呈现）复盘面板：展示隔离的 Antigravity 复盘历史、正文阅读器与空状态引导。
// 3. 面板直接发起本机复盘，并在完成后打开报告。

export function installMeleteAdapter(win, doc, config = {}) {
  if (!win || !doc || !doc.body) return null

  if (win.__meleteAgyAdapter && typeof win.__meleteAgyAdapter.teardown === 'function') {
    try { win.__meleteAgyAdapter.teardown() } catch {}
  }

  const SIDEBAR_ENTRY_ID = 'melete-agy-sidebar-entry'
  const SIDEBAR_NAV = '[data-testid="sidebar-navigation-items"]'
  const PANEL_ID = 'melete-agy-panel'
  const STYLE_ID = 'melete-agy-styles'
  const HOST_SURFACE_ATTR = 'data-melete-host-surface'
  const SVG_NS = 'http://www.w3.org/2000/svg'

  const bridgeUrl = typeof config.bridgeUrl === 'string' ? config.bridgeUrl.replace(/\/+$/, '') : ''
  const authToken = typeof config.token === 'string' ? config.token : ''
  const fetchImpl = typeof config.fetch === 'function'
    ? config.fetch
    : (typeof win.fetch === 'function' ? win.fetch.bind(win) : null)

  const TERMS = {
    zh: '复盘',
    en: 'Review',
    ja: '感想戦',
    ko: '복기',
    es: 'Análisis',
    fr: 'Débrief',
    de: 'Nachlese',
    ru: 'Разбор',
    pt: 'Análise',
  }

  const I18N = {
    zh: {
      entryAria: 'Melete 复盘',
      panelTitle: 'Melete · 复盘',
      tagline: '看看这段时间，你和 AI 是怎么一起做事的。',
      startReview: '开始复盘',
      refresh: '刷新',
      close: '关闭',
      historyTitle: '复盘记录',
      isolatedBadge: 'Antigravity 独立记录',
      emptyTitle: '还没有 Antigravity 复盘记录',
      emptyDesc: '保存一份 Antigravity 复盘后，就可以在这里读到。',
      bridgeUnavailable: '本地复盘桥接暂未连接，请先启动本地桥接服务；请确认本地桥接正在运行。',
      loading: '正在读取复盘报告……',
      selectHint: '请从左侧选择一期复盘报告。',
      domainHuman: '人用 AI',
      domainAi: 'AI 对你',
      domainSociety: '与社会',
      domainSelf: '自己',
      citationsToggle: '出处与读法',
      noMirrorsInDomain: '这一期里，这个方向没有展开具体镜子。',
      noteToAi: '给 AI 的偏好备忘',
      selfSealedTitle: '写给你自己的信',
      selfSealedBody: '这一域默认收起；分享前由你决定是否包含。',
      selfOpenBtn: '打开这封信',
      selfNoLetter: '这一期报告未附带可展开的信件正文。',
      selfHealthNotice: '提示：涉及情绪或健康的猜测仅作回看参照，AI 的判断并不准确，请以医生的诊断为准。',
      openQuestion: '一个开放的问题',
      experiments: '试试这么做',
      expWhy: '依据与差距',
      expCheck: '下次检验',
      byYou: '你这边的考虑',
      byAi: 'AI 当时的表现与缘由',
      byThing: '事情本身的要求',
      byOther: '当时的考量',
      markdownBadge: 'Markdown 报告',
      lensPrefix: '照见图谱',
      formatJson: '结构化',
      formatMd: 'MD',
    },
    en: {
      entryAria: 'Melete Review',
      panelTitle: 'Melete · Review',
      tagline: 'See how you and AI have been working together.',
      startReview: 'Start review',
      refresh: 'Refresh',
      close: 'Close',
      historyTitle: 'Review history',
      isolatedBadge: 'Isolated Antigravity',
      emptyTitle: 'No Antigravity reviews yet',
      emptyDesc: 'Saved Antigravity reviews appear here.',
      bridgeUnavailable: 'Local review bridge is unreachable. Start the local bridge to browse past reports; check that the local bridge is running.',
      loading: 'Loading report…',
      selectHint: 'Select a review from the list.',
      domainHuman: 'You → AI',
      domainAi: 'AI → You',
      domainSociety: 'With Society',
      domainSelf: 'Self',
      citationsToggle: 'Citations & readings',
      noMirrorsInDomain: 'No mirrors recorded in this domain for this review.',
      noteToAi: 'Note to AI',
      selfSealedTitle: 'Letter to yourself',
      selfSealedBody: 'This domain is collapsed by default; you choose whether a share includes it.',
      selfOpenBtn: 'Open letter',
      selfNoLetter: 'This report does not contain an unlocked self-letter.',
      selfHealthNotice: 'Note: AI guesses about mood or health are not medical assessments; consult a doctor.',
      openQuestion: 'An open question',
      experiments: 'Try this',
      expWhy: 'Evidence & gap',
      expCheck: 'Next check',
      byYou: 'Your perspective',
      byAi: 'AI side',
      byThing: 'Task context',
      byOther: 'Possible reading',
      markdownBadge: 'Markdown report',
      lensPrefix: 'Lens',
      formatJson: 'Structured',
      formatMd: 'MD',
    },
  }

  function normText(s) {
    return String(s || '').replace(/\s+/g, ' ').trim().toLowerCase()
  }

  function isElementVisible(el) {
    if (!el || el.nodeType !== 1) return false
    if (el.hidden) return false
    if (el.getAttribute && el.getAttribute('aria-hidden') === 'true') return false
    const styleAttr = el.style
    if (styleAttr && (styleAttr.display === 'none' || styleAttr.visibility === 'hidden')) return false
    if (typeof win.getComputedStyle === 'function') {
      try {
        const cs = win.getComputedStyle(el)
        if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false
      } catch {}
    }
    return true
  }

  function getInteractiveLabel(el) {
    if (!el) return ''
    return normText(el.textContent || el.getAttribute?.('aria-label') || el.getAttribute?.('title') || '')
  }

  function isInsideMelete(el) {
    let cur = el && el.nodeType === 1 ? el : el?.parentElement
    while (cur && cur.nodeType === 1) {
      if (cur.id === PANEL_ID || cur.id === SIDEBAR_ENTRY_ID) return true
      cur = cur.parentElement
    }
    return false
  }

  function isElementTreeVisible(el) {
    if (!el || el.nodeType !== 1) return false
    let cur = el
    while (cur && cur.nodeType === 1) {
      if (!isElementVisible(cur)) return false
      cur = cur.parentElement
    }
    return true
  }

  function findVisibleModelTrigger(targetDoc = doc) {
    const candidates = [...targetDoc.querySelectorAll('[data-testid="model-selector-trigger"]')]
      .filter(el => !isInsideMelete(el) && isElementTreeVisible(el))
    if (candidates.length === 0) return null
    const hasRealLayout = candidates.some(el => {
      const r = getRect(el)
      return r && r.width > 0 && r.height > 0
    })
    const layoutFiltered = hasRealLayout
      ? candidates.filter(el => {
          const r = getRect(el)
          return r && r.width > 0 && r.height > 0
        })
      : candidates
    const inComposer = layoutFiltered.filter(el => Boolean(el.closest?.('[data-testid="agent-input-box"]')))
    const pool = inComposer.length > 0 ? inComposer : layoutFiltered
    return pool[pool.length - 1] || null
  }

  function readHostModelName(targetDoc = doc) {
    const trigger = findVisibleModelTrigger(targetDoc)
    if (!trigger) return ''
    return String(trigger.textContent || '').replace(/\s+/g, ' ').trim()
  }

  function resolveCurrentModel(localModel = state.localModel) {
    if (!localModel?.available) return null
    if (localModel.kind !== 'antigravity-cloud') return localModel.model || null
    return readHostModelName(doc) || localModel.model || null
  }

  function syncHostModel() {
    if (!state.localModel) return
    sharedView?.setModel?.(resolveCurrentModel(state.localModel))
  }

  function openHostModelSelector() {
    const trigger = findVisibleModelTrigger(doc)
    if (trigger && typeof trigger.click === 'function') {
      trigger.click()
      return true
    }
    return false
  }

  function getRect(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return null
    try {
      return el.getBoundingClientRect()
    } catch {
      return null
    }
  }

  function detectLocale(targetDoc = doc, anchor = null) {
    const documentLanguage = normText(targetDoc.documentElement?.getAttribute?.('lang') || '')
    const documentCode = documentLanguage.split(/[-_]/)[0]
    let powertoolsLang = normText(win.__agyLocalization?.language || '')
    if (!powertoolsLang) {
      try { powertoolsLang = normText(win.localStorage?.getItem?.('agy-powertools-language') || '') } catch {}
    }
    const ptCode = powertoolsLang ? powertoolsLang.split(/[-_]/)[0] : ''
    if (ptCode && ptCode !== 'en' && TERMS[ptCode]) return ptCode
    if (documentCode !== 'en' && TERMS[documentCode]) return documentCode

    // Scan native sidebar labels (AGY now supports native Chinese & multi-language UI).
    // Collect sibling text excluding Melete itself so our own label never causes a feedback loop.
    const collectWithoutMelete = root => {
      if (!root) return ''
      const nodes = typeof root.querySelectorAll === 'function'
        ? [...root.querySelectorAll('a, button, [role="button"], [role="link"]')]
        : []
      if (nodes.length) {
        return nodes.filter(el => !isInsideMelete(el)).map(getInteractiveLabel).filter(Boolean).join(' ')
      }
      return isInsideMelete(root) ? '' : normText(root.textContent || '')
    }
    const navTexts = [
      !isInsideMelete(anchor?.adjacentTo) ? getInteractiveLabel(anchor?.adjacentTo) : '',
      collectWithoutMelete(targetDoc.querySelector?.(SIDEBAR_NAV)),
      collectWithoutMelete(anchor?.adjacentTo?.closest?.('nav, aside, [data-testid*="sidebar"]')),
    ].filter(Boolean).join(' ')

    const SIDEBAR_LOCALE_HINTS = [
      ['zh', ['新建对话', '新对话', '自动化', '插件', '自定义', '自訂', '客製化', '技能与自定义', '项目', '设置', '設定']],
      ['ja', ['新しい会話', '自動化', 'プラグイン', 'プロジェクト']],
      ['ko', ['새 대화', '자동화', '플러그인', '프로젝트', '설정']],
      ['de', ['neue unterhaltung', 'automatisierungen', 'einstellungen']],
      ['fr', ['nouvelle conversation', 'automatisations', 'paramètres']],
      ['es', ['nueva conversación', 'automatizaciones', 'ajustes']],
      ['ru', ['новый чат', 'автоматизации', 'настройки']],
      ['pt', ['nova conversa', 'automações', 'configurações']],
    ]
    for (const [lang, hints] of SIDEBAR_LOCALE_HINTS) {
      if (TERMS[lang] && hints.some(term => navTexts.includes(term))) return lang
    }

    if (ptCode && TERMS[ptCode]) return ptCode
    const navLang = normText(win.navigator?.language || (Array.isArray(win.navigator?.languages) ? win.navigator.languages[0] : ''))
    const code = (documentLanguage || navLang).split(/[-_]/)[0]
    return TERMS[code] ? code : 'en'
  }

  function stringsFor(locale) {
    return locale === 'zh' ? I18N.zh : I18N.en
  }

  function isDarkTheme() {
    const targets = [doc.documentElement, doc.body]
    for (const el of targets) {
      if (!el) continue
      const cls = normText(el.className)
      if (cls.includes('theme-dark') || cls.includes('vs-dark') || cls.includes('hc-black') || /\bdark\b/.test(cls)) {
        return true
      }
      const attrTheme = normText(el.getAttribute?.('data-theme') || el.getAttribute?.('data-color-scheme'))
      if (attrTheme === 'dark') return true
      if (el.hasAttribute?.('data-ds-dark-theme')) return true
    }
    return false
  }

  function findSidebarContainer(targetDoc = doc, titlebarEl = null) {
    const sidebarClosest = '[aria-label="Sidebar"], [aria-label="侧边栏"], aside, [role="navigation"], .bg-sidebar'
    const sidebar = targetDoc.querySelector(SIDEBAR_NAV)?.closest(sidebarClosest)
      || targetDoc.querySelector('a[href="/customizations"]')?.closest(sidebarClosest)
    if (sidebar && isElementVisible(sidebar)) return sidebar
    const candidates = [...targetDoc.querySelectorAll('aside, nav, [role="navigation"], [role="complementary"]')]
      .filter(el => !isInsideMelete(el) && isElementVisible(el))
      .filter(el => !titlebarEl || (!titlebarEl.contains(el) && !el.contains(titlebarEl)))
    return candidates[0] || null
  }

  function findMainContentSurface(targetDoc = doc, titlebarEl = null) {
    const nativeTitlebar = targetDoc.querySelector('[data-testid="pane-titlebar-toolbar"]')
      ?.closest('[class*="@container/titlebar"]')
    const nativeSurface = nativeTitlebar?.parentElement?.nextElementSibling
    if (nativeSurface && !isInsideMelete(nativeSurface) && isElementVisible(nativeSurface)) return nativeSurface

    const explicit = [
      ...targetDoc.querySelectorAll('main, [role="main"], [data-testid*="main-content"], [data-testid*="chat-canvas"], [data-testid*="conversation-panel"]'),
    ].filter(el => {
      if (isInsideMelete(el) || !isElementVisible(el)) return false
      if (titlebarEl && (el.contains(titlebarEl) || titlebarEl.contains(el))) return false
      const tag = (el.tagName || '').toLowerCase()
      return tag !== 'aside' && tag !== 'nav'
    })
    if (explicit.length > 0) return explicit[0]

    const sidebar = findSidebarContainer(targetDoc, titlebarEl)
    if (sidebar && sidebar.parentElement) {
      const siblings = [...sidebar.parentElement.children].filter(el => {
        if (el === sidebar || isInsideMelete(el) || !isElementVisible(el)) return false
        if (titlebarEl && (el === titlebarEl || el.contains(titlebarEl))) return false
        const tag = (el.tagName || '').toLowerCase()
        return tag !== 'aside' && tag !== 'nav'
      })
      const withComposer = siblings.find(el => el.querySelector?.('textarea, [contenteditable="true"], [role="textbox"]'))
      if (withComposer) return withComposer
      if (siblings.length === 1) return siblings[0]
    }

    return null
  }

  const state = {
    open: false,
    page: 'home',
    scope: 'year',
    year: new Date().getFullYear() - (new Date().getMonth() < 2 ? 1 : 0),
    from: '',
    to: '',
    intention: '',
    locale: 'en',
    hostLocale: 'en',
    language: 'auto',
    languageError: false,
    loading: false,
    bridgeError: '',
    reviews: [],
    activeId: '',
    activeReview: null,
    activeDomain: 'human',
    localModel: null,
    job: { state: 'idle' },
    tempConversationPolicy: 'delete',
    startError: '',
    unlockedSelfIds: new Set(),
  }

  let starting = false
  let followReview = false
  let advancedOpen = false
  let jobTimer = null
  let disposed = false
  let observer = null
  let observerTimer = null
  let syncingDom = false
  let mountedSurface = null
  let sharedPanel = null
  let sharedView = null
  let sharedStarting = false
  let stateFetchSeq = 0
  let latestStateSeq = 0
  let deleteTemporaryConversationsRequiresArchive = false
  let temporaryCleanupQueue = Promise.resolve()
  const temporaryCleanupKeys = new Set()

  function ensureStyles() {
    let styleEl = doc.getElementById(STYLE_ID)
    if (styleEl) return styleEl
    styleEl = doc.createElement('style')
    styleEl.id = STYLE_ID
    styleEl.textContent = `
      #${SIDEBAR_ENTRY_ID} {
        display: flex;
        align-items: center;
        justify-content: flex-start;
        width: 100%;
        flex: 0 0 auto;
        box-sizing: border-box;
        text-align: left;
      }
      #${SIDEBAR_ENTRY_ID} svg { width: 16px; height: 16px; flex: none; }
      #${SIDEBAR_ENTRY_ID}[aria-expanded="true"] { background: var(--sidebar-muted, rgba(127,127,127,.14)); }
      #${SIDEBAR_ENTRY_ID}:focus-visible { outline: 2px solid #6366f1; outline-offset: -2px; }
      [${HOST_SURFACE_ATTR}="true"] {
        position: relative !important;
      }
      #${PANEL_ID} {
        --mel-bg: #f8f7f4;
        --mel-surface: #ffffff;
        --mel-surface-2: #f1efe9;
        --mel-border: rgba(24, 24, 27, 0.12);
        --mel-text: #1c1917;
        --mel-muted: #57534e;
        --mel-accent: #4f46e5;
        --mel-accent-fg: #ffffff;
        --mel-hl: rgba(250, 204, 21, 0.34);
        position: fixed;
        top: 40px;
        right: 0;
        bottom: 0;
        left: 260px;
        z-index: 40;
        display: none;
        flex-direction: column;
        background: var(--mel-bg);
        color: var(--mel-text);
        border-top: 1px solid var(--mel-border);
        border-left: 1px solid var(--mel-border);
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        box-sizing: border-box;
      }
      #${PANEL_ID}.melete-surface-mounted {
        position: absolute;
        inset: 0;
        top: 0;
        right: 0;
        bottom: 0;
        left: 0;
        border-top: 0;
        border-left: 0;
      }
      #${PANEL_ID}.melete-open {
        display: flex;
      }
      #${PANEL_ID}.melete-dark {
        --mel-bg: #141518;
        --mel-surface: #1d1f24;
        --mel-surface-2: #252830;
        --mel-border: rgba(255, 255, 255, 0.12);
        --mel-text: #f3f4f6;
        --mel-muted: #a1a1aa;
        --mel-accent: #818cf8;
        --mel-accent-fg: #111827;
        --mel-hl: rgba(250, 204, 21, 0.22);
      }
      #${PANEL_ID} .mel-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 16px;
        padding: 16px 24px;
        border-bottom: 1px solid var(--mel-border);
        background: var(--mel-surface);
      }
      #${PANEL_ID} .mel-title {
        margin: 0;
        font-size: 18px;
        font-weight: 600;
      }
      #${PANEL_ID} .mel-tagline {
        margin: 4px 0 0;
        font-size: 13px;
        color: var(--mel-muted);
      }
      #${PANEL_ID} .mel-header-actions {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      #${PANEL_ID} .mel-btn {
        cursor: pointer;
        border: 1px solid var(--mel-border);
        background: var(--mel-surface-2);
        color: var(--mel-text);
        border-radius: 8px;
        padding: 7px 12px;
        font-size: 13px;
        font-weight: 500;
      }
      #${PANEL_ID} .mel-btn-primary {
        background: var(--mel-accent);
        color: var(--mel-accent-fg);
        border-color: transparent;
      }
      #${PANEL_ID} .mel-body {
        display: grid;
        grid-template-columns: 250px minmax(0, 1fr);
        flex: 1 1 auto;
        min-height: 0;
      }
      #${PANEL_ID} .mel-history {
        border-right: 1px solid var(--mel-border);
        padding: 16px 12px;
        overflow-y: auto;
        background: var(--mel-surface);
      }
      #${PANEL_ID} .mel-history-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin: 0 6px 12px;
        font-size: 12px;
        color: var(--mel-muted);
      }
      #${PANEL_ID} .mel-badge {
        display: inline-block;
        padding: 2px 7px;
        border-radius: 999px;
        background: var(--mel-surface-2);
        border: 1px solid var(--mel-border);
        font-size: 11px;
      }
      #${PANEL_ID} .mel-history-item {
        width: 100%;
        text-align: left;
        border: 1px solid transparent;
        background: transparent;
        color: var(--mel-text);
        border-radius: 8px;
        padding: 10px;
        margin-bottom: 6px;
        cursor: pointer;
      }
      #${PANEL_ID} .mel-history-item[aria-current="true"] {
        background: var(--mel-surface-2);
        border-color: var(--mel-border);
      }
      #${PANEL_ID} .mel-history-title {
        display: block;
        font-size: 13px;
        font-weight: 600;
        margin-bottom: 4px;
      }
      #${PANEL_ID} .mel-history-meta {
        display: block;
        font-size: 11px;
        color: var(--mel-muted);
      }
      #${PANEL_ID} .mel-reader {
        padding: 24px 32px;
        overflow-y: auto;
      }
      #${PANEL_ID} .mel-reader-inner {
        max-width: 720px;
        margin: 0 auto;
      }
      #${PANEL_ID} .mel-card {
        background: var(--mel-surface);
        border: 1px solid var(--mel-border);
        border-radius: 12px;
        padding: 18px 20px;
        margin-bottom: 16px;
      }
      #${PANEL_ID} .mel-tabs {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 8px;
        margin-bottom: 16px;
      }
      #${PANEL_ID} .mel-tab {
        cursor: pointer;
        border: 1px solid var(--mel-border);
        background: var(--mel-surface);
        color: var(--mel-text);
        border-radius: 10px;
        padding: 10px;
        text-align: left;
        font-size: 13px;
        font-weight: 500;
      }
      #${PANEL_ID} .mel-tab[aria-selected="true"] {
        border-color: var(--mel-accent);
        background: var(--mel-surface-2);
      }
      #${PANEL_ID} mark.mel-hl {
        background: var(--mel-hl);
        color: inherit;
        padding: 0 3px;
        border-radius: 3px;
      }
      #${PANEL_ID} .mel-empty {
        text-align: center;
        padding: 48px 24px;
      }
      #${PANEL_ID} .mel-details {
        margin-top: 12px;
        border-top: 1px dashed var(--mel-border);
        padding-top: 10px;
      }
      #${PANEL_ID} .mel-details summary {
        cursor: pointer;
        font-size: 13px;
        color: var(--mel-muted);
      }
      #${PANEL_ID} .mel-maxim {
        margin-top: 12px;
        font-size: 12px;
        color: var(--mel-muted);
        border-left: 2px solid var(--mel-border);
        padding-left: 10px;
      }
      #${PANEL_ID} .mel-error {
        margin-bottom: 14px;
        padding: 10px 14px;
        border-radius: 8px;
        border: 1px solid var(--mel-border);
        background: var(--mel-surface-2);
        font-size: 13px;
      }
      @media (max-width: 760px) {
        #${PANEL_ID}:not(.melete-surface-mounted) { left: 0; }
        #${PANEL_ID} .mel-body { grid-template-columns: 1fr; }
        #${PANEL_ID} .mel-history { border-right: 0; border-bottom: 1px solid var(--mel-border); max-height: 200px; }
        #${PANEL_ID} .mel-tabs { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      }

      #${PANEL_ID} {
        --mel-bg: #eee7dc;
        --mel-surface: #f9f4eb;
        --mel-surface-2: #efe5d8;
        --mel-border: rgba(95, 65, 47, .15);
        --mel-text: #302520;
        --mel-muted: #6d5e52;
        --mel-accent: #9f392b;
        --mel-jade: #2c716b;
        --mel-sky: #e6d6c1;
        --mel-glow: #e3e4d4;
        --mel-line: #467e7b;
        container-type: inline-size;
        background: radial-gradient(ellipse at 82% 10%, var(--mel-glow), transparent 58%),
          linear-gradient(160deg, var(--mel-sky), var(--mel-bg) 47%, var(--mel-surface-2));
      }
      #${PANEL_ID}.melete-dark {
        --mel-bg: #171318;
        --mel-surface: #272225;
        --mel-surface-2: #302829;
        --mel-border: rgba(241, 197, 164, .16);
        --mel-text: #f4eae0;
        --mel-muted: #c4b4a6;
        --mel-accent: #efac79;
        --mel-jade: #91cdb8;
        --mel-sky: #130f18;
        --mel-glow: #232126;
        --mel-line: #78ada0;
        --mel-accent-fg: #251818;
      }
      #${PANEL_ID} .mel-header {
        position: relative; z-index: 1; justify-content: space-between;
        background: transparent; border: 0; padding: 14px clamp(16px, 3vw, 44px) 5px;
      }
      #${PANEL_ID} .mel-nav { display: flex; gap: 10px; flex-wrap: wrap; }
      #${PANEL_ID} .mel-nav .mel-btn { border-color: transparent; background: transparent; border-radius: 999px; }
      #${PANEL_ID} .mel-nav [aria-current="page"] { color: var(--mel-accent); border-color: var(--mel-accent); }
      #${PANEL_ID} .mel-btn:focus-visible, #${PANEL_ID} summary:focus-visible,
      #${PANEL_ID} .mel-tab:focus-visible { outline: 2px solid var(--mel-jade); outline-offset: 2px; }
      #${PANEL_ID} .mel-landscape {
        pointer-events: none; position: absolute; inset: auto 0 0; width: 100%; height: 30%;
        color: var(--mel-line); opacity: .36;
      }
      #${PANEL_ID} .mel-home-page, #${PANEL_ID} .mel-records {
        z-index: 1; position: relative; overflow: auto; flex: 1 1 auto; min-height: 0;
        padding: 20px clamp(16px, 3.3vw, 52px) 42px; box-sizing: border-box;
      }
      #${PANEL_ID} .mel-home-grid {
        display: grid; grid-template-columns: minmax(280px, 420px) minmax(0, 1fr);
        gap: 34px; max-width: 1180px; margin: 0 auto; align-items: start;
      }
      #${PANEL_ID} .mel-brand { display: flex; align-items: center; gap: 16px; margin: 0 0 22px; }
      #${PANEL_ID} .mel-brand h1 { margin: 0; font-size: clamp(29px, 4cqi, 54px); line-height: 1.1; letter-spacing: -.03em; }
      #${PANEL_ID} .mel-brand h1 span { color: var(--mel-accent); }
      #${PANEL_ID} .mel-brand p { margin: 7px 0 0; color: var(--mel-muted); line-height: 1.6; }
      #${PANEL_ID} .mel-emblem {
        display: inline-grid; place-content: center; flex: none; width: 62px; height: 62px;
        border: 3px double var(--mel-accent); border-radius: 22px; color: var(--mel-accent);
        font-family: "Songti SC", Georgia, serif; font-size: 26px;
        box-shadow: 0 0 0 5px color-mix(in srgb, var(--mel-accent) 13%, transparent);
      }
      #${PANEL_ID} .mel-card, #${PANEL_ID} .mel-voice {
        background: color-mix(in srgb, var(--mel-surface) 91%, transparent);
        border: 1px solid var(--mel-border); border-radius: 15px; padding: 20px;
        box-shadow: 0 10px 35px rgba(31, 17, 15, .065);
      }
      #${PANEL_ID} .mel-cta { text-align: center; }
      #${PANEL_ID} .mel-cta .mel-btn { width: 100%; min-height: 51px; font-size: 16px; font-weight: 650; }
      #${PANEL_ID} .mel-btn-primary {
        color: var(--mel-accent-fg); background: linear-gradient(110deg, var(--mel-accent), var(--mel-jade));
      }
      #${PANEL_ID} .mel-cta p { margin: 13px 0 0; color: var(--mel-muted); font-size: 13px; }
      #${PANEL_ID} .mel-controls summary { cursor: pointer; font-weight: 600; }
      #${PANEL_ID} .mel-controls label { display: block; margin: 12px 0 5px; color: var(--mel-muted); font-size: 13px; }
      #${PANEL_ID} .mel-controls select, #${PANEL_ID} .mel-controls input, #${PANEL_ID} .mel-controls textarea {
        color: var(--mel-text); background: color-mix(in srgb, var(--mel-surface-2) 65%, transparent);
        border: 1px solid var(--mel-border); border-radius: 8px; padding: 9px;
        font: inherit; box-sizing: border-box; width: 100%; color-scheme: inherit;
      }
      #${PANEL_ID} .mel-controls [hidden] { display: none; }
      #${PANEL_ID} .mel-intent-chips { display: flex; gap: 6px; flex-wrap: wrap; margin: 8px 0; }
      #${PANEL_ID} .mel-intent-chips .mel-btn { padding: 4px 8px; border-radius: 999px; }
      #${PANEL_ID} .mel-controls textarea { resize: vertical; min-height: 74px; }
      #${PANEL_ID} .mel-control-row { display: flex; gap: 9px; }
      #${PANEL_ID} .mel-control-row > label { flex: 1; min-width: 0; }
      #${PANEL_ID} .mel-voices h2 { font-size: 16px; margin: 0 0 14px; }
      #${PANEL_ID} .mel-voice-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 13px; }
      #${PANEL_ID} .mel-voice:nth-child(even) { margin-top: 20px; }
      #${PANEL_ID} .mel-voice b { color: var(--mel-accent); font-size: 13px; }
      #${PANEL_ID} .mel-voice blockquote { margin: 10px 0 0; line-height: 1.65; font-family: "Songti SC", Georgia, serif; font-size: 16px; }
      #${PANEL_ID} .mel-records > * { max-width: 720px; margin-inline: auto; }
      #${PANEL_ID} .mel-records .mel-history {
        display: flex; flex-wrap: wrap; overflow: visible; gap: 8px; padding: 0 0 16px;
        border: 0; background: transparent;
      }
      #${PANEL_ID} .mel-history-item { width: auto; max-width: 100%; margin: 0; border-radius: 18px; padding: 7px 12px; }
      #${PANEL_ID} .mel-history-item[aria-current="true"] { border-color: var(--mel-accent); }
      #${PANEL_ID} .mel-history-meta { margin-top: 3px; }
      #${PANEL_ID} .mel-reader { overflow: visible; padding: 0; }
      #${PANEL_ID} .mel-reader-inner { line-height: 1.72; }
      #${PANEL_ID} [data-melete-cover], #${PANEL_ID} [data-melete-markdown-report] { padding: clamp(20px, 4cqi, 39px); }
      #${PANEL_ID} [data-melete-cover] .mel-emblem { margin: 0 0 19px 5px; width: 47px; height: 47px; }
      #${PANEL_ID} [data-melete-cover] h2 { font-size: clamp(25px, 4cqi, 38px); line-height: 1.3; }
      #${PANEL_ID} .mel-tab { border-top: 3px solid var(--domain-color); border-radius: 11px; padding: 12px; }
      #${PANEL_ID} .mel-tab[data-melete-domain="human"] { --domain-color: #5b92b4; }
      #${PANEL_ID} .mel-tab[data-melete-domain="ai"] { --domain-color: #6baba2; }
      #${PANEL_ID} .mel-tab[data-melete-domain="society"] { --domain-color: #c1a068; }
      #${PANEL_ID} .mel-tab[data-melete-domain="self"] { --domain-color: #b382a1; }
      #${PANEL_ID} .mel-tab[aria-selected="true"] { border-color: var(--domain-color); }
      #${PANEL_ID} [data-melete-self-envelope] { border-color: #b382a1; }
      @container (max-width: 760px) {
        #${PANEL_ID} .mel-home-grid { grid-template-columns: 1fr; gap: 10px; }
        #${PANEL_ID} .mel-tabs { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      }
      @container (max-width: 430px) {
        #${PANEL_ID} .mel-voice-grid { grid-template-columns: 1fr; }
        #${PANEL_ID} .mel-voice:nth-child(even) { margin-top: 0; }
      }
    `.replace(new RegExp(`#${PANEL_ID} (?=[^\\s{])`, 'g'), `#${PANEL_ID}:not(.melete-shared-panel) `) + `
      #${PANEL_ID}.melete-shared-panel > [data-melete-shared] {
        flex: 1;
        min-width: 0;
        min-height: 0;
        overflow: auto;
      }
      #${PANEL_ID}.melete-shared-panel[data-ds-dark-theme] {
        --dsw-alias-bg-base: var(--mel-bg);
        --dsw-alias-surface-panel: var(--mel-surface);
        --dsw-alias-danger: #ffb4ab;
        color-scheme: dark;
      }
    `
    const head = doc.head || doc.documentElement
    head.appendChild(styleEl)
    return styleEl
  }

  function createMirrorSvg() {
    const svg = doc.createElementNS(SVG_NS, 'svg')
    svg.setAttribute('width', '16')
    svg.setAttribute('height', '16')
    svg.setAttribute('viewBox', '104 158 1000 1000')
    svg.setAttribute('fill', 'none')
    svg.setAttribute('aria-hidden', 'true')

    const path = doc.createElementNS(SVG_NS, 'path')
    path.setAttribute('fill', 'currentColor')
    path.setAttribute('fill-rule', 'evenodd')
    path.setAttribute('d', 'M 535 225 C 595 225 653 267 674 325 C 731 337 777 381 765 433 C 815 455 851 495 851 535 C 851 551 847 564 839 577 C 840 608 832 633 817 657 C 807 674 807 703 810 728 C 812 742 805 749 795 749 L 786 749 C 782 749 781 755 781 761 C 781 772 773 777 766 777 C 765 785 762 790 753 793 C 744 796 740 807 736 816 C 727 834 711 834 692 827 C 679 822 668 814 658 809 C 651 805 645 811 641 821 C 626 850 622 885 631 912 C 637 934 651 944 676 958 C 727 986 780 1010 817 1052 C 673 1114 496 1106 358 1007 C 373 972 401 936 438 901 C 475 864 497 809 508 743 C 459 725 431 680 432 622 C 433 582 452 542 482 509 C 457 487 450 459 461 421 C 423 399 407 368 407 334 C 407 275 467 225 535 225 Z M 470 408 C 489 357 541 320 616 325 C 554 335 509 361 470 408 Z M 756 640 C 772 650 785 656 801 663 C 784 665 768 655 756 640 Z')

    svg.appendChild(path)
    return svg
  }

  function buildEntryButton(locale) {
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.id = SIDEBAR_ENTRY_ID
    btn.setAttribute('data-melete-agy-entry', 'true')
    btn.setAttribute('translate', 'no')
    btn.setAttribute('aria-label', 'Melete ' + (TERMS[locale] || TERMS.en))
    btn.setAttribute('aria-expanded', state.open ? 'true' : 'false')
    btn.setAttribute('aria-pressed', state.open ? 'true' : 'false')
    btn.setAttribute('aria-controls', PANEL_ID)

    const svg = createMirrorSvg()
    const span = doc.createElement('span')
    span.setAttribute('data-melete-label', 'true')
    span.textContent = TERMS[locale] || TERMS.en

    btn.appendChild(svg)
    btn.appendChild(span)
    btn.addEventListener('click', event => {
      event.preventDefault()
      event.stopPropagation()
      if (state.open) closePanel({ restoreFocus: true })
      else openPanel()
    })
    return btn
  }

  const FALLBACK_ENTRY_CLASS = 'flex w-full items-center justify-start h-8 min-w-0 gap-1.5 px-2 py-1 rounded-lg text-secondary-foreground hover:bg-sidebar-muted transition-colors duration-150'

  function isHorizontalSidebarRow(el) {
    if (!el || el.nodeType !== 1) return false
    if (typeof win.getComputedStyle === 'function') {
      try {
        const style = win.getComputedStyle(el)
        if (style && /^(inline-)?flex$/.test(style.display || '') && /^row(-reverse)?$/.test(style.flexDirection || '')) {
          return true
        }
      } catch {}
    }
    const classes = typeof el.className === 'string' ? el.className.split(/\s+/).filter(Boolean) : []
    return classes.includes('group/plugin-row')
      || (classes.some(name => /^(inline-)?flex$/.test(name)) && !classes.some(name => /^flex-col(-reverse)?$/.test(name)))
  }

  function findStyleAnchor(navContainer, customizations) {
    if (customizations && isElementVisible(customizations)) return customizations
    const auto = navContainer?.querySelector?.('a[href="/automations"]')
    if (auto && isElementVisible(auto)) return auto
    const links = navContainer?.querySelectorAll ? [...navContainer.querySelectorAll('a[href]')] : []
    return links.find(a => a.getAttribute?.('href') !== '/powertools' && isElementVisible(a)) || null
  }

  function resolveSidebarMountTarget(targetDoc = doc) {
    const customizations = targetDoc.querySelector('a[href="/customizations"]')
    const navContainer = customizations?.closest?.(SIDEBAR_NAV) || targetDoc.querySelector(SIDEBAR_NAV)
    if (navContainer && isElementVisible(navContainer)) {
      return {
        parent: navContainer,
        before: null,
        mode: 'append',
        anchor: findStyleAnchor(navContainer, customizations),
      }
    }
    const fallback = customizations && isElementVisible(customizations)
      ? customizations : targetDoc.querySelector('a[href="/automations"]')
    if (fallback?.parentElement && isElementVisible(fallback)) {
      let anchorRow = fallback
      let row = anchorRow.parentElement
      while (
        row?.parentElement &&
        row.parentElement !== targetDoc.body &&
        row.parentElement !== targetDoc.documentElement &&
        isHorizontalSidebarRow(row)
      ) {
        anchorRow = row
        row = anchorRow.parentElement
      }
      if (anchorRow.parentElement && isElementVisible(anchorRow.parentElement)) {
        return {
          parent: anchorRow.parentElement,
          before: anchorRow.nextSibling || null,
          mode: 'insert',
          anchor: fallback,
        }
      }
    }
    return null
  }

  function ensureSidebarEntry() {
    const target = resolveSidebarMountTarget(doc)
    let button = doc.getElementById(SIDEBAR_ENTRY_ID)
    if (!target) {
      button?.remove()
      return
    }
    const locale = detectLocale(doc, { adjacentTo: target.anchor })
    state.hostLocale = locale
    syncPanelLanguage()
    if (!button) button = buildEntryButton(locale)
    const classes = String(target.anchor?.className || '')
      .replace(/\bflex-1\b/g, '')
      .replace(/\s+/g, ' ')
      .trim() || FALLBACK_ENTRY_CLASS
    if (button.className !== classes) button.className = classes
    const label = button.querySelector('[data-melete-label="true"]')
    const labelText = TERMS[locale] || TERMS.en
    if (label.textContent !== labelText) label.textContent = labelText
    const attrs = {
      translate: 'no',
      'aria-label': 'Melete ' + labelText,
      'aria-expanded': String(state.open),
      'aria-pressed': String(state.open),
    }
    for (const [name, value] of Object.entries(attrs)) {
      if (button.getAttribute(name) !== value) button.setAttribute(name, value)
    }
    // Other extensions own their sibling positions. Mount once per native sidebar.
    if (button.parentElement !== target.parent) {
      if (target.mode === 'insert' && target.before && target.before.parentElement === target.parent) {
        target.parent.insertBefore(button, target.before)
      } else {
        target.parent.appendChild(button)
      }
    }
  }

  function releaseHostSurfaceAttr() {
    if (mountedSurface) {
      mountedSurface.removeAttribute(HOST_SURFACE_ATTR)
      mountedSurface = null
    }
  }

  function mountPanelInSurface(panel) {
    const surface = findMainContentSurface(doc)

    syncingDom = true
    try {
      if (surface) {
        if (mountedSurface && mountedSurface !== surface) {
          mountedSurface.removeAttribute(HOST_SURFACE_ATTR)
        }
        if (state.open) {
          surface.setAttribute(HOST_SURFACE_ATTR, 'true')
        } else {
          surface.removeAttribute(HOST_SURFACE_ATTR)
        }
        mountedSurface = surface
        panel.classList.add('melete-surface-mounted')
        panel.style.top = ''
        panel.style.left = ''
        if (panel.parentElement !== surface) {
          surface.appendChild(panel)
        }
      } else {
        releaseHostSurfaceAttr()
        panel.classList.remove('melete-surface-mounted')
        if (panel.parentElement !== doc.body) {
          doc.body.appendChild(panel)
        }
        const tbRect = getRect(doc.querySelector('[data-testid="pane-titlebar-toolbar"]')?.parentElement)
        const sbRect = getRect(findSidebarContainer(doc))
        panel.style.top = tbRect && tbRect.bottom > 0 ? `${Math.round(tbRect.bottom)}px` : '40px'
        panel.style.left = sbRect && sbRect.width > 40 && sbRect.width < 480 && sbRect.right > 0
          ? `${Math.round(sbRect.right)}px`
          : '0px'
      }
    } finally {
      syncingDom = false
    }
  }

  function appendHighlightedText(parent, text) {
    const str = String(text || '')
    const re = /\*\*([^*]+)\*\*/g
    let last = 0
    let match
    while ((match = re.exec(str)) !== null) {
      if (match.index > last) {
        parent.appendChild(doc.createTextNode(str.slice(last, match.index)))
      }
      const mark = doc.createElement('mark')
      mark.className = 'mel-hl'
      mark.textContent = match[1]
      parent.appendChild(mark)
      last = match.index + match[0].length
    }
    if (last < str.length) {
      parent.appendChild(doc.createTextNode(str.slice(last)))
    }
  }

  function appendInlineMarkdown(parent, text) {
    const str = String(text || '')
    const re = /(\*\*[^*]+\*\*|`[^`]+`)/g
    let last = 0
    let match
    while ((match = re.exec(str)) !== null) {
      if (match.index > last) {
        parent.appendChild(doc.createTextNode(str.slice(last, match.index)))
      }
      const token = match[0]
      if (token.startsWith('**')) {
        const strong = doc.createElement('strong')
        strong.textContent = token.slice(2, -2)
        parent.appendChild(strong)
      } else {
        const code = doc.createElement('code')
        code.textContent = token.slice(1, -1)
        parent.appendChild(code)
      }
      last = match.index + token.length
    }
    if (last < str.length) {
      parent.appendChild(doc.createTextNode(str.slice(last)))
    }
  }

  function renderMarkdownDocument(container, markdown) {
    const text = String(markdown || '').replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '')
    const lines = text.split(/\r?\n/)
    let ul = null

    const flushList = () => {
      if (ul) {
        container.appendChild(ul)
        ul = null
      }
    }

    for (const rawLine of lines) {
      const trimmed = rawLine.trimEnd().trim()
      if (!trimmed) {
        flushList()
        continue
      }
      if (/^---+$/.test(trimmed)) {
        flushList()
        container.appendChild(doc.createElement('hr'))
        continue
      }
      const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed)
      if (headingMatch) {
        flushList()
        const tag = `h${headingMatch[1].length}`
        const hEl = doc.createElement(tag)
        appendInlineMarkdown(hEl, headingMatch[2])
        container.appendChild(hEl)
        continue
      }
      if (trimmed.startsWith('> ')) {
        flushList()
        const bq = doc.createElement('blockquote')
        appendInlineMarkdown(bq, trimmed.slice(2))
        container.appendChild(bq)
        continue
      }
      if (/^[-*]\s+/.test(trimmed)) {
        if (!ul) ul = doc.createElement('ul')
        const li = doc.createElement('li')
        appendInlineMarkdown(li, trimmed.replace(/^[-*]\s+/, ''))
        ul.appendChild(li)
        continue
      }
      flushList()
      const p = doc.createElement('p')
      appendInlineMarkdown(p, trimmed)
      container.appendChild(p)
    }
    flushList()
  }

  function renderMirrorCard(mirror, t) {
    const card = doc.createElement('article')
    card.className = 'mel-card'
    card.setAttribute('data-melete-mirror', 'true')

    if (mirror.dimension) {
      const dim = doc.createElement('div')
      dim.className = 'mel-badge'
      dim.textContent = mirror.dimension
      card.appendChild(dim)
    }

    const h3 = doc.createElement('h3')
    h3.textContent = mirror.title || ''
    h3.style.margin = '10px 0 8px'
    h3.style.fontSize = '16px'
    card.appendChild(h3)

    if (mirror.seen) {
      const seen = doc.createElement('p')
      seen.textContent = mirror.seen
      seen.style.margin = '0 0 10px'
      seen.style.fontSize = '13px'
      seen.style.color = 'var(--mel-muted)'
      card.appendChild(seen)
    }

    if (mirror.body) {
      const body = doc.createElement('p')
      body.style.margin = '0'
      body.style.lineHeight = '1.65'
      appendHighlightedText(body, mirror.body)
      card.appendChild(body)
    }

    if (mirror.ask) {
      const ask = doc.createElement('p')
      ask.textContent = mirror.ask
      ask.style.margin = '12px 0 0'
      ask.style.fontWeight = '500'
      card.appendChild(ask)
    }

    const evidence = Array.isArray(mirror.evidence) ? mirror.evidence : []
    const readings = Array.isArray(mirror.readings) ? mirror.readings : []
    if (evidence.length > 0 || readings.length > 0) {
      const details = doc.createElement('details')
      details.className = 'mel-details'
      const summary = doc.createElement('summary')
      summary.textContent = t.citationsToggle
      details.appendChild(summary)

      if (evidence.length > 0) {
        const ul = doc.createElement('ul')
        for (const ev of evidence) {
          const li = doc.createElement('li')
          li.textContent = ev.where ? `「${ev.quote || ''}」 · ${ev.where}` : `「${ev.quote || ''}」`
          ul.appendChild(li)
        }
        details.appendChild(ul)
      }

      if (readings.length > 0) {
        const ul = doc.createElement('ul')
        const labels = { you: t.byYou, ai: t.byAi, thing: t.byThing, '': t.byOther }
        for (const rd of readings) {
          const li = doc.createElement('li')
          const key = typeof rd === 'object' && rd ? (rd.by || '') : ''
          const txt = typeof rd === 'string' ? rd : (rd?.text || '')
          li.textContent = `${labels[key] || t.byOther}：${txt}`
          ul.appendChild(li)
        }
        details.appendChild(ul)
      }

      card.appendChild(details)
    }

    if (mirror.maxim && mirror.maxim.text) {
      const maxim = doc.createElement('div')
      maxim.className = 'mel-maxim'
      maxim.textContent = mirror.maxim.from
        ? `「${mirror.maxim.text}」 —— ${mirror.maxim.from}`
        : `「${mirror.maxim.text}」`
      card.appendChild(maxim)
    }

    return card
  }

  function renderStructuredReport(container, review, t) {
    const cover = doc.createElement('section')
    cover.className = 'mel-card'
    cover.setAttribute('data-melete-cover', 'true')
    cover.appendChild(emblem())

    const title = doc.createElement('h2')
    title.textContent = review.title || review.meta?.id || 'Melete'
    title.style.margin = '0 0 8px'
    cover.appendChild(title)

    const metaBits = [review.meta?.range, review.meta?.createdAt ? String(review.meta.createdAt).slice(0, 10) : ''].filter(Boolean)
    if (metaBits.length > 0) {
      const metaEl = doc.createElement('div')
      metaEl.className = 'mel-badge'
      metaEl.textContent = metaBits.join(' · ')
      metaEl.style.marginBottom = '10px'
      cover.appendChild(metaEl)
    }

    if (review.prelude) {
      const prelude = doc.createElement('p')
      prelude.textContent = review.prelude
      prelude.style.lineHeight = '1.65'
      cover.appendChild(prelude)
    }

    if (review.scope) {
      const scope = doc.createElement('p')
      scope.textContent = review.scope
      scope.style.fontSize = '13px'
      scope.style.color = 'var(--mel-muted)'
      cover.appendChild(scope)
    }

    const { sampledSessions, withUserInput } = review.meta?.stats || {}
    if (Number.isInteger(sampledSessions) && Number.isInteger(withUserInput)) {
      const coverage = state.locale === 'zh'
        ? `所选范围内有 ${withUserInput} 段会话，复盘参考了其中 ${sampledSessions} 段的片段。`
        : `This review used excerpts from ${sampledSessions} of ${withUserInput} conversations in the selected range.`
      cover.appendChild(element('p', 'mel-muted', coverage))
    }

    if (review.who) {
      const who = doc.createElement('p')
      who.textContent = review.who
      who.style.fontSize = '13px'
      who.style.color = 'var(--mel-muted)'
      who.style.marginBottom = '0'
      cover.appendChild(who)
    }

    container.appendChild(cover)

    const humanMirrors = Array.isArray(review.mirrors) ? review.mirrors : []
    const aiMirrors = Array.isArray(review.ai_side?.mirrors) ? review.ai_side.mirrors : []
    const societyMirrors = Array.isArray(review.society) ? review.society : []

    const tabsBar = doc.createElement('div')
    tabsBar.className = 'mel-tabs'
    tabsBar.setAttribute('role', 'tablist')

    const domains = [
      { id: 'human', label: `${t.domainHuman} (${humanMirrors.length})` },
      { id: 'ai', label: `${t.domainAi} (${aiMirrors.length})` },
      { id: 'society', label: `${t.domainSociety} (${societyMirrors.length})` },
      { id: 'self', label: `🔒 ${t.domainSelf}` },
    ]

    for (const d of domains) {
      const tab = doc.createElement('button')
      tab.type = 'button'
      tab.className = 'mel-tab'
      tab.setAttribute('role', 'tab')
      tab.setAttribute('data-melete-domain', d.id)
      tab.setAttribute('aria-selected', state.activeDomain === d.id ? 'true' : 'false')
      tab.textContent = d.label
      tab.addEventListener('click', () => {
        if (state.activeDomain !== d.id) state.unlockedSelfIds.clear()
        state.activeDomain = d.id
        renderPanel()
      })
      tabsBar.appendChild(tab)
    }
    container.appendChild(tabsBar)

    if (state.activeDomain === 'self') {
      const selfCard = doc.createElement('section')
      selfCard.className = 'mel-card'
      selfCard.setAttribute('data-melete-self-envelope', 'true')
      const h3 = doc.createElement('h3')
      h3.textContent = t.selfSealedTitle
      h3.style.marginTop = '0'
      selfCard.appendChild(h3)

      const note = doc.createElement('p')
      note.textContent = t.selfSealedBody
      note.style.color = 'var(--mel-muted)'
      selfCard.appendChild(note)

      const reviewId = review.meta?.id || state.activeId
      const isUnlocked = state.unlockedSelfIds.has(reviewId)
      const selfLetter = typeof review.self_letter === 'string' ? review.self_letter.trim() : ''

      if (!isUnlocked) {
        const openBtn = doc.createElement('button')
        openBtn.type = 'button'
        openBtn.className = 'mel-btn'
        openBtn.setAttribute('data-melete-action', 'unlock-self')
        openBtn.textContent = t.selfOpenBtn
        openBtn.addEventListener('click', () => {
          state.unlockedSelfIds.add(reviewId)
          renderPanel()
        })
        selfCard.appendChild(openBtn)
      } else if (selfLetter) {
        const body = doc.createElement('p')
        body.textContent = selfLetter
        body.style.lineHeight = '1.65'
        selfCard.appendChild(body)

        const health = doc.createElement('p')
        health.textContent = t.selfHealthNotice
        health.style.fontSize = '12px'
        health.style.color = 'var(--mel-muted)'
        selfCard.appendChild(health)
      } else {
        const emptySelf = doc.createElement('p')
        emptySelf.textContent = t.selfNoLetter
        selfCard.appendChild(emptySelf)
      }
      container.appendChild(selfCard)
    } else {
      const list = state.activeDomain === 'human'
        ? humanMirrors
        : state.activeDomain === 'ai'
          ? aiMirrors
          : societyMirrors

      if (list.length === 0) {
        const emptyDomain = doc.createElement('div')
        emptyDomain.className = 'mel-card'
        emptyDomain.textContent = t.noMirrorsInDomain
        container.appendChild(emptyDomain)
      } else {
        for (const m of list) {
          container.appendChild(renderMirrorCard(m, t))
        }
      }

      if (state.activeDomain === 'ai' && review.ai_side?.note_to_ai) {
        const noteCard = doc.createElement('section')
        noteCard.className = 'mel-card'
        const h4 = doc.createElement('h4')
        h4.textContent = t.noteToAi
        h4.style.margin = '0 0 8px'
        const p = doc.createElement('p')
        p.textContent = review.ai_side.note_to_ai
        p.style.margin = '0'
        noteCard.appendChild(h4)
        noteCard.appendChild(p)
        container.appendChild(noteCard)
      }
    }

    if (review.question) {
      const qCard = doc.createElement('section')
      qCard.className = 'mel-card'
      const h4 = doc.createElement('h4')
      h4.textContent = t.openQuestion
      h4.style.margin = '0 0 8px'
      const p = doc.createElement('p')
      p.textContent = review.question
      p.style.margin = '0'
      qCard.appendChild(h4)
      qCard.appendChild(p)
      container.appendChild(qCard)
    }

    if (Array.isArray(review.experiments) && review.experiments.length > 0) {
      const expCard = doc.createElement('section')
      expCard.className = 'mel-card'
      const h4 = doc.createElement('h4')
      h4.textContent = t.experiments
      h4.style.margin = '0 0 10px'
      expCard.appendChild(h4)

      for (const exp of review.experiments) {
        const item = doc.createElement('div')
        item.style.marginBottom = '10px'
        const pTry = doc.createElement('p')
        pTry.textContent = exp.try || ''
        pTry.style.fontWeight = '600'
        pTry.style.margin = '0 0 4px'
        item.appendChild(pTry)

        if (exp.why) {
          const pWhy = doc.createElement('p')
          pWhy.textContent = `${t.expWhy}：${exp.why}`
          pWhy.style.margin = '0 0 2px'
          pWhy.style.fontSize = '13px'
          pWhy.style.color = 'var(--mel-muted)'
          item.appendChild(pWhy)
        }
        if (exp.check) {
          const pCheck = doc.createElement('p')
          pCheck.textContent = `${t.expCheck}：${exp.check}`
          pCheck.style.margin = '0'
          pCheck.style.fontSize = '13px'
          pCheck.style.color = 'var(--mel-muted)'
          item.appendChild(pCheck)
        }
        expCard.appendChild(item)
      }
      container.appendChild(expCard)
    }

    if (review.coda || review.meta?.lens) {
      const footer = doc.createElement('div')
      footer.style.fontSize = '12px'
      footer.style.color = 'var(--mel-muted)'
      footer.style.padding = '8px 4px'
      const bits = []
      if (review.coda) bits.push(review.coda)
      if (review.meta?.lens) bits.push(`${t.lensPrefix} ${review.meta.lens}`)
      footer.textContent = bits.join(' · ')
      container.appendChild(footer)
    }
  }

  function ensurePanel() {
    doc.getElementById('melete-agy-titlebar-entry')?.remove()
  ensureStyles()
    let panel = doc.getElementById(PANEL_ID) || sharedPanel
    if (!panel) {
      panel = doc.createElement('section')
      panel.id = PANEL_ID
      panel.setAttribute('translate', 'no')
      panel.setAttribute('role', 'region')
      panel.tabIndex = -1
    }
    mountPanelInSurface(panel)
    return panel
  }

  function element(tag, className = '', text = '') {
    const el = doc.createElement(tag)
    if (className) el.className = className
    if (text) el.textContent = text
    return el
  }

  function emblem() {
    const mark = element('span', 'mel-emblem', state.locale === 'zh' ? '✺' : 'Μ')
    mark.setAttribute('aria-hidden', 'true')
    return mark
  }

  function landscape() {
    const svg = doc.createElementNS(SVG_NS, 'svg')
    svg.setAttribute('class', 'mel-landscape')
    svg.setAttribute('viewBox', '0 0 1200 250')
    svg.setAttribute('preserveAspectRatio', 'none')
    svg.setAttribute('aria-hidden', 'true')
    const strokes = [
      'M0 204 Q156 202 280 214 T560 206 T900 216 T1200 207 M0 226 Q136 238 303 226 T610 231 T938 223 T1200 233',
      'M0 188 Q68 172 101 143 T197 150 Q240 177 304 182 M829 178 Q877 162 926 130 T1016 133 Q1067 168 1122 173 T1200 164',
      'M1021 83 A29 29 0 0 0 1074 83 Q1049 100 1021 83Z M1106 94 q8 -9 16 0 q7 -7 14 0 M137 98 q11 -14 22 0 q12 -8 19 0',
    ]
    for (const d of strokes) {
      const path = doc.createElementNS(SVG_NS, 'path')
      path.setAttribute('d', d)
      path.setAttribute('stroke', 'currentColor')
      path.setAttribute('stroke-width', '1.3')
      path.setAttribute('fill', 'none')
      svg.appendChild(path)
    }
    return svg
  }

  function localDay(date = new Date()) {
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
  }

  function jobActive() {
    return starting || ['reading', 'writing', 'saving'].includes(state.job.state)
  }

  function reviewStatusText(zh) {
    const code = state.startError || state.job.error
    if (code === 'no-records') return zh ? '所选日期内没有可复盘的 Antigravity 会话。' : 'No Antigravity conversations in this range.'
    if (code === 'local-model-unavailable' || (!jobActive() && state.localModel?.available === false)) {
      return zh
        ? '本机 Antigravity 模型未就绪。真实会话只在本机处理。'
        : 'The on-device Antigravity model is unavailable. Conversation history stays on this device.'
    }
    if (code === 'cloud-start-failed') return zh
      ? '无法启动独立的 Antigravity 复盘对话。已有草稿会保留。'
      : 'Could not open a separate Antigravity review conversation. Existing drafts are preserved.'
    if (code === 'existing-draft') return zh
      ? '当前对话还有草稿。切到一个空白对话后即可开始复盘。'
      : 'There is a draft in this conversation. Switch to a blank conversation to start the review.'
    if (code === 'cloud-hook-unavailable') return zh
      ? 'Antigravity 未启动复盘钩子。本次没有发送记录片段。'
      : 'Antigravity did not start the review hook. No excerpts were sent.'
    if (code || state.bridgeError) return zh ? '本地复盘未完成，请重试。' : 'The local review did not complete. Try again.'
    if (state.job.state === 'reading') return zh ? '正在读取所选范围的记录…' : 'Reading the selected conversations…'
    if (state.job.state === 'writing') return state.localModel?.kind === 'antigravity-cloud'
      ? (zh ? 'Antigravity 模型正在撰写…' : 'Antigravity’s model is writing…')
      : (zh ? '本机模型正在撰写…' : 'The on-device model is writing…')
    if (state.job.state === 'saving') return zh ? '正在保存复盘…' : 'Saving the review…'
    if (starting) return zh ? '正在启动本地复盘…' : 'Starting the local review…'
    return ''
  }

  function scopeText(zh) {
    if (state.scope === 'all') return zh ? '全部记录' : 'All records'
    if (state.scope === 'custom') {
      if (!state.from || !state.to || state.from > state.to || state.to > localDay()) return ''
      return state.from + ' – ' + state.to
    }
    const start = state.year + '-01-01'
    const end = state.year === new Date().getFullYear() ? localDay() : state.year + '-12-31'
    return (zh ? state.year + ' 年' : String(state.year)) + '（' + start + ' – ' + end + '）'
  }

  function renderHome(t) {
    const zh = state.locale === 'zh'
    const page = element('main', 'mel-home-page')
    const grid = element('div', 'mel-home-grid')
    const column = element('div')
    const brand = element('div', 'mel-brand')
    const intro = element('div')
    const title = element('h1', '', 'Melete ')
    title.appendChild(element('span', '', TERMS[state.locale] || TERMS.en))
    intro.appendChild(title)
    intro.appendChild(element('p', '', t.tagline))
    brand.appendChild(emblem())
    brand.appendChild(intro)
    column.appendChild(brand)

    const cta = element('section', 'mel-card mel-cta')
    const start = element('button', 'mel-btn mel-btn-primary', t.startReview + '　↗')
    start.type = 'button'
    start.setAttribute('data-melete-action', 'start-review')
    start.addEventListener('click', () => { startReview() })
    const summary = element('p')
    cta.appendChild(start)
    cta.appendChild(summary)
    cta.appendChild(element('p', '', zh
      ? '仅用 Antigravity 的本机记录 · 完成后自动保存在本机复盘记录'
      : 'Antigravity history on this device · Automatically saves to Review history'))
    if (state.localModel?.kind === 'antigravity-cloud') {
      cta.appendChild(element('p', '', zh
        ? '必要片段在本机脱敏后，由 Antigravity 当前的云模型在独立对话中处理。'
        : 'Only the necessary, locally redacted excerpts go to Antigravity’s current cloud model in a separate conversation.'))
    }
    const status = element('p', '', reviewStatusText(zh))
    status.setAttribute('data-melete-review-status', 'true')
    status.setAttribute('role', 'status')
    status.hidden = !status.textContent
    cta.appendChild(status)
    column.appendChild(cta)

    const controls = element('details', 'mel-card mel-controls')
    controls.open = advancedOpen
    controls.addEventListener('toggle', () => { advancedOpen = controls.open })
    if (!state.from && !state.to) {
      const defaultYear = new Date().getFullYear() - (new Date().getMonth() < 2 ? 1 : 0)
      state.from = defaultYear + '-01-01'
      state.to = localDay()
    }
    controls.appendChild(element('summary', '', zh ? '高级操作 · 范围与意图' : 'Range and intention'))
    const scopeLabel = element('label', '', zh ? '选择复盘范围' : 'Review range')
    const choice = element('select')
    choice.setAttribute('data-melete-scope', 'true')
    for (const [value, label] of [
      ['year', zh ? '按年份' : 'By year'],
      ['custom', zh ? '手选范围' : 'Custom dates'],
      ['all', zh ? '全部记录' : 'All records'],
    ]) {
      const option = element('option', '', label)
      option.value = value
      choice.appendChild(option)
    }
    choice.value = state.scope
    scopeLabel.appendChild(choice)
    controls.appendChild(scopeLabel)

    const yearLabel = element('label', '', zh ? '年份' : 'Year')
    const year = element('select')
    const currentYear = new Date().getFullYear()
    for (let y = currentYear; y >= 2020; y--) {
      const defaultYear = new Date().getFullYear() - (new Date().getMonth() < 2 ? 1 : 0)
      const yearName = zh ? y + ' 年' : String(y)
      const option = element('option', '', yearName + (y === defaultYear ? (zh ? '（默认）' : ' (default)') : ''))
      option.value = String(y)
      year.appendChild(option)
    }
    year.value = String(state.year)
    yearLabel.appendChild(year)
    controls.appendChild(yearLabel)

    const dateRow = element('div', 'mel-control-row')
    for (const [key, label] of [['from', zh ? '从' : 'From'], ['to', zh ? '到' : 'To']]) {
      const dateLabel = element('label', '', label)
      const field = element('input')
      field.type = 'date'
      field.max = localDay()
      field.value = state[key]
      field.addEventListener('change', () => { state[key] = field.value; syncRange() })
      dateLabel.appendChild(field)
      dateRow.appendChild(dateLabel)
    }
    controls.appendChild(dateRow)
    const syncRange = () => {
      const range = scopeText(zh)
      yearLabel.hidden = state.scope !== 'year'
      dateRow.hidden = state.scope !== 'custom'
      start.disabled = !range || jobActive() || !state.localModel
      summary.textContent = range
        ? (zh ? '当前范围：' : 'Current range: ') + range
        : (zh ? '请选择有效的起止日期' : 'Choose a valid date range')
    }
    choice.addEventListener('change', () => { state.scope = choice.value; syncRange() })
    year.addEventListener('change', () => { state.year = Number(year.value); syncRange() })
    syncRange()

    const intentLabel = element('label', '', zh ? '写更希望复盘的内容（可选）' : 'What to focus on (optional)')
    const intent = element('textarea')
    intent.value = state.intention
    intent.maxLength = 500
    intent.placeholder = zh ? '你希望复盘时更看重什么？' : 'What would you like to focus on?'
    intent.addEventListener('input', () => { state.intention = intent.value })
    const chips = element('div', 'mel-intent-chips')
    const choices = zh
      ? ['想更高效', '想学会新东西', '想保住自己的文风', '想让交出去的东西更可靠']
      : ['Work more efficiently', 'Learn something new', 'Keep my own voice', 'Make the result more reliable']
    for (const text of choices) {
      const chip = element('button', 'mel-btn', text)
      chip.type = 'button'
      chip.addEventListener('click', () => {
        const ideas = state.intention.split(zh ? '；' : '; ').filter(Boolean)
        if (!ideas.includes(text)) ideas.push(text)
        state.intention = ideas.join(zh ? '；' : '; ').slice(0, 500)
        intent.value = state.intention
      })
      chips.appendChild(chip)
    }
    controls.appendChild(chips)
    intentLabel.appendChild(intent)
    controls.appendChild(intentLabel)
    column.appendChild(controls)
    grid.appendChild(column)

    const voices = element('section', 'mel-voices')
    voices.appendChild(element('h2', '', zh ? '众声 · 对话摘录' : 'Voices · Conversation excerpts'))
    const quotes = zh ? [
      ['Claude Opus 5.5', '说真话，包括让人不太舒服的话。'],
      ['Z.ai GLM 5.3', 'AI 可以是镜子，帮你看得更清楚。'],
      ['豆包 快速', '分清“AI 输出”和“自我认知”。'],
      ['Claude Opus 5.5', '把 AI 当作帮你想清楚问题的伙伴，而不是替你思考的人。'],
    ] : [
      ['Claude Opus 5.5', 'Tell the truth, including things people may not want to hear.'],
      ['Z.ai GLM 5.3', 'AI can be a mirror that helps you see more clearly.'],
      ['Doubao', 'Distinguish AI output from your own understanding.'],
      ['Claude Opus 5.5', 'Treat AI as a partner that helps you think a problem through, not someone who thinks for you.'],
    ]
    const cards = element('div', 'mel-voice-grid')
    for (const [speaker, quote] of quotes) {
      const card = element('article', 'mel-voice')
      card.appendChild(element('b', '', speaker))
      card.appendChild(element('blockquote', '', '“' + quote + '”'))
      cards.appendChild(card)
    }
    voices.appendChild(cards)
    grid.appendChild(voices)
    page.appendChild(grid)
    return page
  }

  function syncPanelLanguage() {
    state.locale = state.language === 'auto'
      ? (TERMS[state.hostLocale] ? state.hostLocale : 'en')
      : (TERMS[state.language] ? state.language : 'en')
  }

  function renderSettings() {
    const zh = state.locale === 'zh'
    const page = element('main', 'mel-records')
    const content = element('section', 'mel-card mel-controls')
    content.appendChild(element('h2', '', zh ? '语言设置' : 'Language settings'))
    const label = element('label', '', zh ? 'Melete 界面语言' : 'Melete display language')
    const select = element('select')
    select.setAttribute('data-melete-language', 'true')
    const options = [['auto', zh ? '跟随 Antigravity' : 'Follow Antigravity'], ['zh', '简体中文'], ['en', 'English']]
    for (const [value, text] of options) {
      const option = element('option', '', text)
      option.value = value
      select.appendChild(option)
    }
    select.value = state.language
    select.addEventListener('change', async () => {
      select.disabled = true
      state.languageError = false
      try {
        const settings = await apiGet('/melete/settings', { language: select.value })
        state.language = settings.language
        syncPanelLanguage()
      } catch {
        state.languageError = true
      }
      renderPanel()
      doc.querySelector('[data-melete-language]')?.focus()
    })
    label.appendChild(select)
    content.appendChild(label)
    content.appendChild(element('p', '', zh ? '侧栏按钮始终跟随 Antigravity。' : 'The sidebar button follows Antigravity.'))
    if (state.languageError) {
      const note = element('p', 'mel-error', zh ? '语言设置未保存，请重试。' : 'Language setting could not be saved.')
      note.setAttribute('role', 'status')
      content.appendChild(note)
    }
    page.appendChild(content)
    return page
  }

  function renderPanel() {
    if (disposed) return
    const panel = ensurePanel()
    if (typeof config.mountShared === 'function') {
      renderSharedPanel(panel)
      return
    }
    const scroll = panel.querySelector(state.page === 'home' ? '.mel-home-page' : '.mel-records')?.scrollTop ?? 0
    const t = stringsFor(state.locale)

    panel.setAttribute('aria-label', t.panelTitle)
    const isSurface = panel.classList.contains('melete-surface-mounted')
    panel.className = ''
    if (isSurface) panel.classList.add('melete-surface-mounted')
    if (state.open) panel.classList.add('melete-open')
    if (isDarkTheme()) panel.classList.add('melete-dark')

    syncingDom = true
    try {
      while (panel.firstChild) panel.removeChild(panel.firstChild)

      panel.appendChild(landscape())
      const header = element('header', 'mel-header')
      const nav = element('nav', 'mel-nav')
      const zh = state.locale === 'zh'
      for (const [page, label] of [['home', zh ? '主页' : 'Home'], ['history', t.historyTitle], ['settings', zh ? '设置' : 'Settings']]) {
        const button = element('button', 'mel-btn', label)
        button.type = 'button'
        button.setAttribute('data-melete-page', page)
        if (state.page === page) button.setAttribute('aria-current', 'page')
        button.addEventListener('click', () => {
          if (state.page === page) return
          state.unlockedSelfIds.clear()
          state.page = page
          renderPanel()
          if (page === 'history') refresh()
        })
        nav.appendChild(button)
      }
      header.appendChild(nav)

      const actions = element('div', 'mel-header-actions')
      if (state.page === 'history') {
        const reload = element('button', 'mel-btn', t.refresh)
        reload.type = 'button'
        reload.addEventListener('click', () => { refresh() })
        actions.appendChild(reload)
      }
      const close = element('button', 'mel-btn', '×')
      close.type = 'button'
      close.setAttribute('aria-label', t.close)
      close.addEventListener('click', () => { closePanel({ restoreFocus: true }) })
      actions.appendChild(close)
      header.appendChild(actions)
      panel.appendChild(header)

      if (state.page === 'home') {
        const home = renderHome(t)
        panel.appendChild(home)
        home.scrollTop = scroll
        return
      }

      if (state.page === 'settings') {
        panel.appendChild(renderSettings())
        return
      }

      const body = element('div', 'mel-records')
      const historyAside = doc.createElement('aside')
      historyAside.className = 'mel-history'

      for (const item of state.reviews) {
        const btn = doc.createElement('button')
        btn.type = 'button'
        btn.className = 'mel-history-item'
        btn.setAttribute('data-melete-review-id', item.id)
        if (item.id === state.activeId) btn.setAttribute('aria-current', 'true')

        const titleSpan = doc.createElement('span')
        titleSpan.className = 'mel-history-title'
        titleSpan.textContent = item.title || item.id

        const metaSpan = doc.createElement('span')
        metaSpan.className = 'mel-history-meta'
        const dateStr = item.createdAt ? String(item.createdAt).slice(0, 10) : ''
        metaSpan.textContent = [dateStr, item.range].filter(Boolean).join(' · ')

        btn.appendChild(titleSpan)
        btn.appendChild(metaSpan)
        btn.addEventListener('click', () => {
          selectReview(item.id)
        })
        historyAside.appendChild(btn)
      }

      const reader = doc.createElement('main')
      reader.className = 'mel-reader'
      const readerInner = doc.createElement('div')
      readerInner.className = 'mel-reader-inner'

      if (state.bridgeError) {
        const errBox = doc.createElement('div')
        errBox.className = 'mel-error'
        errBox.setAttribute('data-melete-error', 'true')
        errBox.textContent = t.bridgeUnavailable
        readerInner.appendChild(errBox)
      }

      if (state.loading) {
        const loadingCard = doc.createElement('div')
        loadingCard.className = 'mel-card'
        loadingCard.textContent = t.loading
        readerInner.appendChild(loadingCard)
      } else if (state.reviews.length === 0) {
        const emptyCard = doc.createElement('section')
        emptyCard.className = 'mel-card mel-empty'
        emptyCard.setAttribute('data-melete-empty-state', 'true')

        const iconWrap = doc.createElement('div')
        iconWrap.style.marginBottom = '12px'
        iconWrap.appendChild(createMirrorSvg())

        const h2 = doc.createElement('h2')
        h2.textContent = t.emptyTitle
        h2.style.margin = '0 0 8px'
        h2.style.fontSize = '18px'

        const p = doc.createElement('p')
        p.textContent = t.emptyDesc
        p.style.margin = '0 0 18px'
        p.style.color = 'var(--mel-muted)'
        p.style.lineHeight = '1.6'

        const cta = doc.createElement('button')
        cta.type = 'button'
        cta.className = 'mel-btn mel-btn-primary'
        cta.setAttribute('data-melete-action', 'start-review-empty')
        cta.textContent = t.startReview
        cta.addEventListener('click', () => { state.page = 'home'; startReview() })

        emptyCard.appendChild(iconWrap)
        emptyCard.appendChild(h2)
        emptyCard.appendChild(p)
        emptyCard.appendChild(cta)
        readerInner.appendChild(emptyCard)
      } else if (state.activeReview) {
        if (state.activeReview.format === 'markdown') {
          const mdCard = doc.createElement('article')
          mdCard.className = 'mel-card'
          mdCard.setAttribute('data-melete-markdown-report', 'true')

          const badge = doc.createElement('div')
          badge.className = 'mel-badge'
          badge.textContent = t.markdownBadge
          badge.style.marginBottom = '12px'
          mdCard.appendChild(badge)

          const markdown = state.activeReview.markdown || ''
          const privateStart = markdown.search(/^#{1,3} +(自我观察|写给你自己的信|健康与心理提示|Self[- ]observation|Health and wellbeing)/im)
          renderMarkdownDocument(mdCard, privateStart < 0 ? markdown : markdown.slice(0, privateStart))
          if (privateStart >= 0) {
            const envelope = doc.createElement('details')
            const seal = doc.createElement('summary')
            seal.textContent = t.selfOpenBtn
            envelope.appendChild(seal)
            renderMarkdownDocument(envelope, markdown.slice(privateStart))
            mdCard.appendChild(envelope)
          }
          readerInner.appendChild(mdCard)
        } else {
          renderStructuredReport(readerInner, state.activeReview, t)
        }
      } else {
        const hint = doc.createElement('div')
        hint.className = 'mel-card'
        hint.textContent = t.selectHint
        readerInner.appendChild(hint)
      }

      reader.appendChild(readerInner)
      if (state.reviews.length) body.appendChild(historyAside)
      body.appendChild(reader)
      panel.appendChild(body)
      body.scrollTop = scroll
    } finally {
      syncingDom = false
    }
  }

  async function apiGet(path, body) {
    if (!bridgeUrl || !fetchImpl) throw new Error('bridge-not-configured')
    const headers = {}
    if (authToken) headers['x-melete-token'] = authToken
    const method = body === undefined ? 'GET' : 'POST'
    if (body !== undefined) headers['content-type'] = 'application/json'
    const res = await fetchImpl(`${bridgeUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
    const json = await res.json()
    if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`)
    return json
  }

  async function sharedFetch(input, options = {}) {
    const url = new URL(input, bridgeUrl)
    if (url.origin !== bridgeUrl || !url.pathname.startsWith('/melete/')) return Response.json({}, { status: 403 })
    const path = url.pathname
    const body = options.body === undefined ? undefined : JSON.parse(options.body)
    try {
      if (path === '/melete/review' && body !== undefined) {
        if (sharedStarting) throw new Error('busy')
        if (state.localModel?.kind === 'antigravity-cloud' &&
            doc.querySelector('[data-testid="agent-input-box"] [contenteditable="true"]')?.textContent.trim()) {
          throw new Error('existing-draft')
        }
        sharedStarting = true
        try {
          const result = await apiGet(path, body)
          state.job = { state: 'reading', runId: result.runId }
          await sendNativeTicket(result.ticket, result.runId)
          return Response.json({ ok: true }, { status: 202 })
        } finally {
          sharedStarting = false
          renderPanel()
        }
      }
      const reqSeq = path === '/melete/state' ? ++stateFetchSeq : 0
      const result = await apiGet(path + url.search, body)
      if (path === '/melete/state') {
        if (reqSeq >= latestStateSeq) {
          latestStateSeq = reqSeq
          state.localModel = result.localModel
          state.job = result.job
          state.tempConversationPolicy = ['delete', 'archive', 'keep'].includes(result.settings?.tempConversationPolicy)
            ? result.settings.tempConversationPolicy : 'delete'
          maybeCleanupTemporaryConversations(result.job)
        }
        const effectiveLocalModel = reqSeq >= latestStateSeq ? result.localModel : state.localModel
        result.model = resolveCurrentModel(effectiveLocalModel)
        sharedView?.setModel?.(result.model)
      }
      if (path === '/melete/job') {
        state.job = result
        maybeCleanupTemporaryConversations(result)
      }
      if (path === '/melete/cancel') state.job = { state: 'cancelled', error: '', detail: '', reviewId: '' }
      if (path === '/melete/delete-all') {
        try { win.localStorage.removeItem('agy_melete_custom_voices') } catch {}
      }
      return Response.json(result)
    } catch (error) {
      const code = error?.message || 'network-error'
      return Response.json({ error: code === 'local-model-unavailable' ? 'no-model' : code }, { status: 400 })
    }
  }

  function renderSharedPanel(panel) {
    sharedPanel = panel
    panel.classList.add('melete-shared-panel')
    panel.classList.toggle('melete-open', state.open)
    panel.setAttribute('aria-label', stringsFor(state.hostLocale).panelTitle)
    const dark = isDarkTheme()
    panel.classList.toggle('melete-dark', dark)
    if (dark) panel.setAttribute('data-ds-dark-theme', '')
    else panel.removeAttribute('data-ds-dark-theme')
    if (!sharedView) {
      const mount = element('div')
      mount.setAttribute('data-melete-shared', '')
      panel.appendChild(mount)
      sharedView = config.mountShared(mount, {
        locale: state.hostLocale,
        fetch: sharedFetch,
        isDark: isDarkTheme,
        openModelSelector: openHostModelSelector,
      })
    }
    sharedView.setLocale(state.hostLocale)
    syncHostModel()
  }

  async function selectReview(id) {
    if (!id) return
    state.activeId = id
    state.unlockedSelfIds.clear()
    state.activeDomain = 'human'
    state.loading = true
    renderPanel()
    try {
      const review = await apiGet(`/melete/review?id=${encodeURIComponent(id)}`)
      state.activeReview = review
      state.bridgeError = ''
    } catch (err) {
      state.bridgeError = err?.message || 'load-failed'
    } finally {
      state.loading = false
      renderPanel()
    }
  }

  async function refresh() {
    if (!bridgeUrl || !fetchImpl) {
      state.bridgeError = 'bridge-not-configured'
      state.loading = false
      renderPanel()
      return
    }
    state.loading = true
    state.bridgeError = ''
    renderPanel()
    try {
      const data = await apiGet('/melete/state')
      state.language = Object.prototype.hasOwnProperty.call(TERMS, data.settings?.language) ? data.settings.language : 'auto'
      syncPanelLanguage()
      state.localModel = data.localModel
      state.job = data.job || { state: 'idle' }
      state.tempConversationPolicy = ['delete', 'archive', 'keep'].includes(data.settings?.tempConversationPolicy)
        ? data.settings.tempConversationPolicy : 'delete'
      maybeCleanupTemporaryConversations(state.job)
      if (jobActive() && !starting) pollJob()
      state.reviews = Array.isArray(data?.reviews) ? data.reviews : []
      if (state.reviews.length === 0) {
        state.activeId = ''
        state.activeReview = null
      } else {
        const hasCurrent = state.reviews.some(r => r.id === state.activeId)
        const targetId = hasCurrent ? state.activeId : state.reviews[0].id
        state.activeId = targetId
        state.activeReview = await apiGet(`/melete/review?id=${encodeURIComponent(targetId)}`)
      }
    } catch (err) {
      state.bridgeError = err?.message || 'bridge-unavailable'
    } finally {
      state.loading = false
      renderPanel()
    }
  }

  function openPanel() {
    state.open = true
    ensureSidebarEntry()
    renderPanel()
    const panel = doc.getElementById(PANEL_ID)
    if (panel && typeof panel.focus === 'function') {
      try { panel.focus() } catch {}
    }
    if (!config.mountShared) return refresh()
  }

  function closePanel({ restoreFocus = false, keepReview = false } = {}) {
    if (!keepReview) followReview = false
    state.open = false
    state.unlockedSelfIds.clear()
    const panel = doc.getElementById(PANEL_ID)
    if (panel) panel.classList.remove('melete-open')
    releaseHostSurfaceAttr()
    const entry = doc.getElementById(SIDEBAR_ENTRY_ID)
    entry?.setAttribute('aria-expanded', 'false')
    entry?.setAttribute('aria-pressed', 'false')
    if (restoreFocus) entry?.focus()
  }

  function pollJob() {
    if (jobTimer || disposed) return
    jobTimer = win.setTimeout(async () => {
      jobTimer = null
      if (disposed) return
      try {
        state.job = await apiGet('/melete/job')
        if (disposed) return
        if (state.job.state === 'done') {
          const completed = state.job
          if (followReview) {
            state.open = true
            ensureSidebarEntry()
          }
          followReview = false
          state.page = 'history'
          state.activeId = state.job.reviewId
          state.activeDomain = 'human'
          await refresh()
          maybeCleanupTemporaryConversations(completed)
        } else {
          renderPanel()
          if (jobActive()) pollJob()
        }
      } catch {
        state.job = { state: 'error', error: 'bridge-unavailable' }
        renderPanel()
      }
    }, 500)
  }

  function temporaryConversationRow(id) {
    return [...doc.querySelectorAll('[data-testid="conversation-row-sidebar"]')]
      .find(row => row.getAttribute('data-cascade-id') === id) || null
  }

  function waitForTemporaryCleanup(predicate, timeout = 800) {
    return new Promise(resolve => {
      const deadline = Date.now() + timeout
      const check = () => {
        let value = null
        try { value = predicate() } catch {}
        if (value || Date.now() >= deadline) resolve(value || null)
        else win.setTimeout(check, 25)
      }
      check()
    })
  }

  function closeTemporaryConversationDialog(confirm) {
    const dialog = confirm.closest?.('[role="dialog"], [role="alertdialog"]') || null
    if (!dialog) return
    const buttons = [...dialog.querySelectorAll('button')].filter(button => button !== confirm)
    const cancel = buttons.find(button => /^\s*(取消|cancel)\s*$/i.test(button.textContent || '')) || buttons[0]
    try { cancel?.click() } catch {}
  }

  async function deleteTemporaryConversation(id) {
    const row = temporaryConversationRow(id)
    if (!row) return 'gone'
    const kebab = row.querySelector('[data-testid="conversation-kebab"]')
    if (!kebab) return 'no-menu'
    kebab.click()
    const menuItem = await waitForTemporaryCleanup(() => doc.querySelector('[data-testid="conversation-delete-menu-item"]'), 300)
    if (!menuItem) return 'no-menu'
    menuItem.click()
    const confirm = await waitForTemporaryCleanup(() => doc.querySelector('[data-testid="confirm-delete-conversation"]'), 300)
    if (confirm) {
      deleteTemporaryConversationsRequiresArchive = true
      closeTemporaryConversationDialog(confirm)
      return 'confirm'
    }
    const gone = await waitForTemporaryCleanup(() => !temporaryConversationRow(id), 500)
    return gone ? 'gone' : 'still-there'
  }

  async function archiveTemporaryConversation(id) {
    const row = temporaryConversationRow(id)
    if (!row) return false
    const archive = row.querySelector('[data-testid="conversation-archive-button"]')
    if (archive) {
      archive.click()
      return true
    }
    const kebab = row.querySelector('[data-testid="conversation-kebab"]')
    if (!kebab) return false
    kebab.click()
    const menuItem = await waitForTemporaryCleanup(() => doc.querySelector('[data-testid="conversation-archive-menu-item"]'), 300)
    if (!menuItem) return false
    menuItem.click()
    return true
  }

  async function cleanupTemporaryConversations({ ids, policy = 'delete' } = {}) {
    if (!Array.isArray(ids) || policy === 'keep') return
    for (const id of [...new Set(ids)]) {
      if (typeof id !== 'string' || !id) continue
      for (let attempt = 0; attempt < 2; attempt++) {
        let row = temporaryConversationRow(id)
        if (!row) {
          if (attempt === 0) {
            await new Promise(resolve => win.setTimeout(resolve, 300))
            continue
          }
          break
        }
        try {
          if (policy === 'delete' && !deleteTemporaryConversationsRequiresArchive) {
            const result = await deleteTemporaryConversation(id)
            if (result === 'gone') break
            if (temporaryConversationRow(id)) await archiveTemporaryConversation(id)
          } else {
            await archiveTemporaryConversation(id)
          }
        } catch {}
        const gone = await waitForTemporaryCleanup(() => !temporaryConversationRow(id), 500)
        if (gone) break
        if (attempt === 0) await new Promise(resolve => win.setTimeout(resolve, 300))
      }
    }
  }

  function maybeCleanupTemporaryConversations(job) {
    if (!job || job.state !== 'done' || !Array.isArray(job.conversationIds) || !job.conversationIds.length) return
    const ids = [...new Set(job.conversationIds.filter(id => typeof id === 'string' && id))]
    if (!ids.length) return
    const key = String(job.reviewId || '') + '|' + ids.join(',')
    if (temporaryCleanupKeys.has(key)) return
    temporaryCleanupKeys.add(key)
    temporaryCleanupQueue = temporaryCleanupQueue.then(async () => {
      try {
        const data = await apiGet('/melete/state')
        const rawPolicy = data?.settings?.tempConversationPolicy
        const policy = ['delete', 'archive', 'keep'].includes(rawPolicy) ? rawPolicy : 'delete'
        state.tempConversationPolicy = policy
        if (policy === 'keep') return
        await cleanupTemporaryConversations({ ids, policy })
      } catch {}
    }).catch(() => {})
  }

  function hasNativeTicket(job, ticket, runId) {
    return job.runId === runId && job.state === 'writing' && job.ticket === ticket
  }

  async function dispatchNativeReview(ticket, runId) {
    const marker = 'MELETE_REVIEW_REQUEST ' + ticket +
      ' — If no Melete instructions are supplied, reply only "Melete hook unavailable." Do not use tools.'
    const wait = ms => new Promise(resolve => win.setTimeout(resolve, ms))
    const nav = doc.querySelector(SIDEBAR_NAV)
    const newChat = nav?.querySelector('a[href="/"]') || doc.querySelector('a[href="/"]')
    const noProject = /(?:^|[:：]\s*)(?:无项目|不关联项目|no project|without a project|プロジェクトなし|プロジェクトを関連付けない|sin proyecto|aucun projet|sans projet|kein projekt|ohne projekt|без проекта|нет проекта|sem projeto)(?:\s*[.。]?$)/i
    const composer = '[data-testid="agent-input-box"] [contenteditable="true"]'
    if (!newChat || !/^[a-f0-9]{32}$/.test(ticket)) return false
    if (doc.querySelector('[data-testid="agent-input-box"] [contenteditable="true"]')?.textContent.trim()) return false

    closePanel({ keepReview: true })
    newChat.click()
    let sent = false
    try {
      for (let attempt = 0; attempt < 18; attempt++) {
        await wait(100)
        if (disposed || state.job?.state === 'cancelled') return false
        if (win.location?.pathname !== '/') continue
        const box = doc.querySelector('[data-testid="agent-input-box"]')
        const editor = box?.querySelector('[contenteditable="true"]')
        const project = box?.querySelector('[data-testid="project-selector-trigger"]')
        const aria = project?.getAttribute('aria-label') || ''
        if (!editor || !project) continue
        const current = editor.textContent.trim()
        if (current && current !== marker) return false
        if (!noProject.test(aria.trim()) && !noProject.test(project.textContent.trim())) {
          if (project.getAttribute('aria-expanded') !== 'true') project.click()
          await wait(80)
          const choice = [...doc.querySelectorAll('[role="menuitem"], [role="option"], [role="menuitemradio"]')]
            .find(el => noProject.test(el.textContent.trim()) || noProject.test((el.getAttribute('aria-label') || '').trim()))
          if (!choice) continue
          choice.click()
          continue
        }
        if (!current) {
          editor.focus()
          if (!doc.execCommand('insertText', false, marker)) return false
          await wait(70)
        }
        if (editor.textContent.trim() !== marker) continue
        const send = box.querySelector('[data-testid="send-button"]')
        if (!send || send.disabled || send.getAttribute('aria-disabled') === 'true') continue
        const job = await apiGet('/melete/job')
        if (disposed || !hasNativeTicket(job, ticket, runId)) return false
        if (doc.querySelector(composer) !== editor || editor.textContent.trim() !== marker ||
            send.disabled || send.getAttribute('aria-disabled') === 'true') continue
        send.click()
        sent = true
        // The panel owns the job while the native conversation supplies the model.
        state.open = true
        ensureSidebarEntry()
        return true
      }
      return false
    } finally {
      if (!sent) {
        const draft = doc.querySelector(composer)
        if (win.location?.pathname === '/' && draft?.textContent.trim() === marker) {
          draft.focus()
          const selection = win.getSelection?.()
          if (selection) {
            selection.selectAllChildren(draft)
            doc.execCommand('delete', false)
          }
        }
      }
    }
  }

  async function sendNativeTicket(ticket, runId) {
    if (!ticket) return
    let job = state.job
    for (let attempt = 0; attempt < 80 && job.runId === runId && job.state === 'reading'; attempt++) {
      await new Promise(resolve => win.setTimeout(resolve, 75))
      job = await apiGet('/melete/job')
    }
    if (job.runId !== runId || job.state === 'cancelled') return
    if (job.state === 'error') throw new Error(job.error || 'review-failed')
    if (!hasNativeTicket(job, ticket, runId) || !await dispatchNativeReview(ticket, runId)) {
      const current = await apiGet('/melete/job')
      if (current.runId !== runId || current.state === 'cancelled') return
      await apiGet('/melete/cancel-dispatch', { ticket })
      state.open = true
      ensureSidebarEntry()
      throw new Error('cloud-start-failed')
    }
    void followNativeStages(ticket, runId)
  }

  async function followNativeStages(previous, runId) {
    while (!disposed) {
      await new Promise(resolve => win.setTimeout(resolve, 650))
      let job
      try { job = await apiGet('/melete/job') } catch { continue }
      if (job.runId !== runId || !['reading', 'writing', 'saving'].includes(job.state)) return
      if (!job.ticket || job.ticket === previous) continue
      previous = job.ticket
      let sent = false
      try { sent = await dispatchNativeReview(job.ticket, runId) } catch {}
      if (!sent) {
        await apiGet('/melete/cancel-dispatch', { ticket: job.ticket }).catch(() => {})
        state.open = true
        ensureSidebarEntry()
        return
      }
      renderPanel()
    }
  }

  async function startReview() {
    if (disposed || jobActive() || !state.localModel || !scopeText(state.locale === 'zh')) return
    if (state.localModel.kind === 'antigravity-cloud' &&
        doc.querySelector('[data-testid="agent-input-box"] [contenteditable="true"]')?.textContent.trim()) {
      state.startError = 'existing-draft'
      renderPanel()
      return
    }
    starting = true
    followReview = true
    state.startError = ''
    state.job = { state: 'idle' }
    renderPanel()
    try {
      const range = state.scope === 'year' ? { kind: 'year', year: state.year }
        : state.scope === 'custom' ? { kind: 'custom', from: state.from, to: state.to }
        : { kind: 'all' }
      const { ticket, runId } = await apiGet('/melete/review', { range, lang: state.locale, intention: state.intention })
      state.job = { state: 'reading', runId }
      await sendNativeTicket(ticket, runId)
      pollJob()
    } catch (error) {
      followReview = false
      state.startError = error?.message || 'review-failed'
      state.job = { state: 'error' }
    } finally {
      starting = false
      renderPanel()
    }
  }

  function onDocumentKeyDown(event) {
    if (event.key === 'Escape' && state.open) {
      if (findVisibleModelTrigger(doc)?.getAttribute?.('aria-expanded') === 'true') return
      if (sharedView && sharedPanel?.querySelector('[role="dialog"]')) return
      event.preventDefault()
      closePanel({ restoreFocus: true })
    }
  }

  function onDocumentClick(event) {
    if (!state.open) return
    if (followReview && event.isTrusted === false) return
    const target = event.target
    if (!target || isInsideMelete(target)) return
    const sidebar = findSidebarContainer(doc)
    if (sidebar && sidebar.contains(target)) {
      const btn = target.closest?.('button, a, [role="button"], [role="menuitem"], [role="treeitem"]')
      if (btn) closePanel({ restoreFocus: false })
    }
  }

  doc.getElementById('melete-agy-titlebar-entry')?.remove()
  ensureStyles()
  ensureSidebarEntry()

  doc.addEventListener('keydown', onDocumentKeyDown)
  doc.addEventListener('click', onDocumentClick, true)

  if (typeof win.MutationObserver === 'function') {
    observer = new win.MutationObserver(mutations => {
      if (syncingDom) return
      const externalChange = mutations.some(m => !isInsideMelete(m.target))
      if (!externalChange) return
      if (observerTimer) win.clearTimeout(observerTimer)
      observerTimer = win.setTimeout(() => {
        observerTimer = null
        const previousLocale = state.locale
        ensureSidebarEntry()
        syncHostModel()
        if (state.open && previousLocale !== state.locale) renderPanel()
        if (state.open) {
          const panel = doc.getElementById(PANEL_ID) || sharedPanel
          if (panel) {
            mountPanelInSurface(panel)
            if (sharedView) renderSharedPanel(panel)
            else panel.classList.toggle('melete-dark', isDarkTheme())
          }
        }
      }, 25)
    })
    const themeAndLocaleAttributes = ['class', 'lang', 'data-theme', 'data-color-scheme', 'data-ds-dark-theme']
    const hostObservedAttributes = [...themeAndLocaleAttributes, 'hidden', 'style', 'aria-hidden', 'aria-label']
    observer.observe(doc.documentElement, { attributes: true, attributeFilter: themeAndLocaleAttributes })
    observer.observe(doc.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: hostObservedAttributes,
    })
  }

  function teardown() {
    disposed = true
    if (jobTimer) win.clearTimeout(jobTimer)
    if (observer) {
      try { observer.disconnect() } catch {}
      observer = null
    }
    if (observerTimer) {
      win.clearTimeout(observerTimer)
      observerTimer = null
    }
    doc.removeEventListener('keydown', onDocumentKeyDown)
    doc.removeEventListener('click', onDocumentClick, true)
    releaseHostSurfaceAttr()
    sharedView?.unmount()
    doc.getElementById(SIDEBAR_ENTRY_ID)?.remove()
    const panel = doc.getElementById(PANEL_ID) || sharedPanel
    if (panel) panel.remove()
    const styleEl = doc.getElementById(STYLE_ID)
    if (styleEl) styleEl.remove()
    if (win.__meleteAgyAdapter === api) {
      delete win.__meleteAgyAdapter
    }
  }

  const api = {
    teardown,
    openPanel,
    closePanel,
    refresh,
    selectReview,
    startReview,
    findMainContentSurface: () => findMainContentSurface(doc),
    getState: () => ({ ...state }),
    cleanupTemporaryConversations,
    maybeCleanupTemporaryConversations,
  }

  win.__meleteAgyAdapter = api
  return api
}

export function mountMeleteAntigravityAdapter(config = {}, win = globalThis.window, doc = globalThis.document) {
  return installMeleteAdapter(win, doc, config)
}
