**简体中文** | [English](README.md)

# pi-plan

pi 扩展：Plan 模式。进入后只允许读取与检查，`edit`/`write` 在调用层被拦截，只输出方案。

## 用法

| 操作                   | 作用                                       |
| ---------------------- | ------------------------------------------ |
| `Tab` (configurable)   | 切换 Plan 模式（进入 / 退出）              |
| `/plan [提示词]`       | 进入 Plan 模式；带文字时同时作为提示词发送 |
| `/plan enter [提示词]` | 与 `/plan` 相同                            |
| `/plan exit [提示词]`  | 退出 Plan 模式；带文字时同时作为提示词发送 |
| `/plan status`         | 查看当前状态                               |

进入后编辑器上方会显示一行标记（`▌ plan 只读规划，edit/write 已拦截`），退出时清除；默认显示，
`"badge": false` 可隐藏。

进入后每次请求都会临时追加一段提醒（`# Plan Mode - System Reminder`），退出后追加
`# Exited Plan Mode`。提醒只作用于当次请求，不写会话记录、不改 system prompt。

## 配置

配置写在 `<agent-dir>/pi-plan.json`（`agent-dir` 默认 `~/.pi/agent`，可用 `PI_CODING_AGENT_DIR`
覆盖）。两项都在扩展加载期解析，改后需 `/reload`。文件或字段缺失时回落默认值；读文件、JSON
解析失败或值类型不对会直接报错并带上文件路径。

| 字段       | 默认值 | 含义                     |
| ---------- | ------ | ------------------------ |
| `shortcut` | `tab`  | 切换 Plan 模式的键位     |
| `badge`    | `true` | 是否显示编辑器上方的标记 |

```json
{ "shortcut": "alt+p", "badge": false }
```

键位也可用 `PI_PLAN_SHORTCUT=alt+p pi` 指定，优先级高于配置文件。键位字符串不做语法校验，
写错的键位不会报错，只是永远不触发。

## 安装

从 git 仓库安装：

```bash
pi install git:github.com/poenl/pi-plan
```

临时试用（仅当前进程，不写 settings）：

```bash
pi -e git:github.com/poenl/pi-plan
```

## 工作原理

| 时机            | 动作                                          |
| --------------- | --------------------------------------------- |
| `Tab` / `/plan` | 切换运行时状态，广播事件并同步标记            |
| 每次 LLM 调用前 | `context` 事件在消息末尾临时追加当前模式提醒  |
| 工具调用        | `tool_call` 拦截 `edit`/`write`，返回拒绝原因 |
| 会话开始        | 状态重置为关闭，广播一次并清除标记            |

设计取舍：

- **不改 active tools**：`edit`/`write` 的工具描述始终留在上下文里，只在执行层拦截。
  切换模式不会重建 system prompt，缓存前缀保持稳定。
- **只写一处 UI、不碰 footer**：本扩展唯一的 UI 是编辑器上方的一行标记，仅在激活时显示，
  可用 `badge` 关闭；不调用 `ctx.ui.setStatus`，footer 状态仍由订阅 `pi-plan:mode` 的一方设置。
- **状态不持久化**：reload 或新会话后从关闭状态开始。

## 已知边界

- **bash 未限制**：`bash` 仍可写文件，Plan 模式靠提示自律，不是强制沙箱。
- **默认 Tab 被占用**：默认键位会吞掉编辑器的 Tab 补全，可用 `PI_PLAN_SHORTCUT` 或
  `pi-plan.json` 换一个键位规避。
- **与其他扩展的联动**：订阅方订阅 `pi-plan:mode` 事件，负载为 `{ enabled: boolean }`。

## 开发

```bash
pnpm install
pnpm check   # tsc + eslint
pnpm test    # vitest
pnpm format  # prettier
```
