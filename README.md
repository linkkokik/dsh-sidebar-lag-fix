# dsh-sidebar-lag-fix

**解决了打开侧边栏略微卡顿的问题。**

一个只做一件事的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 客户端插件：**右侧任务树侧边栏开合时，先让整个中心栏淡出，在内容不可见时完成一次宽度重排，再淡入新排版**，避免看到文字和其他元素逐帧移动造成的卡顿感。

左栏保持 DSH 原生的 0.3 秒过渡，不受影响。

## 它解决什么

DSH 的三列框架用 `grid-template-columns` 过渡来做侧边栏开合。右栏开合时，中栏宽度逐帧变化，整篇对话就要逐帧重新排版——长会话里这就是明显的顿挫。

即使只重排一次，文字换行位置突然跳变也会让人觉得“顿了一下”。所以这个插件把这一次重排藏在整栏透明并带一点模糊的瞬间：

1. 暂时把三列框架固定在旧宽度，同时让整个中心栏（标题、视图 tabs、对话文字、进度条、输入框等，以 `[data-chat-flow]` 定位它所在的列）约 60ms 内淡出，并轻微高斯模糊到 4px；
2. 确认整栏透明度确实已经到 0 就**立刻**放开旧宽度、只触发**一次**重排（主线程忙时会一直等到真正透明，没有额外的固定 hold 等待）；右栏面板自己的 `transform` 滑动继续在合成层运行；
3. 等**视图标签栏的折叠/展开落地**（顶部“对话 / 统计 / 用量 / 回退…”一项变少或变多也属于重排的一部分；折叠会一直等到它落地，展开有约 50ms 的最小确认时间），就立刻让新排版的内容淡入，模糊从 4px 回到 0（约 120ms）。不留多余的静帧，白屏时间就是淡出尾巴加标签栏落地所需的那一点；
4. 轨道的 1ms 过渡仍会触发 `transitionend`，DSH 可以按原路径清掉 `data-animating`。

## 安装

### DSH Desktop

在 DSH 的 **插件管理 → 添加插件** 中填写：

```text
github:linkkokik/dsh-sidebar-lag-fix
```

启用后刷新页面（`Ctrl+R`），或重开 DSH。

### DSH Web（CLI）

```sh
dsh plugin --profile web add github:linkkokik/dsh-sidebar-lag-fix
```

然后重启 `dsh web` 并硬刷新页面（`Ctrl+Shift+R`）。

> 还没发布到 npm；目前从 GitHub 安装。安装源也可以换成任意镜像或 fork 地址。

## 兼容性

- 已在 **DSH Desktop 0.4.0-rc.1 / Windows 10** 上实测可用。
- `engines.dsh` 声明为 `^0.4.0-rc.1`（接受 0.4.0-rc.1、0.4.0 及 0.4.x）。
- 依赖 DSH Web 客户端当前的几个内部 DOM 标记：`data-animating`、`data-rightbar-collapsed`、`data-chat-flow`、`data-conversation-tabs`，以及三列框架上的内联 `grid-template-columns`。上游如果改名，插件可能退回普通行为或需要更新，停用即可。
- 不修改 `app.asar`，不依赖系统“动画效果”开关。

## 行为说明

- 只对**右侧栏开合**生效；左栏沿用原来的缓动过渡。
- 打开和关闭两个方向都会走淡出 → 重排 → 淡入。淡出覆盖整个中心栏，不只是对话文字；淡出/淡入同时带 4px 高斯模糊。
- 顶部视图标签（对话 / 统计 / 用量 / 回退…）因宽度变化而折叠或展开时，会等它稳定后再淡入，不会在文字已经出现时单独跳一下。
- 系统启用 **减少动态效果** 时，跳过淡入淡出，只保留 1ms 的轨道切换。
- 快速连点：第二次点击会取消淡出保持，退回普通 1ms 立即切换，不会停在半透明状态。若第二次点击把网格带回保持中的旧宽度（没有新的宽度变化），会同时撤掉 1ms 覆盖，紧接着切换左栏仍保持原生缓动。
- 插件是纯客户端、零依赖、零网络、零遥测，不新增工具，不改会话记录。卸载时会移除样式、观察器和所有临时属性。

## 回退

在插件管理里停用或移除 `dsh-sidebar-lag-fix`，页面刷新即恢复 DSH 原生行为。也可以直接删掉 profile 中对应的依赖/条目。

## 开发与测试

需要 Node.js 22+，以及本机有 Chrome 或 Edge（也可以通过 `CHROME_PATH` 指定）。

```sh
node tests/run-browser-test.mjs
```

这个测试会在真实的 Headless Chrome 里加载 `tests/behavior.html`，通过 CDP 断言：

- 右栏开合：旧宽度保持 → 中心栏淡出 → 新宽度重排 → 淡入 → 状态清理；
- 左栏切换不打标记，保持 `0.3s` 原生过渡；
- 快速连点不会留下半透明或旧宽度；
- 卸载后样式与标记全部清理。

## 文件

| 文件 | 作用 |
| --- | --- |
| `client.js` | 浏览器半：注入样式 + 观察右栏开合 + 淡出/保持/淡入状态机 |
| `index.js` | 宿主半：空实现，仅用于挂载 bundle |
| `cordis.patch.yml` | bundle patch：插入 `sidebar-lag-fix` 行 |
| `package.json` | `dsh.client` / `dsh.bundle` 声明、元数据 |
| `locale/*.json` | 插件管理的标题/描述（中/英） |
| `icon.svg` | 插件图标 |
| `tests/behavior.html` | 行为测试页面 |
| `tests/run-browser-test.mjs` | Headless Chrome 测试运行器 |

## 更新记录

见 [CHANGELOG.md](./CHANGELOG.md)。当前版本为 **v1.3.0**：适配 DSH 0.4.0-rc.1，保留整栏淡出 + 4px 高斯模糊、等真正透明再重排、视图标签栏同步与更短的白屏时间。

## 致谢 / 参考

- DSH 上游的 [折叠侧栏控制栏设计记录](https://github.com/deepseek-ai/deepseek-harness/blob/8bd073392eef6f54e921a093b95076248eb08cbb/.agents/notes/archived/bug-fix/2026-07-22-collapsed-sidebar-control-rail.md) 里，左侧栏就采用了“冻结内容宽度 + 淡出，滑动过程中不重排”的思路；本插件把同样的思路用于右侧任务树栏造成的**中栏**重排。
- 相关问题/替代方案：官方讨论 [#14666](https://github.com/deepseek-ai/deepseek-harness/discussions/14666)，以及社区插件 [dsh-ui-harmonizer](https://github.com/Physicolor/dsh-ui-harmonizer) 的 “Smooth Panel Toggle”（采用“宽度瞬间到位 + transform 模拟滑动”，和本插件的淡出方案取舍不同）。

本插件与 DeepSeek 官方无关，仅为社区作品。

## License

MIT
