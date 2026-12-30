# 任务悬浮窗 · Task float

给 DeepSeek Harness 加一个置顶的 Windows 原生小窗：把 DSH 最小化、切到别的应用时，仍能看见你在意的任务是在思考、调用工具、等你确认/回答，还是已经完成或出错。它只观察进度，不会停任务、确认权限或替你回答问题。

只有一个窗口：**单窗口任务列表**。列表只显示你在各会话标题栏手动勾选的会话，每个选中的任务占一行；不再有“一个会话一个悬浮窗”的多窗口模式。

## 安装

在 DeepSeek Harness 的插件管理器中安装这个仓库地址：

```text
https://github.com/OnlyFlashEobard/dsh-task-float
```

安装后重新加载插件并点击侧栏底部的 **任务悬浮窗** 即可。Windows 10/11 自带运行所需的 .NET Framework 4.x，仓库已包含编译好的原生 helper，无需安装 Node 依赖或额外构建。

## 使用

1. 在 DSH 侧栏底部点击 **任务悬浮窗** 打开唯一的列表窗。**列表默认是空的**（显示“还没有选中的任务”）：它只显示你勾选过的会话，不会把所有会话都塞进去。
2. 在任意会话标题栏点击按钮来**勾选/取消**是否将它在悬浮窗中显示：未选中时按钮显示 **在悬浮窗显示**，点击后加入列表并显示 **已选中**；再点一下移除。列表窗没打开时会自动打开；已经开着时只在同一窗里增删行，不会另开窗口。最多同时选中 8 个会话。
3. 列表中的会话按 **待确认 → 待回答 → 出错 → 本轮结束 → 已完成 → 运行中 → 其他** 的优先级排序，同一优先级按最近活动在前。每行内容：左侧状态色圆点 + 标题，右侧耗时；第二行是状态文字与当前阶段（或进度说明），右侧是步骤/百分比；底部一条细进度条（有 `todo_write` 清单时为完成比例，运行中无确定进度时为流动条）。
4. 列表窗可以拖动（任意非按钮区域按住左键）、折叠（右上角 **–** 或双击，折叠后只显示第一行任务的标题与状态）与展开（**⌃** 或双击）、关闭（**×**）。位置与折叠状态会被记住。关闭列表窗不会清空已选会话；再次从侧栏打开时它们还在。
5. 子代理会话默认不显示在列表中；用子代理会话标题栏的按钮勾选后也可以把它显示出来。
6. 选择会持久化：插件重载或 DSH 重启后仍保留已选会话（会话重新上线后即重新出现在列表中）。小窗及入口按钮会在有任务等待确认/回答或出错时给出警示色提示，入口的 `title` 和无障碍名称也会说明有几个任务等你处理。

小窗使用逐像素透明的分层窗口：圆角卡片之外完全透明，卡片内是约 67% 不透明的深色玻璃底，文字、图标、进度条和按钮仍保持不透明，不会被背景内容“洗淡”。这是可读性与透视之间的默认折中；如果希望更透或更实，可以调整 `TaskFloatOverlay.cs` 里的 `BackgroundAlpha`（`0`–`255`）。

## 小窗显示什么

| 区域 | 含义 |
| --- | --- |
| 状态颜色 | 运行中、待确认、待回答、已完成、本轮已结束（回合结束但清单仍有未勾选项）、出错、已停止、待处理、待命。列表每行左侧用状态色圆点 + 文字同时表达，不只靠颜色。 |
| 当前阶段 | 列表每行第二行：正在准备 / 思考 / 生成回复 / 执行工具；等待权限确认或回答问题时给出对应文案。 |
| 进度条与比例 | 使用模型的 `todo_write` 任务清单（已完成 / 总数及百分比）；没有清单且任务返回输出流时使用流动进度条，否则显示静止的进度轨道和工具调用计数。出错时不会画成 100% 完成条。每行底部是一条细进度条。 |
| 耗时 | 列表每行右侧显示当前轮已用时间或完成用时。 |

### 排序与提醒

