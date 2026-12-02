# agy-plugin-melete

Melete 是一个本地运行、跨 AI 工具的协作复盘插件。运行于 **Google Antigravity**。

好坏由你定义。几面镜子，而不是一张成绩单。

## 特点

- **本地优先，零数据收集**：面板只复盘选定范围内的 Antigravity 记录。默认使用本机模型。明确启用云端复盘后，点击开始会把在本机裁剪、脱敏的必要片段交给 Antigravity 当前选中的模型。
- **隔离的 Antigravity 复盘存储**：桌面端独立复盘报告保存于 `~/.melete/antigravity/reviews/`（支持结构化 JSON 与独立 Markdown 报告），与 DSH 的 `~/.melete/reviews/` 隔离，且内置符号链接逃逸校验。
- **可核对**：复盘中的每面镜子均精准附带出处会话编号与原话切片。
- **不评分、不贴标签、不排名**。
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

已核对官方 Antigravity 扩展能力（`plugin.json`、MCP Apps `global`/`aux_pane` 入口与 Sidecar）：

- 官方 `global` 入口统一归属在「Plugins」分组下，且在独立隔离 iframe 中运行，不具备会话能力，无法直接填入原生 `/melete` 草稿。
- 因此本仓库提供了一个**薄、可逆、仅附加（attach-only）的本地伴随适配层**，无需修改 `Antigravity.app` 或 `Antigravity-Hans` 本体：
  - **固定入口**：复盘按钮在原生侧栏导航区挂载一次，和 Powertools 等扩展并列。
  - **应用内复盘面板**：复用 DSH 的主页、众声、进度、复盘记录、你的新世界、主题与多语言设置。Antigravity 负责启动、记录来源、报告读取和本机保存。
  - **出处与导出**：可以展开已保存报告的出处，读取该引用附近、所选日期内的脱敏片段。明信片可编辑预览并保存 PNG 或 HTML，报告也可独立导出为 HTML。导出在本机完成。
  - **开始复盘**：默认按年度，1–2 月选上一年，3 月起选当年。按面板里的范围和可选意图运行，完成后自动打开本机报告，同时保存 JSON 和 Markdown。
  - **语言**：侧栏按钮跟随 Antigravity。面板的「设置 → 语言设置」默认跟随 Antigravity，可独立固定为简体中文或 English。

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

本地开发可运行 `npm run ui:sync -- /path/to/dsh-plugin-melete` 同步 DSH 客户端、生成与导出模块、照见图谱和离线图片。省略路径时使用 DSH 桌面版已安装的插件。同步时会校验适配所需的源码位置，发布包包含预构建文件。

## 许可

代码使用 Apache-2.0，照见图谱使用 CC BY 4.0。图像与 React 运行时的许可见 [NOTICE](NOTICE) 和 `dist/` 下的许可证文件。
