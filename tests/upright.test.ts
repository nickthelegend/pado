import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { readFileSync, readdirSync } from 'node:fs'

test('all production CSS, inline boot styles and canvas faces are upright', async () => {
  const output = await build({ logLevel: 'error', build: { write: false } })
  let sheets = 0
  const forbidden = /italic|oblique|skew|Arial Narrow|\bImpact\b|Inter Tight/i
  for (const bundle of [output].flat()) {
    if (!('output' in bundle)) continue
    for (const asset of bundle.output) {
      if (asset.type !== 'asset' || !asset.fileName.endsWith('.css')) continue
      sheets++
      assert.doesNotMatch(String(asset.source), forbidden, asset.fileName)
    }
  }
  assert.ok(sheets > 0, 'no CSS in production build')
  assert.doesNotMatch(readFileSync('index.html', 'utf8'), forbidden)
  for (const path of readdirSync('src', { recursive: true, encoding: 'utf8' })) {
    if (!path.endsWith('.ts')) continue
    const source = readFileSync('src/' + path, 'utf8')
    for (const line of source.split('\n')) if (/\.font\s*=/.test(line)) assert.doesNotMatch(line, forbidden, path)
  }
})
