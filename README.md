# 任务悬浮窗 · Task float

给 DeepSeek Harness 加一个置顶的 Windows 原生小窗：把 DSH 最小化、切到抖音或做别的事时，仍能看见任务是在思考、调用工具、等你确认/回答，还是已经完成或出错。它只观察进度，不会停任务、确认权限或替你回答问题。

## 安装

在 DeepSeek Harness 的插件管理器中安装这个仓库地址：

```text
https://github.com/OnlyFlashEobard/dsh-task-float
```

安装后重新加载插件并点击侧栏底部的 **任务悬浮窗** 即可。Windows 10/11 自带运行所需的 .NET Framework 4.x，仓库已包含编译好的原生 helper，无需安装 Node 依赖或额外构建。

## 使用

1. 在 DSH 侧栏底部点击 **任务悬浮窗**。也可以在任意会话标题栏点击 **任务悬浮窗**，让小窗优先显示这个会话。
2. 标题栏按钮始终反映窗口真正的显示对象（Host 返回的 `primaryId`）：当前会话被显示时是 **正在显示**；窗口显示别的任务或当前为空时是 **在悬浮窗显示**；窗口尚未打开时是 **任务悬浮窗**。点一下即可切换。空白/新会话、冷会话或已释放的焦点不会让按钮错误地显示“正在显示”：此类焦点会被忽略，窗口按正常规则回退到实际任务或空状态。
3. 在小窗任意非按钮区域按住左键拖动，窗口会跟随鼠标移动；右上角 **–** 或双击窗口折叠，再点 **⌃** 或双击展开；**×** 关闭。折叠只显示一条紧凑状态栏，仍会优先露出其他任务的待确认/待回答/出错提醒。
4. 小窗及入口按钮会在有任务等待确认/回答时给出警示色提示，入口的 `title` 和无障碍名称也会说明有几个任务等你处理。

小窗使用逐像素透明的分层窗口：圆角卡片之外完全透明，卡片内是约 67% 不透明的深色玻璃底，文字、图标、进度条和按钮仍保持不透明，不会被背景内容“洗淡”。这是可读性与透视之间的默认折中；如果希望更透或更实，可以调整 `TaskFloatOverlay.cs` 里的 `BackgroundAlpha`（`0`–`255`）。

## 小窗显示什么

| 区域 | 含义 |
| --- | --- |
| 状态胶囊 | 运行中、待确认、待回答、已完成、本轮已结束（回合结束但清单仍有未勾选项）、出错、已停止、待处理、待命。 |
| 当前阶段 | 正在准备 / 思考 / 生成回复 / 执行工具；等待权限确认或回答问题时给出对应文案。 |
| 进度条与比例 | 使用模型的 `todo_write` 任务清单（已完成 / 总数及百分比）；没有清单且任务返回输出流时使用流动进度条，否则显示静止的进度轨道和工具调用计数。出错时不会画成 100% 完成条。 |
| 最近输出 | 正在生成的文本、当前进行中的清单项，或最近回复 / 提示的摘要。 |
| 耗时与附加任务 | 当前轮已用时间或完成用时；窗口顶部用紧凑标签汇总其他任务。 |

### 多任务提醒

- 显式选择的焦点会保留；其他普通会话按 **待确认 → 待回答 → 出错 → 本轮结束 → 完成 → 运行中** 的顺序聚合成头部彩色标签。多种同时存在时可以分辨（如“待确认 1”“待回答 1”“出错 1”）。
- 自动模式（从侧栏打开或焦点失效/为空）先选“需要关注”的任务：待确认 → 待回答 → 出错 → 运行中 → 已完成 → 其他，再按最近活动排序。
- 子代理会话不单独计入任务/其他标签；如果显式聚焦到某个子代理会话，它仍可显示，其他普通任务仍会汇总。
- 关闭小窗时侧栏/标题栏入口会先用警示圆点、`title` 和 `aria-label` 提示需要关注的任务。

## 位置与折叠记忆

小窗把位置和折叠状态保存在用户级文件 `%LOCALAPPDATA%\dsh-task-float\preferences.json`（不在插件源码目录，也不随临时状态删除）。拖动（移动停下后约 0.3 秒保存）、折叠/展开或关闭时写入；下次打开、插件重载或 DSH 重启后恢复。

恢复时会按当前显示器的工作区校验：原屏幕不在了、分辨率变小或偏好坐标在屏幕外时，会夹回最近可用工作区并保证整窗可见；折叠/展开改变高度时保持底边锚定并再次夹紧。需要重置位置时删除该偏好文件即可。快照渲染和测试使用独立或空的偏好路径，不会触摸这个用户文件。本机实测覆盖了离屏坐标夹回与折叠恢复；多显示器布局切换未在实机上单独验证。

## 启动、退出与重试

- Host 启动 helper 后等待最长 4 秒的 `ready` 握手（helper 确认窗口和消息循环可用后才算开启）。缺失/损坏的 helper、启动期错误、异常退出、握手超时都会返回可读原因，不再把 `spawn` 当作成功。
- 运行中 helper 如果**不是**通过窗口关闭按钮/WM_CLOSE 正常关闭，而是被强杀或崩溃，会进入持久错误态：入口按钮显示 **异常退出，重试**（英文 `Crashed — retry`），`title` 带原因；再次点击会清空错误并重新尝试。
- 点击 **×** / 正常窗口关闭会被标记为用户关闭：不报错、不显示崩溃提示；DSH Host 退出时 helper 也会通过父进程存活检查自动关闭。
- 若启动失败（如组件缺失、超时），入口显示“打开失败，点击重试”，并带有具体原因。

## 行为与限制

