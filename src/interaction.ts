import type { Sound } from './audio'
export function bindClicks(sound: Sound) {
  // Start synchronously during the gesture, before navigation or an RPC await.
  for (const type of ['pointerdown', 'touchend', 'keydown'])
    document.addEventListener(type, () => sound.unlock(), { capture: true, passive: true })
  document.addEventListener(
    'click',
    (e) => {
      if ((e.target as Element)?.closest('button:not(:disabled),a,summary')) sound.click()
    },
    true,
  )
}
export function padMenu(root: HTMLElement, pressed: number, back: () => void) {
  const hit = (i: number) => !!(pressed & (1 << i))
  if (hit(1) || hit(9)) return back()
  const controls = Array.from(
    root.querySelectorAll<HTMLElement>('button,a[href],input,select,summary,[tabindex="0"]'),
  ).filter((e) => !e.matches(':disabled') && e.getClientRects().length && !e.closest('[inert]'))
  const focus = document.activeElement as HTMLElement
  const dir = hit(14) ? -1 : hit(15) ? 1 : 0
  if (dir && focus instanceof HTMLSelectElement) {
    focus.selectedIndex = (focus.selectedIndex + dir + focus.length) % focus.length
    focus.dispatchEvent(new Event('change', { bubbles: true }))
  } else if (dir && focus instanceof HTMLInputElement && focus.type === 'range') {
    if (dir > 0) focus.stepUp()
    else focus.stepDown()
    focus.dispatchEvent(new Event('input', { bubbles: true }))
  } else if (dir || hit(12) || hit(13)) {
    const n = controls.indexOf(focus)
    controls[n < 0 ? 0 : (n + (dir || (hit(12) ? -1 : 1)) + controls.length) % controls.length]?.focus()
  } else if (hit(0)) (controls.includes(focus) ? focus : controls[0])?.click()
}
export function soundControls(sound: Sound) {
  const volume = document.querySelector<HTMLInputElement>('#volume10')
  const toggle = document.querySelector<HTMLButtonElement>('#mute10')
  if (volume) {
    volume.value = String(Math.round(sound.volume * 100))
    volume.oninput = () => (sound.volume = volume.valueAsNumber / 100)
  }
  if (toggle) {
    toggle.textContent = sound.muted ? 'Unmute' : 'Mute'
    toggle.onclick = () => {
      sound.muted = !sound.muted
      soundControls(sound)
    }
  }
}
