import { Session, modes, type Track, type Upload, type Quote, type Action } from '../src/replay.ts'

function validate(action: Action | null) {
  if (action === 'add' || action === null || action === 'bank' || action === 'ride') return true
  if (typeof action === 'number') return action > 0 && action <= 1
  return (
    typeof action === 'object' &&
    Object.keys(action).every((k) =>
      ['product', 'side', 'leverage', 'stake', 'quantity', 'tp', 'sl', 'reduce'].includes(k),
    ) &&
    (action.reduce === undefined || typeof action.reduce === 'boolean') &&
    Number.isFinite(action.stake) &&
    ['Long', 'Short'].includes(action.side) &&
    ['Spot', 'Cross', 'Isolated'].includes(action.product)
  )
}
export function verify(track: Track, upload: Upload, ticks = new Map<number, Quote>()) {
  const { frames, mode, result } = upload
  if (
    !modes.includes(mode) ||
    !Array.isArray(frames) ||
    frames.length < 1 ||
    frames.length > 12000 ||
    track.id !== upload.track
  )
    throw Error('Invalid run')
  const preset = track.preset ?? upload.preset
  if (
    preset &&
    (!validate(preset) ||
      typeof preset !== 'object' ||
      !Number.isInteger(preset.leverage) ||
      preset.leverage < 1 ||
      preset.leverage > 50 ||
      (preset.product === 'Spot' && preset.leverage !== 1) ||
      (preset.quantity !== undefined && !(preset.quantity > 0 && Number.isFinite(preset.quantity))))
  )
    throw Error('Invalid preset')
  const session = new Session(track, mode, preset)
  const live = !track.tape && (!!track.arena || track.kind !== 'daily')
  const series = live ? [...ticks.values()] : []
  let cursor = 0
  function advance(t: number) {
    if (!ticks.has(t)) throw Error('Missing market tick')
    while (cursor < series.length && series[cursor].t <= t) {
      const q = series[cursor++]
      if (q.t >= frames[0][2]) session.observe(q)
    }
  }
  let last = 0,
    repeated = 0
  for (const frame of frames) {
    if (!Array.isArray(frame) || frame.length !== 8) throw Error('Invalid frame')
    const [turn, bits, t, act] = frame
    if (
      !Number.isInteger(turn) ||
      Math.abs(turn) > 1000 ||
      !Number.isInteger(bits) ||
      bits < 0 ||
      (bits > 7 && (!(bits & 16) || bits > 63 || track.rules !== 6)) ||
      (bits & 48) !== (frames[0][1] & 48) ||
      (track.rules === 6 && (act === 'bank' || act === 'ride' || (track.featured && act !== null && !(track.scoreVersion === 14 && act === 1)))) ||
      (act === 'add' && !track.scoreVersion) ||
      !validate(act)
    )
      throw Error('Invalid input')
    if (live) {
      repeated = t === last ? repeated + 1 : 0
      if (t < last || repeated > 320) throw Error('Stale tick')
      advance(t)
      last = t
    }
    const expected = session.step(turn, bits, act, live ? ticks.get(t) : undefined)
    if (expected.some((v, i) => v !== frame[i])) throw Error('Replay mismatch at ' + session.frames.length)
  }
  if (live) advance(result.endTick)
  const calculated = session.result()
  // Before v7 the rounded prediction component was not serialized separately.
  // Project only that optional display field out of the comparison for old
  // receipts. Never mutate or replace the referee's calculated trades.
  const actual = {
    ...calculated,
    trades: calculated.trades.map((trade, i) => {
      if (result.trades?.[i]?.basePoints !== undefined) return trade
      const { basePoints, ...legacy } = trade
      return legacy
    }),
  }
  if (JSON.stringify(actual) !== JSON.stringify(result) || !Number.isFinite(actual.score)) {
    // Keep the check exact, but identify the first differing field without
    // logging a rider's full order history or sending back the computed value.
    const field = (Object.keys(actual) as (keyof typeof actual)[]).find(
      (key) => JSON.stringify(actual[key]) !== JSON.stringify(result[key]),
    )
    throw Error('Result mismatch' + (field ? ' in ' + field : ''))
  }
  return session
}
