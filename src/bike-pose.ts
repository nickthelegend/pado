import { Object3D, Quaternion, Vector3 } from 'three/webgpu'

// The bike rig exports sibling bones in frame coordinates. Move the shoulder
// with the spine, then intersect the two limb-length spheres. The pole fixes
// which way the joint folds. Hands stay on the grips even under a deep pump.
class Limb {
  readonly origin: Vector3
  readonly end: Vector3
  private first: Vector3
  private second: Vector3
  private lengthA: number
  private lengthB: number
  private axis = new Vector3()
  private bend = new Vector3()
  private direction = new Vector3()
  private upper: Object3D
  private lower: Object3D
  constructor(upper: Object3D, lower: Object3D, tip: Vector3) {
    this.upper = upper
    this.lower = lower
    this.origin = upper.position.clone()
    this.end = tip.clone()
    this.first = lower.position.clone().sub(this.origin)
    this.second = tip.clone().sub(lower.position)
    this.lengthA = this.first.length()
    this.lengthB = this.second.length()
    this.first.normalize()
    this.second.normalize()
  }
  reachable(start: Vector3, tip: Vector3) {
    tip
      .sub(start)
      .clampLength(0, this.lengthA + this.lengthB - 0.001)
      .add(start)
  }
  fit(start: Vector3, tip: Vector3, pole: Vector3) {
    const axis = this.axis.subVectors(tip, start)
    const d = Math.max(0.001, axis.length())
    axis.divideScalar(d)
    const a = this.lengthA,
      b = this.lengthB
    const along = Math.min(a, (d * d + a * a - b * b) / (2 * d))
    const span = Math.sqrt(Math.max(0, a * a - along * along))
    this.bend.copy(pole).addScaledVector(axis, -axis.dot(pole)).normalize()
    this.upper.position.copy(start)
    const joint = this.lower.position
      .copy(start)
      .addScaledVector(axis, along)
      .addScaledVector(this.bend, span)
    this.upper.quaternion.setFromUnitVectors(this.first, this.direction.subVectors(joint, start).normalize())
    this.lower.quaternion.setFromUnitVectors(this.second, this.direction.subVectors(tip, joint).normalize())
  }
}

export class BikePose {
  private hips: Object3D
  private spine: Object3D
  private head: Object3D
  private pivot: Vector3
  private limbs: { sign: number; arm: Limb; leg: Limb; boot: Object3D }[]
  private point = new Vector3()
  private pole = new Vector3()
  private target = new Vector3()
  private active = false
  private originals: { bone: Object3D; position: Vector3; rotation: Quaternion }[] = []
  private moto: boolean
  constructor(root: Object3D, moto: boolean) {
    this.moto = moto
    const bone = (name: string) => root.getObjectByName(name)!
    this.hips = bone('Hips')
    this.spine = bone('Spine')
    this.head = bone('Head')
    this.pivot = this.hips.position.clone()
    this.limbs = [-1, 1].map((sign) => {
      const suffix = sign < 0 ? 'L' : 'R'
      const boot = bone('Boot' + suffix)
      return {
        sign,
        boot,
        arm: new Limb(bone('Arm' + suffix), bone('Hand' + suffix), new Vector3(0.361 * sign, 1.113, -0.423)),
        leg: new Limb(bone('Thigh' + suffix), bone('Knee' + suffix), boot.position),
      }
    })
    bone('Feet').traverse((bone) => {
      if (bone.type === 'Bone')
        this.originals.push({ bone, position: bone.position.clone(), rotation: bone.quaternion.clone() })
    })
  }
  // AnimationMixer skips writing unchanged channels. Keep a clean copy of
  // its output for each joint so overrides never leak into tumbles or emotes.
  restore() {
    if (!this.active) return
    this.active = false
    for (const { bone, position, rotation } of this.originals) {
      bone.position.copy(position)
      bone.quaternion.copy(rotation)
    }
  }
  ride(
    lean: number,
    load: number,
    tuck: number,
    speed: number,
    phase: number,
    action?: { crank: number; release: number; extend: number; manual: number; brake: number },
  ) {
    this.active = true
    for (const { bone, position, rotation } of this.originals) {
      position.copy(bone.position)
      rotation.copy(bone.quaternion)
    }
    const moto = this.moto
    const pump = load * (1 - tuck)
    this.hips.position.copy(this.pivot)
    this.hips.position.y += (moto ? 0.024 : 0.046) - 0.099 * pump - 0.073 * tuck + 0.011 * Math.sin(phase)
    const extend = action?.extend ?? 0
    if (action) {
      this.hips.position.y += extend * 0.12 - (this.moto ? 0 : 0.145) - 0.12 * action.manual
      this.hips.position.z += extend * 0.54 + action.manual * 0.22 - action.brake * 0.082
    }
    const corner = moto ? (Math.max(0, Math.abs(lean) - 0.45) / 0.55) * (1 - tuck) : 0
    this.hips.position.x -= lean * (moto ? 0.036 : 0.08)
    this.hips.position.y -= 0.081 * corner
    this.hips.position.z -= 0.117 * corner
    this.hips.position.z += 0.052 * pump + 0.056 * tuck - 0.031 * speed
    this.spine.rotation.set(
      -0.65 * extend - 0.07 * speed - 0.17 * pump - 0.21 * tuck,
      -0.15 * lean,
      0.17 * lean,
      'YXZ',
    )
    this.head.rotation.set(0.095 * speed + 0.19 * pump + 0.14 * tuck, -0.28 * lean, 0.12 * lean, 'YXZ')
    for (const { arm, leg, boot, sign } of this.limbs) {
      const dab = moto ? Math.min(1, Math.max(0, (sign * lean - 0.45) / 0.42)) * (1 - tuck) : 0
      const start = this.point
        .subVectors(arm.origin, this.pivot)
        .applyQuaternion(this.spine.quaternion)
        .add(this.hips.position)
      const tip = this.target.copy(arm.end)
      if (action) {
        if (action.release) tip.lerp(this.pole.set(sign * 0.78, 1.63, 0.09), action.release)
        arm.reachable(start, tip)
      }
      arm.fit(start, tip, this.pole.set(sign * (0.89 + 0.22 * pump), 0.11 + 0.21 * speed, 0.64))
      boot.position.copy(leg.end)
      if (action && !moto) {
        boot.position.y += sign * 0.15 * Math.sin(action.crank)
        boot.position.z = -sign * 0.15 * Math.cos(action.crank)
      }
      if (extend) boot.position.lerp(this.pole.set(sign * 0.31, 1.43, 1.5), extend)
      boot.position.x += sign * 0.212 * dab
      boot.position.y -= 0.137 * dab
      boot.position.z -= 0.264 * dab
      boot.rotation.set(0.28 * dab, -sign * 0.31 * dab, sign * 0.18 * dab)
      start.subVectors(leg.origin, this.pivot).add(this.hips.position)
      if (dab || extend) leg.reachable(start, boot.position)
      leg.fit(start, boot.position, this.pole.set(sign * (0.31 + 0.26 * pump + 0.43 * dab), 0, -1))
    }
  }
}
