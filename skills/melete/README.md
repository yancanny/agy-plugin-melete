# Melete Skill

**Melete 2026.12.20 · 明辨 Plus**

回看你和 AI 是怎么一起做事的。

> Melete（墨勒忒）是希腊神话中掌管练习与沉思的缪斯。

## Melete 是什么

Melete 是一个 Agent Skill。装进你常用的 AI 工具以后，对它说一声“复盘”，它会回看你这段时间和 AI 的对话，写出一份“你的 Melete”复盘：四域协同照见，用双层专家视角看清现实与代价。

## 能用来做什么

- **四域完整回顾**：覆盖 **你的用法（优化建议）**、**AI 的表现（风险防范）**、**社会互动（外部应对）**、**自我观察（健康与心理提示）**。既看你怎么分工、核查与长进，也把 AI 的过度拒绝、家长主义、不听劝、盲试死循环、偷工改验收和迎合改口一起放进镜子里。
- **双层专家文风**：标题给出有证据、有边界的判断，正文直接说人话、坦诚评价；机制说明自然嵌入专业词汇并附日常解释；每条观察都给出「判断依据 + 另一种解释」以及可核对出处。
- **自由复盘（默认包含）**：由你选用的 AI 基于本次可用材料独立创作自由正文，并可附带一张有依据的固定展示模块（无依据则省略，删掉该卡后正文仍独立成立）。分享图从封面后的第 2 张起先排自由复盘（最多 4 张），再接常规报告，并在最后一张底部附一次 `melete-skill` 引导页脚。
- **文字和图片一起交付**：支持本地渲染时，一次请求完成常规报告、自由复盘与整组多页 PNG，也可导出离线静态 HTML。
- **自我观察（单独收起）**：只从你亲手写下的话与作息时间线索出发，默认收在信封里、不进入总评，分享前由你勾选是否包含；信封只是折叠阅读，不是加密；涉及身心健康时写明“AI 判断并不准确，请以医生的诊断为准”。

## 怎么用

把整个 `melete/` 文件夹放进你的 AI 工具的 Skill 目录：

| 工具 | 位置 |
|---|---|
| Antigravity | `~/.gemini/antigravity/brain/`（或由自带插件提供） |
| Claude Code | `~/.claude/skills/melete/` |
| Codex | `~/.codex/skills/melete/` |
| WorkBuddy | 在技能市场搜索 Melete，或放进 `~/.workbuddy/skills/melete/` |
| DSH / 其他支持 SKILL.md 的工具 | 放进它的 Skill 目录；**装在哪个 Agent 里，默认优先复盘该 Agent 自己的本机历史** |

然后对 AI 说：

> 复盘一下我今年是怎么用 AI 的。

在纯网页对话里（ChatGPT、DeepSeek 等）：上传 `references/lens/export/lens-for-chat.md`，再说“按这份图谱的回顾的做法，复盘我们之前的对话”。这时 AI 只能看到它记得的部分，复盘开头会写明。

**环境要求**：复盘本身不需要任何依赖。生成长图需要 Node.js 22 以上，以及电脑上已经装好的 Chrome、Edge 或 Chromium；没有的话会退回到 HTML。

## 数据与边界

- **本机保存**：只在当前对话内读取你同意纳入的记录；报告默认保存到 `~/.melete/skill/reviews/`（沙箱受限时退回 `./melete-output/`），不写入源码工作区。
- **可核对**：每个结论附具体对话出处与两种可能读法。
- **双向对照**：不只看你的做法，也看 AI 的交付、诚实、分寸、立场与长期牵引；多 Agent 时按来源并排归属。
- **随时可删**：说一声“删掉”，即删除本次 Melete 生成的全部本地文件。

## 结构

```
SKILL.md                入口：流程与决策
references/
  principles.md         复盘操作细则
  lens/                 照见图谱 0.5.3：怎么看（CC BY 4.0）
  report-template.md    双层专家文风、四域结构与专属建议规范
  range.md              回看范围
  triggers.md           什么时候该用 Melete
  share-spec.md         分享放什么、不放什么、安全红线
  gotchas.md            踩过的坑
assets/share.html       分享模板
scripts/                通用多宿主只读摘要与统计（melete-digest.mjs）、长图渲染与红线检查
```

