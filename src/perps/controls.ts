import type { Quality } from '../atmosphere'
import type { Controls } from '../action'
export const defaults = {
  left: 'ArrowLeft',
  right: 'ArrowRight',
  tuck: 'ArrowUp',
  brake: 'ArrowDown',
  jump: 'Space',
  trick: 'KeyT',
  cash: 'KeyX',
  pause: 'Escape',
}
export type Key = keyof typeof defaults
const storage = 'pado.controls16'
export const prefs: {
  quality: Quality
  camera: string
  input: string
  music: number
  keys: typeof defaults
} = {
  quality: innerWidth < 800 ? 'Phone' : 'High',
  camera: 'Chase',
  input: 'Auto',
  music: 0.38,
  keys: { ...defaults },
  ...JSON.parse(localStorage.getItem(storage) ?? '{}'),
}
export const savePrefs = () => localStorage.setItem(storage, JSON.stringify(prefs))
export const label = (code: string) => code.replace(/^Key|^Digit/, '').replace('Arrow', '')
export class Input {
  private events = new AbortController()
  private keys = new Set<string>()
  private taps = new Set<string>()
  private lastPause = false
  private lastCash = false
  pause = () => {}
  cash = () => {}
  paused = false
  clear() {
    this.keys.clear()
    this.taps.clear()
  }
  stop() {
    this.events.abort()
    this.clear()
  }
  bind() {
    const options = { signal: this.events.signal }
    const press = (code: string) => {
      if (code === prefs.keys.pause || code === 'Escape') return this.pause()
      if (this.paused) return
      if (code === prefs.keys.cash) return this.cash()
      this.keys.add(code)
      this.taps.add(code)
    }
    const alias = (code: string) =>
      Object.values(prefs.keys).includes(code)
        ? code
        : (
            {
              KeyA: prefs.keys.left,
              KeyD: prefs.keys.right,
              KeyW: prefs.keys.tuck,
              KeyS: prefs.keys.brake,
            } as Record<string, string>
          )[code]
    window.addEventListener(
      'keydown',
      (e) => {
        const code = alias(e.code)
        if (!code && e.code !== 'Escape') return
        if (this.paused && e.code !== 'Escape' && code !== prefs.keys.pause) return
        e.preventDefault()
        if (!e.repeat) press(code || e.code)
      },
      options,
    )
    window.addEventListener('keyup', (e) => this.keys.delete(alias(e.code)), options)
    window.addEventListener('blur', () => this.clear(), options)
    for (const b of document.querySelectorAll<HTMLElement>('[data-control]')) {
      const k = prefs.keys[b.dataset.control as Key]
      b.addEventListener(
        'pointerdown',
        (e) => {
          b.setPointerCapture(e.pointerId)
          press(k)
        },
        options,
      )
      b.addEventListener('lostpointercapture', () => this.keys.delete(k), options)
      b.addEventListener('contextmenu', (e) => e.preventDefault(), options)
    }
  }
  poll() {
    const pad = ['Auto', 'Gamepad'].includes(prefs.input)
      ? Array.from(navigator.getGamepads?.() ?? []).find(Boolean)
      : undefined
    const down = (i: number) => !!pad?.buttons[i]?.pressed
    if (down(9) && !this.lastPause) this.pause()
    if (down(3) && !this.lastCash && !this.paused) this.cash()
    this.lastPause = down(9)
    this.lastCash = down(3)
    return pad
  }
  take(pad?: Gamepad | null): Controls {
    const held = (key: Key, i: number) =>
      this.keys.has(prefs.keys[key]) || this.taps.has(prefs.keys[key]) || !!pad?.buttons[i]?.pressed
    const stick = pad?.axes[0] ?? 0
    const turn = Number(held('right', 15)) - Number(held('left', 14)) || (Math.abs(stick) > 0.13 ? stick : 0)
    const controls = {
      turn,
      tuck: held('tuck', 7),
      brake: held('brake', 6),
      jump: held('jump', 0),
      trick: held('trick', 1),
    }
    this.taps.clear()
    return controls
  }
}
