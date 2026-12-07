---
name: melete
description: Melete 复盘：回看用户和 AI 一起做事的方式，生成“你的 Melete”复盘，并可导出排版好的分享长图与 HTML。触发场景：(1) 用户说“复盘”“回顾”“年度复盘”“Melete”，且指的是回顾自己使用 AI 的情况；(2) 用户想看自己这段时间怎么用 AI、和 AI 怎么分工；(3) 用户想把复盘做成长图或 HTML 分享。不用于：项目复盘、会议复盘、工作总结、比赛或投资复盘等与“使用 AI”无关的回顾（说不清时见 references/triggers.md）。English: review how the user works with AI; share as a long image or HTML.
---

# Melete · 复盘你和 AI 的协作

Melete 帮用户看清自己和 AI 是怎么一起做事的：四域协同照见，用双层专家视角看清现实与代价。

本文件只管**流程和决策**。怎么看、怎么写，以 `references/` 为准；分享的版式一律用 `assets/share.html`，**不要凭记忆手写**。

## 必守的四条（细则见 references/principles.md）

1. **有据可核、坦诚判断**：每条观察至少两处可核对的原话出处，并给出「主判断 + 反方假设」；判断直接落在精准、克制的日常语言里。
2. **四域均衡与双向问责**：覆盖「你的用法 / AI 的表现 / 社会互动 / 自我观察」四域及其专属建议；AI 自己也在镜子里，如实对照它的言行、过度拒绝、家长主义、不听劝与执行越位。
3. **本地与隐私**：只读用户同意纳入的记录；邮箱、电话、密钥、文件路径、会话编号、他人姓名与联系方式一律略去；不把记录发到任何未授权服务（只在当前正交互的 AI 对话内完成，并在开头写明）。
4. **自我观察不外传**：域四「自我观察」单独收在信封/折叠区，**只用用户亲手写下的话与作息时间线索**（绝不混入 AI 回复），默认不写出；用户说“打开”才展开，不存明文文件，永不进公共总评、导出与分享；涉及身心健康时，整理本人描述的时间、持续情况和影响；已有诊断按本人自述引用。

「AI 的表现」在对应正文和出处中用能核实的宿主、Agent 与模型。仅有会话级模型信息时按记录顺序另列，逐条缺字段时标明未确认。

## 自己判断，只为授权的事提问

能自己定的事，自己定，交付时说明理由。**只在下面这些情况问用户**：

- 读取对话记录的来源（第一次列出找到的来源，问一次“都纳入吗”）；
- 安装依赖、下载任何东西；
- 把文件写到 `~/.melete/skill/` 之外或工作目录之外（默认优先写 `~/.melete/skill/reviews/` 与 `~/.melete/skill/shares/`，第一次写入前请用户确认一次）；
- 回看范围（推荐一个，问一次；用户说“直接”“不用问”就不问）；
- 长图做好后，要不要再给一份 HTML。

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

### 3. 回看（每约 25% 主动报一次进度，缓解等待）

整个复盘与出图过程中，在以下 4 个节点简短向用户汇报一次当前进度（每条一两句话，不啰嗦）：
- **25%**：已完成本机记录读取与统计（交代范围、会话数与抽样情况）；
- **50%**：已完成四域观察提炼（简述各域照出的核心方向数）；
- **75%**：已完成总评、文学性封面序言（`shareCoverNote`）、每卡精简句（`shareLine`）与方法库匹配校验；
- **100%**：已优先输出多页长图 PNG 并交代保存路径。

读 `references/lens/` 下的 `values.md`、`network.md`、`procedure.md` 及 `references/report-template.md`，按**双层专家文风**与四域目录撰写。各域文件用到时再读（AI 一侧重点参照 `a-ai-to-human.md`）。纯对话环境读不了多个文件时，用 `references/lens/export/lens-for-chat.md`（合订本）。

- **按域出全，不硬凑上限**：充分时按各域一级方向尽量写全（先放最值得读的一张），线索不足的方向跳过并在末尾列出；多 Agent 并列归属、不张冠李戴。
- **第一轮保持克制与专注**：只产出纯判断复盘（含四域观察、专属建议、各章的问题及一个公共总览问题），**不配古文明名言、不强加高亮重点、不写朋友圈文案**。
- 范围长（90 天以上）时：先统计（按月、按任务类型、按来源分组），再挑代表性的对话与 AI 行为切片细看。

