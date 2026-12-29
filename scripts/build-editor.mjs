import { build } from 'esbuild'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { posix } from 'node:path'

const outfile = 'static/vendor/editor.js'
const { metafile } = await build({
  entryPoints: ['editor/main.js'],
  outfile,
  bundle: true,
  format: 'esm',
  target: 'es2022',
  minify: true,
  legalComments: 'eof',
  metafile: true,
})

// Include license notices for the exact packages bundled for the browser.
const roots = new Set()
for (const input of Object.keys(metafile.inputs)) {
  const dir = input.match(/^(.+\/)?node_modules\/(?:@[^/]+\/)?[^/]+/i)
  if (dir) roots.add(dir[0])
}
const notices = []
for (const dir of [...roots].sort()) {
  const pkg = JSON.parse(await readFile(posix.join(dir, 'package.json'), 'utf8'))
  notices.push(`${pkg.name}@${pkg.version} (${pkg.license})`)
  const names = (await readdir(dir)).filter((name) => /^(license|notice)(\.|$)/i.test(name))
  if (!names.length) throw new Error('Missing license for ' + pkg.name)
  for (const name of names.sort()) notices.push(await readFile(posix.join(dir, name), 'utf8'))
}
await writeFile('static/vendor/editor-licenses.txt', notices.join('\n'))
await writeFile(outfile + '.gz', gzipSync(await readFile(outfile), { level: 9 }))
