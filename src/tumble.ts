import { clamp } from './course.ts'

// Small damped physics rig on top of the Blender fall pose. Bodies remain
// tethered to the equipment, with limited shoulder, elbow and neck travel.
export class Tumble {
  height = 0
  vy = 0
  roll = 0
  velocity = 0
  timer = 0
  joints = new Float64Array(9)
  rates = new Float64Array(9)
  begin(speed: number, side: number) {
    this.height = 0.43
    this.vy = 2.4 + speed * 0.094
    this.roll = 0
    this.timer = 0
    this.velocity = (side < 0 ? -1 : 1) * (2 + 0.14 * speed)
    this.joints.fill(0)
    for (let i = 0; i < this.joints.length; i++)
      this.rates[i] = (i % 2 ? 1 : -1) * this.velocity * (i < 4 ? 1.7 : 0.55)
  }
  advance(dt: number) {
    this.timer += Math.min(dt, 0.1)
    while (this.timer >= 1 / 120) {
      this.timer -= 1 / 120
      this.vy -= 18 / 120
      this.height += this.vy / 120
      let impulse = 0
      if (this.height < 0.39) {
        impulse = -this.vy
        this.height = 0.39
        this.vy = impulse * 0.41
        this.velocity *= 0.68
      }
      this.roll += this.velocity / 120
      for (let i = 0; i < this.joints.length; i++) {
        const k = i >= 6 ? 39 : i >= 4 ? 88 : 32,
          limit = i >= 6 ? 0.49 : i >= 4 ? 0.22 : 0.64
        const v = this.rates[i] + (i % 2 ? 1 : -1) * impulse * 0.33
        this.rates[i] = v - (k * this.joints[i] + 5.7 * v) / 120
        const next = this.joints[i] + this.rates[i] / 120
        if (Math.abs(next) > limit) this.rates[i] *= -0.3
        this.joints[i] = clamp(next, -limit, limit)
      }
    }
  }
}
