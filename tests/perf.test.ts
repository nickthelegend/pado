import test from 'node:test'
import assert from 'node:assert/strict'
import { summarize, check } from '../tools/perf-budget.mjs'
import { linesByWorld } from '../src/courses/lines.ts'
import { division, week } from '../src/season.ts'
test('weekly ladder resets at Monday UTC and climbs through all five divisions', () => {
  const monday = Date.UTC(2026, 11, 21)
  assert.equal(week(monday), week(monday - 1) + 1)
  assert.deepEqual([-1, 5, 15, 40, 100].map(division), ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond'])
})
test('nearest rank p99, independent hitches and strict device budgets for every route', () => {
  const frame = summarize([...Array(998).fill(16.6), 42, 51])
  assert.equal(frame.p99, 16.6)
  assert.equal(frame.max, 51)
  assert.equal(frame.hitches, 1)
  assert.throws(() => summarize([16, NaN]))
  const runs = Object.entries(linesByWorld).flatMap(([mode, lines]) =>
    lines.flatMap(({ name }) =>
      ['High', 'Phone'].map((quality) => ({
        name,
        mode,
        quality,
        throttle: quality === 'Phone' ? 4 : 1,
        gates: 2,
        passes: 1,
        d: 310,
        active: quality === 'High' ? 16.5 : 32,
        ...summarize(Array(1000).fill(quality === 'High' ? 1000 / 60 : 1000 / 31)),
      })),
    ),
  )
  assert.deepEqual(check({ runs }), [])
  assert.equal(check({ runs: [] }).length, 12)
  assert.match(check({ runs: [...runs, runs[0]] })[0], /duplicated/)
  assert.match(check({ runs: runs.map((r) => ({ ...r, active: 0 })) })[0], /invalid sample/)
  assert.match(check({ runs: runs.map((r) => ({ ...r, throttle: 1 })) })[0], /Phone.*invalid sample/)
  Object.assign(runs[0], frame)
  assert.match(check({ runs })[0], /worst/)
  runs[1].p99 = 41
  runs[1].max = 42
  assert.ok(check({ runs }).some((i) => i.includes('p99')))
  Object.assign(runs[2], summarize(Array(1000).fill(17)))
  assert.ok(check({ runs }).some((i) => i.includes('fps')))
})
