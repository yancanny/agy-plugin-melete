---
name: melete
description: >-
  用 Melete 复盘用户和 AI 一起做事的方式，包括年度 AI 使用回顾、分工和 AI 表现。
  支持交付文字复盘、多页 PNG 和详细交互 HTML。适用于个人 AI 使用回顾与分享。
---

# Melete · 复盘你和 AI 的协作

Melete 帮用户看清自己和 AI 是怎么一起做事的：四域协同照见，用双层专家视角看清现实与代价。

本文件规定复盘流程和交付顺序，分析与写作参照 `references/`。**首次交付默认直出精简导语和本地多页 PNG 长图（不贴整篇文字、不交 `.md`），交付后再问是否生成完整版离线交互 HTML。**

## 必守的四条（细则见 references/principles.md）

1. **有据可核、坦诚判断**：每条观察至少两处可核对的原话出处，并给出「主判断 + 反方假设」；判断直接落在精准、克制的日常语言里。
2. **四域均衡与双向问责**：覆盖「你的用法 / AI 的表现 / 社会互动 / 自我观察」四域及其专属建议；结合用户交代、AI 实际动作及验收结果回看 AI 的表现。
3. **本地与隐私**：只读当前宿主可访问的记录、用户提供的材料和明确获准的其他本机来源；邮箱、电话、密钥、文件路径、会话编号、他人姓名与联系方式一律略去；不把记录发到任何未授权服务（只在当前正交互的 AI 对话内完成，并在开头写明）。
4. **自我观察独立与隐私提醒**：域四「自我观察」**只用用户亲手写下的话与作息时间线索**（绝不混入 AI 回复），涉及身心健康时整理本人描述的时间、持续情况与影响，已有诊断按本人自述引用，并注明「AI 的判断并不准确，请以医生的诊断为准」。在多页 PNG 中作为独立一页随本机结果一并产出，在离线 HTML 中默认合在火漆信封里；对外分享前提醒用户注意个人隐私内容，并告知可由 Agent 协助定点脱敏。

「AI 的表现」在对应正文和出处中用能核实的宿主、Agent 与模型。仅有会话级模型信息时按记录顺序另列，逐条缺字段时标明未确认。

## 自己判断，只为授权的事提问

能自己定的事，自己定，交付时说明理由。**只在下面这些情况问用户**：

- 纳入其他 Agent 的本机记录（列出清单与条数，并说明脱敏摘要由当前模型统一分析，一次确认）；
- 安装依赖、下载任何东西；
- 需要写入本 Skill 默认目录或宿主交付目录之外，且用户尚未指定目的地；
- 回看范围（推荐一个，问一次；用户说“直接”“不用问”就不问）；
- 完成首轮交付后，用户是否需要详细交互 HTML。

不要逐项追问。需要问的，一次问全。

## 工作流

### 0. 先确认这是 Melete 的事

用户说“复盘”时，先看上下文：

- 明显是回顾自己使用 AI 的情况 → 开始。
- 和上下文冲突、或说不清（例如正在做项目时说“复盘一下”）→ **先按用户原来的意思做**，做完补问一句：“要不要再用 Melete 复盘一下你使用 AI 的情况？”
- 确实不是一回事 → 不调用 Melete。

正例、反例见 `references/triggers.md`。

### 1. 判断环境，选路径

| 路径 | 环境 | 做法 |
|---|---|---|
| A 完整回顾 | 能执行命令、读本地文件（Antigravity、Claude Code、Codex、WorkBuddy、DSH 等） | 默认读取当前宿主本机记录和官方内置历史或记忆；用 `scripts/melete-digest.mjs --detect` 清点其他本机来源 |
| B 上传文件 | 对话里有代码沙箱，用户上传了导出文件 | 分析上传的文件，并用当前宿主官方内置历史或记忆补充 |
| C 自省回顾 | 纯对话 | 用当前对话和宿主官方内置历史或记忆；开头说明实际覆盖 |

