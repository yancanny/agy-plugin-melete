---
name: melete
display_name: Melete 复盘
display_name_en: Melete Debrief
description: >-
  用 Melete 复盘你和 AI 一起做事的方式。适用于用户主动要求回顾 AI 协作、
  做年度或指定时段的 AI 使用回顾，或回看自己的用法和 AI 的表现。
  Use Melete when the user asks to reflect on how they worked with AI,
  debrief their AI use, run a personal AI-use retrospective,
  or review AI collaboration over a chosen period.
  Also handles explicit questions about Melete versions and exploration of its method library.
description_zh: 读你和 AI 一起做事的记录，从四个方向给出有出处的观察，并留下一个现在可以试的做法。
description_en: Reflect on how you and AI worked together, with evidence-linked observations across four domains and something concrete to try next.
examples_zh:
  - "帮我复盘最近 30 天和 AI 的协作。"
  - "回看这一年的 AI 使用，哪些判断其实该由我来做？"
  - "根据我最近的用法，推荐几条值得试试的开源方法。"
examples_en:
  - "Debrief how I worked with AI over the last 30 days."
  - "Look back on this year of AI use and what judgment I should keep."
  - "Suggest a few open-source methods worth trying from how I have been working."
version: 0.6.0
author: yancanny
metadata:
  author: yancanny
  melete-family: melete-ai-review
  melete-repository: https://github.com/yancanny/melete-skill
---

# Melete · 复盘你和 AI 的协作

Melete 帮用户看清自己和 AI 是怎么一起做事的：四域协同照见，用双层专家视角看清现实与代价。

本文件规定复盘流程和交付顺序，分析与写作参照 `references/`。**首次交付默认直出精简导语和本地多页 PNG 长图（不贴整篇文字、不交 `.md`），交付后再问是否生成完整版离线交互 HTML。**

## 必守的四条（细则见 references/principles.md）

1. **有据可核、坦诚判断**：每条观察至少一处可核对的原话出处，并给出「判断依据 + 另一种解释」。单次事件或单条线索即可成卡；用“经常、趋势、反复出现”等频率或跨时段判断时，尽量用两处以上。判断直接落在精准、克制的日常语言里。
2. **四域均衡与双向问责**：覆盖「你的用法 / AI 的表现 / 社会互动 / 自我观察」四域及其专属建议；结合用户交代、AI 实际动作及验收结果回看 AI 的表现。
3. **本地与隐私**：只读当前宿主可访问的记录、用户提供的材料和明确获准的其他本机来源；邮箱、电话、密钥、文件路径、会话编号、他人姓名与联系方式一律略去；不把记录发到任何未授权服务（只在当前正交互的 AI 对话内完成，并在开头写明）。
4. **自我观察独立与隐私提醒**：域四「自我观察」**只用用户亲手写下的话与作息时间线索**（绝不混入 AI 回复），涉及身心健康时整理本人描述的时间、持续情况与影响，已有诊断按本人自述引用，并注明「AI 的判断并不准确，请以医生的诊断为准」。在多页 PNG 中作为独立一页随本机结果一并产出，在离线 HTML 中默认合在火漆信封里；对外分享前提醒用户注意个人隐私内容，并告知可由 Agent 协助定点脱敏。
5. **输出语言跟随用户（含小众语言）**：默认使用**用户当前对话/应答所使用的语言**撰写全部判断、标题、正文与引导语；即使用户使用的是不在内置 9 种界面语言之列的小众语言，也直接用用户的语言自然输出。`Melete`、`melete-skill`、仓库名与引用的原话保持原文。生成分享图或离线 HTML 时，若用户语言不在内置语种中，设置对应的 BCP-47 `lang` 标签并通过 `labels` 字段将版块标题本地化为用户语言。

「AI 的表现」在对应正文和出处中用能核实的宿主、Agent 与模型。仅有会话级模型信息时按记录顺序另列，逐条缺字段时标明未确认。

