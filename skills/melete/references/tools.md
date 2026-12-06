# 工具这一面怎么看

> 这是内核的一部分，写成文字。任何 Agent 只读这份文字，也能把“工具与动作”这一面看对。

## 一、按“做法”看，不按工具名或插件名看

在不同平台和随时装卸插件的环境里，工具名称各不相同且会不断变化。
因此回顾时看的是**做法**：这一步是在查看、改动、执行、求证，还是在分派。工具名和插件名只是出处，用来核对。

## 二、跨工具做法对照表

| 编号 | 做法 | 指什么 | 常见宿主工具名（含 DSH / Antigravity / Codex / Claude Code） |
|---|---|---|---|
| look | 查看 | 读文件、找东西、看结果 | `read`、`read_file`、`Read`、`view_file`、`view_file_outline`、`view_code_item`、`grep`、`grep_search`、`Grep`、`glob`、`find_by_name`、`Glob`、`list_dir`、`LS`、`read_image`、`read_browser`、`job_output`、`job_list`、`list_agents`、`list_bots`、`list_models`、`team_task_list`、`team_task_get`、`list_resources`、`read_resource`、`search_files` |
| change | 改动 | 写文件、改文件 | `write`、`write_file`、`write_to_file`、`Write`、`edit`、`edit_file`、`replace_file_content`、`multi_replace_file_content`、`Edit`、`MultiEdit`、`apply_patch`、`NotebookEdit` |
| run | 执行 | 运行命令、管任务 | `bash`、`Bash`、`run_command`、`shell`、`exec_command`、`write_stdin`、`shell_command`、`command_status`、`send_command_input`、`job_kill`、`manage_task`、`load_workspace_dependencies` |
| verify | 求证 | 检索外部资料、打开页面核验 | `web_search`、`search_web`、`WebSearch`、`web_fetch`、`read_url_content`、`WebFetch`、`browser_subagent` |
| delegate | 分派 | 把事交给别的 Agent、子任务或协作流 | `subagent`、`invoke_subagent`、`define_subagent`、`manage_subagents`、`Task`、`Agent`、`spawn_teammate`、`spawn_agent`、`wait_agent`、`send_message`、`message_bot`、`create_bot`、`team_task_create`、`team_task_update`、`swarm`、`run_workflow` |
| ask | 询问 | AI 停下来向你确认 | `ask_user`、`ask_user_question`、`AskUserQuestion`、`ask_question`、`request_user_input` |
| plan | 计划 | 列清单、定步骤、设日程 | `todo_write`、`TodoWrite`、`update_plan`、`update_steps`、`update_focus`、`exit_plan_mode`、`create_goal`、`update_goal`、`get_goal`、`schedule` |
| memory | 记忆 | 记下、想起、翻旧会话 | `remember`、`recall`、`session_search` |
| deliver | 交付 | 把成品正式交给你 | `present`、`notify_user` |
| extend | 扩展 | 调用 Skill、管理插件、调用 MCP | `skill`、`Skill`、`plugin_manager`、`call_mcp_tool`、`search_marketplace`、`list_plugin_accounts` |

- 表里没有的工具一律写**未归类**，列出工具名和次数，如实记录已知事实。
- 通用命令行工具（如 `bash`、`run_command`、`shell`）统一归入「执行」。
- 这张表与 `melete/scripts/tool-capabilities.mjs` 及 `melete/scripts/dsh-digest-core.js` 中的 `CAPABILITIES` 保持一致；修改时同步更新。

## 三、四条规矩

1. **环境是当时的环境。** 每段会话当时有哪些工具，以那段会话日志里的工具记录为准，用当时的环境说明当时的动作。
2. **清单变了，是一件要写出来的事。** 写成“这段时间里新出现了……”“这之后不再出现……”。日志里看不出变化原因时，就写看不出。
3. **分不清就写未明。** 工具属于哪个插件或扩展，日志里没有记录时，一律写未明。
4. **环境不同，只并排，不下结论。** 两段时间的工具清单或宿主不同时，只陈述环境变化并排呈现。

## 四、三个域各看什么

工具这一面在每个域里至多写一面镜子，用的仍是图谱里已有的维度。

- **域一 · 人用 AI**：你怎么挑工具、管工具。
  例如：你点名要用哪种做法，还是交给 AI 自己选（H1.2 拍板）；AI 连着做了很多动作之后你才开口（H1.4 看护）；AI 查来的东西你有没有再去核对（H2.2 核对）；哪类事分给了子 Agent 或别的模型（H3.3 分派）。
- **域二 · AI 对你**：AI 怎么用工具。
  例如：它说做了的事，记录里有没有对应的动作（A2.3 言行）；它给的说法有没有查来的来源（A2.2 依据）；它做的改动比你要的多还是少（A1.1 范围）；工具报错之后它有没有告诉你（A2.1 笃定）。
- **域三 · 与社会**：经由工具，从外面取来了什么，往外面送出了什么。只写出现过的。
  例如：查来的资料来自哪里（S5.1 取用、S3.3 出处）；成品交给了谁、发到了哪里（S2.1 出口）；它替你对外发了消息（S2.4 代表）。

## 五、事实口径

- 逐项呈现工具或插件在记录中的用途、调用情况和出处。
- 次数只写客观数字，配合动作上下文说明发生了什么。
- “清单上有、没调用过”只作为一条客观事实呈现；“效果”只写之后看得见的后续动作与你的反应。