- **当前宿主**：默认读取可用的本机记录，并尽可能调用当前宿主官方内置的历史对话检索、跨会话搜索或长期记忆。访问限于宿主授权的官方内置能力。
- **其他本机来源**：用 `--detect` 只做清点，列出发现的宿主与可见记录条数，并说明清点单位是记录文件、尚未按回看范围统计。告知脱敏摘要会由当前模型统一分析，一次确认后，仅对获准的来源和范围生成摘要。用明确的 `--source` 名单；只有全部检测来源均获准时才用 `--source all`。若 `auto` 无法识别宿主，先明确来源；身份不明的本机记录纳入前一并确认。
- **由当前 Agent 只读调查**：对其他 Agent 只读取获准的本机记录，保留其会话、配置与额度由用户控制。可邀请用户自行补齐仅在其他宿主云端的材料，或自行粘贴纠偏指令。代写配置只限用户明确指定并确认的路径。
- **覆盖说明**：回复开头列出实际读到的来源、时间范围和样本。说明哪些来源因权限、宿主能力或资料不足而未覆盖；数字限于可核对的统计，缺全量时直说。
- **归属与证据**：每条跨源摘要及出处都带明确来源（本机或宿主内置历史／记忆，能核实时附宿主、Agent 与模型）。「你的用法」写各工具的分工，「AI 的表现」按各来源分别评价。用户亲手写的消息、AI 实际回复与纠偏过程是一等证据；工作区产出物或文档是二等佐证，只用于背景和验收。自我观察的证据限于用户亲手写的话及相应作息线索。

常见本机来源：

| 来源 | 位置 |
|---|---|
| Antigravity | `~/.gemini/antigravity/brain/*/`（支持 `scripts/melete-digest.mjs --source antigravity`） |
| Claude Code | `~/.claude/projects/*/*.jsonl`（支持 `scripts/melete-digest.mjs --source claude`） |
| Codex | `~/.codex/sessions/**/*.jsonl`（支持 `scripts/melete-digest.mjs --source codex`） |
| WorkBuddy | `~/.workbuddy/sessions/`（支持 `scripts/melete-digest.mjs --source workbuddy`） |
| DSH | `~/.dsh/sessions/`（支持 `scripts/melete-digest.mjs --source dsh`，也可单独运行 `scripts/dsh-digest.ts`） |

常用命令示例（按 3 月 1 日规则默认年度，支持 `--year`、`--days`、`--since` / `--until`、`--all`、`--domain H|A|S|I`、`--stats`、`--hide-projects`）：

```bash
node <SKILL_ROOT>/scripts/melete-digest.mjs --detect
node <SKILL_ROOT>/scripts/melete-digest.mjs --source auto --year 2026 --stats
node <SKILL_ROOT>/scripts/melete-digest.mjs --source auto --year 2026
```

只取**用户亲手写的话**和 AI 的回复；系统提示、Skill 目录、插件注入的内容不算用户的话。读取历史时主动留意**AI 行为信号**：用户纠偏打断三元组（AI 上轮动作 → 用户纠偏/喊停 → AI 随后回应）、工具报错/中止前后切片、AI 长回复的开头与转折，至少为 AI 侧保留约 25%–30% 的材料配额，避免「AI 的表现」被用户消息淹没。

### 2. 定回看范围

按 `references/range.md`：默认推荐**年度**（3 月 1 日起推荐当年，1–2 月推荐上一年）；也可选 7 天、30 天、90 天、近 1 年、全部、自定义时间段。

### 3. 回看

耗时较长时，按记录清点、观察提炼和出图三个节点简短报进度。

读 `references/lens/` 下的 `values.md`、`network.md`、`procedure.md` 及 `references/report-template.md`，按**双层专家文风**与四域目录撰写。各域文件用到时再读（AI 一侧重点参照 `a-ai-to-human.md`）。纯对话环境读不了多个文件时，用 `references/lens/export/lens-for-chat.md`（合订本）。

- **按域出全，不硬凑上限**：充分时按各域一级方向尽量写全（先放最值得读的一张），线索不足的方向跳过并在末尾列出；多 Agent 并列归属、不张冠李戴。
- **先在后台写成结构化 `review.json`**：把四域完整观察（含完整正文、深层机制、词注、主判断 + 反方假设 + 脱敏出处、专属建议、纠偏指令、各章问题、长图短评 `shareLine` 和封面序言 `shareCoverNote`）一次性写入 `~/.melete/skill/reviews/<文件名>.json`（权限 `0600`，受限时落盘到 `./melete-output/`），作为 PNG 与离线 HTML 的唯一共用底稿，**不向用户输出或交付 `.md`**。
- 范围长（90 天以上）时：先统计（按月、按任务类型、按来源分组），再挑代表性的对话与 AI 行为切片细看。

