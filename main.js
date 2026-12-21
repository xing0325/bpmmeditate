const {
  Plugin,
  Modal,
  Notice,
  MarkdownView,
  TFolder,
  TFile,
  PluginSettingTab,
  Setting,
  normalizePath,
} = require('obsidian')
const fs = require('fs'),
  path = require('path'),
  crypto = require('crypto')
function createRecord(path, initial = '', threshold = 2000) {
  return {
    version: 1,
    path,
    initial,
    threshold,
    created: Date.now(),
    start: null,
    end: null,
    events: [],
  }
}
function capture(r, event, now = Date.now()) {
  if (r.end != null) return
  if (r.start == null) {
    if (!['key', 'edit', 'ime'].includes(event.kind)) return
    r.start = now
  }
  r.events.push({ ...event, t: Math.max(r.events.at(-1)?.t || 0, now - r.start) })
}
function finish(r, now = Date.now()) {
  r.end = Math.max(now, r.start + (r.events.at(-1)?.t || 0))
}
function frame(r, t = Infinity) {
  let text = r.initial,
    pos = text.length
  for (const e of r.events) {
    if (e.t > t) break
    if (e.kind === 'edit') {
      text = text.slice(0, e.at) + e.add + text.slice(e.at + e.del.length)
      pos = e.at + e.add.length
    } else if (e.pos != null) pos = e.pos
  }
  return { text, pos }
}
function stats(r) {
  const duration = r.start == null ? 0 : (r.end ?? Date.now()) - r.start
  const binMs = Math.max(1, Math.ceil(duration / 86400000)) * 1000
  const bins = Array(Math.max(1, Math.ceil(duration / binMs))).fill(0),
    breaks = []
  let last = 0,
    away = false,
    active = 0,
    absent = 0,
    keys = 0,
    added = 0,
    deleted = 0,
    pos = r.initial.length,
    prevEdit = 0
  const pauses = [],
    revisions = []
  for (const e of [...r.events, { kind: 'end', t: duration }]) {
    const dt = e.t - last
    if (away) {
      absent += dt
      breaks.push({ from: last, to: e.t })
    } else if (dt >= r.threshold) {
      pauses.push({ from: last, to: e.t, ms: dt, pos })
      breaks.push({ from: last, to: e.t })
    } else active += dt
    last = e.t
    if (e.kind === 'blur') away = true
    if (e.kind === 'focus') away = false
    if (e.kind === 'key') {
      keys++
      bins[Math.min(bins.length - 1, Math.floor(e.t / binMs))]++
    }
    if (e.kind === 'edit') {
      added += [...e.add].length
      deleted += [...e.del].length
      if (e.del) revisions.push({ ...e, sinceEdit: e.t - prevEdit, distance: Math.abs(pos - e.at) })
      prevEdit = e.t
      pos = e.at + e.add.length
    } else if (e.pos != null) pos = e.pos
  }
  const rate = (n, d) => (d ? Math.round((n * 60000) / d) : null)
  const chars = [...frame(r).text].length
  return {
    binMs,
    breaks,
    duration,
    active,
    absent,
    keys,
    chars,
    added,
    deleted,
    revisionRate: added ? deleted / added : null,
    bpm: rate(keys, duration),
    netBpm: rate(keys, active),
    netCpm: rate(chars, active),
    bins,
    pauses,
    revisions,
  }
}
if (typeof module !== 'undefined') module.exports = { createRecord, capture, finish, frame, stats }
function delta(a, b) {
  let i = 0,
    j = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  if (i && /[\uD800-\uDBFF]/.test(a[i - 1])) i--
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++
  if (j && /[\uDC00-\uDFFF]/.test(a[a.length - j])) j--
  return { kind: 'edit', at: i, del: a.slice(i, a.length - j), add: b.slice(i, b.length - j) }
}
module.exports.delta = delta
const time = (ms) =>
  Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0')