- 列表只显示已勾选的会话，按 **待确认 → 待回答 → 出错 → 本轮结束 → 已完成 → 运行中 → 其他** 的优先级排序，同一优先级按最近活动在前。
- 子代理会话不单独计入任务数；用它的标题栏按钮勾选后它仍可显示在列表里。
- 关闭列表窗后，侧栏/标题栏入口仍会用警示圆点、`title` 和 `aria-label` 提示需要关注的任务。

## 位置、折叠与已选会话的记忆

位置、折叠状态与已选会话保存在用户级文件 `%LOCALAPPDATA%\dsh-task-float\preferences.json`（不在插件源码目录，也不随临时状态删除）。v2 格式为：

```json
{
  "version": 2,
  "windows": { "follow": { "x": 0, "y": 0, "collapsed": false } },
  "selected": ["<会话id>"]
}
```

窗口使用历史键 `follow`（早期版本沿用下来的名字，现在就是唯一的列表窗）；`selected` 是勾选的会话 id 列表。旧版 v1 单窗偏好会自动迁移成 `follow`（`selected` 从空开始）。拖动（移动停下后约 0.3 秒保存）、折叠/展开或关闭时写入；下次打开、插件重载或 DSH 重启后恢复。已选会话最多保留 32 条（界面最多同时选 8 条）。

恢复时会按当前显示器的工作区校验：原屏幕不在了、分辨率变小或偏好坐标在屏幕外时，会夹回最近可用工作区并保证整窗可见；折叠/展开改变高度时保持底边锚定并再次夹紧。需要重置窗口位置时删除该偏好文件即可。快照渲染和测试使用独立或空的偏好路径，不会触摸这个用户文件。本机实测覆盖了离屏坐标夹回、折叠恢复与 200% DPI 下的显示；多显示器布局切换未在实机上单独验证。

## 启动、退出与重试

- host 启动 helper 后等待最长 4 秒的 `ready` 握手（helper 确认窗口和消息循环可用后才算开启）；缺失/损坏的 helper、启动期错误、异常退出、握手超时都会返回可读原因。
- helper 如果**不是**通过窗口关闭按钮/WM_CLOSE 正常关闭，而是被强杀或崩溃，会进入持久错误态：入口按钮显示 **异常退出，重试**（英文 `Crashed — retry`），`title` 带原因；再次点击会清空错误并重新尝试。
- 点击 **×** / 正常窗口关闭不报错、不显示崩溃提示；关闭窗口不会清空已选会话。DSH Host 退出时 helper 会通过父进程存活检查自动关闭。

## 行为与限制

- **Windows 桌面版限定。** 悬浮窗由随插件附带的 `.NET Framework 4.x` WinForms 小工具绘制，使用 Windows 10/11 自带的运行时，不依赖外部安装或网络。
- **本地、只读、派生视图。** 数据来自当前 DSH 进程里的实时 Agent 与会话事件，不写入会话日志，也不向远程服务发送任务内容。小窗只读取 Host 写入本机临时目录的状态文件。
- **只有一个窗口**：只显示你勾选的会话，最多同时选中 8 个（即最多 8 行）；没选任何会话时显示空状态提示。关闭列表窗不会清空选择。
- **普通会话优先。** 子代理会话不单独列为任务，避免并行子代理把运行数放大；主会话仍会显示为运行中。
- **重新加载会关闭旧小窗。** 停用/重新启用插件或 DSH 退出时，Host 会结束旧 helper 并清理临时状态；再次打开后会从当前仍存活的会话日志重建视图。DSH 重启后需要重新点击打开（除非开启 `autoStart`）。
- **权限确认 / 回答问题只提醒。** 小窗不提供同意、提交答案或停止任务的按钮；这些操作仍必须在 DSH 中完成。
- **独占全屏游戏** 可能盖住置顶窗口；普通无边框全屏视频通常不会。

## 后台开销

Host 不再定时无条件写盘：结构事件合并后约 180 ms 最小发布间隔，流式文本约 1 Hz，耗时文本只在有任务运行时按约 1 Hz 变化写入；完成/出错/待命等稳定态没有变化就不写状态文件。Native 端用 `FileSystemWatcher` 接收变化，稳定态每秒一次轻量计时器、两秒一次兜底读取（仍远低于旧版 100 ms 计时器 + 四分之一秒读盘），只在有任务运行且无确定进度、需要画流动进度条时以约 10 fps 重绘；有清单比例、已完成或折叠状态不重绘动画。

