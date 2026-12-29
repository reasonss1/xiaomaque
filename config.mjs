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
    throw new Error('请把 XMQ_HOME 指向源码目录外的文件夹，避免将笔记提交到仓库。')
}

export function loadConfig() {
  checkHome()
  const port = Number(process.env.XMQ_PORT || 3789)
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('请为 XMQ_PORT 指定端口号，范围是 1 到 65535 的整数。')
  const local = 'http://127.0.0.1:' + port
  const url = new URL(process.env.XMQ_ORIGIN || local)
  if (
    url.href !== url.origin + '/' ||
    !(url.protocol === 'https:' || url.origin === local || url.origin === 'http://localhost:' + port)
  ) {
    throw new Error('XMQ_ORIGIN 只填写本机地址或 HTTPS 站点地址，不包含路径。')
  }
  const secrets = JSON.parse(readFileSync(authPath, 'utf8'))
  if (
    typeof secrets.hash !== 'string' ||
    !secrets.hash ||
    typeof secrets.key !== 'string' ||
    secrets.key.length < 64
  )
    throw new Error('无法读取有效配置，请检查 secrets.json。')
  const projects = JSON.parse(readFileSync(catalogPath, 'utf8'))
  const ids = new Set()
  if (!Array.isArray(projects)) throw new Error('请用 JSON 数组保存项目清单。')
  for (const p of projects) {
    if (
      typeof p?.id !== 'string' ||
      !p.id.trim() ||
      ids.has(p.id) ||
      typeof p.name !== 'string' ||
      !p.name.trim()
    )
      throw new Error('每个项目都要填写 name 和唯一的字符串 id。')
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
