# dsh-secret-shield · 密钥不出门

[English](README.en.md) | 中文

DeepSeek Harness（`dsh`）插件：**Agent 读到的密钥，在发给模型之前先遮住。**

Agent 干活时经常顺手读 `.env`、配置文件，或者跑一条会把环境变量打印出来的命令。这些输出会原样发给模型服务商，也会写进本地的会话记录。dsh 自带的密钥遮罩只遮界面上的显示，模型收到的仍是原文。

装上密钥不出门后，每个工具结果在交给模型之前都会过一遍，密钥被换成占位符。比如 Agent 执行 `cat .env`，模型实际看到的是：

```
DEEPSEEK_API_KEY=sk-f0…[REDACTED:api-key]
DB_PASSWORD=[REDACTED:password]
DATABASE_URL=postgres://shop:[REDACTED:password]@db.internal:5432/shop
FEISHU_WEBHOOK=https://open.feishu.cn/open-apis/bot/v2/hook/[REDACTED:webhook]
APP_NAME=shop
PORT=3000
```

上面是在测试环境里用假密钥实际跑出来的结果。插件还会在这段输出后面附一句说明，告诉模型这里有密钥被遮住了；需要用的话，应该让程序运行时从环境变量或原文件读取。

## 会遮哪些内容

| 类别 | 例子 |
|---|---|
| 模型服务的 API Key | DeepSeek、OpenAI、Anthropic、OpenRouter 的 `sk-…` |
| 代码托管与包管理令牌 | GitHub `ghp_…`、`github_pat_…`，GitLab `glpat-…`，npm `npm_…`，Hugging Face `hf_…` |
| 云服务密钥 | AWS `AKIA…`，Google `AIza…`，阿里云 `LTAI…`，腾讯云 `AKID…`，Stripe `sk_live_…`，Slack `xox…` |
| 私钥 | `-----BEGIN … PRIVATE KEY-----` 整段 |
| JWT | `eyJ….eyJ….…` |
| 机器人 webhook | 飞书、钉钉、企业微信、Slack、Discord 地址里的密钥部分 |
| 网址里的密码 | `postgres://用户:密码@主机` 里的密码 |
| 名字像密钥的配置项 | `.env`、YAML、JSON、代码里 `PASSWORD`、`SECRET`、`TOKEN`、`API_KEY`、`ACCESS_KEY`、`PRIVATE_KEY` 这类键后面的值 |

为了不误伤，下面这些不会遮：引用和占位写法（`${API_KEY}`、`<your-key>`、`changeme`、`process.env.X`），纯数字（`max_tokens: 128000`），路径（`PWD=/Users/…`、`PRIVATE_KEY_PATH=./keys/dev.pem`），git 提交号，以及 `author`、`tokenizer` 这类只是带了相似字母的词。

## 防止占位符被写回去

如果 Agent 想把 `[REDACTED:…]` 原样写进文件或命令（比如把遮住的 `.env` 复制成新文件），插件会拦下这次调用，并告诉它改成运行时读取，免得生成一个坏掉的配置。这一项可以用 `blockPlaceholderWrites` 关掉。

## 它怎么做

- `tools/post-execute`：改写工具结果里给模型看的文字部分。dsh 存到磁盘上的会话记录，存的也是遮住后的内容。
- `tools/pre-execute`：检查调用参数里有没有占位符。dsh 自己的规则先决定，插件只会多拦，不会放行 dsh 本来要拦的调用。
- 插件不改变工具真正做了什么：`cat .env` 照样读了文件，只是模型看不到密钥。

测试时，同样让 Agent 读一份带 4 个假密钥的 `.env`：不装插件，4 个都原样到了模型那里；装上之后一个都没有，会话记录里也没有。

## 安装

需要 dsh ≥ 0.2.0，在 0.2.2-rc.1 和 0.2.2-rc.5 上实测过。

```bash
dsh plugin --profile web add github:qinghuidaqzp/dsh-secret-shield
```

装好后重启 dsh 即可生效，没有单独的界面。

## 配置

| 键 | 默认值 | 说明 |
|---|---|---|
| `skipTools` | `[]` | 这些工具的输出不遮 |
| `keyNames` | `[]` | 额外当作密钥的键名，例如 `MY_SERVICE_SIGNATURE` |
| `exclude` | `[]` | 不遮的值（正则），例如测试用的假密钥 |
| `blockPlaceholderWrites` | `true` | 拦下把占位符写进文件或命令的调用 |
| `note` | `true` | 遮蔽后在输出末尾附一句说明 |

## 局限

- **只管工具结果。** 你自己在消息里贴的密钥、用 `@` 引用进来的文件、`AGENTS.md`、记忆类插件注入的内容，都不经过工具，所以不会被遮。
- 按格式和键名识别，识别不出没有固定格式、键名也不像密钥的值（比如叫 `KEY2` 的一串随机字符），这类可以加进 `keyNames`。
- 需要真密钥才能完成的任务（比如"把 `.env` 里的 Key 填进这个配置"），Agent 会被引导改成从环境变量读取；如果确实要它看到原文，可以把对应的值加进 `exclude`，或者临时停用插件。
- 少数在 dsh 内部直接拿结构化结果（而不是文字输出）的工具组合，比如工作流脚本，拿到的仍是原值；交给模型的文字部分会遮。

## 开发

```bash
npm install
npm test
DSH_BIN=$(which dsh) node test/integration/run.mjs
```

端到端测试在真实的 dsh 里跑：`test/mock-messages.mjs` 是本地的 DeepSeek 替身，它让 Agent 读一份带假密钥的 `.env`，同时检查这些密钥有没有出现在发给模型的内容里，以及会话记录里；最后再试着把占位符写进文件，确认被拦下。

## 许可证

MIT