## 自己判断，只为授权的事提问

能自己定的事，自己定，交付时说明理由。**只在下面这些情况问用户**：

- 纳入其他 Agent 的本机记录（列出清单与条数，并说明脱敏摘要由当前模型统一分析，一次确认）；
- 安装依赖、把新版写入本地 Skill；用户点名的只读来源核对按第 0 步进行；
- 需要写入本 Skill 默认目录或宿主交付目录之外，且用户尚未指定目的地；
- 回看范围（推荐一个，问一次；用户说“直接”“不用问”就不问）；
- 完成首轮交付后，用户是否需要详细交互 HTML。

不要逐项追问。需要问的，一次问全。

## 工作流

### 0. 来源与版本自检

用户说“复盘”时，先看上下文：

- 明显是回顾自己使用 AI 的情况 → 开始。
- 和上下文冲突、或说不清（例如正在做项目时说“复盘一下”）→ **先按用户原来的意思做**，做完补问一句：“要不要再用 Melete 复盘一下你使用 AI 的情况？”
- 确实不是一回事 → 不调用 Melete。

只查询 Melete 的来源、版本或更新时，也走本步，到版本说明为止。单独探索方法时直接走第 6 步。触发判断详见 `references/triggers.md`。

1. **锁定规则来源和资料来源。** 用户点名的仓库、分支、标签、提交或文件，就是本次 Melete 规则的来源。「GitHub 上的 Melete」默认指 `yancanny/melete-skill` 的 `main`。先解析为完整提交，从同一提交读取所需入口、图谱和规则，然后才读取会话正文、运行摘要或起草复盘。本地安装包仅在逐一核对本次要用的文件与该提交内容一致时可作为缓存。来源取不到时，按用户已允许的方式回退，否则请用户提供该版本文件或明确同意改用本地版。**仅要求用 GitHub 上的 Melete 时，不修改本机安装。** 有独立 Git 检出时，可运行 `node <SKILL_ROOT>/scripts/version-check.mjs --source github --candidate-dir <检出目录> --commit <已从上游核实的完整提交>`，其他仓库同时传 `--repository <GitHub HTTPS 仓库 URL>`。从连接器逐文件读取时，按固定提交直接核对。
2. **普通复盘先照常交付。** 从实际入口旁的 `manifest.json` 与图谱导出核对本机版本（可用 `scripts/version-check.mjs --inspect`）。原安装渠道能提供可信状态时，优先使用该状态。宿主和用户允许联网检查时，可顺带只读比对该渠道的公开稳定发布元数据。市场版用原市场，直接从 GitHub 安装的用官方稳定发布记录。只查询版本元数据。用户说「检查更新」时直接说明结果；普通复盘等出图后按第 4 步提醒。
3. **分别记录本次规则版本与本机安装生效状态。** manifest 缺失、无效或与图谱导出不一致时，报告「本地安装来源／Skill 版本未核实」，可单独报告从导出读到的图谱版本；普通复盘按实际采用的来源写，避免把无法核实的版本称为最新。在结果说明中分别写明「本次所用规则版本（来源、提交与图谱版本）」和「本机安装生效状态」。
4. **简化开场与范围确认。** 用户尚未指定范围且未说「直接复盘」时，显示具体年份（按运行当地日期计算），只引导用户说「开始复盘」，另提供「更多」（用户也可直接说出时间范围）：
   - 点名 GitHub 且确已核实来源时（3 月 1 日至 12 月 31 日示例）：「请说『开始复盘』。我会按 GitHub 上最新的 Melete 标准，回看 2026 年截至今天可访问的记录。可直接指定时间范围，或说『更多』查看选项。」（1–2 月则写明回看上一完整年度并附上当年截至今天的简短近况。）
   - 普通复盘按实际采用的来源写（本地版或已校验稳定版），不把无法核实的版本称为最新。
   - 用户已经明确说「直接复盘」或已指定时间范围时，直接按对应范围执行，不再额外发问。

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

