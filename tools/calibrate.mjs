import { chromium } from 'playwright'
import { pathToFileURL } from 'node:url'
import { writeFileSync } from 'node:fs'
export async function calibrate(page, cdp, rate) {
  // A fixed amount of serial work on the actual renderer main thread.
  // Keep the checksum so optimized code cannot omit the loop.
  const sample = () =>
    page.evaluate(() => {
      const ms = []
      let sum = 0
      for (let j = 0; j < 7; j++) {
        const start = performance.now()
        for (let i = 0; i < 4500000; i++) sum = (Math.imul(sum ^ i, 1664525) + 1013904223) | 0
        if (j > 1) ms.push(performance.now() - start)
      }
      return { ms, median: [...ms].sort((a, b) => a - b)[2], sum }
    })
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  const native = await sample()
  await cdp.send('Emulation.setCPUThrottlingRate', { rate })
  const throttled = await sample()
  return { native, throttled, ratio: throttled.median / native.median }
}
export function checkCalibration({ native, throttled, ratio }, rate) {
  return (
    native.sum === throttled.sum &&
    Number.isFinite(ratio) &&
    ratio >= (rate === 4 ? 2.5 : 0.5) &&
    ratio <= (rate === 4 ? 7 : 2)
  )
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rows = []
  for (const uncapped of [false, true]) {
    const browser = await chromium.launch({
      channel: 'chrome',
      args: uncapped ? ['--disable-frame-rate-limit', '--disable-gpu-vsync'] : [],
    })
    try {
      const page = await browser.newPage({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
      })
      const cdp = await page.context().newCDPSession(page)
      for (const rate of [1, 4]) {
        const cpu = await calibrate(page, cdp, rate)
        const idle = await page.evaluate(
          () =>
            new Promise((resolve) => {
              const start = performance.now()
              let n = 0
              function frame() {
                n++
                const elapsed = performance.now() - start
                if (elapsed >= 1800) resolve((n * 1000) / elapsed)
                else requestAnimationFrame(frame)
              }
              requestAnimationFrame(frame)
            }),
        )
        rows.push({ uncapped, rate, cpu, idle })
        console.log({ uncapped, rate, ratio: cpu.ratio, idle })
      }
    } finally {
      await browser.close()
    }
  }
  writeFileSync('qa/v5/calibration.json', JSON.stringify(rows, null, 2))
}
