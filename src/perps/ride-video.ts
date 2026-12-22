import type { Sound } from '../audio'
import type { Receipt } from './wallet'

// Record only the WebGL scene and this small, explicit list of public HUD values.
// Wallet windows, the browser, the user's desktop and the microphone aren't inputs.
export type RideFrame = {
  seconds: number
  speed: number
  gate: number
  price: number
  lots: number
  entry?: number
  pnl?: number
  latest?: Receipt
  trick: string
}
type Source = 'PRACTICE' | 'LOCAL FORK' | 'MAINNET'
const money = (n: number) => (n < 0 ? '−$' : '$') + Math.abs(n).toFixed(4)
const ink = '#f4f9fc',
  lime = '#c2ff46',
  red = '#ff7184',
  mint = '#72efd0'

export function recordRide(source: Source, symbol: string, venue: string, audio: Sound) {
  const canvas = document.createElement('canvas')
  canvas.width = 1280
  canvas.height = 720
  const g = canvas.getContext('2d', { alpha: false })!
  const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((m) =>
    MediaRecorder.isTypeSupported(m),
  )
  if (!mimeType || !g) throw Error('Recording needs WebM support')
  const stream = canvas.captureStream(60)
  const sound = audio.ctx?.createMediaStreamDestination()
  const chunks: Blob[] = []
  const file = 'pado-' + source.toLowerCase().replace(' ', '-') + '-' + symbol + '-' + Date.now() + '.webm'
  let recorder: MediaRecorder
  let stopped = false
  let progress = 0
  let timer = 0
  let latest: Receipt | undefined
  function release() {
    clearInterval(progress)
    clearTimeout(timer)
    if (sound) {
      try {
        audio.master.disconnect(sound)
      } catch {
        /* already detached */
      }
    }
    stream.getTracks().forEach((track) => track.stop())
  }
  function finish() {
    if (stopped) return
    stopped = true
    if (recorder.state !== 'inactive') recorder.stop()
    release()
  }
  try {
    if (sound) {
      audio.master.connect(sound)
      stream.addTrack(sound.stream.getAudioTracks()[0])
    }
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_500_000 })
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data)
    }
    recorder.onstop = () => {
      release()
      if (!chunks.length) return
      const link = document.createElement('a')
      link.href = URL.createObjectURL(new Blob(chunks, { type: mimeType }))
      link.download = file
      link.textContent = 'Save ride video ↓'
      link.className = 'saveRideVideo'
      link.id = 'saveRideVideo'
      document.getElementById('saveRideVideo')?.remove()
      document.body.append(link)
      link.click()
      const dismiss = document.createElement('button')
      dismiss.textContent = '×'
      dismiss.setAttribute('aria-label', 'Dismiss video download')
      dismiss.className = 'dismissRideVideo'
      link.append(dismiss)
      dismiss.onclick = (e) => {
        e.preventDefault()
        URL.revokeObjectURL(link.href)
        link.remove()
      }
    }
    recorder.onerror = finish
    recorder.start(1000)
    timer = window.setTimeout(finish, 120000)
  } catch (e) {
    release()
    throw e
  }
  function rect(x: number, y: number, width: number, height: number) {
    g.fillStyle = '#08141ff2'
    g.beginPath()
    g.roundRect(x, y, width, height, 12)
    g.fill()
  }
  function label(
    str: string,
    x: number,
    y: number,
    px: number,
    color = ink,
    align: CanvasTextAlign = 'left',
  ) {
    g.fillStyle = color
    g.textAlign = align
    g.font = px >= 24 ? '900 ' + px + 'px "Barlow Semi Condensed"' : '500 ' + px + 'px "Fira Sans"'
    g.fillText(str, x, y)
  }
  function fill(r?: Receipt) {
    if (!r?.fill) return
    const f = r.fill
    const side = r.op === 'close' ? 'CLOSE' : f.side
    label(
      side + '   ' + Number(f.size.toFixed(6)) + ' ' + symbol + '   @   ' + money(f.price),
      42,
      627,
      29,
      f.side === 'BUY' ? mint : red,
    )
    label(
      (source === 'PRACTICE' ? 'Practice' : 'Confirmed  ·  ' + r.sig.slice(0, 6) + '…' + r.sig.slice(-6)) +
        '    /    Fee ' +
        money(f.fee),
      42,
      662,
      17,
    )
  }
  function frame(scene: HTMLCanvasElement, s: RideFrame) {
    if (stopped) return
    try {
      // Fit the whole viewport so a jump can never leave the crop.
      const scale = Math.min(1280 / scene.width, 720 / scene.height)
      const w = scene.width * scale,
        h = scene.height * scale
      g.fillStyle = '#09121a'
      g.fillRect(0, 0, 1280, 720)
      g.drawImage(scene, (1280 - w) / 2, (720 - h) / 2, w, h)
      rect(20, 20, 336, 98)
      label('PADO   /   ' + source, 42, 54, 25, source === 'MAINNET' ? red : lime)
      label(venue + '    ' + symbol + '   ' + money(s.price), 42, 92, 22)
      const hasEntry = !!s.lots && !!s.entry
      rect(946, 20, 314, hasEntry ? 130 : 98)
      if (hasEntry) label('Entry   ' + money(s.entry!), 968, 127, 19, s.lots > 0 ? mint : red)
      label(
        s.lots > 0 ? 'LONG' : s.lots < 0 ? 'SHORT' : 'FLAT',
        968,
        55,
        27,
        s.lots > 0 ? mint : s.lots < 0 ? red : ink,
      )
      label('Gate ' + Math.min(12, s.gate + 1) + ' / 12', 1238, 55, 19, ink, 'right')
      label('Unrealized   ' + (s.pnl == null ? '—' : money(s.pnl)), 968, 91, 19)
      latest = s.latest
      if (latest) {
        rect(20, 585, 494, 110)
        fill(latest)
      }
      rect(1038, 585, 222, 110)
      label(Math.round(s.speed * 3.6) + ' KM/H', 1237, 636, 44, ink, 'right')
      label(s.seconds.toFixed(1) + ' s', 1237, 666, 19, ink, 'right')
      if (s.trick) {
        rect(446, 26, 388, 62)
        label(s.trick, 640, 67, 30, lime, 'center')
      }
    } catch {
      finish()
    }
  }
  function close(reason: string, last?: Receipt, net?: number) {
    if (stopped) return
    try {
      rect(946, 20, 314, 130)
      label(net == null ? 'SETTLING' : 'FLAT', 968, 55, 27, ink)
      label(net == null ? 'Awaiting confirmation' : 'Realized   ' + money(net), 968, 91, 19)
      rect(20, 585, 494, 110)
      fill(last ?? latest)
      rect(390, 260, 500, 174)
      label(reason.toUpperCase(), 640, 319, 42, lime, 'center')
      label(net == null ? 'Checking settlement…' : 'Ride result   ' + money(net), 640, 366, 28, ink, 'center')
      label(
        net == null ? source : source === 'PRACTICE' ? 'Practice complete' : 'Ride wallet cleared',
        640,
        403,
        18,
        ink,
        'center',
      )
      if (net != null) {
        clearTimeout(timer)
        // Keep the last receipt visible in players that end at the last video packet.
        const start = performance.now()
        progress = window.setInterval(() => {
          g.fillStyle = lime
          g.fillRect(412, 422, 456 * Math.min(1,(performance.now()-start)/2200), 3)
        }, 60)
        timer = window.setTimeout(finish, 2300)
      }
    } catch {
      finish()
    }
  }
  return { frame, close, finish }
}
