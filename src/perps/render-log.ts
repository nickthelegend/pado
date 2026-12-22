// Local production tool. Replays captured inputs and venue observations. This
// module has no wallet, transaction builder, RPC writer or trading callback.
import '../style.css'
import './perps.css'
import './game.css'
import { world, roots, audio, startRideAudio } from './front'
import { Descent, modes } from './ride'
import { hud } from './hud'
import { panel } from './chart'
import { prefs } from './controls'
import type { Controls } from '../action'
import type { MarkTick, Tape, Position, Receipt } from './wallet'

type Capture = {
  inputs: Controls[]
  grades: number[]
  history: Tape['five']
  final: number[]
  marks: MarkTick[]
  quality: typeof prefs.quality
}
type Report = {
  world: string
  leverage: number
  margin: number
  symbol: string
  decimals: number
  started: number
  finished: number
  reason: string
  bars: Tape['five']
  samples: { time: number; position: Position }[]
  log: Receipt[]
  lastOpen: Position
}
let ride: Descent, capture: Capture, report: Report, plot: ReturnType<typeof panel>
let tape: Tape,
  markIndex = 0,
  frame = -1,
  position: Position = { lots: 0, collateral: 0 }
let trickAt = -10000,
  lastTime = -1
const el = (id: string) => document.getElementById(id)!
const cash = (n?: number, d = 4) => (n == null ? '—' : (n < 0 ? '−' : '') + '$' + Math.abs(n).toFixed(d))
function positionUI(p: Position) {
  const size = p.notional
    ? cash(p.notional, 2)
    : Math.abs(p.lots) / 10 ** report.decimals + ' ' + report.symbol
  const color = (n: number) => (n < 0 ? 'sell15' : 'buy15')
  el('position15').innerHTML =
    `<div><small>Position</small><b class="${color(p.lots)}">${p.lots ? (p.lots > 0 ? 'LONG ' : 'SHORT ') + size : 'FLAT'}</b></div><div><small>Unrealised PnL</small><b class="${color(p.unrealized ?? 0)}">${cash(p.unrealized)}</b></div><div><small>Initial margin</small><b>${cash(p.margin)}</b></div><div><small>Liquidation</small><b>${cash(p.liquidation, 3)}</b></div>`
}
async function load(data: { capture: Capture; report: Report }) {
  capture = data.capture
  report = data.report
  startRideAudio()
  // Audio comes from the actual run's saved Web Audio mix, not this renderer.
  audio.muted = false
  prefs.quality = capture.quality
  tape = { five: capture.history, minute: [], source: 'Recorded Phoenix marks', marks: [] }
  ride = new Descent(
    modes.indexOf(report.world as (typeof modes)[number]),
    report.leverage,
    tape,
    report.symbol,
    report.margin,
    world,
    audio,
  )
  await ride.load()
  hud(ride, '<span class="fork15">SIMULATION</span>', report.symbol, 'Phoenix', false, () => {})
  plot = panel(report.symbol, 0, true)
  ride.onTrick = (name, points) => {
    el('stunt16').textContent = name + (points ? '　+' + points + ' STYLE' : '　/　Rough landing')
    trickAt = ride.pose[7] * 50
  }
  // The pulse is also advanced by the render clock, never wall-clock capture.
  const style = document.createElement('style')
  style.textContent = '.last18:after{animation:none}.actions15{pointer-events:none}'
  roots.append(style)
  await document.fonts.ready
  return { ticks: capture.inputs.length, duration: capture.inputs.length / 20, marks: capture.marks.length }
}
async function render(n: number) {
  if (n !== frame + 1) throw Error('Render sequential frames, starting at zero')
  frame = n
  const ms = (n * 1000) / 60,
    at = report.started + ms
  while (ride.pose[7] < Math.min(capture.inputs.length, Math.floor(ms / 50))) {
    ride.step(capture.inputs[ride.pose[7]], capture.grades[ride.pose[13]])
  }
  while (
    markIndex < capture.marks.length &&
    (capture.marks[markIndex].chartAt ?? capture.marks[markIndex].time) <= at
  )
    tape.marks!.push(capture.marks[markIndex++])
  const sample = [...report.samples].reverse().find((s) => s.time <= at)
  const state = sample?.position ?? {
    lots: 0,
    collateral: 0,
  }
  if (position !== state) {
    position = state
    positionUI(position)
  }
  const lastMark = tape.marks!.at(-1)
  world.price = lastMark?.price ?? capture.history.at(-1)!.c
  world.chart!.venueEntry = position.entry
  world.chart!.threshold = position.liquidation
  const log = report.log.filter((r) => (r.confirmedAt ?? r.time) <= at)
  const last = [...log].reverse().find((r) => r.fill)
  if (last && lastTime !== (last.confirmedAt ?? last.time)) {
    lastTime = last.confirmedAt ?? last.time
    const f = last.fill!
    el('toast15').innerHTML =
      `<strong class="${f.side === 'BUY' ? 'buy15' : 'sell15'}">${last.op === 'close' ? 'CLOSE' : f.side} · ${+f.size.toFixed(6)} ${report.symbol} @ ${cash(f.price)}</strong><span>Fee ${cash(f.fee, 6)} · ${last.ms} ms</span><span>✓ Confirmed　${last.sig.slice(0, 6)}…${last.sig.slice(-6)}</span>`
  }
  const toastAge = at - lastTime
  el('toast15').style.opacity = String(toastAge < 3800 ? 1 : Math.max(0, 1 - (toastAge - 3800) / 500))
  el('stunt16').style.opacity = String(Math.max(0, Math.min(1, (1450 - (ms - trickAt)) / 250)))
  // Receipts and account samples are asynchronous. Hold the chart change
  // until the corresponding snapshot arrives, just as the ride HUD does.
  const observed = sample?.time ?? -Infinity
  plot.update(tape, position, log.filter((r) => (r.confirmedAt ?? r.time) <= observed))
  plot.draw(at)
  // Let the ragdoll continue after the recorded terminal physics tick.
  if (ride.pose[8] && !el('wreck18')) {
    roots
      .querySelector('.hud15')!
      .insertAdjacentHTML(
        'beforeend',
        '<section id="wreck18" class="wreck16">CRASH<small>Crash · Forced exit</small></section>',
      )
    el('gate16').textContent = ''
    for (const button of document.querySelectorAll<HTMLButtonElement>('.actions15 button'))
      button.hidden = true
  }
  if (ride.pose[8]) ride.run.crash = Math.max(0.001, 2.15 - (ms - ride.pose[7] * 50) / 1000)
  if (ride.pose[8]) world.draw(1 / 60)
  else ride.present(ms, 1 / 60)
  await Promise.resolve() // Let the HUD observer finish before stopping its animations.
  for (const a of document.getAnimations()) a.cancel()
  const dot = document.querySelector<HTMLElement>('.last18')!
  dot.style.boxShadow = '0 0 0 ' + 6 * (1 + Math.sin(ms / 250)) + 'px #71efd033'
  return { tick: ride.pose[7], pose: ride.pose, marks: markIndex }
}
function verify() {
  const equal = JSON.stringify(ride.pose) === JSON.stringify(capture.final)
  if (!equal) throw Error('Captured motion does not match the input replay')
  return { equal, pose: [...ride.pose], ticks: capture.inputs.length }
}
Object.assign(window, { renderLog18: { load, render, verify } })
