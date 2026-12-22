import { openSync, closeSync, writeFileSync, readFileSync } from 'node:fs'
import { spawn, execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'

export const ports = { api: 5181, referee: 5182, keeper: 5183, indexer: 5184, vite: 5180, surf: 8899 }
export type Role = keyof typeof ports
export function start(work: string, role: Role, cmd = process.execPath, args?: string[]) {
  const log = openSync(work + '/' + role + '.log', 'a')
  const child = spawn(
    cmd,
    args ??
      (role === 'vite'
        ? ['node_modules/vite/bin/vite.js', '--port', '5180', '--strictPort', '--host', '127.0.0.1']
        : [role === 'api' ? 'server/index.ts' : 'server/worker.ts']),
    {
      stdio: ['ignore', log, log],
      env: { ...process.env, PADO_ROLE: role },
      cwd: role === 'surf' ? work : process.cwd(),
    },
  )
  closeSync(log)
  assert(child.pid)
  writeFileSync(work + '/' + role + '.pid', String(child.pid))
  child.unref()
  return child.pid
}
export function owned(work: string, role: Role) {
  const pid = Number(readFileSync(work + '/' + role + '.pid', 'utf8'))
  assert(Number.isSafeInteger(pid) && pid > 1)
  const actual = execFileSync('lsof', ['-nP', '-t', '-iTCP:' + ports[role], '-sTCP:LISTEN'], {
    encoding: 'utf8',
  }).trim()
  assert.equal(actual, String(pid), 'Refusing to signal a different listener')
  const cmd = execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' })
  assert(
    role === 'surf'
      ? cmd.includes('surfpool start')
      : cmd.includes(
          role === 'vite' ? 'vite/bin/vite.js' : role === 'api' ? 'server/index.ts' : 'server/worker.ts',
        ),
  )
  return pid
}
export async function stop(work: string, role: Role, hard = false) {
  const pid = owned(work, role)
  process.kill(pid, hard ? 'SIGKILL' : role === 'surf' ? 'SIGINT' : 'SIGTERM')
  for (let i = 0; i < 60; i++) {
    try {
      process.kill(pid, 0)
    } catch {
      return
    }
    await sleep(100)
  }
  process.kill(pid, 'SIGKILL')
}
export async function healthy(role: Role) {
  try {
    const r = await fetch('http://127.0.0.1:' + ports[role] + (role === 'vite' ? '/' : '/healthz'), {
      signal: AbortSignal.timeout(4000),
    })
    if (!r.ok) return false
    if (role === 'vite') return true
    const data = await r.json()
    return data.role === role && data.ok && data
  } catch {
    return false
  }
}
