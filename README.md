# agy-plugin-melete

[English](README.md) · [简体中文](README.zh-CN.md)

Melete 是一个本地运行、跨 AI 工具的协作复盘插件。运行于 **Google Antigravity**。

好坏由你定义。几面镜子，而不是一张成绩单。

## 特点

- **本地优先，零数据收集**：所有复盘分析直接读取本地 `~/.gemini/antigravity/brain/` 日志，绝不上传到任何第三方或远程云端。
- **可核对**：复盘中的每面镜子均精准附带出处会话编号与原话切片。
- **不评分、不贴标签、不排名**。
- **排版优美的导出分享**：支持生成优雅的复盘长图或本地独立 HTML。

## 结构

- `plugin.json`：Antigravity 插件清单
- `skills/melete/`：Melete 内核 Skill 与照见图谱
- `src/`：Antigravity 专属日志采集层与本地服务宿主
- `dist/`：复盘前端面板与可视化界面

## 许可

Apache-2.0
