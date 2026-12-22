import { readFileSync } from 'node:fs'
import type { Candle } from '../src/course.ts'
import type { Track, Quote } from '../src/replay.ts'
import { typical } from '../src/score.ts'
const raw: { minutes: number[][]; events: { name: string; t: number; seconds: number[][] }[] } = JSON.parse(
  readFileSync(new URL('./sol-oct10.json', import.meta.url), 'utf8'),
)
const candle = ([t, o, h, l, c, v]: number[]): Candle => ({ t, o, h, l, c, v })
const history = raw.minutes.map(candle)
function combine(source: Candle[], start: number, end: number) {
  const a = source.filter((k) => k.t >= start && k.t < end)
  return {
    t: start,
    o: a[0].o,
    c: a.at(-1)!.c,
    h: Math.max(...a.map((k) => k.h)),
    l: Math.min(...a.map((k) => k.l)),
    v: a.reduce((s, k) => s + k.v!, 0),
  }
}
export function featured(day: number, practice = false, slot = day % raw.events.length): Track {
  const event = raw.events[slot]
  const source = event.seconds.map(candle)
  const tape: [number, Quote][] = []
  const launch = Math.floor(event.t / 5000) * 5000
  const closed = Array.from({length: 12}, (_,i) => launch - (12 - i) * 5000)
    .filter(t => t >= source[0].t).map(t => combine(source,t,t+5000))
  const past = history.filter((k) => k.t + 60000 <= event.t)
  let minute = -1,
    median = 0
  for (let i = 0; i < 90; i++) {
    // The first tick is the last public close before the starting bell.
    const end = event.t + i * 1000
    const m = Math.floor((end - 1) / 60000) * 60000,
      b = Math.floor(end / 5000) * 5000
    const bar = combine(source, m, end)
    if (minute !== Math.floor(end / 60000)) {
      minute = Math.floor(end / 60000)
      median = typical(history, end)
    }
    tape.push([
      20 * i,
      {
        t: end - 1,
        spot: bar.c,
        mark: bar.c,
        median,
        bar,
        micro: combine(source, b - 5000, b),
        forming: b < end ? combine(source, b, end) : undefined,
      },
    ])
  }
  return {
    id: 'featured-' + day + '-' + slot + (practice ? '-practice' : '-ranked'),
    rules: 6,
    day,
    featured: practice ? 'practice' : 'ranked',
    coin: 'SOL',
    label: event.name,
    seed: day * 7 + slot,
    kind: 'daily',
    line: 0,
    limit: 1800,
    bars: past.slice(-60),
    closed,
    median: tape[0][1].median,
    tape,
    preset: { side: 'Long', product: 'Isolated', stake: 1000, leverage: 10 },
  }
}

// Do not distribute the name, ticker or calendar with the ranked input log.
// Keep the second within the minute intact for gate timing and warning durations.
export function blind(day: number): Track {
  const track = featured(day)
  const offset = Math.floor(track.tape![0][1].t / 60000) * 60000 - 86400000
  track.closed = track.closed?.map((k) => ({ ...k, t: k.t - offset }))
  track.bars = track.bars.map((k) => ({ ...k, t: k.t - offset }))
  for (const [, q] of track.tape!) {
    q.t -= offset
    for (const bar of [q.bar, q.forming, q.micro]) if (bar) bar.t -= offset
  }
  return { ...track, coin: '?', label: 'Blind descent', id: 'blind-' + day }
}
export function reveal(day: number) {
  const track = featured(day)
  return {
    coin: track.coin,
    label: track.label,
    date: new Date(track.tape![0][1].t).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    }),
  }
}