### 4. 交付复盘

- 在对话里给出完整复盘（骨架见 `references/report-template.md` 与 `lens/procedure.md` 第五节）。
- 能写文件且用户授权写入 `~/.melete/skill/` 时，将公共三域与总评 Markdown 存至 `~/.melete/skill/reviews/melete-{起}-{止}.md`（**不要写入源码或项目工作区的 `./melete/` 目录**；若宿主沙箱禁止写入工作目录外，则退回 `./melete-output/melete-{起}-{止}.md` 并提醒勿提交 Git）。
- **域四「自我观察」只放信封/折叠提示**；每次用户明确说“打开”才在当前对话写出（含「健康与心理提示」及本章问题），**永不存明文文件**。
- 交出前跑一遍 `lens/procedure.md` 第六节自查，并对照 `references/gotchas.md`。
- 结尾可以平静地提一句“想要分享长图或提炼重点时说一声”，**只提一次**。

### 5. 优先输出多页长图（输出前一次确认，输出后再问详细交互 HTML）

按 `references/share-spec.md`（**只基于第一步已产出的复盘文本加工，不重读原始聊天记录**）：

1. 动笔写 `share.json` 前，先向用户发出简短的**单次确认清单**（将输出的 5–6 张图、本次自动抽中的古文明风格——按 **75% 随机 / 25% 匹配用户地区** 挑选、是否含第 ⑤ 页自我观察、是否隐藏项目名/显示已核实来源）。用户确认一次后即直接执行，不再反复追问。
2. 优先生成多页 2x PNG 长图（默认输出至 `~/.melete/skill/shares/`，受限沙箱退回 `./melete-output/`）：

   ```bash
   node <SKILL_ROOT>/scripts/render-share.mjs share.json --out ~/.melete/skill/shares --png --tool <宿主名> --period <周期>
   ```

   脚本自动按 75/25 规则或 `--style` 选用八大古文明风格，并用 `scripts/check-share.mjs` 校验隐私与静态安全红线。
3. 没有可用浏览器时，脚本会说明并写出自包含 HTML；这时用浏览器或截图工具把 HTML 截成长图。
4. **多页长图交付后，再问一句**：“要我也生成一份完整的 HTML 吗？HTML 里可以跳转章节、展开词注和出处。”如果确认本次报告里有值得提醒的一两个人名或项目名，接着说：“报告里提到了「实际名称」和「实际名称」，如果希望我匿名化这些名字，告诉我一声就行。”只报已在报告中出现的名称，没有就省略这句。
   - 用户已经明确要求 HTML，或回复“生成”，直接基于第一步已产出的完整复盘 JSON 生成。保留总评、判断依据、词注、出处原话和各章收束。自我观察按本次显式选择处理。
   - 用户点名匿名化时，使用 `--redactions <文件>`。文件使用“原名 → 替换文字”的 JSON 对象，替换覆盖正文和折叠出处，保留原话其余文字。匿名化清单留在临时工作目录。

   ```bash
   node <SKILL_ROOT>/scripts/render-review-html.mjs review.json --out ~/.melete/skill/shares
   ```

不能执行命令的环境：照 `assets/share.html` 里的注释手工填空，再逐条对照 `references/share-spec.md` 末尾的检查清单。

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
| `assets/share.html` | 分享长图与 HTML 的唯一模板 |
| `scripts/render-share.mjs` | 填模板、检查、出长图（需要 Node 22 以上和本机 Chrome / Edge） |
| `scripts/check-share.mjs` | 分享内容的确定性红线检查 |
| `scripts/melete-digest.mjs` | 通用多宿主只读摘要与统计脚本（支持 Antigravity / Claude Code / Codex / WorkBuddy / DSH） |
| `scripts/tool-capabilities.mjs` | 跨工具 10 类做法映射与 24h/12m 节律统计共用模块 |
| `scripts/dsh-digest.ts` | 单独读取 DSH 会话日志的摘要脚本 |
