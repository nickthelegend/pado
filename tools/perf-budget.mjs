import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { linesByWorld } from '../src/courses/lines.ts'
export function summarize(dt) {
  if (!dt.length || dt.some((x) => !Number.isFinite(x) || x <= 0))
    throw Error('Missing or invalid frame intervals')
  const ordered = [...dt].sort((a, b) => a - b)
  const elapsed = dt.reduce((a, b) => a + b, 0)
  return {
    frames: dt.length,
    seconds: elapsed / 1000,
    fps: (dt.length * 1000) / elapsed,
    p99: ordered[Math.ceil(ordered.length * 0.99) - 1],
    max: ordered.at(-1),
    hitches: dt.filter((v) => v > 50).length,
  }
}
export function check(report) {
  const failures = []
  for (const [mode, lines] of Object.entries(linesByWorld))
    for (const { name } of lines)
      for (const quality of ['High', 'Phone']) {
        const label = mode + ' / ' + name + ' / ' + quality,
          phone = quality === 'Phone'
        const matches = report.runs.filter(
          (row) => row.mode === mode && row.name === name && row.quality === quality,
        )
        if (matches.length !== 1) {
          failures.push(label + ' missing or duplicated')
          continue
        }
        const r = matches[0]
        if (
          ![r.fps, r.p99, r.max, r.frames, r.seconds, r.hitches, r.gates, r.passes, r.active, r.d].every(
            Number.isFinite,
          ) ||
          r.seconds < 15 ||
          r.frames <= 0 ||
          r.max < r.p99 ||
          r.p99 <= 0 ||
          Math.abs(r.fps - r.frames / r.seconds) > 0.01 ||
          r.throttle !== (phone ? 4 : 1) ||
          r.gates < 2 ||
          r.passes < 1 ||
          r.d < 100 ||
          r.active < r.seconds * 0.9 ||
          !Number.isInteger(r.frames) ||
          r.hitches < 0 ||
          !Number.isInteger(r.hitches) ||
          (r.hitches === 0) !== r.max <= 50 ||
          r.errors?.length
        ) {
          failures.push(label + ' invalid sample')
          continue
        }
        if (r.fps < (phone ? 30 : 59.5)) failures.push(label + ' fps ' + r.fps.toFixed(2))
        if (r.p99 > (phone ? 40 : 20)) failures.push(label + ' p99 ' + r.p99.toFixed(2) + ' ms')
        if (!phone && (r.max > 50 || r.hitches)) failures.push(label + ' worst ' + r.max.toFixed(2) + ' ms')
      }
  return failures
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const issues = check(JSON.parse(readFileSync(process.argv[2] ?? 'qa/v3b/perf.json')))
  if (issues.length) {
    console.error(issues.join('\n'))
    process.exitCode = 1
  } else console.log('All six lines meet High and throttled Phone budgets.')
}
