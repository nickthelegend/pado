import { MarketMotion } from './market-motion'
import { PositionTrail } from './position-trail'
import type { Landscape } from './landscape'
import type { Session } from './replay'
import type { Run } from './logic'
import type { Vector3 } from 'three/webgpu'

// Preserve the original signed entry trail for classic wallet receipts.
// Current rides get their chart, flags and price axis from SlopeChart.
export class MarketView {
  signal = new MarketMotion()
  ribbon: PositionTrail
  private clock = 0
  constructor(map: Landscape) {
    this.ribbon = new PositionTrail(map.scene)
  }
  observe(s: Session) {
    this.signal.observe(s)
  }
  draw(r: Run, root: Vector3, price: number, warm: boolean) {
    this.signal.advance(Math.max(0, r.time - this.clock))
    this.clock = r.time
    if (r.wallet.onChain && !r.wallet.v14) this.ribbon.draw(r, root, price, warm)
  }
}
