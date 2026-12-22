import { BoxGeometry, Group, Mesh, MeshStandardNodeMaterial, Vector3 } from 'three/webgpu'

// Remove the welded flat pedals from the packed Kit mesh in frame space.
// Meshopt stores the vertices in a recentered, quantised coordinate system.
export function drivetrain(frame: Mesh) {
  const g = frame.geometry,
    position = g.attributes.position
  const point = new Vector3(),
    pedal = new Uint8Array(position.count)
  frame.updateMatrix()
  for (let i = 0; i < position.count; i++) {
    const { x, y, z } = point.fromBufferAttribute(position, i).applyMatrix4(frame.matrix)
    pedal[i] = Number(
      Math.abs(y - 0.32) < 0.019 &&
        Math.abs(x) > 0.091 &&
        Math.abs(x) < 0.227 &&
        Math.abs(z) < 0.205 &&
        x * z <= 0.002,
    )
  }
  if (g.index) {
    const keep: number[] = []
    for (let i = 0; i < g.index.count; i += 3) {
      const a = g.index.getX(i),
        b = g.index.getX(i + 1),
        c = g.index.getX(i + 2)
      if (!(pedal[a] && pedal[b] && pedal[c])) keep.push(a, b, c)
    }
    g.setIndex(keep)
  }
  const crank = new Group()
  frame.parent!.add(crank)
  crank.position.y = 0.32
  const decks: Mesh[] = []
  for (const sign of [-1, 1]) {
    const arm = new Mesh(
      new BoxGeometry(0.032, 0.033, 0.164),
      new MeshStandardNodeMaterial({ color: 0x8c9baa, metalness: 0.6 }),
    )
    arm.position.set(sign * 0.11, 0, -sign * 0.075)
    const deck = new Mesh(
      new BoxGeometry(0.13, 0.019, 0.105),
      new MeshStandardNodeMaterial({ color: 0xff7832 }),
    )
    deck.position.set(sign * 0.164, 0, -sign * 0.15)
    crank.add(arm, deck)
    decks.push(deck)
  }
  return (phase: number) => {
    crank.rotation.x = phase
    for (const deck of decks) deck.rotation.x = -phase
  }
}
