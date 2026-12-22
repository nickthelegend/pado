// TradingView Lightweight Charts™ · Copyright (с) 2025 TradingView, Inc.
// https://www.tradingview.com/ · Apache-2.0
import {
  createChart,
  AreaSeries,
  ColorType,
  LineStyle,
  type UTCTimestamp,
  type Logical,
  type AutoscaleInfo,
  type IPriceLine,
} from 'lightweight-charts'
import { positionLevels } from './position-levels'
import type { Tape, Position, Receipt } from './wallet'
export const chartHTML = `<div class="chartHead"><strong id="instrument"></strong><small id="window18"></small></div>
<div id="line18" aria-label="Price and confirmed executions"></div><div id="risk15"></div><div class="chartFoot"><span id="source15"></span><a href="https://www.tradingview.com/" target="_blank" rel="noopener">TradingView Lightweight Charts™ © 2025 TradingView, Inc.</a></div>`

// Surfpool block timestamps drift from the host. Use the local submission
// clock for confirmed fork executions, keeping block time on the receipt.
export const fillTime = (r: Receipt) => r.execution?.submitted ?? r.time
export function panel(symbol: string, reportStart = 0, manual = false) {
  const el = document.getElementById('line18')!
  const details = el.closest('details')
  const precision = symbol === 'HYPE' ? 3 : 2
  const chart = createChart(el, {
    autoSize: true,
    handleScroll: false,
    handleScale: false,
    layout: {
      background: { type: ColorType.Solid, color: '#0c151e' },
      textColor: '#aabccb',
      fontFamily: 'Fira Sans',
      fontSize: innerWidth < 800 ? 11 : 13,
    },
    grid: { vertLines: { visible: false }, horzLines: { color: '#203240' } },
    timeScale: {
      timeVisible: true,
      secondsVisible: true,
      minBarSpacing: 0.03,
      borderVisible: false,
      shiftVisibleRangeOnNewBar: false,
    },
    rightPriceScale: { scaleMargins: { top: 0.23, bottom: 0.23 }, borderVisible: false },
  })
  let fills: Receipt[] = [],
    position: Position,
    lines: IPriceLine[] = []
  // Keep the average execution level visible, even after the tape
  // scrolls past the opening fill. Liquidation can be far off scale.
  const entryPrice = (p: Position) => (p?.lots && p.entry && p.entry > 0 ? p.entry : 0)
  const series = chart.addSeries(AreaSeries, {
    lineColor: '#71efd0',
    lineWidth: 2,
    topColor: '#32dcac55',
    bottomColor: '#32dcac02',
    priceLineVisible: false,
    crosshairMarkerRadius: 3,
    priceFormat: { type: 'price', precision, minMove: 10 ** -precision },
    autoscaleInfoProvider(original: () => AutoscaleInfo | null) {
      const info = original()
      const range = info?.priceRange
      if (range) {
        const include = (price: number) => {
          range.minValue = Math.min(range.minValue, price)
          range.maxValue = Math.max(range.maxValue, price)
        }
        if (entryPrice(position)) include(entryPrice(position))
        for (const { fill } of fills) include(fill!.price)
      }
      return info
    },
  })
  const scale = chart.timeScale()
  const overlay = document.createElement('div')
  overlay.className = 'plot18'
  el.append(overlay)
  const dot = document.createElement('i')
  dot.className = 'last18'
  dot.hidden = true
  overlay.append(dot)
  const risk = document.getElementById('risk15')!
  const heading = document.getElementById('instrument')!
  const source = document.getElementById('source15')!
  const windowLabel = document.getElementById('window18')!
  windowLabel.textContent = reportStart ? 'Full ride' : '90 s'
  const entry = document.createElement('div')
  const side = document.createElement('span')
  const price = document.createElement('span')
  entry.append(side, price)
  entry.hidden = true
  windowLabel.after(entry)
  const guides = ['BUY', 'SELL'].map((label) => {
    const line = document.createElement('div')
    line.className = 'execution18 ' + (label === 'BUY' ? 'buy18' : 'sell18')
    const text = document.createElement('span')
    line.append(text)
    line.hidden = true
    overlay.prepend(line)
    return { label, line, text }
  })
  let origin = 0,
    last = 0,
    lastPrice = 0,
    frame = 0,
    afterScale = 0,
    prevRange = 0,
    lastCount = 0,
    recorded = false
  const tags: HTMLElement[] = []
  // Real mark samples in the same 100 ms buckets as the displayed polyline.
  const trace: { index: number; price: number }[] = []
  // Lightweight Charts spaces consecutive observations evenly. Insert only
  // whitespace (never invented prices) to preserve elapsed time during gaps.
  const index = (ms: number) => Math.round((ms - origin) / 100)
  function add(ms: number, value: number) {
    if (ms <= last || !(value > 0)) return
    if (!origin) origin = ms
    const end = index(ms)
    if (last && end - index(last) > 1800) {
      series.setData([])
      trace.length = 0
      origin = ms
      last = 0
    }
    if (last)
      for (let i = index(last) + 1; i < end; i++)
        series.update({ time: ((origin + i * 100) / 1000) as UTCTimestamp })
    // A delayed write can release two prices in one 100 ms interval.
    // Update the existing point with the newer price, just as the order
    // path uses the latest mark. Keep exact execution times for the labels.
    series.update({ time: ((origin + index(ms) * 100) / 1000) as UTCTimestamp, value })
    if (trace.at(-1)?.index === index(ms)) trace.pop()
    trace.push({ index: index(ms), price: value })
    last = ms
    lastPrice = value
    heading.textContent =
      symbol +
      ' / USD　' +
      value.toLocaleString('en-US', { minimumFractionDigits: precision, maximumFractionDigits: precision })
  }
  function place(tag: HTMLElement, ms: number, price: number) {
    // The library returns x=0 for fractional logical indexes. Interpolate
    // screen coordinates only, keeping the actual execution time and price.
    const point = (ms - origin) / 100
    const left = Math.floor(point)
    const a = scale.logicalToCoordinate(left as Logical)
    const b = scale.logicalToCoordinate((left + 1) as Logical)
    const x = a == null || b == null ? null : a + (b - a) * (point - left)
    const y = series.priceToCoordinate(price)
    tag.hidden = x == null || y == null || x < 0 || x > scale.width()
    if (tag.hidden || x == null || y == null) return
    tag.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)'
    return { x, y: Number(y) }
  }
  // Only interpolate the end of the visual connector. Never move the
  // execution to the mark or write a synthetic price to the mark series.
  function traceY(ms: number) {
    const point = (ms - origin) / 100
    let i = -1,
      right = trace.length
    while (right - i > 1) {
      const mid = Math.floor((i + right) / 2)
      if (trace[mid].index <= point) i = mid
      else right = mid
    }
    const a = trace[i],
      b = trace[i + 1]
    if (!a || !b) return null
    const weight = (point - a.index) / (b.index - a.index)
    return series.priceToCoordinate(a.price + weight * (b.price - a.price))
  }
  function executions() {
    const width = scale.width()
    const points = fills.map((r, i) => place(tags[i], fillTime(r), r.fill!.price))
    const latest = [-1, -1]
    points.forEach((point, i) => {
      if (!point) return
      const { x, y } = point
      const tag = tags[i]
      latest[tag.dataset.letter === 'B' ? 0 : 1] = i
      // Shrink crowded letters around their true centre. An execution
      // never moves to another tick or price to make room for a badge.
      let room = Math.min(width < 340 ? 16 : 21, 2 * Math.min(x, width - x))
      for (const other of points) {
        if (!other || other === point) continue
        room = Math.min(room, Math.max(Math.abs(other.x - x), Math.abs(other.y - y)) - 1)
      }
      const badge = tag.firstElementChild as HTMLElement
      badge.hidden = room < 10
      const size = Math.floor(Math.max(6, room))
      tag.style.setProperty('--size', size + 'px')
      const mark = traceY(fillTime(fills[i]))
      const gap = mark == null ? 0 : mark - y
      tag.style.setProperty('--gap', Math.abs(gap) > size / 2 ? gap + 'px' : '0px')
    })
    // Print the latest confirmed price for each side on its own level.
    // The average entry has a separate key since it can differ from both.
    const placed: number[] = []
    for (const side of latest[0] > latest[1] ? [0, 1] : [1, 0]) {
      const { label, line, text } = guides[side]
      const i = latest[side]
      const point = points[i]
      line.hidden = !point || !!reportStart
      if (line.hidden || !point) continue
      const { x, y } = point
      const value = label + ' ' + fills[i].fill!.price.toFixed(precision)
      if (text.textContent !== value) text.textContent = value
      line.style.transform = 'translateY(' + y + 'px)'
      line.style.width = x + 'px'
      const space = symbol === 'BTC' ? 112 : 92
      const offset = placed.some((other) => Math.abs(other - y) < 23) ? space + 5 : 5
      text.hidden =
        points.some((p) => p && Math.abs(y - p.y) < 23 && p.x >= offset - 12 && p.x < offset + space) ||
        x < offset + space
      if (!text.hidden) {
        text.style.left = offset + 'px'
        placed.push(y)
      }
    }
  }
  function draw(now: number) {
    if (!last || (details && !details.open) || !scale.width()) return
    const right = reportStart
      ? Math.max(last, ...fills.map(fillTime))
      : recorded && !manual
        ? last
        : Math.max(last, now)
    const end = (right - origin) / 100
    const start = reportStart
      ? (Math.min(reportStart, fills.length ? fillTime(fills[0]) : reportStart) - origin) / 100
      : end - 900
    const pad = reportStart ? Math.max(8, (end - start) * 0.045) : 36
    if (prevRange !== right) {
      scale.setVisibleLogicalRange({ from: start - pad, to: end + pad })
      prevRange = right
    }
    overlay.style.width = scale.width() + 'px'
    if (!reportStart) place(dot, origin + 100 * index(last), lastPrice)
    executions()
    const liq = position.lots && position.liquidation
    const y = liq ? series.priceToCoordinate(liq) : null
    const label =
      liq && y != null && (y < 0 || y > chart.paneSize().height)
        ? (y < 0 ? '↑ ' : '↓ ') + 'Liquidation $' + liq.toFixed(precision)
        : ''
    if (risk.textContent !== label) risk.textContent = label
    dot.classList.toggle('stale18', !recorded && now - last > 15000)
  }
  function loop() {
    draw(Date.now())
    frame = requestAnimationFrame(loop)
  }
  if (!reportStart && !manual) frame = requestAnimationFrame(loop)
  const resize = new ResizeObserver(() => {
    prevRange = 0
    draw(last)
  })
  resize.observe(el)
  return {
    draw,
    update(t: Tape, p: Position, log: Receipt[]) {
      const marks = t.marks ?? []
      recorded = t.source.startsWith('Recorded')
      const cut = reportStart || (marks.at(-1)?.time ?? t.five.at(-1)!.t) - 94000
      if (!last || !marks.length) {
        for (const b of t.five) if (b.t >= cut - 5000 && b.t < (marks[0]?.time ?? Infinity)) add(b.t, b.c)
      }
      for (let i = lastCount; i < marks.length; i++)
        if (marks[i].time >= cut) add(marks[i].time, marks[i].price)
      lastCount = marks.length
      source.textContent = (marks.length ? 'Phoenix mark' : t.source) + ' · UTC'
      const changed =
        entryPrice(position) !== entryPrice(p) ||
        Math.sign(position?.lots ?? 0) !== Math.sign(p.lots) ||
        position?.liquidation !== p.liquidation
      position = p
      const next = log.filter((r) => r.fill)
      const newFills = next.length !== fills.length
      if (newFills) {
        fills = next
        prevRange = 0
        for (const tag of tags) tag.remove()
        tags.length = 0
        const levels = positionLevels(fills.map((r) => r.fill!))
        for (const [i, r] of fills.entries()) {
          const tag = document.createElement('b'),
            buy = r.fill!.side === 'BUY'
          tag.className = 'fill18 ' + (buy ? 'buy18' : 'sell18')
          tag.dataset.letter = buy ? 'B' : 'S'
          const level = levels[i]
          tag.dataset.position = level.quantity ? (level.quantity > 0 ? 'LONG' : 'SHORT') : 'FLAT'
          tag.dataset.basis = String(level.entry)
          const badge = document.createElement('span')
          badge.textContent = tag.dataset.letter
          tag.append(badge)
          tag.title =
            (buy ? 'BUY' : 'SELL') +
            ' $' +
            r.fill!.price.toFixed(5) +
            ' · ' +
            new Date(fillTime(r)).toISOString()
          tags.push(tag)
          overlay.append(tag)
        }
      }
      if (changed || newFills) series.applyOptions({})
      if (changed) {
        const long = p.lots > 0
        const level = entryPrice(p)
        entry.hidden = !level
        windowLabel.hidden = !!level
        entry.className = 'entry18 ' + (long ? 'buy18' : 'sell18')
        side.textContent = (reportStart ? 'LAST ' : '') + (long ? 'LONG' : 'SHORT') + ' ENTRY'
        price.textContent = level.toFixed(precision)
        for (const l of lines) series.removePriceLine(l)
        lines = []
        for (const [price, title, color] of [
          [level, '', long ? '#44e7ac' : '#ff788e'],
          [p.lots && p.liquidation, 'Liq', '#ff6078'],
        ] as const)
          if (price && price > 0)
            lines.push(
              series.createPriceLine({
                price,
                title,
                color,
                lineWidth: title ? 1 : 2,
                lineStyle: title ? LineStyle.Dashed : LineStyle.LargeDashed,
                axisLabelVisible: !!title,
              }),
            )
      }
      draw(manual || recorded || reportStart ? last : Date.now())
      // The price scale can expand on the very frame a fill arrives.
      // Re-project the markers after the chart recalculates it, before paint.
      if (reportStart || newFills || changed) {
        cancelAnimationFrame(afterScale)
        afterScale = requestAnimationFrame(() => {
          if (reportStart) draw(last)
          else if (last && scale.width() && (!details || details.open)) {
            place(dot, origin + 100 * index(last), lastPrice)
            executions()
          }
        })
      }
    },
    dispose() {
      cancelAnimationFrame(frame)
      cancelAnimationFrame(afterScale)
      resize.disconnect()
      chart.remove()
    },
  }
}
