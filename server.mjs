import express from 'express'
import session from 'express-session'
import memoryStore from 'memorystore'
import { rateLimit } from 'express-rate-limit'
import bcrypt from 'bcryptjs'
import multer from 'multer'
import { rmSync, existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import { root, dataDir, authPath, loadConfig } from './config.mjs'
import { store, InputError, checkSpace } from './store.mjs'
import { installBooks, bookOverview } from './books.mjs'
import { jobs, problem, synchronize, verify } from './sync.mjs'
import { uploadFiles } from './import-files.mjs'
import { isImage } from './content.mjs'
import { installOutline, snapshot, treeForBook } from './outline.mjs'
import { installWriting, visibleNote } from './writing.mjs'
import { installMcp, installKeyAdmin } from './mcp.mjs'
if (!existsSync(authPath)) {
  console.error('找不到小麻雀的配置。首次使用请运行 npm run setup，已有笔记请检查 XMQ_HOME。')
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
  next()
})
// MCP uses its own scoped bearer keys. The web UI retains session and origin checks.
installMcp(app, s, origin, work)
app.use((req, res, next) => {
  if (!['HEAD', 'GET'].includes(req.method) && (req.get('origin') !== origin || req.get('x-library') !== '1'))
    return res.status(403).json({ error: '请回到小麻雀网页再试一次。' })
  next()
})
app.use((req, res, next) => {
  if (req.path === '/' || req.path === '/library') return res.redirect(302, '/library/')
  next()
})
// CodeMirror attaches its styles at runtime. Authorize only this page's generated styles.
const page = readFileSync(path.join(root, 'static/index.html'), 'utf8')
app.get(['/library/', '/library/index.html'], (req, res) => {
  const nonce = randomBytes(20).toString('base64')
  const policy = res
    .get('Content-Security-Policy')
    .replace("style-src 'self'", `style-src 'self' 'nonce-${nonce}'`)
  res.set('Content-Security-Policy', policy)
  res.type('html').send(page.replace('<script src="app.js"', `<script nonce="${nonce}" src="app.js"`))
})
app.get('/library/vendor/editor.js', (req, res, next) => {
  res.vary('Accept-Encoding')
  if (!req.acceptsEncodings('gzip')) return next()
  res.set('Content-Encoding', 'gzip').type('js').sendFile(path.join(root, 'static/vendor/editor.js.gz'))
})
app.use(
  '/library',
  express.static(path.join(root, 'static'), { etag: false, index: 'index.html', redirect: false })
)
// Serve the pinned browser assets locally without exposing the full dependency tree.
const diffBase = new URL('../', import.meta.resolve('diff'))
const assets = {
  'diff.min.js': new URL('dist/diff.min.js', diffBase),
  'diff.LICENSE.txt': new URL('LICENSE', diffBase),
}
for (const [name, url] of Object.entries(assets)) {
  app.get('/library/vendor/' + name, (req, res) => res.sendFile(fileURLToPath(url)))
}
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
const smallJSON = express.json({ limit: '128kb' })
app.use((req, res, next) =>
  /^\/library\/api\/notes\/\d+\/(?:write|preview|restore)$/.test(req.path)
    ? next()
    : smallJSON(req, res, next)
)
const api = express.Router()
app.use('/library/api', api)
const loginLimit = rateLimit({
  windowMs: 600000,
  limit: 15,
  skipSuccessfulRequests: true,
  message: { error: '登录次数已达上限，请稍等片刻再登录。' },
})
const passhash = () => s.get('passhash') || secrets.hash
api.post('/login', loginLimit, async (req, res) => {
  const pw = req.body?.pass
  if (typeof pw !== 'string' || Buffer.byteLength(pw) > 72 || !(await bcrypt.compare(pw, passhash())))
    return res.status(401).json({ error: '密码不匹配，请重新输入。' })
  await new Promise((ok, fail) => req.session.regenerate((e) => (e ? fail(e) : ok())))
  req.session.owner = s.get('passrev') || 'first'
  res.json({ ok: true })
})
api.use((req, res, next) => {
  if (req.session.owner !== (s.get('passrev') || 'first'))
    return res.status(401).json({ error: '请先登录笔记库。' })
  next()
})
installWriting(api, s)
installKeyAdmin(api, s)
installBooks(api, s, work)
api.post('/logout', (req, res) =>
  req.session.destroy(() => res.clearCookie(cookieName, { path: '/library/' }).json({ ok: true }))
)
api.post('/password', loginLimit, async (req, res) => {
  const { old, pass } = req.body
  if (typeof old !== 'string' || typeof pass !== 'string' || pass.length < 12 || Buffer.byteLength(pass) > 72)
    throw new InputError('请使用至少 12 个字符的密码，总长度不能超过 72 字节。')
  if (!(await bcrypt.compare(old, passhash()))) throw new InputError('原密码不匹配，请检查后再试。')
  s.put('passhash', await bcrypt.hash(pass, 12))
  req.session.owner = randomBytes(24).toString('hex')
  s.put('passrev', req.session.owner)
  res.json({ ok: true })
})
api.get('/overview', async (req, res) => {
  const c = await s.credentials()
  const connection = c ? { login: c.login, notes: c.notes, auto: c.auto, fetchFiles: c.fetchFiles } : null
  const { projects: linked, ...stats } = s.stats()
  const bookOrder = snapshot(s)?.bookOrder
  if (bookOrder)
    stats.books.sort((a, b) => (bookOrder.get(a.book) ?? Infinity) - (bookOrder.get(b.book) ?? Infinity))
  Object.assign(stats, bookOverview(s, stats.books))
  const mcpRevision = s.db.prepare('SELECT coalesce(max(id),0) AS n FROM mcp_activity').get().n
  res.json({
    ...stats,
    linked,
    connection,
    projects,
    mcpRevision,
    history: s.history(),
    running: work.busy(),
  })
})
api.get('/notes', (req, res) => res.json(s.list(req.query)))
api.get('/tree', (req, res) => res.json(treeForBook(s, req.query.book)))
const outlineUpload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 1, fileSize: 2097152, fields: 0 },
}).single('index')
api.post('/tree', (req, res, next) => {
  idle()
  outlineUpload(req, res, (e) => {
    if (e) return next(new InputError('请单独上传一个目录文件，大小不能超过 2 MiB。'))
    try {
      idle()
      res.json(installOutline(s, req.file?.buffer))
    } catch (error) {
      next(error)
    }
  })
})
const idOf = (r) => Number.parseInt(r.params.id) || 0
api.get('/notes/:id', (req, res) => {
  const d = visibleNote(s, req.params.id)
  if (!d) return res.status(404).json({ error: '未找到这篇笔记，请刷新列表。' })
  delete d.external
  delete d.revision
  delete d.plain
  d.trail = snapshot(s)?.trails.get(d.id)
  d.mcpEdition = !!(d.edition && s.db.prepare('SELECT 1 FROM mcp_activity WHERE edition=?').get(d.edition))
  res.json(d)
})
api.post('/notes/:id/layout/reset', (req, res) => {
  const id = idOf(req),
    version = req.body?.arrangement
  if (!Number.isSafeInteger(version) || version < 1) throw new InputError('需要指定要恢复的整理版本。')
  const done = s.db
    .prepare(
      `INSERT INTO doc_layout(doc,saved) SELECT id,? FROM library_docs
  WHERE id=? AND arrangement=? AND arranged=1`
    )
    .run(new Date().toISOString(), id, version)
  if (!done.changes) return res.status(409).json({ error: '目录已经更新，请刷新页面后重试。' })
  res.json({ ok: true })
})
api.post('/notes/:id', (req, res) => {
  const { flag, project, memo } = req.body
  const validProject =
    typeof project === 'string' &&
    (project === '' ||
      projects.some((p) => p.id === project) ||
      s.db.prepare('SELECT 1 FROM docs WHERE id=? AND project=?').get(idOf(req), project))
  if (typeof flag !== 'boolean' || typeof memo !== 'string' || memo.length > 8000 || !validProject)
    throw new InputError('整理信息有误，请检查项目、备注和标记。')
  const info = s.db
    .prepare('UPDATE docs SET flag=?,project=?,memo=? WHERE id=? AND id IN (SELECT id FROM active_notes)')
    .run(+flag, project, memo, idOf(req))
  if (!info.changes) return res.status(404).json({ error: '笔记已不在当前知识库，请刷新列表。' })
  res.json({ ok: true })
})
api.get('/media/:id', (req, res) => {
  const id = req.params.id
  const item = /^[a-f0-9]{64}$/.test(id) && s.db.prepare('SELECT * FROM media WHERE id=?').get(id)
  if (!item) return res.sendStatus(404)
  if (isImage(item.mime)) res.type(item.mime)
  else res.attachment(item.filename).type('application/octet-stream')
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
  return res.sendFile(id, { root: path.join(s.dir, 'media'), cacheControl: false })
})
const idle = () => {
  if (work.busy()) throw new InputError('当前正在导入笔记，请等导入结束后再操作。')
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
      if (!files.length) throw new InputError('请先选中要导入的文件。')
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
  if (existing && +existing.userId !== +user.id) throw new InputError('账号与现有连接不同，请先断开原账号。')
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
  if (!c) throw new InputError('请在「语雀同步」中连接账号。')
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
  if (res.headersSent) return res.destroy()
  if (e?.type === 'entity.too.large')
    return res.status(413).json({ error: '提交的内容超出大小限制，请缩小后重试。' })
  const err =
    e instanceof multer.MulterError ? '请分批上传，每次最多 100 个文件，每个不超过 512 MiB。' : problem(e)
  res.status(400).json({ error: err })
})
app.listen(port, '127.0.0.1', () => console.log('小麻雀已启动，打开 ' + origin + '/library/'))
