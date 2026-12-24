# 0005 分区功能走宿主公开 API（目录选择器例外），无法定位到单条任务时就退为打开面板

- 状态：已采纳（2026-11-09）；2026-11-29 修订「目录选择器通道」
- 相关：`client.js` 的任务/插件/项目相关交互、`.agents/notes/` 未采用的契约外做法

## 背景

0.4.0 的需求里有几项看起来「宿主应该能直接做」，逐个核实后发现公开面并不覆盖全部。设计阶段把每条都查到了源码级，避免实现到一半才发现走不通，也避免为了「功能完整」去用契约外接口。

查证结果：

| 想要的 | 宿主公开能力 | 结论 |
| --- | --- | --- |
| 项目中新建会话 | `uiWorkspace.startSession(workspaceId)` | 可用（**返回 void，拿不到新 id**；需要 id 时用 `connectWorkspace`） |
| 添加项目 | `pickDirectory()` + `workspaces.create({ path })` | 可用，但见下方「pickDirectory 的两条路径」 |
| 项目下的会话 | `WorkspaceView.sessionIds` 已在数据里 | 可用（已是宿主过滤后的结果，见下） |
| 任务按状态分区 | `remote.schedule.catalog()` 返回全部状态（内部 `entries()` 只 map+sort，不按状态过滤） | 可用 |
| 插件分区 | `pluginManager/listBundles` 每项带 `enabled` / `installed` | 可用 |
| **定位到单条任务详情** | ❌ 选中任务存在 `TaskManagerPage` 内部的 `useState(selectedId)`；`selectPanel` 只能开面板不能传参；`openRightbar(track, fullscreen)` 不能指定 tab；`openTaskDetail` 只在 ui-schedule 内部组件间流转 | **不可用** |
| **隐藏 Web 折叠轨、改为插件接管** | ❌ 2026-12-01 查证（见下方「Web 折叠轨接管」小节）：折叠列宽是宿主 TS 硬编码常量（`SIDEBAR_COLLAPSED = 56`）并以内联样式写 frame，改它即硬约束 3；伪造平台属性炸 shortcuts；强行压列砍断宿主动画状态机、藏掉设置面板（折叠列的 fixed 后代）、污染自身列宽探测 | **不可用**（干净解法是宿主一行式 PR；插件可独立交付的上限是共存模式） |
| **打开设置面板** | ❌ 2026-12-01 重新查证（结论不变，但排除链更完整）：设置面板的 `open` 是 `ui-settings-general` 闭包里的私有 shell store（`shell-store.ts` 的 `createSettingsShellStore`，`whenAccess` 内创建后只挂进 `sidebar.settings` 槽注册，无公开句柄、无 Remote 端点、无 preload 桥）。逐条排除：`layout.selectPanel` 只有 `plugins`/`schedules` 两个中央面板 id，设置是 sidebar modal 不是中央面板；`settings.launcher`/`settings.notice` 的 owner props 虽带 `openSettings` 但两槽均被账号插件独占（0.3.1 的教训），抢槽即顶掉宿主账号菜单；`pluginNavigation` 只有 `openList`/`openBundle`（插件管理中央面板）；shortcuts 命令 `settings.open`（⌘, 与菜单栏「设置…」的终点）注册方是 `ui-settings-general` 自己，而 `Shortcuts` 公开面只有 `register`/`registerFixed`/`edit`/`recording`/`closeWindow`/catalog，**没有 `invoke`/`dispatch`**，插件不能触发已注册命令；Desktop 下合成 `KeyboardEvent` 无效（`dom.ts` 的 `if (native) return`，可配置快捷键只信 Electron 主进程通道）；伪造 `{kind:'menu'}` 输入需要主进程 `webContents.send`；preload 桥清单里没有任何 settings 桥（对照 `__DSH_DIRECTORY_PICKER__` 的存在即知）；`remote.settings.openSettingsDocument` 打开的是设置文档不是面板。与 pickDirectory 的本质差异：那次是「公开通道体验差、私有桥更好」的通道选择问题，这次是**唯一通道本身不在公开面**。真要实现需改宿主：仿 `pluginNavigation` 先例，`ui-settings-general` 把 shell store 以 `settingsNavigation` 服务 provide 出来（`open(sectionId?)`），插件一行 `ctx.get('settingsNavigation')?.open()` 即可，含定位到指定分区 | **不可用** |

