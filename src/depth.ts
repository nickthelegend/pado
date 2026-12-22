export function depthURL(coin: string, spot: boolean, retry = 0) {
  const host = spot
    ? ['stream.binance.com:443', 'data-stream.binance.vision', 'stream.binance.com:9443'][retry % 3]
    : 'fstream.binance.com/public'
  const prefix = !spot && coin === 'PEPE' ? '1000' : ''
  return 'wss://' + host + '/ws/' + prefix + coin.toLowerCase() + 'usdt@depth10@100ms'
}
export function readDepth(message: string, mult = 1) {
  const raw = JSON.parse(message),
    data = raw.data ?? raw
  if (data.msg) throw Error('Binance market data ' + data.code + ' · ' + data.msg)
  function rows(values: unknown) {
    if (!Array.isArray(values) || !values.length) throw Error('Empty book')
    return values.slice(0, 10).map(([p, q]) => {
      if (!(+p > 0 && +q > 0 && Number.isFinite(+p + +q))) throw Error('Invalid price or size')
      return [+p / mult, +q * mult]
    })
  }
  return { bids: rows(data.bids ?? data.b), asks: rows(data.asks ?? data.a), id: data.lastUpdateId ?? data.u }
}
