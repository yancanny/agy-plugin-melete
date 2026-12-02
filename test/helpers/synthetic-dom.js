// 轻量内存合成 DOM（零外部依赖），用于测试 Antigravity 桌面渲染器适配层。

export class SyntheticEvent {
  constructor(type, init = {}) {
    this.type = type
    this.bubbles = Boolean(init.bubbles)
    this.cancelable = Boolean(init.cancelable)
    this.defaultPrevented = false
    this.propagationStopped = false
    this.target = null
    this.currentTarget = null
    Object.assign(this, init)
  }
  preventDefault() {
    if (this.cancelable) this.defaultPrevented = true
  }
  stopPropagation() {
    this.propagationStopped = true
  }
}

export class SyntheticInputEvent extends SyntheticEvent {}
export class SyntheticKeyboardEvent extends SyntheticEvent {}

function splitCommaSelectors(selector) {
  const parts = []
  let cur = ''
  let depth = 0
  let quote = ''
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i]
    if (quote) {
      cur += ch
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      cur += ch
    } else if (ch === '[' || ch === '(') {
      depth++
      cur += ch
    } else if (ch === ']' || ch === ')') {
      depth = Math.max(0, depth - 1)
      cur += ch
    } else if (ch === ',' && depth === 0) {
      if (cur.trim()) parts.push(cur.trim())
      cur = ''
    } else {
      cur += ch
    }
  }
  if (cur.trim()) parts.push(cur.trim())
  return parts
}

function splitDescendantParts(selector) {
  const parts = []
  let cur = ''
  let depth = 0
  let quote = ''
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i]
    if (quote) {
      cur += ch
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      cur += ch
    } else if (ch === '[' || ch === '(') {
      depth++
      cur += ch
    } else if (ch === ']' || ch === ')') {
      depth = Math.max(0, depth - 1)
      cur += ch
    } else if (/\s/.test(ch) && depth === 0) {
      if (cur) {
        parts.push(cur)
        cur = ''
      }
    } else {
      cur += ch
    }
  }
  if (cur) parts.push(cur)
  return parts
}

function matchesCompound(el, compound) {
  if (!el || el.nodeType !== 1) return false
  let rest = compound.trim()
  if (!rest) return false

  if (rest.startsWith('*')) {
    rest = rest.slice(1)
  } else {
    const tagMatch = /^([A-Za-z0-9_-]+)/.exec(rest)
    if (tagMatch) {
      if (el.tagName.toLowerCase() !== tagMatch[1].toLowerCase()) return false
      rest = rest.slice(tagMatch[0].length)
    }
  }

  while (rest.length > 0) {
    if (rest.startsWith('#')) {
      const m = /^#([A-Za-z0-9_-]+)/.exec(rest)
      if (!m || el.id !== m[1]) return false
      rest = rest.slice(m[0].length)
    } else if (rest.startsWith('.')) {
      const m = /^\.([A-Za-z0-9_-]+)/.exec(rest)
      if (!m) return false
      const classes = String(el.className || '').split(/\s+/).filter(Boolean)
      if (!classes.includes(m[1])) return false
      rest = rest.slice(m[0].length)
    } else if (rest.startsWith('[')) {
      const end = rest.indexOf(']')
      if (end < 0) return false
      const inside = rest.slice(1, end).trim()
      rest = rest.slice(end + 1)
      const opMatch = /^([A-Za-z0-9_-]+)\s*(\*=|=)\s*["']?([^"']*)["']?$/.exec(inside)
      if (opMatch) {
        const attrVal = el.getAttribute(opMatch[1])
        if (attrVal === null) return false
        if (opMatch[2] === '=' && attrVal !== opMatch[3]) return false
        if (opMatch[2] === '*=' && !attrVal.includes(opMatch[3])) return false
      } else {
        if (!el.hasAttribute(inside)) return false
      }
    } else if (rest.startsWith(':not(')) {
      const end = rest.indexOf(')')
      if (end < 0) return false
      const inner = rest.slice(5, end)
      rest = rest.slice(end + 1)
      if (matchesCompound(el, inner)) return false
    } else {
      return false
    }
  }
  return true
}

