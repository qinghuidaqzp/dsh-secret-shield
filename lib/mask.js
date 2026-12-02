/**
 * Find credentials in text and replace them with placeholders. Precision over
 * recall: only well-known token formats and values assigned to clearly
 * secret-named keys are touched, so ordinary output stays intact.
 * Pure; no harness imports.
 * @module dsh-secret-shield/lib/mask
 */

/** Placeholders this plugin writes look like `[REDACTED:api-key]`. */
export const PLACEHOLDER = /\[REDACTED:[a-z-]+\]/

/**
 * Token formats. `keep` characters of the match stay visible so a reader can
 * tell which key it was; `group` masks only that capture group.
 * @type {{ kind: string, re: RegExp, keep?: number, group?: number }[]}
 */
export const FORMATS = [
  { kind: 'private-key', re: /-----BEGIN ((?:[A-Z0-9]+ )*)PRIVATE KEY-----[\s\S]*?-----END \1PRIVATE KEY-----/g },
  { kind: 'api-key', re: /\bsk-(?:ant-|proj-|or-)?[A-Za-z0-9_-]{20,}/g, keep: 5 },
  { kind: 'github-token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/g, keep: 6 },
  { kind: 'gitlab-token', re: /\bglpat-[A-Za-z0-9_-]{20,}/g, keep: 8 },
  { kind: 'aws-key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, keep: 4 },
  { kind: 'google-key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g, keep: 4 },
  { kind: 'slack-token', re: /\bxox[abprs]-[0-9A-Za-z-]{10,}/g, keep: 5 },
  { kind: 'stripe-key', re: /\b(?:sk|rk)_live_[0-9A-Za-z]{16,}/g, keep: 8 },
  { kind: 'aliyun-key', re: /\bLTAI[0-9A-Za-z]{12,30}\b/g, keep: 4 },
  { kind: 'tencent-key', re: /\bAKID[0-9A-Za-z]{13,40}\b/g, keep: 4 },
  { kind: 'huggingface-token', re: /\bhf_[A-Za-z0-9]{30,}\b/g, keep: 3 },
  { kind: 'npm-token', re: /\bnpm_[A-Za-z0-9]{36}\b/g, keep: 4 },
  { kind: 'jwt', re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, keep: 3 },
  { kind: 'webhook', re: /(open\.(?:feishu\.cn|larksuite\.com)\/open-apis\/bot\/v2\/hook\/)([A-Za-z0-9-]{16,})/g, group: 2 },
  { kind: 'webhook', re: /(oapi\.dingtalk\.com\/robot\/send\?access_token=)([A-Za-z0-9]{32,})/g, group: 2 },
  { kind: 'webhook', re: /(qyapi\.weixin\.qq\.com\/cgi-bin\/webhook\/send\?key=)([A-Za-z0-9-]{20,})/g, group: 2 },
  { kind: 'webhook', re: /(hooks\.slack\.com\/services\/)(T[A-Za-z0-9]+\/B[A-Za-z0-9]+\/[A-Za-z0-9]+)/g, group: 2 },
  { kind: 'webhook', re: /(discord(?:app)?\.com\/api\/webhooks\/\d+\/)([\w-]{30,})/g, group: 2 },
  { kind: 'password', re: /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@'"]+:)([^\s@/'"]{3,})(@)/gi, group: 2 },
]

/** Key names whose values are secrets: `DB_PASSWORD=`, `"apiKey":`, `client_secret:`. */
const SECRET_KEY = /(?:secret|passw(?:or)?d|pwd|api[_-]?key|apikey|access[_-]?key(?:[_-]?id)?|private[_-]?key|auth[_-]?token|access[_-]?token|refresh[_-]?token|bearer|credential|token)(?![a-z])/i
const NOT_SECRET_KEY = /^(?:pwd|oldpwd)$/i
/** key (optionally quoted) then = or : then a value (optionally quoted). */
const ASSIGNMENT = /(^|[\s,{;(])(["']?)([A-Za-z_][A-Za-z0-9_.-]*)\2(\s*[:=]\s*)(["']?)([^\s"'#,;}{)]+)(\5)/gm
/** Values that are references or placeholders, not secrets. */
const NOT_A_VALUE = /^(?:\$|<|%|\{\{|\*{3,}|x{4,}|\.{3}|your|change|example|placeholder|dummy|test|fake|redacted|null|none|nil|true|false|undefined|process\.env|os\.environ|env\(|import\.meta|\[REDACTED)/i

/**
 * @param {string} text
 * @param {{ keyNames?: string[], exclude?: (string|RegExp)[] }} [options]
 * @returns {{ text: string, found: { kind: string }[] }}
 */
export function mask(text, options = {}) {
  if (typeof text !== 'string' || !text) return { text, found: [] }
  const found = []
  const excluded = value => (options.exclude ?? []).some(e => (e instanceof RegExp ? e.test(value) : e === value))
  let out = text
  for (const f of FORMATS) {
    out = out.replace(f.re, (...m) => {
      const groups = m.slice(1, -2)
      if (f.group) {
        const secret = groups[f.group - 1]
        if (!secret || excluded(secret) || NOT_A_VALUE.test(secret)) return m[0]
        found.push({ kind: f.kind })
        return groups.map((g, i) => (i === f.group - 1 ? `[REDACTED:${f.kind}]` : g ?? '')).join('')
      }
      if (excluded(m[0])) return m[0]
      found.push({ kind: f.kind })
      return (f.keep ? m[0].slice(0, f.keep) + '…' : '') + `[REDACTED:${f.kind}]`
    })
  }
  const extraKeys = (options.keyNames ?? []).map(k => String(k).toLowerCase())
  out = out.replace(ASSIGNMENT, (whole, lead, q1, key, sep, q2, value, q3) => {
    const isSecretKey = (SECRET_KEY.test(key) && !NOT_SECRET_KEY.test(key)) || extraKeys.includes(key.toLowerCase())
    if (!isSecretKey || value.length < 6 || /^\d+$/.test(value) || /^[./~]/.test(value) || NOT_A_VALUE.test(value) || PLACEHOLDER.test(value) || excluded(value)) return whole
    const kind = /passw|pwd/i.test(key) ? 'password' : 'secret'
    found.push({ kind })
    return `${lead}${q1}${key}${q1}${sep}${q2}[REDACTED:${kind}]${q3}`
  })
  return { text: out, found }
}

/** "api-key ×2, password ×1" */
export function summarize(found) {
  const counts = new Map()
  for (const f of found) counts.set(f.kind, (counts.get(f.kind) ?? 0) + 1)
  return [...counts].map(([k, n]) => `${k} ×${n}`).join(', ')
}
