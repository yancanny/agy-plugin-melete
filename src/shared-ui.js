import { readFile } from 'node:fs/promises'

export const GALLERY_ASSETS = [
  'xinjiang-01-fir-forest.jpg',
  'xinjiang-02-moon-bay.jpg',
  'xinjiang-03-foggy-lake.jpg',
  'xinjiang-04-autumn-lake.jpg',
]

export function adaptDshClient(source) {
  function replace(before, after) {
    if (!source.includes(before)) throw new Error('DSH UI adapter anchor missing: ' + before)
    source = source.replace(before, after)
  }
  replace('window.__ModuleLoader__.load({', 'registerModule({')
  source = source.replaceAll('body[data-ds-dark-theme]', '#melete-agy-panel[data-ds-dark-theme]')
  source = source.replaceAll('body:not([data-ds-dark-theme])', '#melete-agy-panel:not([data-ds-dark-theme])')
  source = source.replaceAll("document.body.hasAttribute('data-ds-dark-theme')", 'isHostDark()')
  source = source.replace(" || document.body.getAttribute('data-theme') === 'dark'", '')
  replace('document.body.appendChild(popEl)', "const popHost = document.getElementById('melete-agy-panel') || document.body\n          popHost.appendChild(popEl)")
  source = source.replaceAll('`/melete/asset/${s.file}`', 'assetUrl(s.file)')
  source = source.replaceAll('dsh-plugin-melete"]', 'agy-melete-shared"]')
  replace("tag.dataset.pluginCss = 'dsh-plugin-melete'", "tag.dataset.pluginCss = 'agy-melete-shared'")
  replace("localStorage.getItem('melete_custom_voices')", "localStorage.getItem('agy_melete_custom_voices')")
  replace("localStorage.setItem('melete_custom_voices'", "localStorage.setItem('agy_melete_custom_voices'")
  replace("const REPO_URL = 'https://github.com/yancanny/dsh-plugin-melete'", "const REPO_URL = 'https://github.com/yancanny/agy-plugin-melete'")
  source = source.replaceAll('var(--dsh-frame-top-clearance, 48px)', 'var(--dsh-frame-top-clearance, 8px)')
  replace('position: fixed; inset: 0; z-index: 10000; display: grid;', 'position: absolute; inset: 0; z-index: 10000; display: grid;')
  source = source.replaceAll('@media (max-width: 860px) {', '@media (max-width: 1120px) {')
  replace("const customOk = range.kind !== 'custom' || (from && to && from <= to)", "const customOk = range.kind !== 'custom' || (from && to && from <= to && to <= todayText())")
  replace("if (['reading', 'writing', 'saving', 'partial_failed'].includes(s.job.state)) setView('running')\n            else setView('home')", "if (s.settings.defaultDays !== null) setRange(rangeFromDefault(s.settings.defaultDays))\n            if (['reading', 'writing', 'saving', 'partial_failed'].includes(s.job.state)) setView('running')\n            else setView('home')")
  replace("setRange(rangeFromDefault(s.settings.defaultDays))\n              if", "if (s.settings.defaultDays !== null) setRange(rangeFromDefault(s.settings.defaultDays))\n              if")
  replace("h('span', null, t('privacyNote', { model: model || '—' }))",
    "h('span', null, hostText(lang, (state && state.localModel && state.localModel.kind) === 'antigravity-cloud' ? 'cloudPrivacy' : 'localPrivacy'))")
  replace("h('p', { className: 'mel-sub', style: { margin: 0 } }, t('privacyText'))",
    "h('p', { className: 'mel-sub', style: { margin: 0 } }, hostText(lang, state.localModel?.kind === 'antigravity-cloud' ? 'cloudPrivacy' : 'localPrivacy'))")
  replace("className: 'mel-btn-start-hero',", "className: 'mel-btn-start-hero', 'data-melete-action': 'start-review',")
  replace("const [pollRetry, setPollRetry] = useState(0)", "const [pollRetry, setPollRetry] = useState(0)\n        const [submitting, setSubmitting] = useState(false)")
  replace("if (savingSettings) return", "if (savingSettings || submitting) return")
  replace("setNotice('')\n          try {\n            await api('/review'", "setNotice('')\n          setSubmitting(true)\n          try {\n            await api('/review'")
  replace("setErrorAction('start')\n          }\n        }\n        const handleRetry", "setErrorAction('start')\n          } finally { setSubmitting(false) }\n        }\n        const handleRetry")
  replace("disabled: (isMagpie ? !hasSelectedSource : !model) || savingSettings,\n                onClick: start", "disabled: !model || savingSettings || submitting,\n                'aria-busy': submitting,\n                onClick: start")
  replace("h('span', null, t('start') + '　↗')", "h('span', null, submitting ? t('run1') : t('start') + '　↗')")
  replace("}, t('homeAll'))),", `}, t('homeAll'))),
    h('div', { className: 'mel-seg' }, ...RANGE_OPTIONS.filter(o => /^\\d+$/.test(o.id)).map(o =>
      h('button', { key: o.id, type: 'button', 'aria-pressed': rangeId(range) === o.id, onClick: () => setRange(rangeFromDefault(Number(o.id))) }, t(o.label)))),`)
  replace('const costLine = formatUsageCost(review, t)', "const usageLine = meta.nativeUsage ? hostText(lang, 'nativeUsage', meta.nativeUsage) : ''")
  replace('foot.push(costLine)', "if (usageLine) foot.push(usageLine)")
  replace("const errorText = code => (", "const errorText = code => hostText(lang, code) || (")
  replace("baseT(key, vars))", String.raw`hostText(lang, key) || String(baseT(key, vars)).replace(/\bDSH\b/g, 'Antigravity'))`)
  replace("const current = rangeFromDefault(settings.defaultDays)", "const current = settings.defaultDays === null ? { kind: 'year' } : rangeFromDefault(settings.defaultDays)")
  replace("...RANGE_OPTIONS.filter(o => o.id !== 'custom').map(o => {", "...[{ id: 'year', label: 'homeByYear' }, ...RANGE_OPTIONS.filter(o => o.id !== 'custom')].map(o => {")
  replace("const n = o.id === 'all' ? 0 : Number(o.id)", "const n = o.id === 'year' ? null : o.id === 'all' ? 0 : Number(o.id)")
  replace("setRange(rangeFromDefault(n))", "if (n === null) setSelectedYear(defaultYear); setRange(n === null ? { kind: 'year', year: defaultYear } : rangeFromDefault(n))")
  replace("await api('/delete-all', { confirm: 'delete' })\n                        setReview(null)",
    "await api('/delete-all', { confirm: 'delete' })\n                        setCustomVoices([])\n                        setSelectedYear(defaultYear)\n                        setRange({ kind: 'year', year: defaultYear })\n                        setReview(null)")
  return source
}

