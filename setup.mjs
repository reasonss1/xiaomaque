import { mkdirSync, existsSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import bcrypt from 'bcryptjs'
import { home, authPath, catalogPath, dataDir, checkHome } from './config.mjs'

process.umask(0o077)
mkdirSync(home, { recursive: true, mode: 0o700 })
checkHome()
if (existsSync(authPath) || existsSync(join(dataDir, 'library.sqlite3'))) {
  console.error('检测到已有配置或笔记库，已停止初始化。请直接运行 npm start，或检查 XMQ_HOME。')
  process.exitCode = 1
} else {
  const password = randomBytes(18).toString('base64url')
  const secrets = { hash: await bcrypt.hash(password, 12), key: randomBytes(48).toString('hex') }
  const options = { mode: 0o600, flag: 'wx' }
  if (!existsSync(catalogPath)) writeFileSync(catalogPath, '[]\n', options)
  writeFileSync(authPath, JSON.stringify(secrets) + '\n', options)
  console.log('小麻雀已初始化。初始密码仅显示一次，请保存后运行 npm start。')
  console.log(password)
}