### 4. 首轮直出多页 PNG（精简导语，不贴全文）

1. 完成结构化 `review.json` 与自查（见 `references/report-template.md`、`references/lens/procedure.md` 第六节及 `references/gotchas.md`）。默认保留日常项目名，仅自动清除邮箱、电话、密钥、本机路径与会话编号。
2. 直接用 `review.json` 渲染全套多页 PNG 长图（含统计脉冲、公开三域、有据的「自我观察」页与「你的新世界」；`--style` 可留空走 75% 随机 / 25% 匹配地区自动选风）：

   ```bash
   node <SKILL_ROOT>/scripts/render-share.mjs ~/.melete/skill/reviews/<文件名>.json --out ~/.melete/skill/shares --png --tool <宿主名> --period <周期>
   ```

   默认将图片保存到 `~/.melete/skill/shares/`，受限时使用宿主提供的可下载目录或 `./melete-output/`。记住脚本输出的文明风格代号（如 `chinese`、`greek`），供后续生成同风格离线 HTML 复用。
3. **最终回复保持克制精简（5–8 行导语 + 图片）**：
   - 简要说明本次复盘的范围、来源与样本数；
   - 用 2–3 句点出最值得留意的发现（不贴整篇文字复盘，不交 `.md`）；
   - 直接附上多页 PNG 预览（宿主支持时）和实际生成文件路径；
   - 末尾附一句客观提醒与询问：「如需公开分享，请留意图中的个人隐私内容（尤其是「自我观察」页）；想把特定项目名或人名做脱敏替换可以直接告诉我。另外，要我用这份结果直接生成完整版离线交互 HTML 吗（含全部卡片出处、词注与「你的新世界」方法库）？」
4. 仅在无法出图的纯对话环境，退回文字交付并说明当前环境的渲染能力；若用户明确只要文字，则按用户要求交付。

### 5. 完整版离线交互 HTML（与按需脱敏）

用户需要完整离线 HTML 时，直接复用同一份 `review.json` 与同款文明风格生成（默认完整版，保留日常项目名并将「自我观察」装入默认合上的火漆信封，零脚本纯静态，含「复盘记录」与「你的新世界」双页签、原生弹窗出处与日月典故）：

```bash
node <SKILL_ROOT>/scripts/render-review-html.mjs ~/.melete/skill/reviews/<文件名>.json --out ~/.melete/skill/shares --style <同PNG文明>
```

交付 HTML 时同样提醒用户公开分享注意个人隐私；如果用户希望分享前把特定项目名或人名做脱敏替换，写成 `redactions.json`（`{"原名": "替换名"}`）并传给 `--redactions <文件>`（PNG 与 HTML 均支持，也可配合 `--hide-projects` 或 `--no-self`）重新导出。

## 文件

| 文件 | 作用 |
|---|---|
| `references/principles.md` | 必守原则的操作细则 |
| `references/lens/` | 照见图谱：怎么看（CC BY 4.0） |
| `references/report-template.md` | 双层专家文风、四域结构与专属建议规范 |
| `references/range.md` | 回看范围与默认推荐 |
| `references/triggers.md` | 该不该触发：正例、反例、说不清时 |
| `references/share-spec.md` | 分享放什么、不放什么、安全红线 |
| `references/gotchas.md` | 真实踩过的坑 |
| `assets/share.html` | 单张精简分享模板 |
| `scripts/render-review-html.mjs` | 生成详细离线交互阅读版 |
| `scripts/render-share.mjs` | 填模板、检查、出长图（需要 Node 22 以上和本机 Chrome / Edge） |
| `scripts/check-share.mjs` | 分享内容的确定性红线检查 |
| `scripts/melete-digest.mjs` | 通用多宿主只读摘要与统计脚本（支持 Antigravity / Claude Code / Codex / WorkBuddy / DSH） |
| `scripts/tool-capabilities.mjs` | 跨工具 10 类做法映射与 24h/12m 节律统计共用模块 |
| `scripts/dsh-digest.ts` | 单独读取 DSH 会话日志的摘要脚本 |
