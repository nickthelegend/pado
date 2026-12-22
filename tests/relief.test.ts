import test from 'node:test'
import assert from 'node:assert/strict'
import { Course } from '../src/logic.ts'
import { avalanchePower, bank, chunks } from '../src/relief.ts'
test('the near LOD covers the rider across chunk boundaries and every spacing closes at a shared row', () => {
  for (const d of [0, 23.999, 24, 353, 3001.22])
    for (const low of [false, true]) {
      const tiles = chunks(d, low)
      assert.equal(tiles.find((a) => a.id === Math.floor(d / 24))?.step, low ? 0.5 : 0.25)
      for (const [i, tile] of tiles.entries()) {
        assert.equal(24 % tile.step, 0)
        assert.equal(tile.id, tiles[0].id + i)
      }
      assert.ok(tiles[0].id * 24 <= d - 45)
      assert.ok((tiles.at(-1)!.id + 1) * 24 >= d + 185)
    }
})
test('surface micro-relief stays shallow on the chart centreline and stable after extension', () => {
  const bars = [0, 1, 2].map((t) => ({ t, o: 100, h: 102, l: 99, c: 101 }))
  for (const mode of ['Avalanche', 'Moto', 'Trail'] as const) {
    const c = new Course(bars, mode)
    for (let i = 0; i < 500; i++) assert.ok(Math.abs(bank(c, 0, i * 0.25)) < 0.085)
    const point = bank(c, 4.6, 71.25)
    c.append({ ...bars[0], t: 3 })
    assert.equal(bank(c, 4.6, 71.25), point)
  }
})
test('rumble and camera impulse share a bounded envelope which rises with proximity', () => {
  for (let i = 0; i < 600; i++) {
    const t = i / 60
    assert.equal(avalanchePower(100, t), 0)
    assert.ok(avalanchePower(0, t) > avalanchePower(20, t))
    assert.ok(avalanchePower(-1, t) <= 1)
  }
})
