import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import { existsSync, mkdirSync, unlinkSync } from 'node:fs'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { meshopt } from '@gltf-transform/functions'
import { MeshoptEncoder } from 'meshoptimizer'
mkdirSync('.tmp', { recursive: true })
mkdirSync('public/models', { recursive: true })
const app = homedir() + '/Applications/Blender.app/Contents/MacOS/Blender'
const blender = process.env.BLENDER || (existsSync(app) ? app : 'blender')
const store=process.argv.includes('--store')
if(store)process.env.PADO_KIT='1'
const bikes = process.argv.includes('--bikes')
const maps = process.argv.includes('--maps')
if (process.argv.includes('--fractures')) {
  execFileSync(
    blender,
    ['-b', '--factory-startup', '-t', '4', '--python-exit-code', '1', '-P', 'assets-src/fractures.py'],
    { stdio: 'inherit' },
  )
  for (const src of ['water', 'powder'])
    execFileSync(process.env.PYTHON || 'python3', ['assets-src/' + src + '.py'], { stdio: 'inherit' })
  process.exit(0)
}
execFileSync(
  blender,
  [
    '-b',
    '--factory-startup',
    '-t',
    '3',
    '--python-exit-code',
    '1',
    '-P',
    maps ? 'assets-src/bake.py' : 'assets-src/models.py',
  ],
  { stdio: 'inherit' },
)
if (maps) {
  for (const script of ['ranges', 'botany']) {
    execFileSync(process.env.PYTHON || 'python3', ['assets-src/' + script + '.py'], { stdio: 'inherit' })
  }
  process.exit(0)
}
if(!store && !bikes && !process.argv.includes('--riders'))execFileSync(
  blender,
  ['-b', '--factory-startup', '-t', '3', '--python-exit-code', '1', '-P', 'assets-src/spectators.py'],
  { stdio: 'inherit' },
)
if(!store && !bikes && !process.argv.includes('--riders'))execFileSync(
  blender,
  ['-b', '--factory-startup', '-t', '3', '--python-exit-code', '1', '-P', 'assets-src/gantries.py'],
  { stdio: 'inherit' },
)
await MeshoptEncoder.ready
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder })
for (const name of store?['Avalanche','Trail','Moto'].flatMap(mode=>['gear','s0','s1','s2','s3'].map(s=>mode+'-'+s)):['Avalanche', 'Trail', 'Moto', ...(process.argv.includes('--riders') ? [] : ['biomes'])]) {
  if (bikes && !/^(Trail|Moto)(-s[0-3])?$/.test(name)) continue
  const file = '.tmp/' + name + '.glb'
  const doc = await io.read(file)
  await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }))
  await io.write('public/models/' + name + '.glb', doc)
  unlinkSync(file)
}
