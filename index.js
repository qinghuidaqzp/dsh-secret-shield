/**
 * dsh-secret-shield: keep credentials the agent reads out of what the model sees.
 *
 *   - `tools/post-execute`: every tool result's text is scanned before it is
 *     recorded and sent to the model; API keys, tokens, private keys, webhook
 *     secrets, passwords in URLs and values of secret-named keys are replaced
 *     with `[REDACTED:<kind>]`, and a short note tells the model what happened.
 *   - `tools/pre-execute`: a call whose arguments contain one of those
 *     placeholders (the agent copying a redacted value into a file or command)
 *     is denied with an explanation, so nothing gets broken by a placeholder.
 * The plugin never changes what a tool does, only what the model reads.
 * @module dsh-secret-shield
 */

import Schema from '@deepseek-ai/schemastery'
import { mask, summarize, PLACEHOLDER } from './lib/mask.js'

export const name = 'secret-shield'
export const inject = ['tools']

export const Config = Schema.object({
  skipTools: Schema.array(Schema.string()).default([]).description('这些工具的输出不遮蔽。'),
  keyNames: Schema.array(Schema.string()).default([]).description('额外当作密钥的键名，例如 MY_SERVICE_SIGNATURE。'),
  exclude: Schema.array(Schema.string()).default([]).description('不遮蔽的值（正则），例如测试用的假密钥。'),
  blockPlaceholderWrites: Schema.boolean().default(true).description('Agent 想把 [REDACTED:…] 占位符写进文件或命令时拦下来。'),
  note: Schema.boolean().default(true).description('遮蔽后在工具输出末尾附一句说明，告诉模型发生了什么。'),
})

const NOTE = (n, kinds) =>
  `[secret-shield] ${n} secret(s) in this output were replaced before it reached the model (${kinds}). `
  + 'If the task needs one, have the program read it at run time (environment variable or the original file); '
  + 'never write the [REDACTED:…] text into a file or command. / 密钥不出门：已遮蔽这段输出里的 '
  + `${n} 处密钥。需要用到时，让程序在运行时从环境变量或原文件读取，不要把 [REDACTED:…] 写进文件或命令。`

export function apply(ctx, config) {
  const exclude = config.exclude.map(s => { try { return new RegExp(s) } catch { return s } })
  const options = { keyNames: config.keyNames, exclude }

  ctx.on('tools/post-execute', async (exec, result, next) => {
    const downstream = await next()
    if (config.skipTools.includes(exec.name) || downstream.kind !== 'accept' || Object.hasOwn(downstream, 'value')) return downstream
    const blocks = downstream.content ?? result.content ?? []
    let total = []
    const masked = blocks.map(b => {
      if (b?.type !== 'text' || typeof b.text !== 'string') return b
      const m = mask(b.text, options)
      if (!m.found.length) return b
      total = total.concat(m.found)
      return { ...b, text: m.text }
    })
    if (!total.length) return downstream
    const content = config.note ? [...masked, { type: 'text', text: NOTE(total.length, summarize(total)) }] : masked
    return { ...downstream, content }
  })

  ctx.on('tools/pre-execute', async (exec, next) => {
    const decision = await next()
    if (!config.blockPlaceholderWrites || decision.kind !== 'allow') return decision
    let args = ''
    try { args = typeof exec.arguments === 'string' ? exec.arguments : JSON.stringify(exec.arguments ?? '') } catch {}
    if (!PLACEHOLDER.test(args)) return decision
    return {
      kind: 'deny',
      reason: 'secret-shield: this call contains a [REDACTED:…] placeholder, which stands for a secret the model was not shown. '
        + 'Writing it would break the file or command. Read the secret at run time instead (for example from an environment variable or the original config file). '
        + '/ 密钥不出门：这次调用里有 [REDACTED:…] 占位符，它代表一个没给模型看的密钥，写进去会出错。请改成在运行时读取（比如环境变量或原配置文件）。',
    }
  })
}