常见来源（含当前宿主授权的官方内置能力）：

| 来源 | 位置 |
|---|---|
| Antigravity | `~/.gemini/antigravity/brain/*/`（支持 `scripts/melete-digest.mjs --source antigravity`） |
| Claude Code | `~/.claude/projects/*/*.jsonl`（支持 `scripts/melete-digest.mjs --source claude`） |
| Codex | `~/.codex/sessions/**/*.jsonl`（支持 `scripts/melete-digest.mjs --source codex`） |
| WorkBuddy | `~/.workbuddy/sessions/`（支持 `scripts/melete-digest.mjs --source workbuddy`） |
| DSH | `~/.dsh/sessions/`（支持 `scripts/melete-digest.mjs --source dsh`，也可单独运行 `scripts/dsh-digest.ts`） |
| 豆包工作（DoubaoWork）／豆包（Doubao） | 路径 A 优先用当前宿主获准的官方内置历史检索。豆包工作 macOS 的 Agent 工作区可从 `~/Library/Application Support/DoubaoWork/Default/.doubaowork/agent_mode/workspace/` 查找 `.sessions/*/agents/*/system/trajectory.jsonl`，确认结构和覆盖后只读。用户上传的豆包会话导出走 B；纯对话走 C，交代可用历史、记忆或当前对话的覆盖。 |

常用命令示例（按 3 月 1 日规则默认年度，支持 `--year`、`--days`、`--since` / `--until`、`--all`、`--domain H|A|S|I`、`--stats`、`--hide-projects`）：

```bash
node <SKILL_ROOT>/scripts/melete-digest.mjs --detect
node <SKILL_ROOT>/scripts/melete-digest.mjs --source auto --stats
node <SKILL_ROOT>/scripts/melete-digest.mjs --source auto
```

Code 模式可在这条命令后加 `--progress`：脚本只把「清点来源 / 读取哪个来源 · n / m / 整理摘要」写到工具日志（stderr），不调用模型；是否实时显示取决于宿主如何展示工具日志。对话里仍只用下面四句短报。

只取**用户亲手写的话**和 AI 的回复；系统提示、Skill 目录、插件注入的内容不算用户的话。读取历史时主动留意**AI 行为信号**：用户纠偏打断三元组（AI 上轮动作 → 用户纠偏/喊停 → AI 随后回应）、工具报错/中止前后切片、AI 长回复的开头与转折，至少为 AI 侧保留约 25%–30% 的材料配额，避免「AI 的表现」被用户消息淹没。

### 2. 定回看范围

按 `references/range.md`（以用户当地日期为准）：
- **3 月 1 日至 12 月 31 日**：默认回看当年 1 月 1 日至今。
- **1 月 1 日至 2 月底**：默认以上一完整年度为主，末尾再附上当年截至今天的简短近况。两段覆盖与统计严格独立，近况不混入主报告年度判断。
- 用户明确指定时间范围时，直接按给定范围执行。
- 「全部历史」收在「更多」中；报告开头说明实际覆盖与深读样本。

### 3. 回看

耗时较长时，只在四个节点各用一句短话报进度：清点完成（来源、所选范围与实际可读条数）→ 开始提炼四域 → 结构化报告写成（准备出图）→ 开始出图。每次只说一句，不逐条播报，不重复工具日志；实际数量拿不到时不要猜。

读 `references/lens/` 下的 `values.md`、`network.md`、`procedure.md` 及 `references/report-template.md`，按**双层专家文风**与四域目录撰写。各域文件用到时再读（AI 一侧重点参照 `a-ai-to-human.md`）。纯对话环境读不了多个文件时，用 `references/lens/export/lens-for-chat.md`（合订本）。

