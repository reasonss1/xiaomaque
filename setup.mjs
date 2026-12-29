import { mkdirSync, existsSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import bcrypt from 'bcryptjs'
import { home, authPath, catalogPath, dataDir, checkHome } from './config.mjs'

process.umask(0o077)
mkdirSync(home, { recursive: true, mode: 0o700 })
checkHome()
if (existsSync(authPath) || existsSync(join(dataDir, 'library.sqlite3'))) {
  console.error('此目录已有配置或笔记，未重新初始化。请用 npm start 启动，或检查 XMQ_HOME 的位置。')
  process.exitCode = 1
} else {
  const password = randomBytes(18).toString('base64url')
  const secrets = { hash: await bcrypt.hash(password, 12), key: randomBytes(48).toString('hex') }
  const options = { mode: 0o600, flag: 'wx' }
  if (!existsSync(catalogPath)) writeFileSync(catalogPath, '[]\n', options)
  writeFileSync(authPath, JSON.stringify(secrets) + '\n', options)
  console.log('初始化完成。请保存下方仅显示一次的密码，然后运行 npm start。')
  console.log(password)
}
