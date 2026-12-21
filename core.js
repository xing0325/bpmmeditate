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