function matchesSingleSelector(el, selector) {
  const parts = splitDescendantParts(selector)
  if (parts.length === 0) return false
  if (!matchesCompound(el, parts[parts.length - 1])) return false
  let cur = el.parentElement
  for (let i = parts.length - 2; i >= 0; i--) {
    while (cur && !matchesCompound(cur, parts[i])) {
      cur = cur.parentElement
    }
    if (!cur) return false
    cur = cur.parentElement
  }
  return true
}

function matchesSelector(el, selector) {
  return splitCommaSelectors(selector).some(sel => matchesSingleSelector(el, sel))
}

class SyntheticNode {
  constructor(ownerDocument, nodeType) {
    this.ownerDocument = ownerDocument
    this.nodeType = nodeType
    this.parentNode = null
    this.childNodes = []
  }

  get parentElement() {
    return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null
  }

  get nextSibling() {
    if (!this.parentNode) return null
    const idx = this.parentNode.childNodes.indexOf(this)
    return idx >= 0 && idx + 1 < this.parentNode.childNodes.length
      ? this.parentNode.childNodes[idx + 1]
      : null
  }

  get previousSibling() {
    if (!this.parentNode) return null
    const idx = this.parentNode.childNodes.indexOf(this)
    return idx > 0 ? this.parentNode.childNodes[idx - 1] : null
  }

  get firstChild() {
    return this.childNodes[0] || null
  }

  get isConnected() {
    let cur = this
    while (cur.parentNode) cur = cur.parentNode
    return cur === this.ownerDocument || cur === this.ownerDocument.documentElement
  }
}

export class SyntheticText extends SyntheticNode {
  constructor(ownerDocument, data = '') {
    super(ownerDocument, 3)
    this.data = String(data)
  }
  get textContent() {
    return this.data
  }
  set textContent(v) {
    this.data = String(v ?? '')
  }
}

export class SyntheticElement extends SyntheticNode {
  constructor(ownerDocument, tagName) {
    super(ownerDocument, 1)
    this.tagName = String(tagName).toUpperCase()
    this._attrs = new Map()
    this._listeners = new Map()
    this._style = {}
    this._value = ''
    this._rect = { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }
    this.hidden = false
    this.disabled = false
    this.readOnly = false
    this.tabIndex = 0
  }

  get style() {
    return this._style
  }

  get className() {
    return this._attrs.get('class') || ''
  }

  set className(val) {
    this.setAttribute('class', String(val || ''))
  }

  get classList() {
    const el = this
    const read = () => String(el.className).split(/\s+/).filter(Boolean)
    return {
      add(...tokens) {
        const set = new Set(read())
        for (const t of tokens) if (t) set.add(t)
        el.className = [...set].join(' ')
      },
      remove(...tokens) {
        const drop = new Set(tokens)
        el.className = read().filter(c => !drop.has(c)).join(' ')
      },
      contains(token) {
        return read().includes(token)
      },
      toggle(token, force = !this.contains(token)) {
        if (force) this.add(token)
        else this.remove(token)
        return force
      },
    }
  }

  get id() {
    return this._attrs.get('id') || ''
  }

  set id(val) {
    this.setAttribute('id', String(val || ''))
  }

  get isContentEditable() {
    const ce = this.getAttribute('contenteditable')
    return ce === 'true' || ce === ''
  }

  get children() {
    return this.childNodes.filter(n => n.nodeType === 1)
  }

  get firstElementChild() {
    return this.children[0] || null
  }

  get lastElementChild() {
    const ch = this.children
    return ch[ch.length - 1] || null
  }

  get textContent() {
    return this.childNodes.map(n => n.textContent).join('')
  }

  set textContent(val) {
    this.childNodes = []
    if (val !== null && val !== undefined && String(val) !== '') {
      this.appendChild(new SyntheticText(this.ownerDocument, String(val)))
    } else {
      this.ownerDocument._notifyMutation({ type: 'childList', target: this })
    }
  }

  get value() {
    return this._value
  }

  set value(val) {
    this._value = String(val ?? '')
  }

  setAttribute(name, value) {
    const k = String(name).toLowerCase()
    const v = String(value)
    this._attrs.set(k, v)
    this.ownerDocument._notifyMutation({ type: 'attributes', target: this, attributeName: k })
  }

  getAttribute(name) {
    const k = String(name).toLowerCase()
    return this._attrs.has(k) ? this._attrs.get(k) : null
  }

  hasAttribute(name) {
    return this._attrs.has(String(name).toLowerCase())
  }

