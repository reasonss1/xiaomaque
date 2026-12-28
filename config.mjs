import { homedir } from 'node:os'
import { resolve, join, relative, sep, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync, realpathSync } from 'node:fs'

export const root = fileURLToPath(new URL('.', import.meta.url))
export const home = resolve(process.env.XMQ_HOME || join(homedir(), '.xiaomaque'))
export const authPath = join(home, 'secrets.json')
export const catalogPath = join(home, 'projects.json')
export const dataDir = join(home, 'data')

export function checkHome() {
  const rel = relative(realpathSync(root), realpathSync(home))
  if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep))
    throw new Error('请将 XMQ_HOME 设置到源码目录以外，以免把私人数据提交到仓库。')
}

export function loadConfig() {
  checkHome()
  const port = Number(process.env.XMQ_PORT || 3789)
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('XMQ_PORT 应为 1 到 65535 之间的整数。')
  const local = 'http://127.0.0.1:' + port
  const url = new URL(process.env.XMQ_ORIGIN || local)
  if (
    url.href !== url.origin + '/' ||
    !(url.protocol === 'https:' || url.origin === local || url.origin === 'http://localhost:' + port)
  ) {
    throw new Error('XMQ_ORIGIN 应为本机地址或 HTTPS 站点的源地址，请勿填写路径。')
  }
  const secrets = JSON.parse(readFileSync(authPath, 'utf8'))
  if (
    typeof secrets.hash !== 'string' ||
    !secrets.hash ||
    typeof secrets.key !== 'string' ||
    secrets.key.length < 64
  )
    throw new Error('请核对本机密钥文件。')
  const projects = JSON.parse(readFileSync(catalogPath, 'utf8'))
  const ids = new Set()
  if (!Array.isArray(projects)) throw new Error('项目清单应为 JSON 数组。')
  for (const p of projects) {
    if (
      typeof p?.id !== 'string' ||
      !p.id.trim() ||
      ids.has(p.id) ||
      typeof p.name !== 'string' ||
      !p.name.trim()
    )
      throw new Error('请为每个项目填写不重复的字符串 id 和项目名称 name。')
    ids.add(p.id)
  }
  return {
    origin: url.origin,
    secure: url.protocol === 'https:',
    port,
    secrets,
    projects: projects.map(({ id, name }) => ({ id, name })),
  }
}
