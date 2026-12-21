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