## 决定

1. **功能默认只依赖上表「可用」一列的公开 API**，不读宿主内部 store、不 `entriesOfSlot(...).inject()` 偷 props、不改宿主 `packages/*`。唯一的例外是目录选择器通道，见下节——它是「私有桥优先 + 公开 API 兜底」的渐进增强，不是对私有内部状态的依赖。
2. **任务条目点击退为「打开定时任务面板」**，不做「定位到这一条」。面板内部本来就有详情，只是不能自动选中。这与 0.3.1 处理「设置入口」的方式一致：能力不可达时，把路径给清楚，而不是硬凑。
3. 插件的启用状态**只读展示**，不在浮层内提供开关。写操作要处理审批、失败恢复与重启提示，收益不抵复杂度；宿主插件管理页已经完整。
4. 「未启用」分区**只列 `installed && !enabled`**，不列尚未安装的官方按需插件——后者点了要触发安装流程，属于另一类操作。

## 三条容易踩错的细节（实现前务必知道）

### `pickDirectory()` 有两条路径，Desktop 走的是另一条

`uiWorkspace.pickDirectory()` 经 Remote `directory-picker/pick` 调 Host，要求挂载的后端具备
`native` 能力（`requireCapability('native')`）；否则以 `directory-picker/unavailable` 拒绝。
后端由 `resolveDirectoryPickerBackend` 决定：非 loopback 绑定、SSH、或 Linux 无 DISPLAY 时退回
`browse`（应用内自绘浏览器，没有 `native` 能力）。

Desktop 用 Web profile、Host 绑 `127.0.0.1`，darwin 上应解析为 `native`。但 Desktop 还有一条
**优先通道**：preload 暴露的 `window.__DSH_DIRECTORY_PICKER__.pick()`（走 `dialog.showOpenDialog`），
`ui-directory-picker-native` 优先用它。

对插件的含义：`uiWorkspace.pickDirectory()` 在 Desktop 上可用，但**界面是英文**——
见下节。

### Web 折叠轨接管（2026-12-01 调研）：插件侧无干净路径

「Web 端隐藏宿主 56px 折叠轨、由本插件接管」逐条排除后的结论。

**为什么 Web 有宿主轨而 Desktop 没有**：`AppFrame` 的 `collapsedWidth = drawer || darwin || windowsTitlebar ? 0 : SIDEBAR_COLLAPSED`。`SIDEBAR_COLLAPSED = 56` 是 `ui-layout/src/client/columns.ts` 的 **TS 硬编码常量**（非 CSS 变量、非 config、不在 theme token），计算结果以内联样式 `gridTemplateColumns` 写在 frame 元素上，resize / 折叠动画 / drawer 切换时宿主重算重写。Web 端 `data-platform` 从不被设置（仅 Electron preload 的 `markDocumentPlatform` 写入），所以 Web 折叠列恒为 56px，宿主在里面画着完整轨（展开钮 / 新建会话 / 面板行 / 工作区树 / 设置齿轮，`SidebarRoot.tsx:299-444`）。

**逐条排除**：

| 路径 | 障碍 |
| --- | --- |
| 改列宽 | 常量硬编码 + 内联样式 + 宿主持续重写。`!important` 对抗即硬约束 3 否决；且宿主每次重算赢先手，resize 流会肉眼闪烁（一帧 56 一帧 0） |
| 伪造 `html[data-platform='darwin']` | 看似最优（宿主自己归零），但 `shortcuts/dom.ts` 的 `detectEnvironment` 读同一属性判 `runtime: 'desktop'`，`ShortcutsService` 构造随即要求 `dshDesktop.keyboard` 桥（Web 没有）→ `throw 'Desktop keyboard bridge unavailable'`，全部快捷键瘫痪；另牵动 `web/src/base.css` 30+ 条 darwin 规则与设置面板 css、文件菜单文案 |
| 藏内容不改列宽 | 留 56px 空白带；再压列宽回到对抗覆写 |
| layout store | `setSidebar`/`toggleSidebar` 只管展开宽度与折叠开关，折叠列宽不在 store，无公开动作 |

