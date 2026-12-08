# Melete for Antigravity

简体中文 · [English](README.md) · [Español](README.es.md) · [日本語](README.ja.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · [Русский](README.ru.md) · [Português](README.pt.md)

回看你和 AI 怎么一起做事。 安装后在 Google Antigravity 对话中输入 `/melete`。

**在你的 AI Agent 对话中，说**

```text
帮我安装 GitHub 上的 agy-plugin-melete。
```

**四个版本**

[Melete Skill](https://github.com/yancanny/melete-skill) · [Melete for DSH](https://github.com/yancanny/dsh-plugin-melete) · [Melete for Magpie](https://github.com/yancanny/magpie-plugin-melete) · [Melete for Antigravity](https://github.com/yancanny/agy-plugin-melete)

四版共用「四域镜」，回看你的用法、AI 的表现、社会互动和自我观察。

### 虚构示例

![虚构示例 · Melete](docs/demo/zh.png)

- **为了少开会，我和 AI 开了一场更长的会。**
- **我跑了一夜 A/B，早上发现它把两组设成了一样。**
- **把你的做法写成 Skill** · **学完之后，让 AI 出题考你**

## 特点

- **记录与模型**：面板只复盘选定范围内的 Antigravity 记录。默认使用本机模型。明确启用云端复盘后，点击开始会把在本机裁剪、脱敏的必要片段交给 Antigravity 当前选中的模型。
- **隔离的 Antigravity 复盘存储**：桌面端独立复盘报告保存于 `~/.melete/antigravity/reviews/`（支持结构化 JSON 与独立 Markdown 报告），与 DSH 的 `~/.melete/reviews/` 隔离，且内置符号链接逃逸校验。
- **可核对**：复盘中的每面镜子均精准附带出处会话编号与原话切片。
- **复盘入口**：侧栏导航区有固定「复盘」按钮。也可从对话输入 `/melete`，或用「自定义 → 已安装 → Melete」详情里的引导提示词启动。

## 结构

- `plugin.json`：Antigravity 插件清单（含原生展示名与引导提示词）
- `skills/melete/`：Melete 内核 Skill 与照见图谱
- `src/`：Antigravity 日志采集、隔离报告存储、环回桥接服务、桌面侧栏与面板适配层、附加式 CDP 注入器和安装工具
- `hooks.json`：用于云端复盘的 Antigravity 会话钩子
- `bin/melete-agy-bridge.js`：本地伴随桥接 CLI（`start` / `stop` / `status` / `install` / `uninstall`）
- `dist/`：从 DSH 实际安装版同步的共用面板和预构建 React 运行时
- `test/`：合成 DOM 与环回安全测试套件

## 为什么需要本地适配层

已实测核对官方 Antigravity 扩展能力（`plugin.json`、MCP Apps `global`/`aux_pane` 入口与 Sidecar，最近实测日期：2026-12-07）：

- 官方左侧栏 `global` 全页入口跑在隔离 iframe 中，`hostCapabilities` 仅开放 `{ openLinks, serverTools }`、不提供对话能力（`ui/message`）；同时 Antigravity 不会把 `ANTIGRAVITY_LS_ADDRESS` 与 `ANTIGRAVITY_CSRF_TOKEN` 注入插件的 MCP Server 子进程，导致用户在左侧全页入口点击「开始复盘」无法直接拉起云端复盘会话，只能被迫跳转其它侧栏或手动 `/melete`，一键体验中断。
- 因此本仓库现阶段继续与 `agy-powertools` 保持同一路线，提供**薄、可逆、仅附加（attach-only）的本地伴随适配层**，无需修改 `Antigravity.app` 或 `Antigravity-Hans` 本体，等后续官方 MCP App 开放从 `global` 视图创建/触发无项目复盘会话后即可无缝迁移：
  - **固定入口**：复盘按钮在原生侧栏导航区挂载一次，和 Powertools 等扩展并列。
  - **应用内复盘面板**：复用 DSH 的主页、众声、进度、复盘记录、你的新世界、主题与多语言设置。Antigravity 负责启动、记录来源、报告读取和本机保存。
  - **出处与导出**：可以展开已保存报告的出处，读取该引用附近、所选日期内的脱敏片段。明信片可编辑预览并保存 PNG 或 HTML，报告也可独立导出为 HTML。导出在本机完成。
  - **开始复盘**：默认按年度，1–2 月选上一年，3 月起选当年。按面板里的范围和可选意图运行，完成后自动打开本机报告，同时保存 JSON 和 Markdown。
  - **语言**：侧栏按钮跟随 Antigravity。面板的「设置 → 语言设置」默认跟随 Antigravity，可独立固定为简体中文或 English。


后续重新评估官方方案时，跟踪 `global` 新建会话能力、MCP `sampling/createMessage`，以及授权插件可用的受控会话 API。

## 本地启用与卸载（可逆）

前置条件：Node.js 22 或更高版本，Antigravity 桌面端已启用本机 CDP。macOS 上桥接会读取普通版当前运行实例的 `DevToolsActivePort` 并校验浏览器连接，例如由 Powertools 启动器启用的动态端口。找不到动态端口时会尝试 `127.0.0.1:58321`，例如 Antigravity-Hans 的默认端口。

```bash
# 1. 前台运行一次（测试推荐，Ctrl+C 即可退出并卸载页面注入）
npm run bridge:start

# 2. 或安装为当前用户的 LaunchAgent 后台按需随登录启动（可随时卸载）
npm run bridge:install

# 3. 查看状态 / 停止 / 完全卸载（保留 ~/.melete/antigravity/reviews/ 报告）
npm run bridge:status
npm run bridge:stop
npm run bridge:uninstall
```

可通过环境变量或 CLI 参数调整端口与隔离目录：`--cdp-port <port>`（默认 `58321`）、`--bridge-port <port>`（默认 `53160`）、`--data-dir <path>`（默认 `~/.melete/antigravity`）。

默认的本机复盘使用 [Antigravity SDK 的 LiteRT 模型](https://antigravity.google/docs/sdk/local-models/)。默认查找 `~/.litert-lm/models/gemma4-26b/model.litertlm`，使用 `/usr/bin/python3`。可通过 `MELETE_LITERT_PYTHON` 和 `MELETE_LITERT_MODEL` 指定绝对路径。

要使用 Antigravity 当前选中的云模型，先在 Antigravity 中安装 Melete 插件，然后运行 `MELETE_ANTIGRAVITY_CLOUD=1 npm run bridge:install`。之后更新桥接会保留这项选择。要切回本机模式，运行 `MELETE_ANTIGRAVITY_CLOUD=0 npm run bridge:install`。

云端复盘在独立的 Antigravity 对话中运行，面板显示进度并打开结果。Antigravity 及模型服务会处理经本机裁剪和脱敏的片段。自动脱敏可识别常见的联系方式、凭据、链接和路径，自由文本仍可能含可识别信息。可通过调整面板日期范围控制参与复盘的记录。

## 安全边界与已知限制

- **环回桥接**：服务仅绑定本机环回地址，校验 `Host`、桌面端 `Origin` 和会话令牌。云端模式的原生钩子使用独立令牌，与单次任务和对应对话绑定。
- **不暴露原始对话**：桥接服务不提供任何读取 `~/.gemini/antigravity/brain/` 或会话原文的 HTTP 接口。
- **防符号链接逃逸**：报告目录或报告文件若为符号链接指向目录外，一律拒绝读取或跳过。
- **已知限制**：
  - 固定侧栏按钮依赖宿主启用本机 CDP。普通版直接启动且没有 CDP 时，可在「自定义 → 已安装 → Melete」打开插件详情，或在聊天中调用 `/melete`。
  - 云端复盘依赖 Antigravity 加载 Melete 的原生钩子。启动钩子超时会结束任务，并在面板显示原因。
  - 聊天复盘经你确认保存后，会写入 `~/.melete/antigravity/reviews/`，刷新面板即可看到。面板读取该目录的 `.json` 或 `.md` 报告。

## 同步共用面板

本地开发可运行 `npm run ui:sync -- /path/to/dsh-plugin-melete` 同步 DSH 客户端、生成与导出模块和离线图片。省略路径时使用 DSH 桌面版已安装的插件。同步时会校验适配所需的源码位置，发布包包含预构建文件。

图谱与内置 Skill 由 Melete 总工作区的 `node tools/sync-lens.mjs` 更新。

## Melete 的其他版本与区别

四个版本看的是同一套四面镜子（你的用法、AI 的表现、社会互动、自我观察），自我观察默认不进入分享。主要区别在**装在哪、能看谁的记录、界面简还是全**：

| 版本 | 怎么用 | 能看哪些记录 | 界面与特色 | 最适合谁 |
|---|---|---|---|---|
| [Melete Skill](https://github.com/yancanny/melete-skill) | 放进任意支持技能的 AI 工具，或上传给网页版 AI，说一声「复盘」即可 | 多种常见 AI 工具记录（DSH、Claude Code、Codex、WorkBuddy）、上传的导出文件，纯对话也能用 | 没有独立界面，直接在聊天里写报告；支持用本地脚本生成长图或网页 | 用多种 AI 工具，或想在聊天框里零门槛试一试的人 |
| [Melete for DSH](https://github.com/yancanny/dsh-plugin-melete) | 在 DSH 插件页启用后，点左侧栏「复盘」 | 仅 DSH 本机记录 | **完整体验基准**：8 种古代文明主题、众声瀑布流、方法库、8 种语言、可编辑明信片，**还会额外统计你用过哪些工具和插件** | 主力用 DSH，想要最完整视觉体验和工具使用回顾的人 |
| [Melete for Antigravity](https://github.com/yancanny/agy-plugin-melete) | 在 Antigravity 里输入 `/melete`（装本机小助手后侧栏也有固定按钮） | 仅 Antigravity 本机记录 | 与 DSH 相同的完整界面和 8 种文明主题；**默认优先用电脑本地模型（完全不联网）**，只有手动开启云端后才把脱敏摘要交给云模型，并限制 AI 不能动你的文件 | 主力用 Antigravity，既想要完整界面又看重「默认不联网 / 可控上云」的人 |
| [Melete for Magpie](https://github.com/yancanny/magpie-plugin-melete) | 在 Magpie 安装后，打开侧栏「Melete 复盘」 | DSH 与 Codex（**支持勾选两个一起合看**） | 专为窄侧栏设计的轻巧单列界面（去掉古文明背景、众声与方法库，提供中/英双语）；**两家 AI 各自看各自记录、互相保密**，汇总时自动核对每句话出自哪家 | 同时用 DSH 和 Codex、想放在一起合并对比复盘且偏爱简洁界面的人 |

## Compare Melete versions

All four versions use the same four-mirror review framework (how you use AI, how AI performed, social interaction, and private self-observation), with self-observation excluded from exports by default. They mainly differ in **where they run, which histories they read, and how rich the interface is**:

| Version | How to use it | What history it reads | Interface & highlights | Best for |
|---|---|---|---|---|
| [Melete Skill](https://github.com/yancanny/melete-skill) | Drop it into any AI tool that supports Skills (or upload the guide to web chat) and ask for a review | Records from multiple AI tools (DSH, Claude Code, Codex, WorkBuddy), uploaded export files, or current chat memory | No separate UI — writes the review right in chat, with optional local scripts to turn it into a long image or HTML | People who use several AI tools or want to try Melete right inside chat |
| [Melete for DSH](https://github.com/yancanny/dsh-plugin-melete) | Enable it in DSH Plugins and open **Debrief** in the sidebar | DSH local history only | **Full-featured reference**: 8 ancient cultural themes, Voices stream, method library, 8 languages, editable postcards, plus **stats on the tools and plugins you used** | Daily DSH users who want the richest visual experience and tool-usage insights |
| [Melete for Antigravity](https://github.com/yancanny/agy-plugin-melete) | Type `/melete` in Antigravity (or add the optional local helper for a fixed sidebar button) | Antigravity local history only | Same full interface and 8 cultural themes as DSH; **runs an on-device model offline by default**, and only sends redacted summaries to a cloud model (with file tools locked) if you explicitly turn cloud mode on | Antigravity users who want the full UI while keeping strict control over offline vs. cloud processing |
| [Melete for Magpie](https://github.com/yancanny/magpie-plugin-melete) | Install in Magpie and open **Melete Debrief** in the sidebar | DSH and Codex (**can select both for a joint review**) | Lightweight single-column view built for narrow sidebars (no cultural themes, Voices, or method library; English & Simplified Chinese); **each AI reads only its own history in isolation**, and source badges are re-verified when combined | People who use both DSH and Codex and want a clean, combined review across both |

## Comparativa de versiones de Melete

Las cuatro versiones comparten el mismo marco de cuatro espejos (cómo usas la IA, cómo se comportó la IA, interacción social y observación personal privada), y la observación personal queda fuera de las exportaciones por defecto. Se diferencian sobre todo en **dónde se instalan, qué historiales leen y lo completa que es su interfaz**:

| Versión | Cómo se usa | Qué historiales lee | Interfaz y puntos clave | Ideal para |
|---|---|---|---|---|
| [Melete Skill](https://github.com/yancanny/melete-skill) | Añádelo a cualquier herramienta de IA compatible con Skills (o sube la guía al chat web) y pide una revisión | Historiales de varias herramientas (DSH, Claude Code, Codex, WorkBuddy), archivos exportados o la conversación actual | Sin interfaz aparte: redacta la revisión en el propio chat, con scripts locales opcionales para generar imagen larga o HTML | Quienes usan varias herramientas de IA o quieren probar Melete directamente en el chat |
| [Melete for DSH](https://github.com/yancanny/dsh-plugin-melete) | Actívalo en Complementos de DSH y abre la revisión en la barra lateral | Solo el historial local de DSH | **Referencia completa**: 8 estilos de civilizaciones antiguas, muro de Voces, biblioteca de métodos, 8 idiomas, postales editables y **estadísticas sobre las herramientas y complementos que usaste** | Quienes usan DSH a diario y quieren la experiencia visual más completa junto al resumen de herramientas |
| [Melete for Antigravity](https://github.com/yancanny/agy-plugin-melete) | Escribe `/melete` en Antigravity (o usa el asistente local opcional para fijar un botón en la barra lateral) | Solo el historial local de Antigravity | La misma interfaz completa y los 8 estilos que DSH; **usa por defecto un modelo local sin conexión**, y solo envía resúmenes anonimizados a la nube (sin acceso a archivos) si lo activas expresamente | Quienes usan Antigravity y quieren la interfaz completa manteniendo el control entre modo sin conexión y nube |
| [Melete for Magpie](https://github.com/yancanny/magpie-plugin-melete) | Instálalo en Magpie y abre **Melete Debrief** en la barra lateral | DSH y Codex (**permite elegir ambos en una revisión conjunta**) | Diseño ligero en una sola columna para barras estrechas (sin temas antiguos, Voces ni biblioteca de métodos; chino simplificado e inglés); **cada IA lee solo su propio historial por separado** y al unirlos se vuelve a comprobar de dónde salió cada cita | Quienes usan DSH y Codex a la vez y prefieren una revisión conjunta limpia y directa |

## 许可

代码使用 Apache-2.0，照见图谱使用 CC BY 4.0。图像与 React 运行时的许可见 [NOTICE](NOTICE) 和 `dist/` 下的许可证文件。
