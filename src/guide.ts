import './guide.css'

const steps = [
  'Pick BUY if you think SOL goes up, SHORT if down.',
  "Ride the chart for 60 s. Steer through BUY or SHORT gates to trade. Don't crash: a crash = liquidated.",
  'Your score = how well you ride + how right you were. Cash out any time.',
]
const key = 'pado.walkthrough14'
export function guide() {
  const dialog = document.createElement('dialog')
  dialog.className = 'walk14'
  dialog.setAttribute('aria-labelledby', 'step14')
  document.body.append(dialog)
  const next = (i: number) => {
    dialog.innerHTML = `<div><span>PADO　/　FIRST RIDE　0${i + 1} — 03</span><button aria-label="Skip walkthrough">Skip</button></div>
      <section>${['<b>BUY ▲</b><b>SHORT ▼</b>', '<b>← SHORT</b><i>Hold</i><b>BUY →</b>', '<i>Ride + Read</i>'][i]}</section>
      <h2 id="step14">${steps[i]}</h2><button class="continue14">${i === 2 ? 'Got it' : 'Next →'}</button>`
    dialog.querySelector('button')!.onclick = () => dialog.close()
    const button = dialog.querySelector<HTMLButtonElement>('.continue14')!
    button.onclick = () => (i === 2 ? dialog.close() : next(i + 1))
    button.focus()
  }
  dialog.onclose = () => {
    localStorage.setItem(key, '1')
    dialog.remove()
  }
  dialog.onkeydown = (e) => e.stopPropagation()
  next(0)
  dialog.showModal()
}
export function introduce() {
  if (!localStorage.getItem(key)) guide()
}
export function outcome(
  symbol: string,
  side: number,
  entry: number,
  exit: number,
  net: number,
  ride: number,
  read: number,
  status: number,
  place = 0,
  total = 0,
) {
  const rank = place + (place === 1 ? 'st' : place === 2 ? 'nd' : place === 3 ? 'rd' : 'th') + ' of ' + total
  const verb =
    status === 3
      ? 'crashed and liquidated'
      : status === 2
        ? 'liquidated'
        : status === 4
          ? 'timed out'
          : 'closed'
  return `You ${side === 1 ? 'BOUGHT' : 'SHORTED'} ${symbol} at $${entry.toFixed(2)}, ${verb} at $${exit.toFixed(2)}: ${net >= 0 ? '+' : ''}${net.toFixed(2)} pUSD · Ride ${ride} · Read ${read}${place ? ' · ' + rank : ''}`
}