**强行压列的三重反噬**（即便愿意违反硬约束 3）：

1. **动画状态机被砍断**：宿主折叠过渡是 grid track 宽度的 transition，靠 `transitionend` 清 `data-animating`；中途覆写列宽使 transition 不触发或提前结束，`SidebarRoot` 的 150ms settle 定时器与 `.fading`/`.railIn` 两段动画全部建立在「列宽最终是 56」的预期上。
2. **设置面板是折叠列的 fixed 后代**（`ui-settings` 全屏面板 DOM 上住在列内，宿主源码注释明说）：列压 0 加 `overflow:hidden` 即藏掉 ⌘, 面板；不加则 56px 轨内容溢出可见——要两全还得给设置面板写专门豁免，覆写链从一条变三条。
3. **插件自身判据被污染**：`useHostSidebarWidth` 探测 frame computed 列宽，覆写后读到的是自己写的 0——判据从「探测宿主真实状态」退化为「自己骗自己」，宿主真改折叠行为时插件已无法感知。

**能力缺口**（假设轨真藏掉）：宿主 Web 轨上的设置齿轮没有插件对应物（见查证表「打开设置面板」行），折叠态用户失去设置直达；`sidebar.footer.action` 槽的宿主其他插件动作也无枚举。插件 `shouldRenderRail` 的列宽判据设计有一条红利：宿主真把折叠列归零后插件轨自动出现，判据代码一行不用改。

**结论**：期望的「隐藏宿主轨 + 插件接管」需要宿主一行式 PR——`collapsedWidth` 加公开开关（html 属性或 layout 偏好，`data-windows-titlebar` 同款机制），宿主定义宿主文档化，插件设置它属于使用公开机制；插件可独立交付的上限是**共存模式**（放宽 `hostCollapsedColumnIsEmpty` 判据为「宿主无轨或用户开启共存」，宿主轨保留、插件浮层增强）；硬覆写永不推荐，且本仓库 `check-source.mjs` 的 `!important` 否决会先拦住自己。

### 目录选择器通道（2026-11-29 修订）：私有桥优先，公开 API 兜底

原文把「只走公开 API」当成了对所有能力的一刀切，于是「添加项目弹出英文对话框」被记为
不可修复的已知缺陷。2026-11-29 按用户要求重新核查源码后，结论改变：**英文不是必然的，
是通道选择的结果**。

两条通道的实际差别：

| 通道 | 入口 | macOS 实现 | 语言 |
| --- | --- | --- | --- |
| 公开 `uiWorkspace.pickDirectory()` | Remote `directory-picker/pick` → Host | `osascript` 跑 JXA `NSOpenPanel`（`packages/host/directory-picker-native/src/native-picker.ts`） | 标题硬编码 `Select Workspace Directory`；osascript 进程不带宿主 app 的本地化 Info.plist，AppKit 字符串也按英文渲染 |
| Desktop preload 桥 `window.__DSH_DIRECTORY_PICKER__.pick()` | 渲染进程 main world 全局对象（`apps/desktop/src/preload-app.ts:104`） | IPC → Electron 主进程 `dialog.showOpenDialog(window, { properties: ['openDirectory', 'createDirectory'] })`（`apps/desktop/src/directory-picker.ts:24`） | 无任何自定义文案，整窗跟随系统语言；且是挂在本窗口的 sheet |

插件与宿主 UI 同进程、同 main world，桥是普通全局对象，直接读即可；IPC 侧只校验主窗口
mainFrame 与 `dsh://app` origin，不区分调用方是宿主还是插件。宿主自己的
`ui-directory-picker-native` 正是「桥优先、`pickDirectory()` 兜底」这个顺序，插件照用。