- **按域出全，不硬凑上限**：充分时按各域一级方向尽量写全（先放最值得读的一张），线索不足的方向跳过并在末尾列出；多 Agent 并列归属、不张冠李戴。
- **结果页只保留本次复盘的建议与「试试这么做」**：各域建议与本次观察、出处对应；用户写明意图且观察到可核对差距时，给出一个可以试的做法和下次回看时留意什么。结果页不另塞「你的新世界」方法卡。社区方法库统一放在离线交互 HTML 的独立「你的新世界」页签（或在用户单独探索方法时从 `references/methods.json` 本机读取）。
- **顺手找几条真正贴合这次经历的方法**：复盘时结合上面的具体协作模式和用户写下的意图，从你确实了解的 GitHub 开源项目、官方文档和高质量公开社区里，给用户准备 `methodIdeas`：每条写 `name`、`why`、`try`、`url`（确知官方地址才填，不确定就留空）。不要编造链接、星标或热度，不要假装刚联网检索；这些是可供选择的外部线索，不是已经核验的本地证据，也不能覆盖本次复盘自己的判断与建议。
- **1–2 月当年近况独立落盘**：当按默认规则附当年近况时，将其单独写入 `review.json` 的 `recentUpdate`（含独立 `year`、`range`、`stats` 与简短近况正文），不计入主年度 `meta.stats` 与四域年度判断。
- **先在后台起结构化草稿**：每张新卡分别填写事件标题 `eventTitle`、判断标题 `title`（4–16 字起伏节奏，形态自然变化，不硬套「……者」）和分析 `analysis`。四域口气区分：H 干脆副驾（个别代价/盲区卡可偶尔直白点破），A 去术语查账（可选 `polarity`），S 克制编辑，I 拆封后直白可靠伙伴（只在看得见的消耗/硬扛处略带刺痛但出于关心）。另写「为什么会这样」`mechanism`（`glossary` 默认留空）、分域双栏说明、脱敏出处、专属建议、纠偏指令、各章问题、长图短评 `shareLine`（与 `shareMoment` 三层互补：有 `shareMoment` 时不复述原话、`shareMoment` 不加“用户回复”前缀）和精简 2–3 句总评。同一次复盘请求内一并创作一份**单一版本**的**自由复盘 `freeReview`**（Prisma Max 互动万花筒：仅依据公开三域 H/A/S 的事件标题、精选脱敏短原话与现场切片，严禁包含「自我观察」；采用「直白搭档」语气，置顶 `tasteProfile` 底色主卡，**独立席位含 1 份 `selfPortrait` 自画像**——当期主笔用第一人称回应“重新读过之后你自己有什么想说的”，先从自述/简历/自问自答/搭档日记/自我评价/给未来的留言/扉页小传/辩护词中随机抽 2 个可选灵感方向，可自取昵称、画安全静态 SVG、留给未来用户或下一位 AI 的留言（仅作作品保存，由用户决定是否转交），并另存当时可核实的 `modelIdentity`（区分 `response`/`host-selected`/`platform-only`/`unknown`、主笔角色与历史参与者，缺项留空）——随机选 1 种 `layout`（`editorial` / `bento` / `masonry`），普通 `cards` 默认精选 **6–9 张**（旗舰模式 **8–12 张**，上限 16 张，材料少可少出），再**独立给 0–1 份 `memo` 便笺**——约 50–120 字，围绕一次具体合作瞬间留给用户的几句话，与普通短评 `note` 区分；稳健目标合计 8–12、旗舰 10–15。重读与导出沿用本期成品，不重抽。具体结构见 `references/report-template.md`），无需另问风格。扉页主标题从 10 种非对仗单重心结构中选 1 种（写入 `coverKind`）。脚本组装 `body`，生成 PNG 与离线 HTML 共用的 `review.json`。
- 范围长（90 天以上）时：先统计（按月、按任务类型、按来源分组），再挑代表性的对话与 AI 行为切片细看。

### 4. 首轮直出多页 PNG（精简导语，不贴全文）

