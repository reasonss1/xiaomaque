import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawn, execFileSync } from 'node:child_process'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'

export async function createInstance() {
  const probe = createServer()
  probe.listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const port = probe.address().port
  await new Promise((resolve) => probe.close(resolve))

  // Match the hidden directory used by a default installation (~/.xiaomaque).
  const dir = mkdtempSync(join(tmpdir(), '.xiaomaque-'))
  const origin = 'http://127.0.0.1:' + port
  const env = { ...process.env, XMQ_HOME: dir, XMQ_PORT: String(port), XMQ_ORIGIN: origin }
  let server
  const setup = () =>
    execFileSync(process.execPath, ['setup.mjs'], { env, encoding: 'utf8', stdio: 'pipe' })
      .trim()
      .split(/\r?\n/)
      .at(-1)

  async function stop() {
    if (server && server.exitCode === null && server.signalCode === null) {
      const closed = once(server, 'close')
      server.kill()
      await closed
    }
  }
  async function start() {
    server = spawn(process.execPath, ['server.mjs'], { env, stdio: ['ignore', 'ignore', 'inherit'] })
    for (let i = 0; i < 120; i++) {
      if (server.exitCode !== null) throw new Error('测试实例启动失败')
      try {
        if ((await fetch(origin + '/library/')).ok) return
      } catch {}
      await sleep(100)
    }
    throw new Error('测试实例启动超时')
  }
  async function dispose() {
    await stop()
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
  return { dir, origin, root: origin + '/library/', setup, start, stop, dispose }
}
