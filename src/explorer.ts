import './race.css'
const sig = location.pathname.slice(4)
document.body.innerHTML =
  '<main id="explorer"><div class="eyebrow"><b></b> Pado · Solana localhost</div><h3>Transaction<em>.</em></h3><p>pUSD · Play money, no value</p><pre>Reading local validator…</pre></main>'
const out = document.querySelector('pre')!
async function load() {
  if (!/^[1-9A-HJ-NP-Za-km-z]{85,88}$/.test(sig)) throw Error('Invalid signature')
  const configured = import.meta.env.VITE_RPC_URL
  const local = import.meta.env.VITE_PADO_CLUSTER === 'localnet' && configured
  const response = await fetch(local || 'http://127.0.0.1:8899', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'getTransaction',
      params: [sig, { encoding: 'jsonParsed', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }],
    }),
  })
  const { result } = await response.json()
  if (!result) throw Error('Transaction unavailable on this local ledger.')
  const meta = result.meta
  out.textContent = [
    meta.err ? 'FAILED' : 'CONFIRMED',
    sig,
    '',
    'Slot ' + result.slot,
    new Date(result.blockTime * 1000).toISOString(),
    'Local fee ' + meta.fee + ' lamports',
    '',
    'Token balances',
    ...meta.postTokenBalances.map((token: any) => {
      const old = meta.preTokenBalances.find((x: any) => x.accountIndex === token.accountIndex)
      return (
        token.mint +
        '\n' +
        (old?.uiTokenAmount.uiAmountString ?? '0') +
        ' → ' +
        token.uiTokenAmount.uiAmountString
      )
    }),
    '',
    'Program logs',
    ...meta.logMessages,
  ].join('\n')
}
void load().catch((e) => {
  out.textContent = e.message
  const retry = document.createElement('button')
  retry.textContent = 'Retry'
  retry.onclick = () => location.reload()
  out.after(retry)
})
