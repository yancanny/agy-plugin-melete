    const SKETCH_UI = {
      zh: { kicker: '写生台', swap: '换一尊', front: '正面', side: '侧面', back: '背面', reset: '复位', slices: '等高切片', source: '来源 · CC0', loading: '正在把塑像请上写生台…', missing: '这期的写生台还没有塑像可放。', meshMiss: '塑像文件还没载入。若刚更新过插件，请完全退出并重新打开 DSH。', credits: '致谢与许可', creditsLead: '这些塑像是公有领域扫描，来源标注不代表原作者或博物馆为本产品背书。', code: '代码与图谱', codeBody: '作者代码见仓库 LICENSE（MITNC-1.0）。照见图谱为 CC BY 4.0。', closeDetail: '收起详情', dragHint: '拖动 360° · 双击复位' },
      en: { kicker: 'Sketch stand', swap: 'Another', front: 'Front', side: 'Side', back: 'Back', reset: 'Reset', slices: 'Contours', source: 'Source · CC0', loading: 'Bringing a sculpture onto the stand…', missing: 'No sculpture is available for this review.', meshMiss: 'The sculpture file has not loaded. If you just updated the plugin, quit and reopen DSH.', credits: 'Credits & licenses', creditsLead: 'These scans are in the public domain. Credit does not mean the museums endorse this product.', code: 'Code and lens', codeBody: 'Author code is under LICENSE (MITNC-1.0). The lens is CC BY 4.0.', closeDetail: 'Close', dragHint: 'Drag 360° · Double-click to reset' },
      ja: { kicker: '写生台', swap: '別の像', front: '正面', side: '側面', back: '背面', reset: '戻す', slices: '等高線', source: '出典 · CC0', loading: '像を台に置いています…', missing: 'この回に置ける像がありません。', credits: '謝辞と許諾', creditsLead: 'これらの像はパブリックドメインです。出典表記は博物館の推奨を意味しません。', code: 'コードと図譜', codeBody: '作者のコードは LICENSE（MITNC-1.0）。図譜は CC BY 4.0。', closeDetail: '閉じる', dragHint: '360° ドラッグ · ダブルクリックで戻す' },
      ko: { kicker: '스케치대', swap: '다른 상', front: '정면', side: '측면', back: '뒷면', reset: '처음', slices: '등고선', source: '출처 · CC0', loading: '상을 올리는 중…', missing: '이번 복기에 올릴 상이 없습니다.', credits: '감사와 라이선스', creditsLead: '이 상들은 퍼블릭 도메인입니다. 출처 표기는 박물관의 보증이 아닙니다.', code: '코드와 도표', codeBody: '작성자 코드는 LICENSE(MITNC-1.0). 도표는 CC BY 4.0.', closeDetail: '닫기', dragHint: '360° 드래그 · 두 번 클릭해 복귀' },
      es: { kicker: 'Taller', swap: 'Otra', front: 'Frente', side: 'Perfil', back: 'Espalda', reset: 'Inicio', slices: 'Curvas', source: 'Fuente · CC0', loading: 'Subiendo una escultura…', missing: 'No hay escultura para esta revisión.', credits: 'Créditos y licencias', creditsLead: 'Estos escaneos son de dominio público. La atribución no implica respaldo del museo.', code: 'Código y mapa', codeBody: 'El código del autor está en LICENSE (MITNC-1.0). El mapa es CC BY 4.0.', closeDetail: 'Cerrar', dragHint: 'Arrastra 360° · Doble clic para volver' },
      fr: { kicker: 'Atelier', swap: 'Une autre', front: 'Face', side: 'Profil', back: 'Dos', reset: 'Retour', slices: 'Courbes', source: 'Source · CC0', loading: 'La sculpture arrive…', missing: 'Aucune sculpture pour cette revue.', credits: 'Crédits et licences', creditsLead: 'Ces numérisations sont dans le domaine public. La mention ne vaut pas soutien du musée.', code: 'Code et carte', codeBody: 'Le code de l’auteur est sous LICENSE (MITNC-1.0). La carte est CC BY 4.0.', closeDetail: 'Fermer', dragHint: 'Glisser 360° · Double-clic pour revenir' },
      de: { kicker: 'Zeichentisch', swap: 'Andere', front: 'Vorn', side: 'Seite', back: 'Hinten', reset: 'Anfang', slices: 'Höhenlinien', source: 'Quelle · CC0', loading: 'Die Figur wird aufgestellt…', missing: 'Für diese Nachlese gibt es keine Figur.', credits: 'Danksagung und Lizenzen', creditsLead: 'Diese Scans sind gemeinfrei. Die Quellenangabe ist keine Empfehlung des Museums.', code: 'Code und Karte', codeBody: 'Autorencode steht unter LICENSE (MITNC-1.0). Die Karte ist CC BY 4.0.', closeDetail: 'Schließen', dragHint: '360° ziehen · Doppelklick zum Zurücksetzen' },
      ru: { kicker: 'Станок', swap: 'Другая', front: 'Анфас', side: 'Профиль', back: 'Спина', reset: 'Сброс', slices: 'Контуры', source: 'Источник · CC0', loading: 'Ставим скульптуру…', missing: 'Для этого разбора нет скульптуры.', credits: 'Благодарности и лицензии', creditsLead: 'Эти сканы в общественном достоянии. Указание источника не означает поддержку музея.', code: 'Код и карта', codeBody: 'Код автора — LICENSE (MITNC-1.0). Карта — CC BY 4.0.', closeDetail: 'Закрыть', dragHint: 'Вращайте 360° · Двойной щелчок — сброс' },
      pt: { kicker: 'Ateliê', swap: 'Outra', front: 'Frente', side: 'Perfil', back: 'Costas', reset: 'Início', slices: 'Curvas', source: 'Fonte · CC0', loading: 'Trazendo uma escultura…', missing: 'Não há escultura para esta revisão.', credits: 'Créditos e licenças', creditsLead: 'Estes scans são de domínio público. O crédito não significa apoio do museu.', code: 'Código e mapa', codeBody: 'O código do autor está em LICENSE (MITNC-1.0). O mapa é CC BY 4.0.', closeDetail: 'Fechar', dragHint: 'Arraste 360° · Clique duplo para voltar' },
    }
    function sketchCopy(lang) { return SKETCH_UI[lang2(lang)] || SKETCH_UI.en }

    function SketchStand({ reviewId, statueId: savedId, seed, lang, onStatue, onCredits, leftWing = null, rightWing = null, centerFooter = null }) {
      const ui = sketchCopy(lang)
      const canvasRef = useRef(null)
      const drag = useRef(null)
      const settleRef = useRef(0)
      const [catalog, setCatalog] = useState(null)
      const [mesh, setMesh] = useState(null)
      const [meshNote, setMeshNote] = useState('')
      const [yaw, setYaw] = useState(0)
      const [pitch, setPitch] = useState(0)
      const [slices, setSlices] = useState(false)
      const [busy, setBusy] = useState(false)
      const [dark, setDark] = useState(() => typeof document !== 'undefined' && document.body?.hasAttribute('data-ds-dark-theme'))
      const items = catalog?.items || []
      const stored = items.some(item => item.id === savedId) ? savedId : ''
      const statueId = stored || (items.length ? items[hashSketch(seed) % items.length].id : '')
      const statue = items.find(item => item.id === statueId) || null
      const needsMat = ''

      useEffect(() => {
        let stop = false
        api('/sculptures').then(data => { if (!stop) setCatalog(data?.items?.length ? data : { items: SKETCH_FALLBACK }) }).catch(() => { if (!stop) setCatalog({ items: SKETCH_FALLBACK }) })
        const sync = () => setDark(document.body.hasAttribute('data-ds-dark-theme'))
        const watcher = new MutationObserver(sync)
        watcher.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
        return () => { stop = true; watcher.disconnect(); clearTimeout(settleRef.current) }
      }, [])
      useEffect(() => {
        if (!statue) return undefined
        let stop = false
        setMesh(null)
        fetch('/melete/asset/sculptures/' + statue.file).then(async res => {
          if (!res.ok) throw new Error('missing')
          const buf = await res.arrayBuffer()
          const raw = new Uint8Array(await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
          if (!stop) { setMesh(decodeSketchMesh(raw)); setMeshNote('') }
        }).catch(() => { if (!stop) { setMesh(null); setMeshNote(ui.meshMiss || SKETCH_UI.en.meshMiss) } })
        return () => { stop = true }
      }, [statue?.id])
      useEffect(() => {
        const canvas = canvasRef.current
        if (!canvas || !mesh || !statue) return
        paintSketch(canvas, mesh, { yaw, pitch, dark, slices })
      }, [mesh, yaw, pitch, dark, slices, statue?.id])

      const yaw0 = (statue?.yaw0Degrees || 0) * Math.PI / 180
      useEffect(() => { setYaw(yaw0); setPitch(slices ? 0.18 : 0) }, [statue?.id])
      const turn = (face) => {
        const front = (statue?.frontOffsetDegrees || 0) * Math.PI / 180
        const map = { front, side: front + Math.PI / 2, back: front + Math.PI }
        setYaw(map[face] ?? yaw0)
        setPitch(slices ? 0.18 : 0)
      }
      const toggleSlices = () => {
        setSlices(value => {
          const next = !value
          if (next && Math.abs(pitch) < 0.08) setPitch(0.18)
          return next
        })
      }
      const swap = async () => {
        if (!items.length || busy) return
        const index = items.findIndex(item => item.id === statueId)
        const next = items[(index + 1) % items.length]
        setBusy(true)
        try {
          await api('/review/statue', { id: reviewId, statueId: next.id })
          onStatue?.(next.id)
        } catch {}
        setBusy(false)
      }

      const center = !catalog
        ? h('div', { className: 'mel-pc-center' }, h('p', { className: 'mel-cv-summary' }, ui.loading))
        : !statue
          ? h('div', { className: 'mel-pc-center' }, h('p', { className: 'mel-cv-summary' }, ui.missing))
          : h('div', { className: 'mel-pc-center' },
              h('div', { className: 'mel-pc-head' },
                h('span', { className: 'mel-pc-kicker' }, ui.kicker),
                h('h2', { className: 'mel-pc-title' }, statue.name),
                h('p', { className: 'mel-pc-sub' },
                  statue.englishTitle + ' · ' + statue.museum,
                  ' ',
                  h('button', { type: 'button', className: 'mel-pc-source', onClick: onCredits }, ui.source))),
              h('div', { className: 'mel-pc-canvas-wrap' + (needsMat ? ' mat-' + needsMat : '') },
                h('canvas', {
                  ref: canvasRef, className: 'mel-sketch-canvas', width: 520, height: 520,
                  tabIndex: 0, 'aria-label': ui.dragHint || ui.kicker,
                  onPointerDown: event => {
                    clearTimeout(settleRef.current)
                    drag.current = { x: event.clientX, y: event.clientY, yaw, pitch }
                    event.currentTarget.setPointerCapture?.(event.pointerId)
                  },
                  onPointerMove: event => {
                    if (!drag.current) return
                    setYaw(drag.current.yaw - (event.clientX - drag.current.x) * 0.011)
                    setPitch(Math.max(-0.65, Math.min(0.85, drag.current.pitch + (event.clientY - drag.current.y) * 0.009)))
                  },
                  onPointerUp: () => {
                    drag.current = null
                    setStroke(value => value + 1)
                  },
                  onPointerCancel: () => { drag.current = null; setStroke(value => value + 1) },
                  onDoubleClick: () => turn('front'),
                })),
              meshNote ? h('p', { className: 'mel-cv-summary' }, meshNote) : null,
              h('div', { className: 'mel-sketch-tools mel-sketch-angles' },
                h('button', { type: 'button', className: 'mel-sk-act', 'aria-pressed': slices, onClick: toggleSlices }, ui.slices),
                h('button', { type: 'button', className: 'mel-sk-act', disabled: busy, onClick: swap }, ui.swap)),
              centerFooter)

      return h('section', { className: 'mel-portrait-constellation' },
        leftWing,
        center,
        rightWing)
    }
