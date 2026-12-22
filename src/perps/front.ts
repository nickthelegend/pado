import { garage, saveGarage, rank, skins } from '../progress'
import { tiers } from '../atmosphere'
import { bindClicks, padMenu } from '../interaction'
import { Sound } from '../audio'
import { World } from '../world'
import { prefs, savePrefs, defaults, type Key, label } from './controls'
import { Descent } from './ride'
import { recorded } from './practice'

const el = (id: string) => document.getElementById(id)!
export const audio = new Sound()
audio.music = prefs.music
bindClicks(audio)
export const canvas = el('world') as HTMLCanvasElement
export const roots = document.createElement('main')
roots.id = 'p15'
document.body.replaceChildren(canvas, roots)
export const world = new World(canvas)
export function progress(title: string, stage: number) {
  if (!el('progress16'))
    roots.innerHTML =
      '<section class="loader16"><img src="/wave.svg" alt="Pado"><strong></strong><progress id="progress16" max="100"></progress></section>'
  ;(el('progress16') as HTMLProgressElement).value = stage
  roots.querySelector('strong')!.textContent = title + ' · ' + stage + '%'
}
let active = false,
  loaded = false,
  previous = 0,
  mask = 0
// The trade report and settlement screens have no world render loop.
let bed: 'menu' | 'report' | undefined = 'menu'
export function reportMusic() {
  audio.pause(false)
  bed = 'report'
}
window.setInterval(() => {
  if (bed) audio.menu(bed === 'report')
}, 50)
export function startRideAudio() {
  bed = undefined
}
export function stopMenu() {
  bed = 'menu'
  active = false
  world.showroom = false
}
export async function mountain() {
  canvas.hidden = false
  if (
    !loaded ||
    world.run.course.mode !== 'Avalanche' ||
    world.skin !== garage.skin ||
    world.run.wallet.onChain
  ) {
    stopMenu()
    progress('Preparing North Face', 25)
    const scene = new Descent(0, 5, recorded(), 'SOL', 10, world, audio)
    const r = scene.run
    r.wallet.onChain = r.wallet.v14 = false
    r.gates.sequence.length = 0
    r.d = 27
    r.y = r.course.height(r.d)
    r.speed = 0.001
    progress('Building terrain', 52)
    await scene.load()
    progress('Fitting rider', 94)
    loaded = true
  }
  bed = 'menu'
  if (active) return
  active = world.showroom = true
  world.first = false
  world.director.shot = 'orbit'
  const tick = (t: number) => {
    if (!active) return
    const dt = Math.min(0.06, (t - previous) / 1000)
    previous = t
    const r = world.run
    r.time += dt
    r.lean = Math.sin(r.time * 1.16) * 0.16
    const d = world.director
    d.radius = innerWidth > innerHeight ? 1.94 : 2.48
    d.azimuth = 2.29 + 0.22 * Math.sin(r.time * 0.24)
    d.progress = 0.5
    d.elevation = -1.21 + 0.055 * Math.cos(r.time * 0.5)
    world.draw(dt, 1, false, r)
    requestAnimationFrame(tick)
  }
  tick(performance.now())
}
export function screen(html: string) {
  roots.innerHTML = html
  scrollTo(0, 0)
}
export function title(enter: () => void, network: string, guest?: () => void) {
  const demo = import.meta.env.VITE_PADO_DEMO === '1'
  screen(`<section class="hero16"><div class="heroHead16">${network}${demo ? '<a class="watch-film" href="/demo/">Watch demo ↗</a>' : ''}</div>
  <div class="heroBody16"><div class="kicker15">${demo ? 'Ride the market　 /　 Solana Blitz' : 'Action sports　 /　 Live markets'}</div><h1><img src="/pado.svg" alt="PADO"></h1>
  <div class="entry-actions"><button class="cta15" id="enter16">${demo ? 'Connect wallet' : 'Press start'} <span>↗</span></button>${guest ? '<button id="guest-ride">Play as guest</button>' : ''}</div>
  ${guest ? '<p class="entry-info">Claim test pUSD and publish rides on Solana devnet, or practice as a guest.</p>' : ''}</div>
  <footer>01　 /　 NORTH FACE <span>AVALANCHE　 ·　 3,680 M</span></footer></section>`)
  el('enter16').onclick = enter
  if (guest) el('guest-ride').onclick = guest
}
export function mainMenu(nav: string, ride: (paper: boolean) => void, records: () => void, back: () => void) {
  screen(
    nav +
      `<section class="menu16"><div class="kicker15" id="profile16"></div>
  <button id="ride16">Ride</button><button id="practice16">Practice</button>
  <a href="/heats">Race</a><a href="/heats?daily=1">Daily</a>
  <button id="garage16">Garage</button><button id="records16">Records</button>
  <button id="settings16">Settings</button></section>`,
  )
  el('profile16').textContent = garage.name + '　/　Rank ' + rank()
  if (import.meta.env.VITE_PADO_DEMO === '1') {
    el('practice16').textContent = 'Ride'
    el('ride16').hidden = true
    el('ride16').style.display = 'none'
    const links = roots.querySelectorAll<HTMLAnchorElement>('.menu16 a')
    links[0].href = '/demo/'
    links[0].textContent = 'Watch demo'
    links[1].href = 'https://github.com/nickthelegend/pado'
    links[1].textContent = 'Source'
  }
  el('ride16').onclick = () => ride(false)
  el('practice16').onclick = () => ride(true)
  el('garage16').onclick = () => customize(nav, back)
  el('records16').onclick = records
  el('settings16').onclick = () => settings(nav, back)
}
const sheet = (nav: string, heading: string, body: string, back: () => void) => {
  screen(
    nav +
      `<section class="stage15 sheet16"><button id="back15">← Menu</button><h1>${heading}<em>.</em></h1>${body}</section>`,
  )
  el('back15').onclick = back
}
function customize(nav: string, back: () => void) {
  sheet(
    nav,
    'Garage',
    `<label>Rider name<input maxlength="18" id="name16"></label>
    <label>Race number<input type="number" min="1" max="999" id="number16"></label>
    <label>Outfit<select id="skin16">${skins.map((s, i) => `<option value="${i}" ${i >= rank() ? 'disabled' : ''}>${s}${i >= rank() ? ' · Locked' : ''}</option>`).join('')}</select></label>
    <p>${garage.earned} pts　 /　 ${garage.trophies.length} trophies</p><button class="cta15" id="save16">Save rider</button>`,
    back,
  )
  const name = el('name16') as HTMLInputElement,
    num = el('number16') as HTMLInputElement,
    skin = el('skin16') as HTMLSelectElement
  name.value = garage.name
  num.value = String(garage.number ?? 27)
  skin.value = String(garage.skin)
  el('save16').onclick = async () => {
    garage.name = name.value.replace(/[^a-z0-9 _-]/gi, '').trim() || 'Rider'
    garage.number = Math.min(999, Math.max(1, Math.round(+num.value || 27)))
    garage.skin = +skin.value
    saveGarage()
    await mountain()
    back()
  }
}
function settings(nav: string, back: () => void) {
  const select = (title: string, id: 'quality' | 'camera' | 'input', options: readonly string[]) =>
    `<label>${title}<select id="${id}16">${options.map((v) => `<option ${v === prefs[id] ? 'selected' : ''}>${v}</option>`).join('')}</select></label>`
  const range = (title: string, id: string, value: number) =>
    `<label>${title}<input id="${id}" type="range" min="0" max="100" value="${Math.round(value * 100)}"></label>`
  sheet(
    nav,
    'Settings',
    `${select('Graphics', 'quality', tiers)}${select('Bike camera', 'camera', ['Chase', 'Helmet'])}
    ${range('Music', 'music16', prefs.music)}${range('Sound effects', 'sound16', audio.volume)}
    ${select('Controls', 'input', ['Auto', 'Keyboard', 'Gamepad', 'Touch'])}
    <p>Left stick steers. RT accelerates, LT brakes. A jumps, B tricks, Y cashes out and Start pauses. On Trail, hold Tuck for a manual.</p>
    <div class="keys16">${Object.entries(prefs.keys)
      .map(([k, v]) => `<button data-key="${k}">${k}<kbd>${label(v)}</kbd></button>`)
      .join('')}</div>
    <button id="reset16">Reset bindings</button><p id="notice15" role="status">Choose an action and press its new key.</p>`,
    back,
  )
  for (const id of ['quality', 'camera', 'input'] as const) {
    const field = el(id + '16') as HTMLSelectElement
    field.onchange = () => {
      Object.assign(prefs, { [id]: field.value })
      savePrefs()
      if (id === 'quality') world.chooseQuality(prefs.quality)
    }
  }
  el('sound16').oninput = (e) => {
    audio.muted = false
    audio.volume = (e.target as HTMLInputElement).valueAsNumber / 100
    audio.click()
  }
  el('music16').oninput = (e) => {
    audio.muted = false
    audio.music = prefs.music = (e.target as HTMLInputElement).valueAsNumber / 100
    savePrefs()
  }
  roots.querySelectorAll<HTMLButtonElement>('[data-key]').forEach(
    (b) =>
      (b.onclick = () => {
        const k = b.dataset.key as Key
        el('notice15').textContent = 'Press the new key for ' + k + '…'
        b.focus()
        b.onkeydown = (e) => {
          e.stopPropagation()
          e.preventDefault()
          if (e.code === 'Escape' && k !== 'pause') {
            el('notice15').textContent = 'Cancelled'
            b.onkeydown = null
            return
          }
          if (!e.code || e.metaKey || e.altKey || e.ctrlKey || e.code === 'Tab') return
          const old = (Object.keys(prefs.keys) as Key[]).find((key) => prefs.keys[key] === e.code)
          if (old) prefs.keys[old] = prefs.keys[k]
          prefs.keys[k] = e.code
          savePrefs()
          settings(nav, back)
        }
        b.onblur = () => {
          b.onkeydown = null
        }
      }),
  )
  el('reset16').onclick = () => {
    prefs.keys = { ...defaults }
    savePrefs()
    settings(nav, back)
  }
}
function menuInput() {
  const pad = Array.from(navigator.getGamepads?.() ?? []).find(Boolean)
  const next = pad?.buttons.reduce((m, b, i) => (b.pressed ? m | (1 << i) : m), 0) ?? 0
  if (document.querySelector('#rider-wallet[open]')) return void requestAnimationFrame(menuInput)
  if (next & ~mask && !el('clock15')) padMenu(roots, next & ~mask, () => el('back15')?.click())
  if (next & ~mask && el('pauseMenu16'))
    padMenu(el('pauseMenu16'), next & ~mask & ~512, () => el('resume16')?.click())
  mask = next
  requestAnimationFrame(menuInput)
}
requestAnimationFrame(menuInput)
window.addEventListener('keydown', (e) => {
  if (document.querySelector('#rider-wallet[open]')) return
  if (e.repeat || e.defaultPrevented || el('clock15') || (e.target as Element)?.matches?.('input,select'))
    return
  if (e.code === 'Escape') el('back15')?.click()
  if (e.code === 'Enter' && e.target === document.body) (el('enter16') ?? el('ride16'))?.click()
  if (['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(e.code)) {
    e.preventDefault()
    padMenu(roots, 1 << (e.code === 'ArrowUp' || e.code === 'ArrowLeft' ? 12 : 13), () => {})
  }
})
