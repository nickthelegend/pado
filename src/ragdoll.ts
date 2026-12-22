import { Body, Box, ConeTwistConstraint, Plane, Sphere, Vec3, World } from 'cannon-es'
import { Group, Object3D, Quaternion, Vector3 } from 'three/webgpu'

// Impact is simulated in the tangent frame of the hill. All coordinates are
// metres. No collision body feeds back into the order clock or the input tape.
export class Ragdoll {
  private world = new World({ gravity: new Vec3(0, -16, 0) })
  private torso: Body
  private rig: Object3D
  private gear: Group
  private centre: Vector3
  private local = new Vector3()
  private rotation = new Quaternion()
  private links: { bone: Object3D; rest: Quaternion; relative: Quaternion; body: Body; parent: Body }[] = []
  private time = 0
  private side: number
  private snow: boolean
  private speed: number
  constructor(root: Group, equipment: Group, speed: number, side: number, snow: boolean) {
    this.snow = snow
    this.speed = Math.min(26, Math.max(8, speed))
    this.side = side < 0 ? -1 : 1
    this.rig = root.getObjectByName('RidingRig')!
    this.gear = equipment
    const w = this.world
    w.defaultContactMaterial.friction = 0.53
    w.defaultContactMaterial.restitution = 0.22
    const plane = new Body({ mass: 0, shape: new Plane() })
    plane.quaternion.setFromEuler(-Math.PI / 2, 0, 0)
    w.addBody(plane)
    this.rig.updateWorldMatrix(true, true)
    const bone = (name: string) => this.rig.getObjectByName(name)!
    const at = (b: Object3D) => this.rig.worldToLocal(b.getWorldPosition(new Vector3()))
    const hip = at(bone('Hips')),
      head = at(bone('Head'))
    const origin = (this.centre = hip.clone().lerp(head, 0.42))
    const body = (point: Vector3, shape: Sphere | Box, mass: number) => {
      const part = new Body({
        mass,
        shape,
        position: new Vec3(...point.toArray()),
        linearDamping: 0.48,
        angularDamping: 0.43,
        collisionFilterGroup: 2,
        collisionFilterMask: 1,
      })
      part.velocity.set(-this.side * 1.5, 2.1 + speed * 0.046, -this.speed * 0.14)
      part.angularVelocity.set(-4.5 - speed * 0.067, 1.8, -this.side * 3.6)
      w.addBody(part)
      return part
    }
    this.torso = body(origin, new Box(new Vec3(0.22, 0.32, 0.19)), 30)
    const connect = (name: string, end: Vector3, parent: Body, angle: number, radius: number) => {
      const b = bone(name),
        from = at(b),
        axis = end.clone().sub(from).normalize()
      const point = from.clone().lerp(end, 0.55)
      const part = body(point, new Sphere(radius), radius > 0.13 ? 5 : 2.6)
      const offset = (p: Body) => new Vec3(...from.toArray()).vsub(p.position)
      w.addConstraint(
        new ConeTwistConstraint(parent, part, {
          pivotA: offset(parent),
          pivotB: offset(part),
          axisA: new Vec3(...axis.toArray()),
          axisB: new Vec3(...axis.toArray()),
          angle,
          twistAngle: 0.43,
          collideConnected: false,
        }),
      )
      const relative = this.rig
        .getWorldQuaternion(new Quaternion())
        .invert()
        .multiply(b.parent!.getWorldQuaternion(new Quaternion()))
      this.links.push({ bone: b, rest: b.quaternion.clone(), body: part, parent, relative })
      return part
    }
    connect('Head', head.clone().add(new Vector3(0, 0.16, 0)), this.torso, 0.31, 0.165)
    for (const sign of [-1, 1]) {
      const k = sign < 0 ? 'L' : 'R',
        elbow = at(bone('Hand' + k)),
        knee = at(bone('Knee' + k))
      const arm = connect('Arm' + k, elbow, this.torso, 1.45, 0.102)
      connect('Hand' + k, elbow.clone().add(new Vector3(0.2 * sign, -0.22, -0.12)), arm, 1.17, 0.1)
      const ankle = snow ? new Vector3(0.142 * sign, 0.128, -0.346 * sign) : at(bone('Boot' + k))
      const thigh = snow ? this.torso : connect('Thigh' + k, knee, this.torso, 0.88, 0.137)
      connect('Knee' + k, ankle, thigh, snow ? 0.4 : 1.18, 0.125)
    }
  }
  draw(time: number) {
    while (this.time + 1 / 120 <= time) {
      this.world.step(1 / 120)
      this.time += 1 / 120
    }
    const { position: p, quaternion: q } = this.torso
    this.rig.quaternion.set(q.x, q.y, q.z, q.w)
    this.rig.position
      .set(p.x, p.y, p.z)
      .sub(this.local.copy(this.centre).applyQuaternion(this.rig.quaternion))
    for (const { bone, body, parent, rest, relative } of this.links) {
      const a = parent.quaternion.inverse().mult(body.quaternion)
      this.rotation.set(a.x, a.y, a.z, a.w)
      bone.quaternion.copy(relative).invert().multiply(this.rotation).multiply(relative).multiply(rest)
    }
    const slide = 1 - Math.exp(-time * 1.46)
    this.gear.position.set(
      this.side * slide * 1.3,
      (this.snow ? 0.04 : 0.32) * slide,
      -this.speed * 0.31 * slide,
    )
    this.gear.rotation.set(0, this.side * slide * 2.4, this.side * slide * (this.snow ? 0.16 : 1.55), 'YXZ')
  }
  reset() {
    for (const { bone, rest } of this.links) bone.quaternion.copy(rest)
    for (const group of [this.gear, this.rig]) {
      group.position.set(0, 0, 0)
      group.quaternion.identity()
    }
  }
}
