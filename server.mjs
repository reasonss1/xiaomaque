import express from 'express'
import session from 'express-session'
import memoryStore from 'memorystore'
import { rateLimit } from 'express-rate-limit'
import bcrypt from 'bcryptjs'
import multer from 'multer'
import { rmSync, existsSync } from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { root, dataDir, authPath, loadConfig } from './config.mjs'
import { store, InputError, checkSpace } from './store.mjs'
import { jobs, problem, synchronize, verify } from './sync.mjs'
import { uploadFiles } from './import-files.mjs'
import { isImage } from './content.mjs'
if (!existsSync(authPath)) {
  console.error('小麻雀尚未初始化。请先运行 npm run setup，或检查 XMQ_HOME。')
  process.exit(1)
}
const { origin, secure, port, secrets, projects } = loadConfig()
const Store = memoryStore(session)
const app = express()
process.umask(0o077)
const s = store(dataDir, secrets.key)
const tmp = path.join(s.dir, 'tmp')
const work = jobs(s)
const upload = multer({
  dest: tmp,
  limits: { fileSize: 512 * 1024 * 1024, files: 100, fieldSize: 4096, fields: 6 },
})
if (secure) app.set('trust proxy', 'loopback')
app.disable('x-powered-by')
app.use((req, res, next) => {
  res.set({
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex,nofollow,noarchive',
    'Content-Security-Policy':
      "default-src 'self'; img-src 'self'; style-src 'self'; script-src 'self'; object-src 'none'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  })
  if (!['HEAD', 'GET'].includes(req.method) && (req.get('origin') !== origin || req.get('x-library') !== '1'))
    return res.status(403).json({ error: '请从笔记库页面操作。' })
  next()
})
app.use((req, res, next) => {
  if (req.path === '/' || req.path === '/library') return res.redirect(302, '/library/')
  next()
})
app.use(
  '/library',
  express.static(path.join(root, 'static'), { etag: false, index: 'index.html', redirect: false })
)
const cookieName = 'xiaomaque_' + port
app.use(
  session({
    secret: randomBytes(48).toString('hex'),
    name: cookieName,
    store: new Store({ checkPeriod: 3600000 }),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: { path: '/library/', maxAge: 43200000, httpOnly: true, sameSite: 'strict', secure },
  })
)
app.use(express.json({ limit: '128kb' }))
const api = express.Router()
app.use('/library/api', api)
const loginLimit = rateLimit({
  windowMs: 600000,
  limit: 15,
  skipSuccessfulRequests: true,
  message: { error: '尝试过多，请稍后重试。' },
})
const passhash = () => s.get('passhash') || secrets.hash
api.post('/login', loginLimit, async (req, res) => {
  const pw = req.body?.pass
  if (typeof pw !== 'string' || Buffer.byteLength(pw) > 72 || !(await bcrypt.compare(pw, passhash())))
    return res.status(401).json({ error: '密码不正确，请重试。' })
  await new Promise((ok, fail) => req.session.regenerate((e) => (e ? fail(e) : ok())))
  req.session.owner = s.get('passrev') || 'first'
  res.json({ ok: true })
})
api.use((req, res, next) => {
  if (req.session.owner !== (s.get('passrev') || 'first')) return res.status(401).json({ error: '请登录。' })
  next()
})
api.post('/logout', (req, res) =>
  req.session.destroy(() => res.clearCookie(cookieName, { path: '/library/' }).json({ ok: true }))
)
api.post('/password', loginLimit, async (req, res) => {
  const { old, pass } = req.body
  if (typeof old !== 'string' || typeof pass !== 'string' || pass.length < 12 || Buffer.byteLength(pass) > 72)
    throw new InputError('密码至少 12 个字符，最长 72 字节。')
  if (!(await bcrypt.compare(old, passhash()))) throw new InputError('原密码不正确。')
  s.put('passhash', await bcrypt.hash(pass, 12))
  req.session.owner = randomBytes(24).toString('hex')
  s.put('passrev', req.session.owner)
  res.json({ ok: true })
})
api.get('/overview', async (req, res) => {
  const c = await s.credentials()
  const connection = c ? { login: c.login, notes: c.notes, auto: c.auto, fetchFiles: c.fetchFiles } : null
  const { projects: linked, ...stats } = s.stats()
  res.json({ ...stats, linked, connection, projects, history: s.history(), running: work.busy() })
})
api.get('/notes', (req, res) => res.json(s.list(req.query)))
const idOf = (r) => Number.parseInt(r.params.id) || 0
api.get('/notes/:id', (req, res) => {
  const d = req.params.id.startsWith('file:')
    ? s.db.prepare('SELECT * FROM docs WHERE external=?').get(req.params.id)
    : s.db.prepare('SELECT * FROM docs WHERE id=?').get(idOf(req))
  if (!d) return res.status(404).json({ error: '找不到这篇笔记。' })
  delete d.external
  delete d.revision
  delete d.plain
  res.json(d)
})
api.post('/notes/:id', (req, res) => {
  const { flag, project, memo } = req.body
  const validProject =
    typeof project === 'string' &&
    (project === '' ||
      projects.some((p) => p.id === project) ||
      s.db.prepare('SELECT 1 FROM docs WHERE id=? AND project=?').get(idOf(req), project))
  if (typeof flag !== 'boolean' || typeof memo !== 'string' || memo.length > 8000 || !validProject)
    throw new InputError('请核对整理信息。')
  const info = s.db
    .prepare('UPDATE docs SET flag=?,project=?,memo=? WHERE id=?')
    .run(+flag, project, memo, idOf(req))
  res.json({ ok: !!info.changes })
})
api.get('/media/:id', (req, res) => {
  const id = req.params.id
  const item = /^[a-f0-9]{64}$/.test(id) && s.db.prepare('SELECT * FROM media WHERE id=?').get(id)
  if (!item) return res.sendStatus(404)
  if (isImage(item.mime)) res.type(item.mime)
  else res.attachment(item.filename).type('application/octet-stream')
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
  return res.sendFile(path.join(s.dir, 'media', id), { cacheControl: false })
})
const idle = () => {
  if (work.busy()) throw new InputError('正在运行导入任务，请稍后操作。')
}
api.post(
  '/upload',
  (req, res, next) => {
    idle()
    checkSpace(s.dir)
    next()
  },
  upload.array('files', 100),
  (req, res) => {
    const files = req.files || []
    const clear = () => files.forEach((f) => rmSync(f.path, { force: true }))
    try {
      idle()
      if (!files.length) throw new InputError('请选择导出文件。')
      const info = files.map((f) => ({
        name: Buffer.from(f.originalname, 'latin1').toString('utf8'),
        path: f.path,
      }))
      const options = {
        book: String(req.body.book || '')
          .trim()
          .slice(0, 120),
        fetchFiles: req.body.fetchFiles === '1',
      }
      const j = work.start('文件导入', (job) => uploadFiles(s, info, options, job).finally(clear))
      res.json({ id: j.id })
    } catch (e) {
      clear()
      throw e
    }
  }
)
function run(c) {
  idle()
  s.put('syncStart', String(Date.now()))
  return work.start('语雀同步', (job) => synchronize(s, c, job)).id
}
api.post('/connect', async (req, res) => {
  idle()
  const { token = '', notes, auto, fetchFiles } = req.body
  const existing = await s.credentials()
  const actual = String(token).trim() || existing?.token
  const user = await verify(actual)
  idle()
  if (existing && +existing.userId !== +user.id) throw new InputError('当前是另一个账号，请先断开旧连接。')
  const c = {
    token: actual,
    login: user.login,
    userId: user.id,
    notes: !!notes,
    auto: !!auto,
    fetchFiles: !!fetchFiles,
  }
  await s.credentials(c)
  res.json({ id: run(c) })
})
api.post('/sync', async (req, res) => {
  const c = await s.credentials()
  if (!c) throw new InputError('请先连接语雀。')
  res.json({ id: run(c) })
})
api.post('/disconnect', async (req, res) => {
  idle()
  await s.credentials(null)
  s.del('syncStart')
  res.json({ ok: true })
})
api.post('/stop', (req, res) => {
  work.stop()
  res.json({ ok: true })
})
async function schedule() {
  if (work.busy() || Date.now() - Number(s.get('syncStart') || 0) < 6 * 3600 * 1000) return
  const c = await s.credentials()
  if (c?.auto && !work.busy()) run(c)
}
setInterval(() => schedule().catch(() => {}), 60000).unref()
app.use((e, req, res, next) => {
  const err =
    e instanceof multer.MulterError ? '上传超出限制。每批最多 100 个文件，单文件不超过 512 MB。' : problem(e)
  res.status(400).json({ error: err })
})
app.listen(port, '127.0.0.1', () => console.log('小麻雀已启动，打开 ' + origin + '/library/'))
