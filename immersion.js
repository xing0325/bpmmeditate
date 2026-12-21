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