  removeAttribute(name) {
    const k = String(name).toLowerCase()
    this._attrs.delete(k)
    this.ownerDocument._notifyMutation({ type: 'attributes', target: this, attributeName: k })
  }

  appendChild(node) {
    return this.insertBefore(node, null)
  }

  insertBefore(node, refNode) {
    if (node.parentNode) node.parentNode.removeChild(node)
    node.parentNode = this
    if (!refNode) {
      this.childNodes.push(node)
    } else {
      const idx = this.childNodes.indexOf(refNode)
      if (idx < 0) this.childNodes.push(node)
      else this.childNodes.splice(idx, 0, node)
    }
    this.ownerDocument._notifyMutation({ type: 'childList', target: this })
    return node
  }

  removeChild(node) {
    const idx = this.childNodes.indexOf(node)
    if (idx >= 0) {
      this.childNodes.splice(idx, 1)
      node.parentNode = null
      this.ownerDocument._notifyMutation({ type: 'childList', target: this })
    }
    return node
  }

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this)
  }

  contains(other) {
    let cur = other
    while (cur) {
      if (cur === this) return true
      cur = cur.parentNode
    }
    return false
  }

  closest(selector) {
    let cur = this
    while (cur && cur.nodeType === 1) {
      if (matchesSelector(cur, selector)) return cur
      cur = cur.parentElement
    }
    return null
  }

  querySelectorAll(selector) {
    const out = []
    const walk = node => {
      for (const child of node.childNodes) {
        if (child.nodeType === 1) {
          if (matchesSelector(child, selector)) out.push(child)
          walk(child)
        }
      }
    }
    walk(this)
    return out
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null
  }

  compareDocumentPosition(other) {
    if (this === other) return 0
    if (this.contains(other)) return 20
    if (other.contains(this)) return 10
    const order = []
    const walk = n => {
      order.push(n)
      for (const c of n.childNodes) walk(c)
    }
    walk(this.ownerDocument.documentElement)
    const i1 = order.indexOf(this)
    const i2 = order.indexOf(other)
    if (i1 < 0 || i2 < 0) return 1
    return i1 < i2 ? 4 : 2
  }

  getBoundingClientRect() {
    return { ...this._rect }
  }

  setSelectionRange(start, end) {
    this.selectionStart = start
    this.selectionEnd = end
  }

  focus() {
    this.ownerDocument.activeElement = this
  }

  click() {
    this.dispatchEvent(new SyntheticEvent('click', { bubbles: true, cancelable: true }))
  }

  addEventListener(type, fn, capture = false) {
    const key = `${type}:${Boolean(capture)}`
    if (!this._listeners.has(key)) this._listeners.set(key, [])
    this._listeners.get(key).push(fn)
  }

  removeEventListener(type, fn, capture = false) {
    const key = `${type}:${Boolean(capture)}`
    const arr = this._listeners.get(key)
    if (!arr) return
    this._listeners.set(key, arr.filter(f => f !== fn))
  }

  dispatchEvent(event) {
    event.target = this
    const chain = []
    let cur = this
    while (cur) {
      chain.push(cur)
      cur = cur.parentNode
    }
    chain.push(this.ownerDocument)

    // Capture phase
    for (let i = chain.length - 1; i >= 0; i--) {
      if (event.propagationStopped) break
      const node = chain[i]
      event.currentTarget = node
      const list = node._listeners?.get(`${event.type}:true`) || []
      for (const fn of [...list]) fn.call(node, event)
    }

    // Target + bubble phase
    for (let i = 0; i < chain.length; i++) {
      if (event.propagationStopped) break
      if (i > 0 && !event.bubbles) break
      const node = chain[i]
      event.currentTarget = node
      const list = node._listeners?.get(`${event.type}:false`) || []
      for (const fn of [...list]) fn.call(node, event)
    }
    return !event.defaultPrevented
  }
}

export class SyntheticTextAreaElement extends SyntheticElement {
  constructor(ownerDocument) {
    super(ownerDocument, 'textarea')
  }
}

export class SyntheticInputElement extends SyntheticElement {
  constructor(ownerDocument) {
    super(ownerDocument, 'input')
  }
}

