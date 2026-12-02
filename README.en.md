# dsh-secret-shield

English | [中文](README.md)

A DeepSeek Harness (`dsh`) plugin: **secrets the agent reads are masked before the model sees them.**

Agents routinely read `.env` and config files, or run commands that print the environment. That output goes to the model provider as it is, and into the local session log. dsh's built-in secret mask only changes what the UI draws; the model still receives the original text.

With Secret Shield, every tool result is scanned before it goes to the model, and secrets are replaced with placeholders. When the agent runs `cat .env`, for example, the model actually receives:

```
DEEPSEEK_API_KEY=sk-f0…[REDACTED:api-key]
DB_PASSWORD=[REDACTED:password]
DATABASE_URL=postgres://shop:[REDACTED:password]@db.internal:5432/shop
FEISHU_WEBHOOK=https://open.feishu.cn/open-apis/bot/v2/hook/[REDACTED:webhook]
APP_NAME=shop
PORT=3000
```

That is real output from a test run with fake secrets. The plugin also appends a short note telling the model that secrets were masked here and that, if one is needed, the program should read it at run time from an environment variable or the original file.

## What gets masked

| Category | Examples |
|---|---|
| Model service API keys | DeepSeek, OpenAI, Anthropic and OpenRouter `sk-…` |
| Code hosting and package tokens | GitHub `ghp_…` and `github_pat_…`, GitLab `glpat-…`, npm `npm_…`, Hugging Face `hf_…` |
| Cloud keys | AWS `AKIA…`, Google `AIza…`, Alibaba Cloud `LTAI…`, Tencent Cloud `AKID…`, Stripe `sk_live_…`, Slack `xox…` |
| Private keys | whole `-----BEGIN … PRIVATE KEY-----` blocks |
| JWTs | `eyJ….eyJ….…` |
| Bot webhooks | the secret part of Feishu/Lark, DingTalk, WeCom, Slack and Discord webhook URLs |
| Passwords in URLs | the password in `postgres://user:password@host` |
| Secret-named settings | values of keys such as `PASSWORD`, `SECRET`, `TOKEN`, `API_KEY`, `ACCESS_KEY`, `PRIVATE_KEY` in `.env`, YAML, JSON or code |

To avoid false alarms these are left alone: references and placeholders (`${API_KEY}`, `<your-key>`, `changeme`, `process.env.X`), plain numbers (`max_tokens: 128000`), paths (`PWD=/Users/…`, `PRIVATE_KEY_PATH=./keys/dev.pem`), git commit hashes, and words that merely contain similar letters such as `author` or `tokenizer`.

## Keeping placeholders out of files

If the agent tries to write a `[REDACTED:…]` placeholder into a file or command (for example copying the masked `.env` to a new file), the call is denied with advice to read the secret at run time instead, so no broken config is produced. Turn this off with `blockPlaceholderWrites`.

## How it works

- `tools/post-execute`: rewrites the text of each tool result that goes to the model. The session log dsh writes to disk stores the masked text too.
- `tools/pre-execute`: checks call arguments for placeholders. dsh's own rules decide first; the plugin only adds denials and never allows a call dsh would stop.
- What the tool actually does is unchanged: `cat .env` still reads the file; the model just does not see the secrets.

In testing, the agent read a `.env` with four fake secrets: without the plugin all four reached the model; with it, none did, and none were in the session log.

## Install

Requires dsh 0.2.0 or later; tested on 0.2.2-rc.1 and 0.2.2-rc.5.

```bash
dsh plugin --profile web add github:qinghuidaqzp/dsh-secret-shield
```

Restart dsh and it is active; there is no separate UI.

## Configuration

| Key | Default | Meaning |
|---|---|---|
| `skipTools` | `[]` | tools whose output is not masked |
| `keyNames` | `[]` | extra key names to treat as secrets, e.g. `MY_SERVICE_SIGNATURE` |
| `exclude` | `[]` | values never masked (regular expressions), e.g. fake keys used in tests |
| `blockPlaceholderWrites` | `true` | deny calls that would write a placeholder into a file or command |
| `note` | `true` | append a short note after masked output |

## Limits

- **Only tool results are covered.** Secrets you paste into a message, files attached with `@`, `AGENTS.md`, and content injected by memory plugins do not pass through tools and are not masked.
- Detection is by format and key name. A value with no known format under an unremarkable key name (say a random string called `KEY2`) is not recognised; add such names to `keyNames`.
- Tasks that need the real secret (for example "put the key from `.env` into this config") are steered towards reading it from the environment; if the model really must see a value, add it to `exclude` or disable the plugin for that task.
- A few tool combinations inside dsh that consume structured results directly rather than text, such as workflow scripts, still receive the original values; the text given to the model is masked.

## Development

```bash
npm install
npm test
DSH_BIN=$(which dsh) node test/integration/run.mjs
```

The end-to-end test runs in a real dsh: `test/mock-messages.mjs` is a local DeepSeek stand-in that makes the agent read a `.env` of fake secrets and reports whether any of them appear in what is sent to the model; the test also checks the session log, then tries to write a placeholder into a file and expects it to be refused.

## License

MIT
