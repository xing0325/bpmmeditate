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