1. 按 [报告模板](references/report-template.md) 脱敏并自查草稿。在可执行 Node 的宿主，**实际运行以下两条命令**，用代码组装 `body`，再校验最终文件。草稿与报告分别使用本机私有目录（草稿权限 `0600`；报告默认放 `~/.melete/skill/reviews/`，受限时用 `./melete-output/`）。

   ```bash
   node <SKILL_ROOT>/scripts/validate-review.mjs <draft.json> --assemble <review.json>
   node <SKILL_ROOT>/scripts/validate-review.mjs <review.json> --strict
   ```

   标题问题按报错的卡片位置，仅修正该卡的 `eventTitle` 或 `title` 一次，保留既有分析与其余卡片，再运行组装与复检。证据不足可用「证据不足，尚不足以判断」。仍未通过时报告该卡的校验问题，以通过的卡片生成报告；始终用判断标题交付。语义自查确认每个标题回答的是角色或类型，事件、建议与问句各在自己的栏位。脚本不可用的纯对话宿主逐卡核对，按判断标题、事件首段、一个空行、分析的顺序交付文字。
2. 直接用 `review.json` 渲染全套多页 PNG 长图（封面「我和 AI 的……」+ 自由复盘 1–4 张 + 公开三域 + 有据的「自我观察」页 + 「你的新世界」，最后一张底部附一次引导页脚；`--style` 可留空走 75% 随机 / 25% 匹配地区自动选风）：

   ```bash
   node <SKILL_ROOT>/scripts/render-share.mjs ~/.melete/skill/reviews/<文件名>.json --out ~/.melete/skill/shares --png --tool <宿主名> --period <周期>
   ```

   默认将图片保存到 `~/.melete/skill/shares/`，受限时使用宿主提供的可下载目录或 `./melete-output/`。记住脚本输出的文明风格代号（如 `chinese`、`greek`），供后续生成同风格离线 HTML 复用。
3. **最终回复保持克制精简（5–8 行导语 + 图片）**：
   - 简要说明本次复盘的范围、来源与样本数；
   - 用 2–3 句点出最值得留意的发现（不贴整篇文字复盘，不交 `.md`）；
   - 直接附上多页 PNG 预览（宿主支持时）和实际生成文件路径；
   - 末尾附一句客观提醒与询问：「如需公开分享，请留意图中的个人隐私内容（尤其是「自我观察」页）；想把特定项目名或人名做脱敏替换可以直接告诉我。另外，要我用这份结果直接生成完整版离线交互 HTML 吗（含全部卡片出处、词注与「你的新世界」方法库）？」
4. 若脚本只生成 HTML，交付实际生成的 HTML 并说明出图能力。没有可用渲染工具或用户明确只要文字时，交付文字。

**对应宿主的插件**：普通复盘交付后，若确认当前宿主对应一个已发布的专属插件，同一会话最多推荐一次。使用用户正在使用的语言，入口名称按已知的实际界面语言书写。用户直接问安装或插件时可立即答复。推荐只是一个可选入口，当前复盘照常完成。宿判断依据、链接和入口见 `references/host-plugins.md`。

**交付后的版本提示**：确认原安装渠道有兼容新版时，附一句「发现 Melete 有新版，要更新吗？」同一会话最多主动提示一次，已有本机延期记录时等下一个目标版本。无法核对时在版本详情如实记「未核对上游」。用户同意后，使用原渠道的更新入口，先保留本地编辑。宿主有安装能力时按其流程办理，否则给实际可用的入口。当前助手只读核验。

### 5. 完整版离线交互 HTML（与按需脱敏）

用户需要完整离线 HTML 时，直接复用同一份 `review.json` 与同款文明风格生成（默认完整版，保留日常项目名并将「自我观察」装入默认合上的火漆信封，零脚本纯静态，含「复盘记录」与「你的新世界」双页签、原生弹窗出处与日月典故）：

```bash
node <SKILL_ROOT>/scripts/render-review-html.mjs ~/.melete/skill/reviews/<文件名>.json --out ~/.melete/skill/shares --style <同PNG文明>
```

