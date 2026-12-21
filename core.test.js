const test = require('node:test'),
  assert = require('node:assert/strict')
const { createRecord, capture, finish, frame, stats, delta } = require('./core')
test('pause and focus exclusion are independent', () => {
  const r = createRecord('a')
  for (const [kind, t] of [
    ['key', 0],
    ['key', 500],
    ['key', 3500],
    ['blur', 4000],
    ['focus', 11000],
    ['key', 11500],
  ])
    capture(r, { kind }, t)
  finish(r, 12000)
  const s = stats(r)
  assert.equal(s.duration, 12000)
  assert.equal(s.active, 2000)
  assert.equal(s.absent, 7000)
  assert.equal(s.netBpm, 120)
  assert.equal(s.bpm, 20)
  assert.deepEqual(s.pauses, [{ from: 500, to: 3500, ms: 3000, pos: 0 }])
  assert.equal(
    s.bins.reduce((a, b) => a + b, 0),
    4,
  )
})
test('replay exact revisions and astral characters', () => {
  const r = createRecord('a')
  const steps = ['我门', '我们', '🙂我们', '😉我们', '😉们', '😀', '']
  steps.forEach((b, i) => capture(r, delta(steps[i - 1] || '', b), 100 + i))
  steps.forEach((b, i) => assert.equal(frame(r, i).text, b))
  assert.equal(stats(r).revisions[1].del, '🙂')
  finish(r, 200)
  capture(r, delta('', 'later'), 300)
  assert.equal(frame(r).text, '')
})
test('empty sample never produces infinite rates', () => {
  const r = createRecord('a')
  finish(r, 500)
  assert.equal(stats(r).netBpm, null)
})
test('threshold and trailing silence', () => {
  const r = createRecord('a', '', 3000)
  capture(r, { kind: 'key' }, 100)
  capture(r, { kind: 'key' }, 3099)
  finish(r, 6099)
  assert.equal(stats(r).active, 2999)
  assert.equal(stats(r).pauses[0].ms, 3000)
})
