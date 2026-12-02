#!/usr/bin/env node
// A local stand-in for DeepSeek's Messages endpoint, the one dsh's built-in
// DeepSeek route uses. Unlike mockseek.mjs it thinks: unless the request turns
// thinking off, it spends THINKING_TOKENS of max_tokens before writing any
// text, and stops with `max_tokens` when the budget runs out, as DeepSeek does.
//
//   - a user message containing `SCRIPT: <command>` gets one bash call
//   - MOCK_WATCH=a,b reports whether those strings reach the model in tool results
//   - anything else gets a short text answer
//
// usage: node test/mock-messages.mjs [port]   (default 3795)
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const PORT = Number(process.argv[2] ?? 3795)
const THINKING_TOKENS = Number(process.env.MOCK_THINKING_TOKENS ?? 3000)
const textOf = c => typeof c === 'string' ? c : Array.isArray(c) ? c.map(b => b?.text ?? '').join('\n') : ''
const tokens = s => Math.ceil(String(s).length / 2)

const server = createServer((req, res) => {
  if (req.method !== 'POST' || !req.url.includes('/messages')) { res.writeHead(404); res.end(); return }
  let raw = ''
  req.setEncoding('utf8')
  req.on('data', d => { raw += d })
  req.on('end', () => {
    const body = JSON.parse(raw)
    const system = textOf(body.system)
    const messages = body.messages ?? []
    const last = messages.at(-1)
    const answering = Array.isArray(last?.content) && last.content.some(b => b.type === 'tool_result')
    // Report what the model would see in tool results, so tests can check for leaks.
    if (answering && process.env.MOCK_WATCH) {
      const seen = JSON.stringify(last.content)
      console.log(`[mock-messages] tool_result watched=${process.env.MOCK_WATCH.split(',').map(w => seen.includes(w) ? 'LEAKED' : 'absent').join(',')} redacted=${(seen.match(/\[REDACTED:[a-z-]+\]/g) ?? []).length}`)
    }
    const userText = textOf(last?.content)
    const isTour = /改动导游|Change Tour/.test(system)
    const script = !answering && !isTour && /SCRIPT:\s*(.+)/.exec(userText)?.[1]?.trim()
    const effort = body.thinking?.type === 'disabled' ? 'off' : body.output_config?.effort ?? 'high'
    const thinking = effort === 'off' ? 0 : THINKING_TOKENS
    let reply = answering ? '改好了。' : '好的，收到。'
    if (isTour) {
      const files = [...userText.matchAll(/^### (.+?) \(/gm)].map(m => m[1])
      reply = JSON.stringify({ overall: `这一轮改了 ${files.length} 个文件。`, files: files.map(p => ({ path: p, summary: `改了 ${p}。` })), watch: ['看一下改动是否符合预期。'] })
    }
    const room = Math.max(0, body.max_tokens - thinking)
    const text = script ? '' : tokens(reply) <= room ? reply : reply.slice(0, room * 2)
    const cut = !script && text.length < reply.length
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
    send('message_start', { message: { id: 'msg_mock', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, usage: { input_tokens: tokens(system + messages.map(m => textOf(m.content)).join('')), output_tokens: 0 } } })
    let i = 0
    if (thinking) {
      send('content_block_start', { index: i, content_block: { type: 'thinking', thinking: '', signature: '' } })
      send('content_block_delta', { index: i, delta: { type: 'thinking_delta', thinking: '（思考中）' } })
      send('content_block_delta', { index: i, delta: { type: 'signature_delta', signature: 'mock' } })
      send('content_block_stop', { index: i++ })
    }
    if (script) {
      send('content_block_start', { index: i, content_block: { type: 'tool_use', id: 'toolu_' + Date.now(), name: 'bash', input: {} } })
      send('content_block_delta', { index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ command: script, description: 'Run the requested change' }) } })
      send('content_block_stop', { index: i++ })
    } else if (text) {
      send('content_block_start', { index: i, content_block: { type: 'text', text: '' } })
      send('content_block_delta', { index: i, delta: { type: 'text_delta', text } })
      send('content_block_stop', { index: i++ })
    }
    send('message_delta', { delta: { stop_reason: script ? 'tool_use' : cut ? 'max_tokens' : 'end_turn', stop_sequence: null }, usage: { output_tokens: Math.min(body.max_tokens, thinking + tokens(text)) } })
    send('message_stop', {})
    res.end()
    console.log(`[mock-messages] ${isTour ? 'tour' : script ? 'tool' : 'text'} effort=${effort} max_tokens=${body.max_tokens} text=${text.length} ${cut ? 'CUT' : ''}`)
  })
})
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) server.listen(PORT, '127.0.0.1', () => console.log(`[mock-messages] listening on http://127.0.0.1:${PORT}/anthropic`))
