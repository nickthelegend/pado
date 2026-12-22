import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Action, moves, kicker } from '../src/action.ts'
import { Course, type Mode } from '../src/course.ts'
import { advance, initialMotion, packInput } from '../src/heat-motion.ts'
const worlds = Object.keys(moves) as Mode[]
for (const [index, mode] of worlds.entries()) {
  const course = new Course(
    [0, 1].map((t) => ({ t, o: 10, h: 10, c: 10, l: 10 })),
    mode,
    240,
    0,
  )
  test(mode + ' inputs drive the rider, ballistic tricks land and crash detaches', () => {
    const a = new Action(mode),
      s = initialMotion()
    function step(key = '', turn = 0) {
      const bits = a.input(
        { turn, brake: key === 'brake', tuck: key === 'tuck', jump: key === 'jump', trick: key === 'trick' },
        s,
        course,
      )
      advance(s, index, 1, 240, packInput(turn, bits), 14)
      a.observe(s, turn, bits)
      return a.state
    }
    for (let i = 0; i < 12; i++) assert.equal(step(), 'ride')
    assert.equal(step('', -1), 'carve')
    assert.equal(step('', 1), 'carve')
    assert.equal(step('tuck'), ['tuck', 'manual', 'throttle'][index])
    assert.equal(step('brake'), 'brake')
    for (const name of ['air', ...moves[mode]]) {
      assert.equal(step(name === 'air' ? 'jump' : 'trick'), 'crouch')
      step()
      step()
      assert.equal(step(), 'pop')
      step()
      assert.equal(step(), name)
      let peak = 0
      for (let i = 0; i < 22 && a.air; i++) {
        peak = Math.max(peak, s[4])
        step()
      }
      assert.equal(a.state, 'land')
      assert.ok(peak > 1200 && a.impact > 0.1)
      if (name !== 'air') assert.ok(a.landed?.name === name && a.landed.points > 0)
    }
    step('jump')
    for (let i = 0; i < 24 && a.state !== 'wobble'; i++) step('', a.air > 0.61 ? 1 : 0)
    assert.equal(a.state, 'wobble')
    for (let i = 0; i < 40 && !s[8]; i++) step('', 1)
    assert.equal(a.state, 'crash')
  })
  test(mode + ' sharp candles, rollers and jump lips schedule a single pop', () => {
    course.stamp(0, 3)
    for (const lip of [48 * 0.43, course.route!.design.rollers[0] - 2, course.route!.design.jumps[0] - 4]) {
      assert.ok(kicker(course, lip - 3.9, 20))
      assert.ok(!kicker(course, lip - 2.9, 20))
    }
  })
}
