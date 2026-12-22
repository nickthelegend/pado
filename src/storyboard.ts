// Seconds in the exported clip and offsets into the recorded game soundtrack.
export function storyboard(length: number, surge: number, best: number, close: number) {
  const cut = (start: number, duration: number, from: number) => ({
    start,
    duration,
    from: Math.max(0, Math.min(length - duration, from)),
  })
  return [
    cut(0, 2, 0),
    cut(2, 3, surge >= 0 ? surge + 0.65 : best - 4.4),
    cut(5, 3, best - 1.6),
    cut(8, 2, close >= 0 ? close - 0.85 : length - 2),
    cut(10, 2, length - 2),
  ]
}
