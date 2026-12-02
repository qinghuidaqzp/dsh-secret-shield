import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mask, summarize, PLACEHOLDER } from '../lib/mask.js'

const DS = 'sk-' + 'a1b2c3d4'.repeat(4)
const m = s => mask(s).text

test('well-known token formats are masked, keeping a short prefix', () => {
  assert.equal(m(`key: ${DS}`), 'key: sk-a1…[REDACTED:api-key]')
  assert.match(m('ghp_' + 'x'.repeat(36)), /^ghp_xx…\[REDACTED:github-token\]$/)
  assert.match(m('AKIAABCDEFGHIJKLMNOP'), /^AKIA…\[REDACTED:aws-key\]$/)
  assert.match(m('LTAI5tAbCdEfGhIjKlMn'), /\[REDACTED:aliyun-key\]/)
  assert.match(m('AKIDabcdefghijklmnopqrstu'), /\[REDACTED:tencent-key\]/)
  assert.match(m('hf_' + 'A'.repeat(34)), /\[REDACTED:huggingface-token\]/)
  assert.match(m('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'), /^eyJ…\[REDACTED:jwt\]$/)
})

test('private keys are removed whole', () => {
  const pem = '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\nAAAA\n-----END OPENSSH PRIVATE KEY-----'
  assert.equal(m(`before\n${pem}\nafter`), 'before\n[REDACTED:private-key]\nafter')
})

test('webhook secrets and URL passwords mask only the secret part', () => {
  assert.equal(m('https://open.feishu.cn/open-apis/bot/v2/hook/0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b'), 'https://open.feishu.cn/open-apis/bot/v2/hook/[REDACTED:webhook]')
  assert.equal(m('https://oapi.dingtalk.com/robot/send?access_token=' + 'a'.repeat(64)), 'https://oapi.dingtalk.com/robot/send?access_token=[REDACTED:webhook]')
  assert.equal(m('https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=693a91f6-7xxx-4bc4-97a0-0ec2sifa5aaa'), 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=[REDACTED:webhook]')
  assert.equal(m('DATABASE_URL=postgres://app:S3cr3tPw@db.internal:5432/shop'), 'DATABASE_URL=postgres://app:[REDACTED:password]@db.internal:5432/shop')
  assert.equal(m('git clone https://github.com/a/b.git'), 'git clone https://github.com/a/b.git')
})

test('values of secret-named keys in .env, YAML, JSON and code', () => {
  assert.equal(m('DB_PASSWORD=hunter2hunter2\nAPP_NAME=shop'), 'DB_PASSWORD=[REDACTED:password]\nAPP_NAME=shop')
  assert.equal(m('  client_secret: "abc123def456ghi"'), '  client_secret: "[REDACTED:secret]"')
  assert.equal(m('{"apiKey": "k-98765fedcba", "region": "cn"}'), '{"apiKey": "[REDACTED:secret]", "region": "cn"}')
  assert.equal(m("const token = 'tok_live_abcdef123'"), "const token = '[REDACTED:secret]'")
  assert.equal(m('export STRIPE_TOKEN=whsec_abcdefgh'), 'export STRIPE_TOKEN=[REDACTED:secret]')
})

test('ordinary output is left alone', () => {
  const plain = [
    'max_tokens: 128000', 'PWD=/Users/me/project', 'password_min_length=8', 'TOKEN_EXPIRES=3600',
    'API_KEY=${OPENAI_API_KEY}', 'api_key: <your-key>', 'password: changeme', 'secret = process.env.SECRET',
    'author: Jane Smith', 'tokens = tokenizer.encode(text)', 'commit 3f2a9c1b7d4e5f60718293a4b5c6d7e8f9012345',
    'Authorization header is missing', 'PRIVATE_KEY_PATH=./keys/dev.pem',
  ].join('\n')
  assert.equal(m(plain), plain)
})

test('already redacted text is not masked twice, and options work', () => {
  const once = m(`OPENAI_API_KEY=${DS}`)
  assert.equal(once, 'OPENAI_API_KEY=sk-a1…[REDACTED:api-key]')
  assert.equal(m(once), once)
  assert.equal(mask('SIGNATURE=abcdef123456', { keyNames: ['SIGNATURE'] }).text, 'SIGNATURE=[REDACTED:secret]')
  assert.equal(mask(`k=${DS}`, { exclude: [/^sk-a1b2/] }).text, `k=${DS}`)
})

test('counts and the placeholder pattern', () => {
  const r = mask(`A=${DS}\nB_PASSWORD=qwertyuiop\nC=${DS}`)
  assert.equal(summarize(r.found), 'api-key ×2, password ×1')
  assert.ok(PLACEHOLDER.test('echo [REDACTED:api-key] > .env'))
  assert.ok(!PLACEHOLDER.test('[REDACTED]'))
})
