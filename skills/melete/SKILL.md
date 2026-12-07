---
name: melete
description: >-
  用 Melete 复盘用户和 AI 一起做事的方式，包括年度 AI 使用回顾、分工和 AI 表现。
  支持交付文字复盘、多页 PNG 和详细交互 HTML。适用于个人 AI 使用回顾与分享。
---

# Melete · 复盘你和 AI 的协作

Melete 帮用户看清自己和 AI 是怎么一起做事的：四域协同照见，用双层专家视角看清现实与代价。

本文件规定复盘流程和交付顺序，分析与写作参照 `references/`。**首次交付默认在同一轮给出完整文字复盘和本地多页 PNG，交付后再问是否需要详细交互 HTML。**

## 必守的四条（细则见 references/principles.md）

1. **有据可核、坦诚判断**：每条观察至少两处可核对的原话出处，并给出「主判断 + 反方假设」；判断直接落在精准、克制的日常语言里。
2. **四域均衡与双向问责**：覆盖「你的用法 / AI 的表现 / 社会互动 / 自我观察」四域及其专属建议；结合用户交代、AI 实际动作及验收结果回看 AI 的表现。
3. **本地与隐私**：只读用户同意纳入的记录；邮箱、电话、密钥、文件路径、会话编号、他人姓名与联系方式一律略去；不把记录发到任何未授权服务（只在当前正交互的 AI 对话内完成，并在开头写明）。
4. **自我观察不外传**：域四「自我观察」单独收在信封/折叠区，**只用用户亲手写下的话与作息时间线索**（绝不混入 AI 回复），默认不写出；用户说“打开”才展开，不存明文文件，永不进公共总评、导出与分享；涉及身心健康时，整理本人描述的时间、持续情况和影响；已有诊断按本人自述引用。

「AI 的表现」在对应正文和出处中用能核实的宿主、Agent 与模型。仅有会话级模型信息时按记录顺序另列，逐条缺字段时标明未确认。

## 自己判断，只为授权的事提问

能自己定的事，自己定，交付时说明理由。**只在下面这些情况问用户**：

- 读取对话记录的来源（第一次列出找到的来源，问一次“都纳入吗”）；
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
| A 完整回顾 | 能执行命令、读本地文件（Antigravity、Claude Code、Codex、WorkBuddy、DSH 等） | **装在哪个 Agent 里，就默认优先复盘当前 Agent 自己的本机历史**；用 `scripts/melete-digest.mjs` 先 `--detect` 清点，再按选定来源与范围生成摘要 |
| B 上传文件 | 对话里有代码沙箱，用户上传了导出文件 | 分析上传的文件 |
| C 自省回顾 | 纯对话 | 只用平台记忆和当前对话；开头写明“这次只能看到 AI 记得的部分，覆盖范围有限” |

路径 A 里默认优先读取当前宿主自己的会话目录；仅当用户主动希望一并复盘其他工具，或当前宿主没有本地记录时，再列出检测到的其他来源请用户确认（首次列出并一次问全）。`auto` 无法识别宿主时，先用 `--detect` 列出来源并确认，再传入明确的 `--source`。常见来源位置（会随版本变化，可先用 `node <SKILL_ROOT>/scripts/melete-digest.mjs --detect` 侦测）：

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
- **先写文字复盘**：完成观察、专属建议、各章问题及总览问题，再从公共三域提炼图片内容。
- 范围长（90 天以上）时：先统计（按月、按任务类型、按来源分组），再挑代表性的对话与 AI 行为切片细看。

### 4. 同一轮交付文字复盘和图片

1. 完成报告和自查（见 `references/report-template.md`、`references/lens/procedure.md` 第六节及 `references/gotchas.md`）。自我观察只放信封提示，用户说「打开」时才在当前对话展开。
2. 将已完成的公共三域写成多页 `share.json`（`deck: true`），按 [图片规范](references/share-spec.md) 直接渲染。在本机或宿主支持的沙箱中执行。采用默认设置及保存位置即可开始。

   ```bash
   node <SKILL_ROOT>/scripts/render-share.mjs share.json --out ~/.melete/skill/shares --png --hide-projects --tool <宿主名> --period <周期>
   ```

   默认将图片保存到 `~/.melete/skill/shares/`，受限时使用宿主提供的可下载目录或 `./melete-output/`。临时输入使用宿主临时目录。保留文字文件时，公共三域与总评 Markdown 存在 `~/.melete/skill/reviews/` 或同一回退目录，便于后续生成 HTML。
3. 在最终消息里一起交付完整文字、图片预览（宿主支持时）和实际生成文件的链接。检查 PNG 可打开且页数符合有效章节。照用户明确指定的格式交付，例如只要文字时直接交付报告。
4. PNG 渲染受限时，优先用宿主已有的浏览器截图能力渲染脚本生成的本地页面；只能生成静态分享 HTML 时，附上该文件并说明实际格式。纯对话环境交付文字，并说明当前环境的渲染能力。

### 5. 交付后询问详细交互 HTML

在文字与图片交付的消息末尾问一次：「要我也生成一份完整的 HTML 吗？可以跳转章节、展开词注和出处。」用户明确要求 HTML 时，复用本次公共报告，在首轮默认产物准备好之后生成。

将本次公共报告写成 `review.json`，保留总评、各章收束、判断依据、词注和脱敏后的出处。用户指定匿名化时，把名称映射交给 `--redactions <文件>`。HTML 保存到同一导出目录。

```bash
node <SKILL_ROOT>/scripts/render-review-html.mjs review.json --out ~/.melete/skill/shares
```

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
