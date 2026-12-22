import type { Ghost } from './replay.ts'
// The recorded longitudinal samples never reverse. At a stopped rider's
// position compare first arrivals, even during a crash recovery plateau.
export function split(g: Ghost, d: number, elapsed: number) {
  const frames = g.frames,
    target = d * 1000
  if (!frames.length || target < 0 || target > frames.at(-1)![4]) return
  let lo = 0,
    hi = frames.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (frames[mid][4] < target) lo = mid + 1
    else hi = mid
  }
  const a = frames[lo - 1]?.[4] ?? 0,
    b = frames[lo][4]
  return elapsed - (lo + (b > a ? (target - a) / (b - a) : 0)) / 20
}

// Interpolate only the displayed position between adjacent observations.
// The signed steering, pose and side still belong to a real recorded frame.
export function ghostAt(g: Ghost, elapsed: number) {
  const step = Math.max(0, elapsed * 20 - 1),
    i = Math.floor(step)
  const a = g.frames[i],
    b = g.frames[i + 1]
  if (!a || !b) return a
  const sample: typeof a = [...a]
  for (const k of [4, 5, 6] as const) sample[k] += (b[k] - a[k]) * (step - i)
  return sample
}