- **Windows 桌面版限定。** 悬浮窗由随插件附带的 `.NET Framework 4.x` WinForms 小工具绘制，使用 Windows 10/11 自带的运行时，不依赖外部安装或网络。
- **本地、只读、派生视图。** 数据来自当前 DSH 进程里的实时 Agent 与会话事件，不写入会话日志，也不向远程服务发送任务内容。小窗只读取 Host 写入本机临时目录的状态文件。
- **普通会话优先。** 子代理会话不单独列为任务，避免并行子代理把运行数放大；主会话仍会显示为运行中。
- **重新加载会关闭旧小窗。** 停用/重新启用插件或 DSH 退出时，Host 会结束旧 helper 并清理临时状态；再次打开后会从当前仍存活的会话日志重建视图。DSH 重启后需要重新点击打开（除非开启 `autoStart`）。
- **权限确认 / 回答问题只提醒。** 小窗不提供同意、提交答案或停止任务的按钮；这些操作仍必须在 DSH 中完成。
- **独占全屏游戏** 可能盖住任何置顶窗口；普通无边框全屏视频通常不会。

## 后台开销

Host 不再定时无条件写盘：结构事件合并后约 180 ms 最小发布间隔，流式文本约 1 Hz，耗时文本只在有任务运行时按约 1 Hz 变化写入；完成/出错/待命等稳定态没有变化就不写状态文件。Native 端用 `FileSystemWatcher` 接收变化，稳定态每秒一次轻量计时器、两秒一次兜底读取（仍远低于旧版 100 ms 计时器 + 四分之一秒读盘），只在无确定进度的运行任务展开显示时以 10 fps 重绘流动进度条；有清单比例、已完成或折叠状态不重绘动画。

在 16 逻辑核心、4.192 GHz 标称时钟的 Windows 环境中，用独立的 Node 发布模拟器 + 真实 helper 测 60 秒稳定窗口（`test/performance/benchmark.mjs`，改前/改后分别使用当时的 helper 与对应发布策略；CPU 为 `QueryProcessCycleTime` 的 helper 周期折算毫秒，写入次数为成功发布状态文件的次数）：

| 状态 | 改前 helper CPU | 改后 helper CPU | 改前写入 | 改后写入 |
| --- | ---: | ---: | ---: | ---: |
| 运行中、带清单进度、耗时每秒变化 | 约 800 ms | 约 143 ms | 119 次 | 60 次 |
| 已完成并静止 | 约 375 ms | 约 51 ms | 118 次 | 1 次（仅初始状态） |

以上是隔离测量的插件自身开销与模拟发布开销，不包含 DSH Host 其他业务；`Get-Process.TotalProcessorTime` 在本机按 15.625 ms 粒度计，会低估这种轻量 helper，所以统一用高分辨率周期计数折算。完整数字、口径和原始结果见 `test/performance/README.md`。

## 高级配置（YAML）

本插件不提供设置页表单。`autoStart` 默认 `false`，由你点击按钮打开；高级用户可把 `cordis.patch.yml` 中 `task-float` 行的 `config.autoStart` 改为 `true`，再重新加载插件，这样 DSH 加载插件时会自动打开悬浮窗。小窗语言由 DSH 当前界面语言自动决定（中文或英文）。

```yaml
config:
  autoStart: true
```

## 停用与卸载

在 DSH 的 **插件** 页面停用或移除 **任务悬浮窗（Task float）**。停用时 Host 会结束 helper 进程并删除临时状态文件；会话本身不受影响。用户级位置/折叠偏好保留，方便再次启用；要彻底清除可删除 `%LOCALAPPDATA%\dsh-task-float\preferences.json`。

## 兼容性

针对 DeepSeek Harness `0.3.0-rc.4` 的桌面版开发，`engines.dsh` 为 `^0.3.0-rc.4`。依赖的 Host 能力：`ctx.agents`、`ctx.connection.fetch`、`agent/*` 与会话事件。回归检查：`node test/run-all.mjs`（纯逻辑/监督/发布器）、`node test/overlay-integration.mjs`（真实 Windows helper + 监督器的握手、偏好、夹回、用户关闭、崩溃与重试）。

## English quick start

Click **Task float** at the bottom of the DSH sidebar, or the button in any session header. A header button reads **Shown here** only for the task the window actually displays (`primaryId`); otherwise it reads **Show in float**. A blank, cold, or disposed session cannot make a false “shown” claim. The native window stays above other apps, out of the taskbar, and without keyboard focus. Drag any non-button area to move it; **–** or double-click folds/unfolds; **×** closes it. When folded, it keeps showing urgent other-task attention chips. Clicking a session button switches the float to that session. Position and fold state persist in `%LOCALAPPDATA%\dsh-task-float\preferences.json` and are clamped back into a visible work area after display changes. The rounded card uses a per-pixel translucent layered window: fully transparent outside the card, about 67% opaque dark glass inside, with opaque text, icons, progress bar, and buttons.

Header chips summarize other tasks in this order: needs approval, needs answer, failed, turn ended with open checklist items, completed, running. Auto mode (sidebar or stale focus) chooses approval → answer → errors → running → completed → others, newest first, while explicit focus is preserved. Entry buttons show a warning dot and mention tasks needing you in their title and accessible name even before the float is opened. A bounded 4-second ready handshake reports launch errors; an unexpected helper exit becomes a persistent “Crashed — retry” state, while the window × close is distinguished as a user close and never faults. The Host publishes state on change only (about 1 Hz for elapsed time while running, zero writes for stable completed/error/idle states); the helper uses a file watcher and animates only an indeterminate running progress bar.

The float is read-only: approve permissions and answer questions in DSH itself. Closing it or disabling the plugin never stops a task. Windows desktop only; task data stays on this machine. Visual labels follow the DSH UI language. Use `config.autoStart: true` in `cordis.patch.yml` to open it when DSH loads.
