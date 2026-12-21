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