决定（本次修订新增的第 5 条）：

5. **目录选择器允许走私有 preload 桥，但必须同时满足**：
   - 只是**渐进增强**：桥缺席（Web、SSH/远程、桥被宿主移除）时自动回退公开
     `uiWorkspace.pickDirectory()`，功能永不依赖桥存在；
   - 桥形状探测（`pick` 是否为函数）、同步抛错与 Promise reject 都回退，并打
     `[dsh-sidebar-rail]` 告警；
   - 桥正常 settle 的结果**原样采纳**——`null` 是用户取消，绝不再弹一次公开选择器；
   - 决策收敛在 model 层纯函数（`src/client/model/directory-picker.ts`），可单测；
     三态归一化两条通道共用，不分叉。`REMOTE_TIMEOUT_MS` 只包住登记 RPC `workspaces.create`；**选择阶段（等待用户在原生对话框里操作）不设超时**——之前把整条序列放进 5 秒预算，用户在对话框里多停几秒就会先看到「添加项目失败」，宿主随后却登记成功（2026-12-24 修复）。

代价是显式接受的：双下划线全局名没有兼容承诺，宿主升级后最坏结果是悄悄退回英文对话框，
不会坏功能。这与「不偷宿主内部 state / props」不冲突——桥是宿主刻意暴露给渲染进程的
能力面，不是组件内部状态。

### MCP 服务器列表：`remote.connectors` 私有 remote（2026-12-17 新增例外）

宿主连接器页的自定义 MCP 服务器列表与开关来自 `dsh-client-ui-connectors` 的私有
remote `remote.connectors`（`watchServers` 流 + `setServerEnabled(id, enabled,
revision)`），它是该 UI 插件自己 `ctx.remote.$mount()` 到共享根 `ctx.remote` 上的
命名空间，不在插件运行器的 `api-catalog` 公开服务表里，也不在 `dsh-api-remotes`
的默认挂载清单里；`connectors/*` 与 `mcpManager/*` 在 LIVEshare 的
`endpoint-classification` 里都是 `owner-only`。

真机探针（DSH `0.3.0-rc.3`）实测：插件在 `apply` 里 `ctx.get('remote.connectors')` 能拿到
对象（方法：`watchServers`、`setServerEnabled`、`saveServer`、`removeServer`、
`scanImports`、`importServers`），`watchServers` 推首帧
`{available:true, revision, servers:[...]}`（本机 5 台全 `on`），用假 revision 调
`setServerEnabled` 返回 `{ok:false, error:{code:'connectors/conflict'}}`——调用能到达
Host、revision 校验在写入前拒绝，未改动配置。

本次为「MCP 服务」浮层新增的例外（第 6 条）：
6. **MCP 服务器列表与开关允许走 `remote.connectors` 私有 remote**，但必须满足：
   - 只做渐进增强：`remote.connectors` 缺席或形状不符（非 owner、宿主无连接器页、
     版本变动）时，浮层显示明确的「不可用」失败态并提供「打开面板」入口，绝不让
     插件加载失败或显示假数据；
   - `watchServers` 的流订阅有 `REMOTE_TIMEOUT_MS` 预算，超时落「加载超时」失败态；
   - `setServerEnabled` 回来的 `RemoteResult` 帧按 `ok:false` 的 `code` 区分
     `connectors/conflict`（提示重试，UI 不自行重连）与其他失败，错误可读；
   - 与宿主连接器页同一安全口径：对 `stdio` 服务器从 `off` 到 `on` 的启用必须先经
     一次明确确认（本地命令以用户权限运行、不经沙箱），不得静默放行；
   - 归一的输入一律按 `unknown` 收窄（`model/mcp.ts` 纯函数，可单测）；
     `normalizeMcpFrame` 对畸形帧退化为 `available:false` 而不是画空列表。

新字段「transport」来自宿主行 `raw.transport`，仅用于判断是否需要运行确认。
开关用最新一帧的 `revision`；不在 UI 自己重连流（conflict 后请用户重试或重开浮层）。

