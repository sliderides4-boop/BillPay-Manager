import {createHash} from "node:crypto"
import { spawn, execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'

const wrangler = join('node_modules', 'wrangler', 'bin', 'wrangler.js')
const execute = promisify(execFile)
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' }

export async function localWorker(t, sync) {
  const config=sync?['--config','cloud/d1/wrangler.json']:[]
  const directory = await mkdtemp(join(tmpdir(), 'billpay-tests-'))
  let processHandle
  t.after(async () => {
    if (processHandle?.exitCode === null && processHandle.signalCode === null) {
      const exited = once(processHandle, 'exit')
      processHandle.kill()
      await exited
    }
    await rm(directory, { recursive: true, force: true })
  })

  await execute(process.execPath, [wrangler, 'd1', 'migrations', 'apply', sync?'SYNC':'billpay-local', ...config,
    '--local', '--persist-to', directory], { env })

  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const { port } = socket.address()
  await new Promise((resolve, reject) => socket.close(error => error ? reject(error) : resolve()))
  const url = `http://127.0.0.1:${port}`
  processHandle = spawn(process.execPath, [wrangler, 'dev', ...config, ...(sync?['--var','OWNER_SHA256:'+createHash('sha256').update('owner:'+(sync.owner??'disabled')).digest('hex'),'--var','BILLPAY_NAME:'+sync.name,'--var','BILLPAY_TOKEN_SHA256:'+createHash('sha256').update('Bearer '+sync.key).digest('hex')]:[]), '--local', '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', '0',
    '--persist-to', directory], { env })
  let log = ''
  processHandle.stdout.on('data', chunk => { log += chunk })
  processHandle.stderr.on('data', chunk => { log += chunk })

  for (let attempt = 0; attempt < 100; attempt++) {
    if (processHandle.exitCode !== null) break
    const response = await fetch(url + (sync?'/billpay/v1/head':'/api/health'), {
      signal: AbortSignal.timeout(500),
      ...(sync?{method:'POST',headers:{Authorization:'Bearer '+sync.key,'Content-Type':'application/json'},body:JSON.stringify({name:sync.name})}:{})
    }).catch(() => null)
    if (response?.ok) return url
    await delay(150)
  }
  throw new Error('Local Worker did not start.\n' + log)
}