## Melete 的其他版本与区别

四个版本看的是同一套四面镜子（你的用法、AI 的表现、社会互动、自我观察），自我观察默认不进入分享。主要区别在**装在哪、能看谁的记录、界面简还是全**：

| 版本 | 怎么用 | 能看哪些记录 | 界面与特色 | 最适合谁 |
|---|---|---|---|---|
| [Melete Skill](https://github.com/yancanny/melete-skill) | 放进任意支持技能的 AI 工具，或上传给网页版 AI，说一声「复盘」即可 | 多种常见 AI 工具记录（DSH、Claude Code、Codex、WorkBuddy）、上传的导出文件，纯对话也能用 | 没有独立界面，在聊天里交付报告与本地长图，可另要交互 HTML | 用多种 AI 工具，或想在聊天框里零门槛试一试的人 |
| [Melete for DSH](https://github.com/yancanny/dsh-plugin-melete) | 在 DSH 插件页启用后，点左侧栏「复盘」 | 仅 DSH 本机记录 | **完整体验基准**：8 种古代文明主题、众声瀑布流、方法库、9 种语言、可编辑明信片，**还会额外统计你用过哪些工具和插件** | 主力用 DSH，想要最完整视觉体验和工具使用回顾的人 |
| [Melete for Antigravity](https://github.com/yancanny/agy-plugin-melete) | 在 Antigravity 里输入 `/melete`（装本机小助手后侧栏也有固定按钮） | 仅 Antigravity 本机记录 | 与 DSH 相同的完整界面和 8 种文明主题；**默认优先用电脑本地模型（完全不联网）**，只有手动开启云端后才把脱敏摘要交给云模型，并限制 AI 不能动你的文件 | 主力用 Antigravity，既想要完整界面又看重「默认不联网 / 可控上云」的人 |
| [Melete for Magpie](https://github.com/yancanny/magpie-plugin-melete) | 在 Magpie 安装后，打开侧栏「Melete 复盘」 | DSH 与 Codex（**支持勾选两个一起合看**） | 与 DSH 相同的完整共用界面、8 种文明主题与 9 种语言，以及方法库；**两家 AI 各自看各自记录、互相保密**，汇总时自动核对每句话出自哪家 | 同时用 DSH 和 Codex、想放在一起合并对比复盘且偏爱简洁界面的人 |

## 许可

- 代码（`scripts/`、`assets/`）：自 v0.6.0 起许可证从 Apache-2.0 切换为 **MITNC-1.0**（自定义源码可用许可，SPDX：`LicenseRef-MITNC-1.0`，见 `LICENSE`）；此前按 Apache-2.0 发布的旧版与副本仍保留原授权。
- 照见图谱与文字规范（`references/`、`SKILL.md`）：CC BY 4.0。
- “Melete”名称由作者保留：使用名称须注明来源，且不得用于查看他人数据的功能。详见 `NOTICE`。

---

## English

Melete is an Agent Skill that looks back at how you work with AI.

Say “复盘” (debrief) to your AI, and Melete reads your past conversations and writes a structured review across four domains — **How you use AI (Ways to improve)**, **How AI performed (Risk prevention)**, **Social interaction (Working with others)**, and **Self-observation (Health & wellbeing, private and never exported)**. Every observation uses plain, candid language paired with concise mechanism explanations, a primary judgment, a counter-hypothesis, and verifiable citations.

When you want to share, a second pass works strictly from the public three domains (never raw chat logs or Self-observation) to add optional highlights and render a local long image or self-contained HTML.

Starting from v0.6.0, code license switched from Apache-2.0 to **MITNC-1.0** (custom source-available license, `LicenseRef-MITNC-1.0`; prior Apache-2.0 releases keep their original authorization). The Lens (`0.5.3`) and written spec remain under CC BY 4.0.

## Compare Melete versions

All four versions use the same four-mirror review framework (how you use AI, how AI performed, social interaction, and private self-observation), with self-observation excluded from exports by default. They mainly differ in **where they run, which histories they read, and how rich the interface is**:

| Version | How to use it | What history it reads | Interface & highlights | Best for |
|---|---|---|---|---|
| [Melete Skill](https://github.com/yancanny/melete-skill) | Drop it into any AI tool that supports Skills (or upload the guide to web chat) and ask for a review | Records from multiple AI tools (DSH, Claude Code, Codex, WorkBuddy), uploaded export files, or current chat memory | No separate UI — delivers the review in chat with local PNGs where supported, then offers interactive HTML | People who use several AI tools or want to try Melete right inside chat |
| [Melete for DSH](https://github.com/yancanny/dsh-plugin-melete) | Enable it in DSH Plugins and open **Debrief** in the sidebar | DSH local history only | **Full-featured reference**: 8 ancient cultural themes, Voices stream, method library, 9 languages, editable postcards, plus **stats on the tools and plugins you used** | Daily DSH users who want the richest visual experience and tool-usage insights |
| [Melete for Antigravity](https://github.com/yancanny/agy-plugin-melete) | Type `/melete` in Antigravity (or add the optional local helper for a fixed sidebar button) | Antigravity local history only | Same full interface and 8 cultural themes as DSH; **runs an on-device model offline by default**, and only sends redacted summaries to a cloud model (with file tools locked) if you explicitly turn cloud mode on | Antigravity users who want the full UI while keeping strict control over offline vs. cloud processing |
| [Melete for Magpie](https://github.com/yancanny/magpie-plugin-melete) | Install in Magpie and open **Melete Debrief** in the sidebar | DSH and Codex (**can select both for a joint review**) | Same shared 8-civilization UI and 9 languages, plus the method library; **each AI reads only its own history in isolation**, and source badges are re-verified when combined | People who use both DSH and Codex and want a clean, combined review across both |

## Comparativa de versiones de Melete

Las cuatro versiones comparten el mismo marco de cuatro espejos (cómo usas la IA, cómo se comportó la IA, interacción social y observación personal privada), y la observación personal queda fuera de las exportaciones por defecto. Se diferencian sobre todo en **dónde se instalan, qué historiales leen y lo completa que es su interfaz**:

| Versión | Cómo se usa | Qué historiales lee | Interfaz y puntos clave | Ideal para |
|---|---|---|---|---|
| [Melete Skill](https://github.com/yancanny/melete-skill) | Añádelo a cualquier herramienta de IA compatible con Skills (o sube la guía al chat web) y pide una revisión | Historiales de varias herramientas (DSH, Claude Code, Codex, WorkBuddy), archivos exportados o la conversación actual | Sin interfaz aparte: entrega la revisión en el chat con PNG locales cuando es posible y después ofrece HTML interactivo | Quienes usan varias herramientas de IA o quieren probar Melete directamente en el chat |
| [Melete for DSH](https://github.com/yancanny/dsh-plugin-melete) | Actívalo en Complementos de DSH y abre la revisión en la barra lateral | Solo el historial local de DSH | **Referencia completa**: 8 estilos de civilizaciones antiguas, muro de Voces, biblioteca de métodos, 9 idiomas, postales editables y **estadísticas sobre las herramientas y complementos que usaste** | Quienes usan DSH a diario y quieren la experiencia visual más completa junto al resumen de herramientas |
| [Melete for Antigravity](https://github.com/yancanny/agy-plugin-melete) | Escribe `/melete` en Antigravity (o usa el asistente local opcional para fijar un botón en la barra lateral) | Solo el historial local de Antigravity | La misma interfaz completa y los 8 estilos que DSH; **usa por defecto un modelo local sin conexión**, y solo envía resúmenes anonimizados a la nube (sin acceso a archivos) si lo activas expresamente | Quienes usan Antigravity y quieren la interfaz completa manteniendo el control entre modo sin conexión y nube |
| [Melete for Magpie](https://github.com/yancanny/magpie-plugin-melete) | Instálalo en Magpie y abre **Melete Debrief** en la barra lateral | DSH y Codex (**permite elegir ambos en una revisión conjunta**) | La misma interfaz compartida de 8 civilizaciones y 9 idiomas, además de la biblioteca de métodos; **cada IA lee solo su propio historial por separado** y al unirlos se vuelve a comprobar de dónde salió cada cita | Quienes usan DSH y Codex a la vez y prefieren una revisión conjunta limpia y directa |