### `sessionIds` 不是「全部会话」，而是宿主过滤后的成员

`entity.ts` 里是 `get sessionIds() { return this.record.sessionIds.filter(id => candidateMatches(id, path)) }`
——存储 header 的 `cwd` 经 realpath 规范化后必须等于 `workspace.path`。路径失效/不匹配的成员会被剔掉。

同时它**包含归档与空白会话**。

> **更正（2026-11-13）**：本 ADR 原文在此写「**不含子代理子会话**……所以插件侧不用再按
> `origin` 过滤一遍」，**该结论已被证伪、不可再采信**。子代理子会话的 header 带着父会话的
> `cwd` 且标记 `origin: 'subagent'`（`subagent/subagent/src/child-agent.ts:144-150`），而工作区
> 启动回填按 canonical `cwd` 归组所有持久化 header 写进 `sessionIds`、**完全不看 `origin`**
> （`workspace/workspace/src/index.ts` 的 `bootstrap`）。因此子代理子会话确实会成为工作区成员。
> 宿主自己在 `ui-workspace/src/client/tree.ts` 的 `sessionVisible` 里对成员做
> `origin === 'subagent'` 过滤，插件必须照做——实现见
> `src/client/model/workspaces.ts` 的 `projectSessionRows`，规则记录在
> [GLOSSARY.md](../../GLOSSARY.md) 的「项目行展开」条目。

`archivedSessionIds` 在 `WorkspaceSnapshot` 顶层（全局集合），**不在 `WorkspaceView` 上**。

### `catalog()` 没有 `nextRunAt`，要自己算

`ScheduleCatalogEntry` 的字段是 `scheduledAt` 加可选的 `deliveryFloorEndsAt`，没有 `nextRunAt`。
宿主自己的算法在 `ui-schedule/src/client/task-record.ts`：

```
nextRun = deliveryFloorEndsAt > scheduledAt ? deliveryFloorEndsAt : scheduledAt
```

现有代码 `client.js` 里写的是 `task.nextRunAt ?? task.next ?? task.scheduledAt ?? task.runAt`——
`nextRunAt` 与 `next` 这两个键在契约里都不存在，只是靠最后回退到 `scheduledAt` 才碰巧能显示。
0.4.0 应改成宿主同款算法。

## 后果

- 任务浮层与宿主面板之间有一次「多跳一下」的体验代价，换来的是不依赖任何未被 exports 承诺的接口。
- 宿主如果日后暴露「按 id 打开任务详情」，这条决定可以放宽；届时改的只是一处调用。
- （2026-11-29）Desktop 下「添加项目」选择器跟随系统语言；代价是对私有全局名
  `__DSH_DIRECTORY_PICKER__` 的一处可选依赖，被 `model/directory-picker.ts` 与
  `test/directory-picker.test.ts` 固定住行为。宿主若把这条桥提升为公开能力，或让
  `uiWorkspace.pickDirectory()` 内部优先走它，本例外即可收缩为一行直调。
- （2026-12-17）「MCP 服务」浮层列出并开关自定义 MCP 服务器；代价是对
  `remote.connectors`（`dsh-client-ui-connectors` 的私有 remote）的一处可选依赖，由
  `model/mcp.ts` 与 `test/mcp.test.ts` 固定行为，缺席时显示「当前宿主不提供 MCP 服务管理」。
  宿主若把它提升为公开 Remote 服务，本例外即可换回公开路径。

## 不要做什么

不要因为「看起来能拿到」就去用 `TaskManagerPage` 的内部 state、`sidebar.settings` 的内部 store，或任何 `entriesOfSlot(...).inject()` 的返回值。这些在宿主升级时会静默失效，而插件是装在别人机器上的。

私有 preload 桥与 `remote.connectors` 是两处写明条件的例外（见上节第 5、6 条）：仅限目录选择器
与 MCP 服务器列表/开关，且都仅限渐进增强，不得推广成「只要全局对象上能摸到就用」——
`__DSH_HOST_PATHS__`、`dshDesktop`、`dshPlatform` 等其他私有桥**不在**本例外范围内。
