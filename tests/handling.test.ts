import test from 'node:test'
import assert from 'node:assert/strict'
import { Run, Course } from '../src/logic.ts'
import { Tumble } from '../src/tumble.ts'
const input = { turn: 0, up: false, down: false, jump: false }
const dt = 1 / 120
function rider() {
  const r = new Run(
    new Course(
      [0, 60000].map((t) => ({ t, o: 10, h: 10, l: 10, c: 10 })),
      'Avalanche',
      1,
      0,
    ),
  )
  r.course.hazards.length = 0
  return r
}
test('a jump pressed just before touchdown is buffered, a second aerial press does not double jump', () => {
  const r = rider()
  r.update(dt, { ...input, jump: true }, 10, 0)
  const vy = r.vy
  r.update(dt, { ...input, jump: true }, 10, 0)
  assert.ok(r.vy < vy)
  for (let i = 0; i < 200 && r.air > 0; i++) r.update(dt, input, 10, 0)
  assert.equal(r.air, 0)
  r.update(dt, input, 10, 0)
  assert.equal(r.air, 0)
  r.time += 1
  r.air = 0.7
  r.y += 0.18
  r.vy = -11
  r.update(dt, { ...input, jump: true }, 10, 0)
  for (let i = 0; i < 7; i++) r.update(dt, input, 10, 0)
  assert.ok(r.air > 0 && r.vy > 0)
})
test('coyote jump is allowed through 100ms, expires on the next tick', () => {
  for (const n of [11, 12]) {
    const r = rider()
    r.air = 0.03
    r.y += 3
    for (let i = 0; i < n; i++) r.update(dt, input, 10, 0)
    r.update(dt, { ...input, jump: true }, 10, 0)
    assert.equal(r.vy > 0, n === 11)
  }
})
test('the landing cone narrows at extreme leverage, edge catch only on a hard miss', () => {
  const ride = (leverage: number, angle: number) => {
    const r = rider()
    r.wallet.open('Long', 10, 0, 0, { side: 'Long', leverage, stake: 1000, product: 'Isolated' })
    r.air = 0.55
    r.vy = -10
    r.angle = angle
    r.update(dt, input, 10, 0)
    return r
  }
  assert.equal(ride(1, 0.74).clean, 1)
  assert.equal(ride(50, 0.74).message, 'Sketchy landing')
  assert.equal(ride(50, 1.8).wallet.trades[0].reason, 'Edge catch')
})
test('tumble joints are bounded and the rider settles after an impulse', () => {
  const fall = new Tumble()
  fall.begin(30, -1)
  for (let i = 0; i < 240; i++) {
    fall.advance(dt)
    assert.ok(fall.height >= 0.39)
    assert.ok(fall.joints.every((j) => Math.abs(j) <= 0.64))
  }
  assert.ok(fall.height < 0.43 && fall.roll < 0)
})