function nativeSharedUi(runtime, evaluate, images) {
  return function mount(container, options) {
    const { React, createRoot } = runtime
    let Page
    let locale = options.locale
    const subscribers = new Set()
    const privacy = {
      ja: ['選択した期間の Antigravity 履歴を使用します。必要な抜粋を端末上で匿名化してから、現在のクラウドモデルで処理します。レポートは端末に保存されます。', 'Antigravity の履歴は端末上で処理され、レポートも端末に保存されます。'],
      es: ['Se usa el historial de Antigravity del periodo elegido. Los extractos necesarios se desidentifican en este dispositivo antes de enviarlos al modelo en la nube. El informe se guarda localmente.', 'El historial de Antigravity se procesa en el dispositivo y el informe se guarda localmente.'],
      fr: ['Seul l’historique Antigravity de la période choisie est utilisé. Les extraits nécessaires sont expurgés sur cet appareil avant leur traitement par le modèle cloud sélectionné. Le rapport est enregistré localement.', 'L’historique Antigravity est traité sur cet appareil et le rapport est enregistré localement.'],
      de: ['Verwendet wird der Antigravity-Verlauf im gewählten Zeitraum. Erforderliche Auszüge werden auf diesem Gerät bereinigt, bevor das ausgewählte Cloud-Modell sie verarbeitet. Der Bericht wird lokal gespeichert.', 'Der Antigravity-Verlauf wird auf diesem Gerät verarbeitet und der Bericht lokal gespeichert.'],
      ru: ['Используется история Antigravity за выбранный период. Необходимые фрагменты обезличиваются на устройстве перед обработкой выбранной облачной моделью. Отчёт сохраняется локально.', 'История Antigravity обрабатывается на устройстве, отчёт сохраняется локально.'],
      pt: ['É usado o histórico do Antigravity no período selecionado. Os trechos necessários são desidentificados neste dispositivo antes do processamento pelo modelo em nuvem selecionado. O relatório é salvo localmente.', 'O histórico do Antigravity é processado neste dispositivo e o relatório é salvo localmente.'],
    }
    const coverage = {
      zh: '所选范围共 {total} 段对话，复盘参考了 {sampled} 段的片段。',
      en: 'Excerpts from {sampled} of {total} conversations in the selected range.',
      ja: '選択した範囲内の {total} 件の会話のうち、{sampled} 件の抜粋を使用しました。',
      es: 'Se usaron extractos de {sampled} de las {total} conversaciones del periodo seleccionado.',
      fr: 'Ce bilan s’appuie sur des extraits de {sampled} conversations sur {total} dans la période choisie.',
      de: 'Auszüge aus {sampled} von {total} Unterhaltungen im gewählten Zeitraum.',
      ru: 'Использованы фрагменты {sampled} из {total} разговоров за выбранный период.',
      pt: 'Foram usados trechos de {sampled} das {total} conversas no período selecionado.',
    }
    const usage = {
      zh: '实测 token · 输入 {input} · 输出 {output}',
      en: 'Measured tokens · input {input} · output {output}',
      ja: '実測のトークン数 · 入力 {input} · 出力 {output}',
      es: 'Tokens de la última llamada al modelo · entrada {input} · salida {output}',
      fr: 'Jetons mesurés au modèle · entrée {input} · sortie {output}',
      de: 'Gemessene Tokens · Eingabe {input} · Ausgabe {output}',
      ru: 'Измеренные токены модели · вход {input} · выход {output}',
      pt: 'Tokens da última chamada ao modelo · entrada {input} · saída {output}',
    }
    const cache = { zh: '缓存读取', en: 'cache read', ja: 'キャッシュ読み取り', es: 'lectura de caché', fr: 'lecture du cache', de: 'Cache gelesen', ru: 'чтение кэша', pt: 'leitura do cache' }
    const labels = {
      changelogItems: [
        '## 复盘|从 Antigravity 侧栏打开 Melete。按所选范围复盘，模型和本机存储由 Antigravity 适配。|复盘记录支持出处、明信片与本机导出。|「你的新世界」和众声内容随插件离线提供。',
        '## Review|Open Melete from the Antigravity sidebar. The Antigravity adapter handles model selection and local storage.|Reports support evidence, postcards and local exports.|The New World gallery and Voices are bundled for offline browsing.',
      ],
      cloudPrivacy: ['Antigravity 仅使用所选范围内的本机记录。必要片段在本机脱敏后，由当前云模型处理，报告保存在本机。', 'Only selected Antigravity history is used. Necessary excerpts are redacted on this device before the current cloud model handles them. Reports are saved locally.'],
      localPrivacy: ['复盘在本机处理 Antigravity 记录，报告保存在本机。', 'Antigravity history is processed and saved on this device.'],
      'existing-draft': ['当前会话有草稿。请在空白对话中发起复盘。', 'There is a draft in this conversation. Open a blank conversation to start a review.'],
      'cloud-start-failed': ['无法打开独立复盘会话。已有草稿仍然保留。', 'Could not open a dedicated review conversation. Existing drafts are preserved.'],
      'cloud-hook-unavailable': ['Antigravity 未启动复盘钩子，本次未发送记录片段。', 'The Antigravity review hook did not start. No excerpts were sent.'],
    }
    evaluate(({ factory }) => {
      const plugin = factory(() => React)
      plugin.apply({
        effect() {},
        locale: {
          bind: () => () => '',
          getSnapshot: () => ({ active: locale }),
          subscribe: fn => { subscribers.add(fn); return () => subscribers.delete(fn) },
        },
        slots: {
          inject: (slot, render) => { if (slot === 'main') render() },
          register: (_config, component) => { Page = component },
        },
      })
    }, options.fetch, name => images[name], options.isDark, (language, key, stats) => {
      if (key === 'coverage') return (coverage[language] || coverage.en)
        .replace('{sampled}', stats.sampledSessions).replace('{total}', stats.withUserInput)
      if (key === 'nativeUsage') {
        const number = n => new Intl.NumberFormat(language).format(n)
        const text = (usage[language] || usage.en).replace('{input}', number(stats.input)).replace('{output}', number(stats.output))
        const total = stats.calls && stats.calls !== stats.totalCalls ? text + ' · ' + stats.calls + '/' + stats.totalCalls : text
        return stats.cached > 0 ? total + ' · ' + (cache[language] || cache.en) + ' ' + number(stats.cached) : total
      }
      if (privacy[language] && key === 'cloudPrivacy') return privacy[language][0]
      if (privacy[language] && key === 'localPrivacy') return privacy[language][1]
      return labels[key]?.[language === 'zh' ? 0 : 1]
    })
    const root = createRoot(container)
    root.render(React.createElement(Page))
    return {
      setLocale(next) {
        if (locale === next) return
        locale = next
        subscribers.forEach(fn => fn())
      },
      unmount() {
        root.unmount()
        document.querySelector('style[data-plugin-css="agy-melete-shared"]')?.remove()
      },
    }
  }
}

export async function loadSharedUiSource() {
  const [client, react, images] = await Promise.all([
    readFile(new URL('../dist/client.js', import.meta.url), 'utf8'),
    readFile(new URL('../dist/react-runtime.js', import.meta.url), 'utf8'),
    Promise.all(GALLERY_ASSETS.map(async name => [
      name, 'data:image/jpeg;base64,' + (await readFile(new URL('../assets/' + name, import.meta.url), 'base64')),
    ])),
  ])
  return `(() => {
    ${react}
    return (${nativeSharedUi.toString()})(MeleteReactRuntime, (registerModule, fetch, assetUrl, isHostDark, hostText) => {
      ${adaptDshClient(client)}
    }, ${JSON.stringify(Object.fromEntries(images))});
  })()`
}
