import type { Quote, Frame, Track, Ghost } from './replay'
import type { Mode } from './logic'
export type EventInfo = { coin: string; id: string; ends: number; start: number }
export type Drop = { signature?: string; track: Track; ghost: Ghost; offset: number; mode: Mode }
export const apiBase =
  import.meta.env.VITE_API_URL ||
  (location.protocol === 'https:' ? location.origin + '/api' : 'http://' + location.hostname + ':5181')
export async function api<T>(path: string, data?: unknown): Promise<T> {
  const res = await fetch(apiBase + path, {
    cache: 'no-store',
    signal: AbortSignal.timeout(18000),
    ...(data ? { method: 'POST', body: JSON.stringify(data) } : {}),
  })
  const json = await res.json()
  if (!res.ok) throw Error(json.error)
  return json
}
export class Network {
  quotes: Record<string, Quote> = {}
  socket?: WebSocket
  events: EventInfo[] = []
  connected = false
  changed = () => {}
  rider: (r: { id: string; name: string; track: string; mode: Mode; frame: number[] }) => void = () => {}
  connect() {
    const socket = (this.socket = new WebSocket(apiBase.replace(/^http/, 'ws')))
    socket.onopen = () => {
      this.connected = true
      this.changed()
    }
    socket.onclose = () => {
      this.connected = false
      this.changed()
      setTimeout(() => this.connect(), 3500)
    }
    socket.onmessage = (e) => {
      const { quotes, events, rider } = JSON.parse(e.data)
      if (quotes) Object.assign(this.quotes, quotes)
      if (events) this.events = events
      if (rider) this.rider(rider)
      else this.changed()
    }
  }
  send(track: string, mode: Mode, name: string, frame: Frame) {
    if (this.socket?.readyState === 1)
      this.socket.send(JSON.stringify({ track, mode, name, frame: frame.slice(4) }))
  }
}
