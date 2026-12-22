import * as T from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { sku, serialLabel, type Look } from './catalog'
import type { Mode } from './logic'
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
export async function dress(mode: Mode, look: Look = {}) {
  const suit = look.Outfit && sku(look.Outfit),
    helmet = look.Helmet && sku(look.Helmet),
    skin = look.Skin && sku(look.Skin)
  const read = (suffix = '') => loader.loadAsync('/models/' + mode + suffix + '.glb')
  const [kit, body, gear] = await Promise.all([
    read(),
    suit || look.Victory ? read('-s' + (suit ? suit.variant : 0)) : null,
    helmet || skin ? read('-gear') : null,
    ...[700, 800, 900].map(weight => document.fonts.load(weight + ' 32px "Barlow Semi Condensed"')),
  ])
  if (body) {
    if (suit) {
      kit.scene.getObjectByName('RidingRig')!.removeFromParent()
      kit.scene.add(body.scene.getObjectByName('RidingRig')!)
    }
    kit.animations = body.animations
  }
  if (gear) {
    if (helmet) {
      for (const part of ['Brow', 'Rim', 'Lens']) {
        const mesh = gear.scene.getObjectByName(part + helmet.variant)!
        if (mode === 'Moto') mesh.position.y += 0.127
        kit.scene.getObjectByName('Head')!.attach(mesh)
      }
    }
    if (skin) {
      kit.scene.add(gear.scene.getObjectByName('Livery' + skin.variant)!)
      const c = new T.Color(skin.color)
      kit.scene.traverse((o) => {
        if (!(o instanceof T.Mesh) || !['Kit', 'Fork', 'Swing', 'Cockpit'].includes(o.name)) return
        const dye = o.geometry.getAttribute('color')
        for (let i = 0; i < dye.count; i++) {
          const r = dye.getX(i),
            g = dye.getY(i),
            b = dye.getZ(i)
          if (r > g * 1.5 || g > r * 2 || (mode === 'Avalanche' && b > r * 1.2)) {
            const v = Math.max(0.42, r, g)
            dye.setXYZ(i, c.r * v, c.g * v, c.b * v)
          }
        }
      })
    }
  }
  return kit
}
export function printSerial(root: T.Group, mode: Mode, serial: number) {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 194
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#ffbd4a'
  ctx.fillRect(0, 0, 512, 194)
  ctx.fillStyle = '#171414'
  ctx.fillRect(9, 9, 494, 176)
  ctx.fillStyle = '#ffd575'
  ctx.textAlign = 'center'
  ctx.font = '900 52px "Barlow Semi Condensed"'
  ctx.fillText('P A D O    /    0 1', 256, 65)
  ctx.fillStyle = '#fff'
  ctx.font = '900 96px "Barlow Semi Condensed"'
  ctx.fillText(serialLabel(serial), 256, 161, 465)
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  const tag = new T.Mesh(
    new T.PlaneGeometry(0.246, 0.095),
    new T.MeshBasicNodeMaterial({ map: texture, side: T.DoubleSide }),
  )
  const snow = mode === 'Avalanche'
  tag.position.set(
    ...((snow ? [-0.218, 0.985, 0.211] : mode === 'Moto' ? [0, 1.186, 0.37] : [0, 1.26, 0.225]) as [
      number,
      number,
      number,
    ]),
  )
  tag.rotation.set(snow ? -0.12 : -0.76, snow ? -0.66 : 0, 0, 'YXZ')
  root.getObjectByName('Spine')!.attach(tag)
  return texture
}
export function flourish(root: T.Object3D, mode: Mode, flip: boolean, t: number) {
  const phase = Math.min(1, Math.max(0, t))
  const lift = 4 * phase * (1 - phase),
    pulse = Math.sin(Math.PI * phase)
  if (flip) {
    const angle = 2 * Math.PI * phase
    root.position.y += lift * 1.15 + (1 - Math.cos(angle)) * 0.79
    root.position.z -= Math.sin(angle) * 0.79
    root.rotation.x += angle
    root.rotation.z += 0.19 * pulse
  } else if (mode === 'Avalanche') {
    root.position.y += lift * 0.93
    root.rotation.z += 0.91 * pulse
    root.rotation.y += pulse * 1.82
  } else {
    const a = 0.94 * pulse
    root.rotation.x += a
    root.position.y += Math.sin(a) * (mode === 'Moto' ? 0.73 : 0.626) + 0.35 * (1 - Math.cos(a))
    root.position.z += (1 - Math.cos(a)) * 0.68 - 0.35 * Math.sin(a)
  }
}