class Report {
  constructor(plugin, r, view) {
    this.plugin = plugin
    this.r = r
    this.view = view
  }
  open() {
    const r = this.r,
      s = stats(r),
      host = this.view.contentEl
    this.host = host
    // Leave the original CodeMirror instance and selection intact.
    this.editors = Array.from(host.children).filter((el) => !el.inert)
    for (const el of this.editors) el.inert = true
    host.addClass('xj-results-host')
    const page = (this.page = host.createDiv({
      cls: 'xj-results',
      attr: { tabindex: '-1', role: 'region', 'aria-label': '冥想报告' },
    }))
    page.onkeydown = (e) => {
      if (e.key === 'Escape' && !e.isComposing) {
        e.preventDefault()
        e.stopPropagation()
        this.close()
      }
    }
    // An interaction that starts on a control can end on the page while dragging.
    const blank = (el) =>
      el === page || el.matches('.xj-sheet,.xj-report-top,.xj-overview,.xj-metrics,.xj-bar')
    let down = null
    page.onpointerdown = (e) => {
      down = e.button === 0 && e.isPrimary && blank(e.target) ? e : null
    }
    page.onpointercancel = () => {
      down = null
    }
    page.onclick = (e) => {
      const start = down
      down = null
      if (!start || !blank(e.target) || e.defaultPrevented) return
      if (Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > 5) return
      if (!page.ownerDocument.getSelection()?.isCollapsed) return
      this.close()
    }
    const root = page.createDiv('xj-sheet')
    const top = root.createDiv('xj-report-top')
    top.createSpan({
      text: r.path
        .split('/')
        .pop()
        .replace(/\.meditate\.md$/, ''),
    })
    top.createEl('button', { text: '返回笔记  ↩', attr: { title: 'Esc' } }).onclick = () =>
      this.close()
    const overview = root.createDiv('xj-overview')
    const lead = overview.createDiv('xj-primary')
    lead.createSpan({ text: '净 BPM' })
    lead.createEl('strong', { text: String(s.netBpm ?? '—') })
    const plot = overview.createDiv('xj-plot')
    const chart = plot.createDiv('xj-chart')
    const metrics = root.createDiv('xj-metrics')
    for (const [name, value] of [
      ['时长', time(s.duration)],
      ['字符', s.chars],
      ['净 CPM', s.netCpm],
      ['停顿', s.pauses.length],
      ['回改率', s.revisionRate == null ? '—' : (s.revisionRate * 100).toFixed(1) + '%'],
    ]) {
      const m = metrics.createDiv()
      m.createSpan({ text: name })
      m.createEl('strong', { text: String(value ?? '—') })
    }
    page.focus({ preventScroll: true })
    const canvas = chart.createEl('canvas')
    const seek = chart.createEl('input', {
      attr: { type: 'range', min: 0, max: s.duration, step: 1, 'aria-label': '回放位置' },
    })
    const bar = root.createDiv('xj-bar xj-transport')
    const play = bar.createEl('button', { text: '播放', cls: 'mod-cta' })
    const clock = bar.createSpan()
    const speed = bar.createEl('select')
    for (const n of [1, 2, 5, 10]) speed.createEl('option', { text: n + '×', value: String(n) })
    const label = bar.createEl('label')
    const skip = label.createEl('input', { type: 'checkbox' })
    label.appendText('跳过停顿')
    const tabs = root.createDiv('xj-bar xj-tabs')
    const body = root.createDiv('xj-body')
    let t = s.duration,
      tab = '',
      last = 0,
      previous = -1
    let peak = 1
    for (const n of s.bins) peak = Math.max(peak, n)
    const draw = () => {
      const w = (canvas.width = canvas.clientWidth * 2),
        h = (canvas.height = 160),
        c = canvas.getContext('2d')
      const count = Math.min(s.bins.length, Math.max(1, Math.floor(w / 8)))
      const color = getComputedStyle(root).getPropertyValue('--text-accent').trim()
      const x = (w * t) / (s.duration || 1)
      c.fillStyle = color
      for (let i = 0; i < count; i++) {
        let n = 0
        for (
          let j = Math.floor((i * s.bins.length) / count);
          j < ((i + 1) * s.bins.length) / count;
          j++
        )
          n = Math.max(n, s.bins[Math.floor(j)])
        const height = 4 + (146 * n) / peak
        c.globalAlpha = (i * w) / count < x ? 1 : 0.23
        const barWidth = Math.max(1, Math.min(w / count - 2, 10))
        c.beginPath()
        c.roundRect(
          ((i + 0.5) * w) / count - barWidth / 2,
          (h - height) / 2,
          barWidth,
          height,
          barWidth / 2,
        )
        c.fill()
      }
      c.globalAlpha = 1
      c.fillRect(Math.max(0, x - 2), 0, 3, h)
    }
    const render = () => {
      seek.value = String(t)
      clock.setText(time(t) + ' / ' + time(s.duration))
      draw()
      if (tab !== '回放') return
      let i = 0,
        end = r.events.length
      while (i < end) {
        const mid = (i + end) >> 1
        if (r.events[mid].t <= t) i = mid + 1
        else end = mid
      }
      if (i === previous) return
      previous = i
      const { text, pos } = frame(r, t)
      body.empty()
      body.appendText(text.slice(0, pos))
      const cursor = body.createSpan({ cls: 'xj-caret' })
      body.appendText(text.slice(pos))
      body.scrollTop = cursor.offsetTop - body.clientHeight / 2
    }
    const stop = () => {
      cancelAnimationFrame(this.raf)
      this.raf = 0
      play.setText('播放')
    }
    const select = (name) => {
      stop()
      tab = name
      previous = -2
      body.empty()
      for (const b of tabs.children) b.toggleClass('is-active', b.textContent === name)
      const line = (a, b) => {
        const row = body.createDiv('xj-row')
        row.createSpan({ text: a })
        row.createSpan({ text: b })
      }
      if (tab === '数据') {
        for (const [k, v] of Object.entries({
          有效输入: time(s.active),
          离开时间: time(s.absent),
          '全程 BPM': s.bpm ?? '—',
          击键: s.keys,
          停顿次数: s.pauses.length,
          累计停顿: time(s.duration - s.active - s.absent),
          最长停顿: (s.pauses.reduce((m, p) => Math.max(m, p.ms), 0) / 1000).toFixed(1) + 's',
          删除字符: s.deleted,
          文本回改率: s.revisionRate == null ? '—' : (100 * s.revisionRate).toFixed(1) + '%',
        }))
          line(k, String(v))
      }
      if (tab === '停顿' || tab === '修改') {
        const items = tab === '停顿' ? s.pauses : s.revisions
        if (!items.length) body.setText('暂无记录')
        for (const item of items) {
          const at = item.t ?? item.from
          const text = item.del
            ? item.del + (item.add ? ' → ' + item.add : '')
            : frame(r, at).text.slice(Math.max(0, item.pos - 22), item.pos) +
              '  ·  ' +
              (item.ms / 1000).toFixed(1) +
              's'
          const row = body.createDiv('xj-row xj-link')
          row.setText(time(at) + '   ' + text)
          row.onclick = () => {
            t = at
            select('回放')
          }
        }
      }
      if (tab === '原文') body.setText(frame(r).text)
      if (tab === '洞察')
        this.plugin.readInsights(r).then((v) => {
          if (tab === '洞察') body.setText(v || '暂无洞察')
        })
      render()
    }
    for (const name of ['回放', '数据', '原文', '停顿', '修改', '洞察'])
      tabs.createEl('button', { text: name }).onclick = () => select(name)
    const tick = (now) => {
      t += (now - last) * Number(speed.value)
      last = now
      if (skip.checked) for (const p of s.breaks) if (t >= p.from && t < p.to) t = p.to
      t = Math.min(t, s.duration)
      render()
      if (t >= s.duration) stop()
      else this.raf = requestAnimationFrame(tick)
    }
    play.onclick = () => {
      if (this.raf) return stop()
      if (t >= s.duration) t = 0
      select('回放')
      play.setText('暂停')
      last = performance.now()
      this.raf = requestAnimationFrame(tick)
    }
    seek.oninput = () => {
      t = +seek.value
      select('回放')
    }
    this.resize = new ResizeObserver(draw)
    this.resize.observe(canvas)
    select('回放')
  }
  close(restore = true) {
    if (this.plugin.page !== this) return
    this.plugin.page = null
    this.page.remove()
    this.host.removeClass('xj-results-host')
    for (const el of this.editors) el.inert = false
    if (restore) {
      this.plugin.immersion.reset()
      if (this.view.getMode() === 'source') this.view.editor.focus()
    }
    cancelAnimationFrame(this.raf)
    this.resize?.disconnect()
  }
}
// Keep both dock widths in Obsidian's layout. Only the focused session
// overrides those widths, so a restart cannot save a collapsed workspace.
class Immersion {
  constructor(plugin) {
    this.plugin = plugin
    this.button = document.body.createEl('button', {
      cls: 'xj-finish',
      attr: { 'aria-label': '结束冥想' },
    })
    this.button.createSpan({ text: '结束冥想' })
    this.key = this.button.createEl('kbd')
    this.button.onclick = () => plugin.finish()
    this.button.hidden = true
    this.hide = () => this.button.removeClass('xj-visible')
  }
  show() {
    const shortcut = this.plugin.options.shortcut
    this.key.setText(
      shortcut === 'ctrl'
        ? process.platform === 'darwin'
          ? '⌘ ↵'
          : 'Ctrl ↵'
        : shortcut === 'alt'
          ? 'Alt ↵'
          : '',
    )
    this.button.hidden = false
    this.button.addClass('xj-visible')
    clearTimeout(this.hintTimer)
    this.hintTimer = setTimeout(this.hide, 4300)
  }
  enter() {
    if (this.active || this.dismissed || !this.plugin.current) return
    this.active = true
    clearTimeout(this.cleanup)
    document.body.addClass('xj-flow')
    if (this.plugin.options.fullscreen) {
      try {
        const win = require('@electron/remote').getCurrentWindow()
        if (!win.isFullScreen()) {
          win.setFullScreen(true)
          this.owned = win
        }
      } catch {
        new Notice('无法自动全屏，可手动按 F11')
      }
    }
    this.show()
    this.raf = requestAnimationFrame(() => {
      if (!this.active) return
      document.body.addClass('xj-writing')
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        this.ripple = document.body.createDiv({ cls: 'xj-ripple', attr: { 'aria-hidden': 'true' } })
        this.ripple.addEventListener('animationend', () => this.ripple?.remove(), { once: true })
      }
    })
  }
  leave(immediate = false) {
    this.active = false
    cancelAnimationFrame(this.raf)
    clearTimeout(this.hintTimer)
    clearTimeout(this.cleanup)
    this.ripple?.remove()
    this.button.hidden = true
    this.hide()
    document.body.removeClass('xj-writing')
    if (immediate) document.body.removeClass('xj-flow')
    else this.cleanup = setTimeout(() => document.body.removeClass('xj-flow'), 1400)
    const win = this.owned
    this.owned = null
    try {
      if (win && !win.isDestroyed() && win.isFullScreen()) win.setFullScreen(false)
    } catch {}
  }
  reset() {
    this.dismissed = false
    if (this.active) this.leave()
  }
  toggle() {
    if (this.active) {
      this.dismissed = true
      this.leave()
    } else {
      this.dismissed = false
      this.enter()
    }
  }
  destroy() {
    this.leave(true)
    this.button.remove()
  }
}
// Use the editor's coordinates so wrapping, zoom and scrolling follow CodeMirror.
function whiteCursor(app) {
  const { ViewPlugin } = require('@codemirror/view')
  return ViewPlugin.fromClass(class {
    constructor(view) {
      this.view = view
      this.doc = view.dom.ownerDocument
      this.win = this.doc.defaultView
      this.box = this.doc.createElement('div')
      this.box.className = 'xj-white-cursor'
      this.box.setAttribute('aria-hidden', 'true')
      this.box.hidden = true
      view.scrollDOM.appendChild(this.box)
      this.refresh = () => {
        this.win.cancelAnimationFrame(this.raf)
        this.raf = this.win.requestAnimationFrame(() => this.measure())
      }
      this.events = [
        [this.win, 'focus'], [this.win, 'blur'], [view.scrollDOM, 'scroll'],
        [view.contentDOM, 'compositionstart'], [view.contentDOM, 'compositionend'],
      ]
      for (const [target, event] of this.events) target.addEventListener(event, this.refresh)
      this.refresh()
    }
    update(update) {
      if (update.selectionSet || update.docChanged || update.focusChanged ||
          update.geometryChanged || update.viewportChanged) this.refresh()
    }
    hide() {
      this.box.hidden = true
      this.view.dom.classList.remove('xj-custom-caret')
      this.edges = null
    }
    measure() {
      const v = this.view
      const { main, ranges } = v.state.selection
      // Defer to Cursor-Smith if it is already drawing the user's cursor.
      const smith = app.plugins?.getPlugin?.('cursor-smith')
      if (!v.hasFocus || !this.doc.hasFocus() || v.composing || !main.empty ||
          ranges.length !== 1 || !v.dom.closest('.markdown-source-view') ||
          (smith && smith.settings?.enabled !== false)) return this.hide()
      const pos = v.coordsAtPos(main.head, main.assoc || 1)
      if (!pos || pos.bottom <= pos.top) return this.hide()
      const scroller = v.scrollDOM
      const rect = scroller.getBoundingClientRect()
      const char = v.coordsForChar?.(main.head)
      const width = char && Math.abs(char.top - pos.top) < 2 && char.right > char.left
        ? char.right - char.left : v.defaultCharacterWidth
      const x = pos.left - rect.left + scroller.scrollLeft - scroller.clientLeft
      const y = pos.top - rect.top + scroller.scrollTop - scroller.clientTop
      this.goal = [x, x + width, y]
      this.box.style.height = (pos.bottom - pos.top) + 'px'
      if (!this.edges || this.win.matchMedia('(prefers-reduced-motion: reduce)').matches ||
          Math.abs(this.edges[2] - y) > v.defaultLineHeight * 2) {
        this.edges = this.goal.slice()
      }
      this.paint()
      this.box.hidden = false
      v.dom.classList.add('xj-custom-caret')
    }
    paint() {
      // Let the rear edge catch up after the leading edge.
      const rightward = this.goal[0] > this.edges[0]
      const changingLine = Math.abs(this.goal[2] - this.edges[2]) > 0.25
      const rates = changingLine ? [0.6, 0.6, 0.6] : rightward ? [0.15, 0.65, 0.6] : [0.65, 0.15, 0.6]
      let moving = false
      this.edges = this.edges.map((value, i) => {
        const delta = this.goal[i] - value
        if (Math.abs(delta) < 0.25) return this.goal[i]
        moving = true
        return value + delta * rates[i]
      })
      const [left, right, top] = this.edges
      this.box.style.transform = `translate3d(${left}px, ${top}px, 0)`
      this.box.style.width = Math.max(1, right - left) + 'px'
      if (moving) this.raf = this.win.requestAnimationFrame(() => this.paint())
    }
    destroy() {
      this.win.cancelAnimationFrame(this.raf)
      for (const [target, event] of this.events) target.removeEventListener(event, this.refresh)
      this.hide()
      this.box.remove()
    }
  })
}
const meditation = (p) => p?.endsWith('.meditate.md')
const divider = '\n\n## 洞察\n'
class Settings extends PluginSettingTab {
  display() {
    const p = this.plugin,
      root = this.containerEl
    root.empty()
    new Setting(root)
      .setName('冥想时自动全屏')
      .setDesc('报告在原页面展开，返回笔记时恢复窗口。')
      .addToggle((t) =>
        t.setValue(p.options.fullscreen).onChange(async (v) => {
          p.options.fullscreen = v
          await p.persist()
        }),
      )
    new Setting(root)
      .setName('结束冥想快捷键')
      .setDesc('只在冥想正文生效。Esc 退出沉浸，继续记录。')
      .addDropdown((d) =>
        d
          .addOptions({ ctrl: 'Ctrl / Cmd + Enter', alt: 'Alt + Enter', off: '关闭' })
          .setValue(p.options.shortcut)
          .onChange(async (v) => {
            p.options.shortcut = v
            if (p.immersion.active) p.immersion.show()
            await p.persist()
          }),
      )
    new Setting(root)
      .setName('停顿阈值（秒）')
      .setDesc('新建冥想时生效')
      .addDropdown((d) => {
        for (const n of [1, 2, 3, 5, 10]) d.addOption(String(n), String(n))
        d.setValue(String(p.options.seconds)).onChange(async (v) => {
          p.options.seconds = +v
          await p.persist()
        })
      })
  }
}
class Bpmmeditate extends Plugin {
  async onload() {
    const { workspace: w, vault: v } = this.app
    this.options = {
      seconds: 2,
      fullscreen: true,
      shortcut: 'ctrl',
      ...(await this.loadData()),
    }
    this.dir = path.join(
      require('os').homedir(),
      '.local',
      'share',
      'xijian',
      crypto.createHash('sha256').update(v.adapter.getBasePath()).digest('hex').slice(0, 20),
    )
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    this.records = new Map()
    for (const file of fs.readdirSync(this.dir).filter((f) => f.endsWith('.json'))) {
      try {
        const r = JSON.parse(fs.readFileSync(path.join(this.dir, file), 'utf8'))
        this.records.set(r.path, r)
      } catch {
        new Notice('bpmmeditate无法读取记录 ' + file)
      }
    }
    this.immersion = new Immersion(this)
    this.registerEditorExtension(whiteCursor(this.app))
    this.addSettingTab(new Settings(this.app, this))
    this.addCommand({
      id: 'new',
      name: '新建冥想文件',
      callback: () =>
        this.create(v.getAbstractFileByPath(w.getActiveFile()?.parent?.path || '/') || v.getRoot()),
    })
    this.addCommand({
      id: 'history',
      name: '冥想记录',
      callback: () => {
        const modal = new Modal(this.app)
        modal.setTitle('冥想记录')
        const input = modal.contentEl.createEl('input', {
          attr: { placeholder: '搜索文件名或原文', type: 'search' },
        })
        input.style.width = '100%'
        const list = modal.contentEl.createDiv()
        const update = () => {
          list.empty()
          const q = input.value.toLowerCase()
          for (const r of [...this.records.values()].sort((a, b) => b.created - a.created)) {
            const f = v.getAbstractFileByPath(r.path)
            if (!f || !meditation(r.path)) continue
            const text = frame(r).text
            if (!r.path.toLowerCase().includes(q) && !text.toLowerCase().includes(q)) continue
            const row = list.createDiv('xj-row')
            const link = row.createDiv({ cls: 'xj-link' })
            link.createDiv({ text: r.path })
            link.createEl('small', { text: text.slice(0, 50) })
            link.onclick = () => {
              modal.close()
              w.getLeaf('tab').openFile(f)
            }
            if (r.end)
              row.createEl('button', { text: '回放' }).onclick = () => {
                modal.close()
                this.showReport(r)
              }
          }
          if (!list.children.length) list.setText('暂无记录')
        }
        input.oninput = update
        update()
        modal.open()
        input.focus()
      },
    })
    this.addCommand({
      id: 'immersion',
      name: '切换沉浸模式',
      checkCallback: (checking) => {
        if (!this.current) return false
        if (!checking) this.immersion.toggle()
        return true
      },
    })
    this.addCommand({
      id: 'finish',
      name: '结束冥想',
      checkCallback: (checking) => {
        if (!this.current || this.composing) return false
        if (!checking) this.finish()
        return true
      },
    })
    this.addCommand({
      id: 'report',
      name: '查看报告与回放',
      checkCallback: (checking) => {
        const r = this.records.get(w.getActiveFile()?.path)
        if (!r?.end) return false
        if (!checking) this.showReport(r)
        return true
      },
    })
    this.registerEvent(
      w.on('file-menu', (menu, file) => {
        if (file instanceof TFolder) {
          // Obsidian exposes sections, but no public insertion index.
          const items = menu.items
          const note = items?.find((i) => i.section === 'action-primary')
          let entry
          menu.addItem((i) => {
            entry = i
            i.setSection('action-primary')
              .setTitle('新建冥想文件')
              .setIcon('wind')
              .onClick(() => this.create(file))
          })
          if (note && items.includes(entry)) {
            items.splice(items.indexOf(entry), 1)
            items.splice(items.indexOf(note) + 1, 0, entry)
          }
        } else if (this.records.get(file.path)?.end)
          menu.addItem((i) =>
            i
              .setTitle('查看冥想回放')
              .setIcon('audio-lines')
              .onClick(() => this.showReport(this.records.get(file.path))),
          )
      }),
    )
    this.registerEvent(
      v.on('rename', (file, old) => {
        for (const [k, r] of this.records)
          if (k === old || k.startsWith(old + '/')) {
            this.records.delete(k)
            r.path = file.path + k.slice(old.length)
            this.records.set(r.path, r)
            this.save(r)
          }
        this.activate()
      }),
    )
    this.registerEvent(
      v.on('delete', (file) => {
        const r = this.records.get(file.path)
        if (r) {
          this.records.delete(file.path)
          this.activate()
          fs.rmSync(this.location(r), { force: true })
        }
      }),
    )
    this.status = this.addStatusBarItem()
    this.status.setAttribute('role', 'button')
    this.status.onclick = () =>
      this.current ? this.finish() : this.report && this.showReport(this.report)
    for (const event of ['file-open', 'active-leaf-change', 'layout-change'])
      this.registerEvent(w.on(event, () => this.activate()))
    w.onLayoutReady(() => this.activate())
    this.registerEvent(
      w.on('editor-change', (editor, info) => {
        if (
          this.current &&
          info.file?.path === this.current.path &&
          editor === this.view.editor &&
          !this.composing
        )
          this.sync()
      }),
    )
    const listen = (type, fn) =>
      this.registerDomEvent(
        document,
        type,
        (e) => {
          if (
            this.current &&
            this.view.contentEl.contains(e.target) &&
            e.target.closest('.cm-content')
          )
            fn(e)
        },
        true,
      )
    listen('compositionstart', () => {
      this.composing = true
      this.record({ kind: 'ime' })
    })
    listen('compositionupdate', () => this.record({ kind: 'ime' }))
    listen('compositionend', () => {
      const r = this.current
      queueMicrotask(() => {
        if (this.current === r) {
          this.composing = false
          this.sync('ime')
        }
      })
    })
    this.registerDomEvent(
      window,
      'keydown',
      (e) => {
        if (
          !this.current ||
          e.isComposing ||
          e.keyCode === 229 ||
          !this.view.contentEl.contains(e.target) ||
          !e.target.closest('.cm-content')
        )
          return
        if (this.composing) {
          this.composing = false
          this.sync('ime')
          return
        }
        if (e.shiftKey || e.repeat) return
        const mod = e.ctrlKey || e.metaKey
        const end =
          e.key === 'Enter' &&
          ((this.options.shortcut === 'ctrl' && mod && !e.altKey) ||
            (this.options.shortcut === 'alt' && !mod && e.altKey))
        const escape =
          e.key === 'Escape' &&
          !mod &&
          !e.altKey &&
          this.immersion.active &&
          !document.querySelector('.suggestion-container,.modal-container,.menu')
        if (!end && !escape) return
        e.preventDefault()
        e.stopImmediatePropagation()
        if (end) this.finish()
        else this.immersion.toggle()
      },
      true,
    )
    listen('paste', () => {
      this.paste = true
      setTimeout(() => {
        this.paste = false
      }, 0)
    })
    listen('keydown', (e) => {
      if (
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        ['Shift', 'AltGraph', 'CapsLock', 'Control', 'Meta', 'Alt', 'Escape'].includes(e.key)
      )
        return
      if (
        e.key.length === 1 ||
        e.isComposing ||
        ['Process', 'Unidentified', 'Enter', 'Backspace', 'Delete', 'Tab'].includes(e.key)
      ) {
        this.record({
          kind: 'key',
          pos: this.view.editor.posToOffset(this.view.editor.getCursor()),
        })
      }
    })
    this.registerDomEvent(window, 'blur', () => this.pause())
    this.registerDomEvent(window, 'focus', () => this.resume())
  }
  async persist() {
    await this.saveData({ ...this.options })
  }
  location(r) {
    return path.join(this.dir, r.id + '.json')
  }
  save(r) {
    const f = this.location(r)
    fs.writeFileSync(f + '.tmp', JSON.stringify(r), { mode: 0o600 })
    fs.renameSync(f + '.tmp', f)
  }
  async create(folder) {
    const v = this.app.vault,
      base = normalizePath(folder.path + '/' + window.moment().format('YYYY-MM-DD HH-mm-ss'))
    let name = base + '.meditate.md',
      n = 1
    while (v.getAbstractFileByPath(name)) name = base + ' ' + n++ + '.meditate.md'
    const f = await v.create(name, '')
    const r = createRecord(name, '', 1000 * this.options.seconds)
    r.id = crypto.randomUUID()
    this.records.set(name, r)
    this.save(r)
    const leaf = this.app.workspace.getLeaf('tab')
    await leaf.openFile(f, { active: true, state: { mode: 'source' } })
    this.activate()
    leaf.view.editor?.focus()
    this.immersion.enter()
    return name
  }
  activate(keepFocus = false) {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView)
    const r = this.records.get(view?.file?.path)
    const next = meditation(r?.path) && !r.end && view.getMode() === 'source' ? r : null
    this.report = r?.end ? r : null
    this.status.setText(
      next ? 'bpmmeditate · 结束冥想' : this.report ? 'bpmmeditate · 查看回放' : '',
    )
    this.status.toggleClass('xj-end', !!next)
    this.status.style.cursor = 'pointer'
    if (this.current === next && this.view === view && this.displayed === r) return
    this.page?.close(false)
    this.displayed = r
    if (!keepFocus) this.immersion.reset()
    this.pause()
    this.action?.remove()
    if (view && (next || this.report))
      this.action = view.addAction(
        next ? 'circle-stop' : 'audio-lines',
        next ? '结束冥想' : '查看回放',
        () => this.status.click(),
      )
    this.view = view
    this.current = next
    this.composing = false
    if (next) {
      this.text = frame(next).text
      this.resume()
      this.sync('resume')
    }
  }
  record(event) {
    const r = this.current
    if (!r) return
    if (
      event.kind === 'key' ||
      event.kind === 'ime' ||
      (event.kind === 'edit' && event.source !== 'resume')
    )
      this.immersion.enter()
    capture(r, event)
    if (!this.timer)
      this.timer = setTimeout(() => {
        this.timer = null
        if (this.current) this.save(this.current)
      }, 350)
  }
  sync(source) {
    if (!this.current) return
    const now = this.view.editor.getValue()
    if (now === this.text) return
    this.record({ ...delta(this.text, now), source: source || (this.paste ? 'paste' : 'input') })
    this.text = now
  }
  pause() {
    if (!this.current) return
    if (this.current.events.at(-1)?.kind !== 'blur') this.record({ kind: 'blur' })
    this.save(this.current)
    clearTimeout(this.timer)
    this.timer = null
  }
  resume() {
    if (this.current?.events.at(-1)?.kind === 'blur') this.record({ kind: 'focus' })
  }
  async finish() {
    if (!this.current) return
    if (this.composing) return new Notice('请先完成输入法选字')
    const r = this.current,
      view = this.view
    this.sync()
    if (!this.text.trim()) return new Notice('写下内容后再结束冥想')
    finish(r)
    this.save(r)
    this.activate(true)
    this.immersion.button.hidden = true
    this.showReport(r)
    await view.save()
  }
  async showReport(r) {
    if (!r?.end || this.page?.r === r) return
    const f = this.app.vault.getAbstractFileByPath(r.path)
    if (!f) return
    if (this.view?.file !== f) {
      await this.app.workspace.getLeaf('tab').openFile(f, { active: true })
      this.activate()
    }
    if (this.view?.file !== f) return
    this.page?.close(false)
    this.page = new Report(this, r, this.view)
    this.page.open()
  }
  async readInsights(r) {
    const f = this.app.vault.getAbstractFileByPath(r.path)
    return f ? (await this.app.vault.read(f)).split(divider).slice(1).join(divider) : ''
  }
  onunload() {
    this.page?.close(false)
    this.immersion.destroy()
    this.action?.remove()
    this.pause()
  }
}
module.exports = Bpmmeditate
