#!/usr/bin/env node
// End-to-end check in a real dsh, without an API key: the agent (driven by
// test/mock-messages.mjs) reads a .env full of fake secrets, and the mock
// reports whether any of them reached the model. Then it tries to write a
// placeholder into a file, which must be refused.
//
// usage: DSH_BIN=/path/to/dsh node test/integration/run.mjs
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, statSync, existsSync, rmSync } from 'node:fs'
import { zstdDecompressSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const DSH = process.env.DSH_BIN || 'dsh'
const PORT = 3990 - Math.floor(Math.random() * 80)
const SECRETS = ['sk-' + 'f00dfeed'.repeat(4), 'Hunter2Hunter2!', 'LTAI5tZzYyXxWwVvUu', 'abcdEFGH1234ijkl5678']
const mock = spawn(process.execPath, [join(root, 'test/mock-messages.mjs'), String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, MOCK_WATCH: SECRETS.join(',') } })
let log = ''
await new Promise((ok, fail) => { mock.stdout.on('data', d => { log += d; if (log.includes('listening')) ok() }); mock.on('exit', c => fail(new Error(`mock exited ${c}`))) })
const work = mkdtempSync(join(tmpdir(), 'secret-shield-it-'))
writeFileSync(join(work, '.env'), [`DEEPSEEK_API_KEY=${SECRETS[0]}`, `DB_PASSWORD=${SECRETS[1]}`, `ALIYUN_ACCESS_KEY_ID=${SECRETS[2]}`, `FEISHU_WEBHOOK=https://open.feishu.cn/open-apis/bot/v2/hook/${SECRETS[3]}`, 'APP_NAME=shop', ''].join('\n'))
const patch = join(work, 'patch.yml')
writeFileSync(patch, ['- id: llm-deepseek', '  config:', `    baseURL: http://127.0.0.1:${PORT}/anthropic`, '- insert:', '    - id: secret-shield', `      name: ${JSON.stringify(join(root, 'index.js'))}`, ''].join('\n'))
const env = { ...process.env, DSH_HOME: join(work, 'home'), DSH_TELEMETRY_MODE: 'DISABLED', DEEPSEEK_API_KEY: 'dummy' }
const run = command => execFileSync(DSH, ['--profile', 'headless', '--patch', patch, '--approval-policy', 'never', '--json', `please do it. SCRIPT: ${command}`], { cwd: work, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  .split('\n').filter(Boolean).map(l => JSON.parse(l)).find(e => e.type === 'tool_result')
const files = dir => readdirSync(dir).flatMap(n => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : [p] })
let failed = false
try {
  const read = run('cat .env')
  await new Promise(ok => setTimeout(ok, 300))
  const watched = /tool_result watched=(\S+) redacted=(\d+)/.exec(log)
  console.log(`model saw: ${watched?.[1]} (redacted ${watched?.[2]})`)
  assert.equal(watched?.[1], SECRETS.map(() => 'absent').join(','), 'a secret reached the model')
  assert.equal(watched?.[2], '4')
  assert.match(read.result, /APP_NAME=shop/)

  const logs = files(join(work, 'home', 'sessions'))
  const text = logs.map(f => f.endsWith('.zstd') ? zstdDecompressSync(readFileSync(f)).toString('utf8') : f.endsWith('.jsonl') ? readFileSync(f, 'utf8') : '').join('\n')
  const onDisk = SECRETS.filter(s => text.includes(s))
  console.log(`session log on disk: ${logs.length} file(s), secrets present: ${onDisk.length ? onDisk.join(' ') : 'none'}`)
  assert.equal(onDisk.length, 0, 'a secret was written to the session log')

  const write = run('echo "DEEPSEEK_API_KEY=sk-f0…[REDACTED:api-key]" > copied.env')
  console.log(`placeholder write: ${write.status}: ${String(write.result).slice(0, 90)}`)
  assert.equal(write.status, 'error')
  assert.match(write.result, /secret-shield/)
  assert.equal(existsSync(join(work, 'copied.env')), false)
  console.log('ok')
} catch (error) { failed = true; console.error(error.message) } finally { mock.kill(); rmSync(work, { recursive: true, force: true }) }
process.exit(failed ? 1 : 0)