交付 HTML 时同样提醒用户公开分享注意个人隐私；如果用户希望分享前把特定项目名或人名做脱敏替换，写成 `redactions.json`（`{"原名": "替换名"}`）并传给 `--redactions <文件>`（PNG 与 HTML 均支持，也可配合 `--hide-projects` 或 `--no-self`）重新导出。

### 6. 你的新世界

用户想看提升方法时，先结合最近一盘（或用户指定的那一期）复盘里的具体用法、判断和意图，从 `references/methods.json` 给出适合的本地选项；也把复盘里值得看的 `methodIdeas` 一并呈现，注明它来自模型的知识推荐、没有联网实时核验，并保留 `why` 与先做一步。用户说「用 AI 找更多方法」或明确要求联网找工作流、Skill 或技巧时，按 `references/discovery.md` 使用宿主提供的搜索能力；如果当前宿主的能力做不到，不要假装做过，改为给出可复制的公开检索式、可查的原始链接或按当前能力能给的最接近的帮助。这个动作独立于复盘。结果页继续交付自己的观察与建议，并可从结果页直接分享或导出详细 HTML。

## 文件

| 文件 | 作用 |
|---|---|
| `manifest.json` | 本包的版本、来源基线、渠道与宿主运行要求 |
| `references/principles.md` | 必守原则的操作细则 |
| `references/lens/` | 照见图谱：怎么看（CC BY 4.0） |
| `references/report-template.md` | 双层专家文风、四域结构与专属建议规范 |
| `references/range.md` | 回看范围与默认推荐 |
| `references/triggers.md` | 该不该触发：正例、反例、说不清时 |
| `references/discovery.md` | 「你的新世界」按需联网发现的范围与交付方式 |
| `references/share-spec.md` | 分享放什么、不放什么、安全红线 |
| `references/gotchas.md` | 真实踩过的坑 |
| `assets/share.html` | 单张精简分享模板 |
| `scripts/validate-review.mjs` | 用草稿组装正文，交付前核验每张卡的双标题 |
| `scripts/free-review.mjs` | 自由复盘规范化、封面标题/时区日期、多语言页脚与 4 页上限分页 |
| `scripts/render-review-html.mjs` | 生成详细离线交互阅读版 |
| `scripts/render-share.mjs` | 填模板、检查、出长图（需要 Node 22 以上和本机 Chrome / Edge） |
| `scripts/check-share.mjs` | 分享内容的确定性红线检查 |
| `scripts/version-check.mjs` | 本地版本检查和固定 Git 检出核验（离线、只读） |
| `scripts/melete-digest.mjs` | 通用多宿主只读摘要与统计脚本（支持 Antigravity / Claude Code / Codex / WorkBuddy / DSH） |
| `scripts/tool-capabilities.mjs` | 跨工具 10 类做法映射与 24h/12m 节律统计共用模块 |
| `scripts/dsh-digest.ts` | 单独读取 DSH 会话日志的摘要脚本 |

## 补充约定

- **记忆空间（艺术编辑部 Bento）**：按活跃时段加权分桶采样，降权一次性测试/探针回执会话；`threads` 使用 6–14 字平实项目或事件名，按 `main`（持续工作/写作/研究）与 `life`（日常/随想）分区，支持 `works`（成品目录）与 `stages`（阶段轨迹）；节律图按真实天数自适应变形（`≤2 天` 单日轴 / `3–14 天` 点阵 / `15–62 天` 日历热力格 / `>62 天` 月度点阵），详情核对统一使用居中弹窗。
- **自由复盘与延伸统计**：`freeReview.cards` 上限 15 张（天花板而非指标，不凑数）；可选 `extraStats`（「延伸统计」开放 JSON，3–5 项：`source: "local" | "ai-estimate"`，`definition` 仅在插件端悬停显示，分享长图不放口径说明）。
- **字体**：本机与离线导出使用系统字体回退栈（零联网、零授权风险）。
