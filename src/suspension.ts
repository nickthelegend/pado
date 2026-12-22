import { Group, Object3D, Vector3 } from 'three/webgpu'

// Meshopt recentres and scales each part. Keep those transforms intact
// under pivots in frame coordinates so the coil can shorten along its axis.
export class Suspension {
  private swing = new Group()
  private spring = new Group()
  private up = new Vector3(0, 1, 0)
  private lower = new Vector3(0, 0.54, 0.2)
  private axis = new Vector3()
  private length: number
  private axle: Vector3
  constructor(parts: Record<string, Object3D>) {
    this.swing.position.set(0, 0.33, -0.01)
    parts.Swing.parent!.add(this.swing, this.spring)
    this.axle = parts.Rear.position.clone().sub(this.swing.position)
    this.swing.attach(parts.Swing)
    this.swing.attach(parts.Rear)
    this.spring.position.set(0, 0.787, -0.11)
    this.lower.sub(this.swing.position)
    this.length = this.axis.copy(this.lower).add(this.swing.position).distanceTo(this.spring.position)
    this.compress(0)
    this.spring.attach(parts.Shock)
  }
  compress(travel: number) {
    const { y, z } = this.axle
    const angle = Math.atan2(y, z) - Math.asin((y + travel) / Math.hypot(y, z))
    this.swing.rotation.x = angle
    this.axis
      .copy(this.lower)
      .applyQuaternion(this.swing.quaternion)
      .add(this.swing.position)
      .sub(this.spring.position)
    this.spring.scale.y = this.axis.length() / this.length
    this.spring.quaternion.setFromUnitVectors(this.up, this.axis.normalize())
  }
}