以下为单 helper 在 16 逻辑核心、4.192 GHz 标称时钟的 Windows 环境中的实测（`test/performance/benchmark.mjs`；CPU 为 `QueryProcessCycleTime` 折算，写入为成功发布状态文件的次数）：

| 状态 | 改前 helper CPU | 改后 helper CPU | 改前写入 | 改后写入 |
| --- | ---: | ---: | ---: | ---: |
| 运行中、带清单进度、耗时每秒变化 | 约 800 ms | 约 143 ms | 119 次 | 60 次 |
| 已完成并静止 | 约 375 ms | 约 51 ms | 118 次 | 1 次（仅初始状态） |

以上是隔离测量的单个 helper 开销，不包含 DSH Host 其他业务。完整数字、口径和原始结果见 `test/performance/README.md`。

## 高级配置（YAML）

本插件不提供设置页表单。`autoStart` 默认 `false`，由你点击按钮打开；高级用户可把 `cordis.patch.yml` 中 `task-float` 行的 `config.autoStart` 改为 `true`，再重新加载插件，这样 DSH 加载插件时会自动打开列表窗（空列表，等你勾选会话）。小窗语言由 DSH 当前界面语言自动决定（中文或英文）。

```yaml
config:
  autoStart: true
```

## 停用与卸载

在 DSH 的 **插件** 页面停用或移除 **任务悬浮窗（Task float）**。停用时 Host 会结束 helper 进程并删除临时状态文件；会话本身不受影响。用户级位置/折叠偏好与已选会话保留，方便再次启用；要彻底清除可删除 `%LOCALAPPDATA%\dsh-task-float\preferences.json`。

## 兼容性

针对 DeepSeek Harness `0.3.0-rc.4` 的桌面版开发，`engines.dsh` 为 `^0.3.0-rc.4`。依赖的 Host 能力：`ctx.agents`、`ctx.connection.fetch`、`agent/*` 与会话事件。回归检查：

- `node test/run-all.mjs` — 纯逻辑/监督/发布器/偏好 v2/列表排序与勾选；
- `node test/overlay-integration.mjs` — 真实 Windows helper 的握手、折叠/拖动偏好、离屏夹回、用户关闭、崩溃与重试（按 DPI 缩放校验）；
- `node test/host-list-integration.mjs` — Host HTTP 动作（status / launch / toggle）+ 真实 helper：空列表启动、勾选/取消只增删同一窗的行、选择持久化、旧 launch(focusId) 兼容、disposed 清理。

## English quick start

**A single compact, manually selected task-list window.** Click **Task float** at the bottom of the DSH sidebar to open the one list window. The list starts EMPTY (“No tasks selected yet”) and only shows the sessions you explicitly checked: in any session header click **Show in float** to add it (the button then reads **Selected**) and click it again to remove it. Toggling opens the list window if needed and only adds/removes a row in the SAME window; at most 8 sessions can be selected. Selected rows (status dot + title, elapsed time, state/phase line, meta, thin progress bar) are ordered by attention: approval → answer → error → turn ended → completed → running → others, newest first per tier. Subagent sessions are shown only when selected. Drag any non-button area to move the window; **–** or double-click folds/unfolds; **×** closes it without clearing the selection. Position, folded state and the selected ids persist in `%LOCALAPPDATA%\dsh-task-float\preferences.json` (version 2: `windows.follow` and `selected: [sessionId…]`; version-1 preferences migrate to `follow` with an empty selection); the window is clamped into a visible work area after display changes. The rounded card uses a per-pixel translucent layered window: fully transparent outside the card, about 67% opaque dark glass inside, with opaque text, icons, progress bar, and buttons.

The float is read-only: approve permissions and answer questions in DSH itself. Closing it or disabling the plugin never stops a task. Windows desktop only; task data stays on this machine. Visual labels follow the DSH UI language. Use `config.autoStart: true` in `cordis.patch.yml` to open the list window when DSH loads.
