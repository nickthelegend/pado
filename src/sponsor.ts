type Sponsor = { name: string; colour: string; texture: string }
const house: Sponsor = { name: 'PADO', colour: '#c2ff46', texture: '/drops/house.svg' }
export async function sponsor(day?: number) {
  if (day === undefined) return
  const date = new Date(day * 86400000).toISOString().slice(0, 10)
  const data: Sponsor = await fetch('/drops/' + date + '/sponsor.json')
    .then((r) => r.json())
    .catch(() => house)
  const s =
    typeof data?.name === 'string' && !/your brand here/i.test(data.name) &&
    /^#[\da-f]{6}$/i.test(data.colour) &&
    /^\/drops\/[a-z0-9/-]+\.(svg|webp|png)$/.test(data.texture)
      ? data
      : house
  const image = new Image()
  image.src = s.texture
  await image.decode().catch(() => {})
  return (g: CanvasRenderingContext2D, w: number, h: number) => {
    g.fillStyle = '#121921'
    g.fillRect(0, 0, w, h)
    if (image.naturalWidth) g.drawImage(image, 0, 0, w, h)
    g.font = '900 ' + Math.floor(h * 0.68) + 'px "Barlow Semi Condensed"'
    g.fillStyle = s.colour
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(s.name.toUpperCase(), w * 0.5, h * 0.55, w * 0.68)
  }
}
export type SponsorDraw = Awaited<ReturnType<typeof sponsor>>
