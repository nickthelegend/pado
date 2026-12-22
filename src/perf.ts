export class FrameGraph {
  canvas = document.createElement('canvas')
  ctx = this.canvas.getContext('2d')!
  samples = new Float32Array(180)
  cursor = 0
  constructor() {
    this.canvas.width = 180
    this.canvas.height = 58
    this.canvas.style.cssText = 'position:fixed;right:20px;bottom:60px;z-index:3;pointer-events:none'
    document.body.append(this.canvas)
  }
  tick(ms: number) {
    const ctx = this.ctx,
      values = this.samples
    values[this.cursor++ % values.length] = ms
    ctx.fillStyle = '#090e15ef'
    ctx.fillRect(0, 0, 180, 58)
    for (let i = 0; i < values.length; i++) {
      const dt = values[(i + this.cursor) % values.length]
      ctx.fillStyle = dt > 50 ? '#ff747d' : dt > 20 ? '#ffcb6b' : '#c2ff46'
      ctx.fillRect(i, 58, 1, -Math.min(42, dt))
    }
    ctx.fillStyle = 'white'
    ctx.font = '11px monospace'
    ctx.fillText(ms.toFixed(1) + ' ms   /   20 ms', 6, 12)
    ctx.fillRect(0, 38, 180, 1)
  }
}
