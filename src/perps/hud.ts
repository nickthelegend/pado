import { prefs, label } from './controls'
import type { Descent } from './ride'
import { roots, audio } from './front'
import { chartHTML } from './chart'
import { delay } from './wallet'
const el = (id: string) => document.getElementById(id)!
const touch = () =>
  prefs.input === 'Touch' || (prefs.input === 'Auto' && (innerWidth < 800 || navigator.maxTouchPoints > 0))
export function hud(
  ride: Descent,
  badge: string,
  symbol: string,
  venue: string,
  practice: boolean,
  end: (reason: string) => void,
) {
  const controls = touch(),
    r = ride.run
  roots.innerHTML = `<div class="hud15 ${controls ? 'touch16' : ''}">
  <div class="time15">${badge}<strong id="clock15">60.0 s</strong><span>${symbol} · ${venue} · ${ride.lev}×</span></div>
  <div id="position15"></div>
  <details class="panel15" ${innerWidth >= 800 ? 'open' : ''}><summary>${symbol} / USD　·　Chart</summary>${chartHTML}</details>
  <aside id="gate16"></aside><aside id="stunt16"></aside>
  <div id="toast15" role="status"></div>
  <section class="dial16"><svg viewBox="0 0 160 146"><defs><linearGradient id="spectrum"><stop stop-color="#86ffe2"/><stop offset="80%" stop-color="#c2ff46"/><stop offset="100%" stop-color="#ffbd35"/></linearGradient></defs>
  <path d="M30 130 A71 71 0 1 1 130 130" fill="none" stroke="#ffffff50" stroke-width="5"/>
  <path id="arc16" d="M30 130 A71 71 0 1 1 130 130" fill="none" stroke="url(#spectrum)" stroke-width="6" pathLength="140" stroke-dasharray="0 140"/>
  <path d="M37 123 A61 61 0 1 1 123 123" fill="none" stroke="white" stroke-width="6" stroke-dasharray="1.5 8.1"/>
  </svg><b id="kph16">0</b><small>KM/H</small><span id="meters16"></span></section>
  <div class="actions15"><button id="pause16" aria-label="Pause">Ⅱ</button><button id="volume16" aria-label="Mute sound"></button>
  <button id="withdraw15" ${practice ? 'hidden' : ''}>Withdraw now</button><button id="cash15" class="cta15">Cash out</button></div>
  ${
    controls
      ? `<section class="pad16"><button data-control="left">◀ Short</button><button data-control="right">Buy ▶</button>
  <button data-control="brake">Brake</button><button data-control="tuck">${['Tuck', 'Manual', 'Gas'][ride.index]}</button>
  <button data-control="jump">Jump</button><button data-control="trick">Trick</button></section>`
      : ''
  }
  <p id="notice15" role="status"></p></div>`
  function sound() {
    el('volume16').innerHTML =
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 9H7L12 5V19L7 15H3Z M16 8Q20 12 16 16 ${audio.muted ? 'M2 2L22 22' : 'M19 5Q26 12 19 19'}"/></svg>`
    el('volume16').setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound')
  }
  sound()
  el('volume16').onclick = () => {
    audio.muted = !audio.muted
    sound()
  }
  el('cash15').onclick = ride.input.cash = () => end('Cash out')
  el('withdraw15').onclick = () => end('Withdrawal')
  const pause = () => {
    if (ride.closed) return
    ride.pause(!ride.paused)
    if (!ride.paused) {
      el('pauseMenu16')?.remove()
      roots.querySelector<HTMLElement>('.hud15')!.inert = false
      return
    }
    roots.querySelector<HTMLElement>('.hud15')!.inert = true
    roots.insertAdjacentHTML(
      'beforeend',
      `<section id="pauseMenu16" role="dialog" aria-modal="true" aria-label="Pause"><div>
    <div class="kicker15">${practice ? 'Practice' : 'Ride paused · Market still live'}</div><h1>Paused</h1>
    <p>${practice ? 'Play money only.' : 'Prices and exposure can change while paused. Exiting closes and withdraws.'}</p>
    <p>${label(prefs.keys.left)} / ${label(prefs.keys.right)} steer　 ·　 ${label(prefs.keys.jump)} jump　 ·　 ${label(prefs.keys.trick)} trick<br>Release Trick and straighten up before landing.</p>
    <button class="cta15" id="resume16">Resume</button><button id="restart16">Restart</button><button id="quit16">Quit to menu</button></div></section>`,
    )
    el('resume16').onclick = pause
    el('resume16').focus()
    const exit = (why: string) => {
      if (!practice) {
        const panel = el('pauseMenu16').firstElementChild!
        panel.innerHTML = `<h2>Close this ride?</h2><p>Any open position will be closed and the ride wallet swept back. ${why === 'Restart' ? 'A fresh ride needs funding.' : ''}</p><button id="confirm16" class="cta15">Close &amp; ${why}</button><button id="resume16">Cancel</button>`
        el('confirm16').onclick = () => end(why)
        el('resume16').onclick = pause
        el('resume16').focus()
      } else end(why)
    }
    el('quit16').onclick = () => exit('Quit')
    el('restart16').onclick = () => exit('Restart')
  }
  el('pause16').onclick = ride.input.pause = pause
  ride.onTrick = (name, points) => {
    el('stunt16').textContent = name + (points ? '　+' + points + ' STYLE' : '　/　Rough landing')
    el('stunt16').animate(
      [
        { opacity: 0, transform: 'translate(-50%,24px)' },
        { opacity: 1, offset: 0.12 },
        { opacity: 1, offset: 0.78 },
        { opacity: 0 },
      ],
      { duration: 1450 },
    )
  }
  let last = ''
  ride.onTick = () => {
    const s = ride.pose
    const clock = el('clock15')
    clock.textContent = (60 - r.time).toFixed(1) + ' s'
    Object.assign(clock.dataset, { tick: s[7], x: s[1], vx: s[3], state: ride.action.state })
    const speed = Math.round(r.speed * 3.6)
    el('kph16').textContent = String(speed)
    el('arc16').setAttribute('stroke-dasharray', Math.min(speed, 140) + ' 140')
    el('meters16').textContent = Math.floor(r.d) + ' m'
    const t = s[7] % 100,
      lane = t >= 40 ? s[12] : Math.abs(s[1]) < 1100 ? 0 : Math.sign(s[1])
    const prompt =
      s[13] === 12 || t > 60
        ? ''
        : (t >= 40 ? 'Locked' : 'Gate ' + String(s[13] + 1).padStart(2, '0')) +
          '　/　' +
          (lane === 1 ? 'BUY ▶' : lane === -1 ? '◀ SHORT' : 'HOLD')
    if (last !== prompt) {
      last = prompt
      el('gate16').textContent = prompt
      el('gate16').dataset.side = String(lane)
    }
  }
  const toast = el('toast15')
  const obs = new MutationObserver(() => {
    if (!toast.isConnected) {
      obs.disconnect()
      return
    }
    toast.getAnimations().forEach((a) => a.cancel())
    toast.animate(
      [
        { opacity: 0, transform: 'translateX(-24px)' },
        { opacity: 1, transform: 'none', offset: 0.07 },
        { opacity: 1, offset: 0.91 },
        { opacity: 0, transform: 'translateX(-18px)' },
      ],
      { duration: 4300, fill: 'forwards' },
    )
  })
  obs.observe(toast, { childList: true })
  return () => obs.disconnect()
}

export async function countdown(ride: Descent, badge: string) {
  const key = prefs.keys
  roots.innerHTML = `<section class="count16">${badge}<div class="kicker15">Steer through a gate</div><b id="digit16"></b>
  <div><span class="sell15">◀ SHORT</span>　 HOLD　 <span class="buy15">BUY ▶</span></div><p>${touch() ? 'Tap Trick to pop. Release before landing.' : prefs.input === 'Gamepad' ? 'A Jump　 B Trick　 RT Tuck　 LT Brake' : label(key.jump) + ' Jump　 ' + label(key.trick) + ' Trick　 ' + label(key.tuck) + ' ' + ['Tuck', 'Manual', 'Throttle'][ride.index] + '　 ' + label(key.brake) + ' Brake'}</p></section>`
  for (const value of ['3', '2', '1', 'GO']) {
    el('digit16').textContent = value
    el('digit16').animate(
      [
        { transform: 'scale(1.5)', opacity: 0 },
        { transform: 'none', opacity: 1 },
      ],
      { duration: 240 },
    )
    audio.click()
    await delay(value === 'GO' ? 370 : 820)
  }
}