export function createSyntheticEnv(options = {}) {
  const listeners = new Map()
  const observers = new Set()

  const doc = {
    nodeType: 9,
    _listeners: listeners,
    activeElement: null,
    createElement(tag) {
      const t = String(tag).toLowerCase()
      if (t === 'textarea') return new SyntheticTextAreaElement(doc)
      if (t === 'input') return new SyntheticInputElement(doc)
      return new SyntheticElement(doc, tag)
    },
    createElementNS(_ns, tag) {
      return new SyntheticElement(doc, tag)
    },
    createTextNode(data) {
      return new SyntheticText(doc, data)
    },
    createRange() {
      return {
        _node: null,
        selectNodeContents(node) { this._node = node },
        collapse() {},
      }
    },
    execCommand(cmd, _ui, val) {
      if (cmd === 'insertText' && doc.activeElement && doc.activeElement.isContentEditable) {
        doc.activeElement.textContent = String(val ?? '')
        return true
      }
      return false
    },
    getElementById(id) {
      return doc.documentElement.querySelectorAll('*').find(el => el.id === id) || null
    },
    querySelectorAll(sel) {
      if (sel === '*') {
        const all = []
        const walk = n => {
          for (const c of n.childNodes) {
            if (c.nodeType === 1) {
              all.push(c)
              walk(c)
            }
          }
        }
        walk(doc.documentElement)
        return all
      }
      return doc.documentElement.querySelectorAll(sel)
    },
    querySelector(sel) {
      return doc.documentElement.querySelector(sel)
    },
    addEventListener(type, fn, capture = false) {
      const key = `${type}:${Boolean(capture)}`
      if (!listeners.has(key)) listeners.set(key, [])
      listeners.get(key).push(fn)
    },
    removeEventListener(type, fn, capture = false) {
      const key = `${type}:${Boolean(capture)}`
      const arr = listeners.get(key)
      if (!arr) return
      listeners.set(key, arr.filter(f => f !== fn))
    },
    dispatchEvent(event) {
      event.target = event.target || doc
      event.currentTarget = doc
      for (const fn of [...(listeners.get(`${event.type}:true`) || [])]) fn.call(doc, event)
      for (const fn of [...(listeners.get(`${event.type}:false`) || [])]) fn.call(doc, event)
      return !event.defaultPrevented
    },
    _notifyMutation(record) {
      for (const obs of observers) obs._enqueue(record)
    },
  }

  doc.documentElement = new SyntheticElement(doc, 'html')
  doc.head = new SyntheticElement(doc, 'head')
  doc.body = new SyntheticElement(doc, 'body')
  doc.documentElement.appendChild(doc.head)
  doc.documentElement.appendChild(doc.body)
  doc.documentElement.setAttribute('lang', options.lang || 'en')

  class SyntheticMutationObserver {
    constructor(cb) {
      this._cb = cb
      this._queue = []
      this._scheduled = false
      this._active = false
    }
    observe() {
      this._active = true
      observers.add(this)
    }
    disconnect() {
      this._active = false
      this._queue = []
      observers.delete(this)
    }
    _enqueue(rec) {
      if (!this._active) return
      this._queue.push(rec)
      if (!this._scheduled) {
        this._scheduled = true
        queueMicrotask(() => {
          this._scheduled = false
          if (!this._active || this._queue.length === 0) return
          const batch = this._queue.splice(0, this._queue.length)
          this._cb(batch, this)
        })
      }
    }
  }

  const selection = {
    removeAllRanges() {},
    addRange() {},
  }

  const win = {
    location: { href: options.href || 'http://127.0.0.1:58565/#t=synthetic' },
    innerWidth: options.innerWidth ?? 1280,
    innerHeight: options.innerHeight ?? 800,
    navigator: {
      language: options.navigatorLanguage || 'en-US',
      clipboard: {
        written: '',
        async writeText(text) { this.written = text },
      },
    },
    document: doc,
    Event: SyntheticEvent,
    InputEvent: SyntheticInputEvent,
    KeyboardEvent: SyntheticKeyboardEvent,
    HTMLTextAreaElement: SyntheticTextAreaElement,
    HTMLInputElement: SyntheticInputElement,
    MutationObserver: SyntheticMutationObserver,
    getSelection: () => selection,
    getComputedStyle: el => ({
      display: el.style.display || 'block',
      visibility: el.style.visibility || 'visible',
      position: el.style.position || 'static',
    }),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    fetch: options.fetch || globalThis.fetch.bind(globalThis),
  }
  win.top = win
  win.window = win

  return { win, doc }
}
