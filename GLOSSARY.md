# 术语表

本仓库统一用词。写 issue、spec、ticket、测试名、代码命名时，用这里的词，不要换同义词。

## 轨 rail / sidebar

- **sidebar**：宿主的左侧导航列，归宿主所有（`ui-sidebar` 是它的占用者）。侧栏的展开/折叠状态、宽度、内部座位都由宿主决定。
- **rail（轨）**：本插件在 macOS 折叠态补出来的 56px 图标条。**它不是 sidebar，也不是 sidebar 的替代品**——它浮在 frame 之上，只出现在宿主折叠、且视口够宽的时候。

用错的表现：把 rail 说成「侧栏」、或在文档里暗示插件接管了 sidebar。

## 浮层 flyout

悬停轨上某个图标后弹出的列表面板（`.dsr-flyout`）。它是 `role="dialog"` 的浮层：120ms 悬停打开、移出 200ms 关闭、`Escape` 关闭。

**不是** modal（不阻塞页面）、**不是** dropdown（不依附于表单控件）、**不是** popover 里的菜单项集合。

## 折叠 collapsed

宿主侧栏处于收起状态。判定依据是宿主发布在 frame 元素上的 `data-sidebar-collapsed` 属性。

**折叠状态归宿主**：插件只读，不持久化、不在挂载时纠正。本仓库里说「折叠态」时，指的是宿主的状态，不是插件自己的开关。

## Web 折叠轨 web collapsed rail

Web 端宿主折叠时保留 56px 折叠轨（与 Desktop 归零不同），插件因此不渲染、避免双轨。2026-12-01 调研「隐藏宿主轨改为插件接管」的结论：插件侧无干净路径——折叠列宽是宿主硬编码常量（`SIDEBAR_COLLAPSED = 56`，TS 常量、非 CSS 变量、非 config），以内联样式写在 frame 上，resize 与动画时宿主重算重写；覆写它违反硬约束 3，伪造 `data-platform='darwin'` 会触发 shortcuts 服务在 Web 下的 desktop 桥缺失异常（`Desktop keyboard bridge unavailable`）并连带 30+ 条 darwin 样式分支。即便强行压列：宿主折叠动画状态机依赖 `transitionend`（会被砍断）、设置面板是折叠列的 fixed 后代（藏列即藏面板，需专门豁免）、插件自己的列宽探测会读到覆写后的假值。可行顺序：宿主一行式 PR（公开开关）＞插件共存模式（宿主轨保留）＞硬覆写（永不推荐）。

## 浮层座位 overlay seat

`shell.overlay` 槽——ui-layout 声明的 frame 级 `list` 槽，宿主用来放全局浮动表面（toast、菜单、本插件的轨）。条目自带 `id`、`order`，彼此并列而非替换。

关键含义：注册进这个座位是**增量**的，不需要声明 `children`，也不会抢占宿主已有的 UI。轨就挂在这里（`id: 'dsh-sidebar-rail.rail'`）。

## 我的插件 my plugins

插件浮层里列出的条目：**用户自己安装并启用**的 bundle。判据是宿主 bundle 列表里的

```
enabled === true && official !== true && installed !== false && availability !== 'installation'
```

`official` 单独不够：宿主自带的 `@deepseek-ai/dsh-base`、`dsh-web-app` 不在官方目录里，`official` 为 false，靠 `availability === 'installation'` 才能区分。包名 `@deepseek-ai/` 只作兜底启发式。

数据源必须是 `pluginManager/listBundles`（只有它带 `official`/`availability`）；`pluginInventory/list` 是 Loader 条目视图，这两个字段都没有。

## 置顶项目 pinned project

被用户钉在「置顶项目」分区的项目。项目次序由 `localStorage['dsh.sidebar-rail.v1']` 的
`pinnedWorkspaceIds` 保存，最近的在前。

- **只影响项目分区的位置**，不动会话、不写宿主存储。宿主另有会话级置顶
  （`pinnedSessionIds`），本插件不使用。
- **行尾图钉是状态显示**：已置顶为**实心**图钉（填充 + business 主色），未置顶为
  **描边**图钉，与宿主 `PinSession.tsx` 的 `pinned ? 实心 : 描边` 同一约定。
  按钮同时带 `aria-pressed`，读屏用户不依赖图标填充也能知道当前状态。

## 当前会话 current session

主视图正在显示的那个会话。宿主在 `ui-session` 与 `ui-workspace` 里都用 `retainedBy.mainView > 0` 判定，插件跟随同一判据，避免两个界面各说各话。

注意：这个计数由宿主维护，插件不自己 `retain(source:'mainView')` 造选中态。Desktop `0.2.2-rc.1` 上实测该计数在读时为 0（宿主侧栏同样不高亮），此时插件也不高亮——**两边一起不亮**是正确的一致行为。

## 分区 section

浮层内部的一级分组，由一个标题行加一组条目组成；可展开/收起，收起时内容卸载。0.4.0 起每个浮层都按分区组织。

关键含义：分区**只是分组，不是滚动单元**。整个浮层共用一个滚动容器，分区标题随内容一起滚动（[ADR-0009](docs/adr/0009-flyout-scroll-and-height.md)）。这与更早的「固定标题 + 独立滚动」相反——那次结构已被真机实测否决。

分区收起/展开只让内容变短：浮层高度随锚点与内容，由 `maxHeight` 封顶，因此内容跨过边界时面板会变矮——它**不是**钉死的固定高度（[ADR-0009](docs/adr/0009-flyout-scroll-and-height.md)）。

## 工作区三分区 three workspace sections

工作区浮层固定为三个分区，顺序不变：

| 分区 | 内容 | 来源 |
| --- | --- | --- |
| **置顶** | 被置顶的项目 | 插件本地 `pinnedWorkspaceIds` |
| **项目** | 其余全部项目 | 宿主工作区列表，宿主顺序 |
| **最近会话** | 全部工作区里的最近会话（空白会话只保留当前那个） | 宿主会话列表 + 任务投递时刻，按**有效更新时间**排序（默认倒序），分页显示 |

一个项目**只会出现在其中一处**：置顶了就从「项目」区移走。三个分区都可展开/收起，收起状态**不持久化**（每次打开浮层都是全展开）。

> 「置顶」在本仓库特指**置顶项目**。宿主另有会话级置顶（`pinSession`，数据在 `useWorkspaces().pinnedSessionIds`），本插件**不使用**它。

## 项目行展开 project row expansion

项目行左侧的展开箭头，展开后显示该项目下的会话列表。

- 排序用宿主顺序，但**分页显示**（见「分页」）：默认 10 条，点「显示更多」再加载 10 条；需要引起注意的行会突破水位自动显示。
- **子代理会话不列出**：与宿主 `sessionVisible` 一致。宿主那条规则的第一步就是 `origin === 'subagent'` 即不可见，而且它**对工作区成员同样生效**——子代理子会话继承父会话的 `cwd`，工作区启动回填按 `cwd` 归组时会把它们一并写进 `sessionIds`，所以不能假设它们天然不在里面。
- **归档仍不过滤**：归档的会话照常列出，只是额外标注「已归档」。**空白会话只保留当前那一个**——同样照抄宿主 `sessionVisible`：`blank && id !== current` 的会话不渲染，真实数据不删除。
- **状态标记与最近会话区同源同判定**：运行中 / 有待操作 / 已完成未读 / 空闲四种，同一个会话在两个列表里不能有两个说法。位置在行尾（规格原写行首，实际渲染在行尾，按既有裁决如实记录）。归档行与空白行行尾留空（宿主 `Rows.tsx` 的 `!archived && !blank` 规则）。
- **项目行也有状态标记**：取旗下会话里**最值得注意**的那一个（待操作 > 运行中 > 已完成未读），归档会话不参与。宿主在项目层级不聚合状态（`GroupNode` 只有 `containsCurrent`），这一格是本插件补的；文案用「旗下有会话…」而不是会话行的「运行中」，避免读屏把项目本身读成在跑。位置在**行尾固定槽**（新建会话按钮之前）——与会话行把标记放在行尾同理；固定在此让标题拿到整行可伸缩宽度，项目名只在真正放不下时才省略。idle 时整个槽不渲染，安静的行不会多出空隙。
- 没有会话时**仍可展开**，展开后显示空态文案。
- 展开状态**持久化**在 `localStorage['dsh.sidebar-rail.v1']` 的 `expandedProjectIds`。

## 分页 paging / 水位 watermark

会话列表一次不全部渲染，而是按「水位」切出一段显示。

- 基础水位 **`PAGE_SIZE = 10`**：一屏默认 10 条**非空白**会话；空白会话恒显示且不占名额。
- 自动提升上限 **`PAGE_SIZE_AUTO_MAX = 50`**：注意力行会把水位顶高，让它们不至于被挡在「显示更多」之后；上限之外只剩手动加载。**注意力行的判据两个列表相同**：运行中 / 有待操作 / 已完成未读 / 当前会话，与宿主对每个列表用同一套判定一致。
- **只升不降**：水位在同一份浮层打开期间不会回落；**浮层关闭时重置**，下次打开又从 10 条开始；不落盘。
- 「显示更多」= 在当前**有效**水位上再 `+ PAGE_SIZE`；没有剩余可显示的行时按钮**不渲染**（不是禁用）。
- 作用范围：最近会话区，以及每个项目各自的展开列表；每个列表独立计数（最近会话固定键 `recent`，项目用 `project:<workspaceId>`）。
- 机制照抄宿主 `WorkspaceBrowser` 的 `watermarkRows` / `requiredWatermark`。**两个列表的注意力判据一致**（运行中 / 有待操作 / 已完成未读 / 当前会话），与宿主对每个列表用同一套判定的做法相同。与宿主的一处有意差异：自动提升不考虑 `runningSubagentCount`（需要子代理投影，按 PRD 属于非目标）。

**不要**把分页说成「最近会话条数设置」——那个可调的 `recentCount` 偏好已在 0.4.0 整项移除，也没有对应的设置块或步进器。

## 新建会话按钮 new-session action

项目行右侧的按钮，点击后在该项目下新建一个空会话并跳过去，同时收起浮层。调用宿主公开的 `uiWorkspace.startSession(workspaceId)`。

## 添加项目 add-project action

「项目」分区标题行右侧的按钮。点击后弹出系统目录选择器，选定后经 `workspaces.create({ path })` 登记为项目。选择器通道由 `model/directory-picker.ts` 决策：Desktop 下优先 preload 桥 `__DSH_DIRECTORY_PICKER__.pick()`，桥缺席或失败时回退宿主公开的 `uiWorkspace.pickDirectory()`（ADR-0005 第 5 条）。

**登记成功后进入新项目的空白新会话**：调用宿主公开的 `uiWorkspace.startSession(workspaceId)`（与宿主自己添加工作区后的行为一致，2026-12-24 起），同时收起浮层。宿主返回值里没有可识别的 `workspaceId` 时登记仍算成功、只是留在浮层里不跳转。

**选择器语言取决于通道。** 公开 `pickDirectory()` 在 macOS 上是宿主用 `osascript` 调起的 `NSOpenPanel`，标题取自硬编码的 `Select Workspace Directory`（`@deepseek-ai/dsh-host-directory-picker-native`），`NSOpenPanel.message` 不参与本地化，osascript 进程也没有宿主 app 的本地化 Info.plist，所以整窗英文。Desktop preload 桥走 Electron 的 `dialog.showOpenDialog`，无自定义文案，整窗跟随系统语言。自 2026-11-29 起插件在 Desktop 优先走桥，因此选择器跟随系统语言；只有在桥缺席/失败回退到公开 API 时（非 Desktop、或宿主移除了桥）才仍是英文，那是宿主侧的本地化缺口，插件无法修宿主。

## 任务分区 task sections

定时任务浮层固定为三个分区，对应宿主 `ScheduleStatus` 枚举：

| 分区标题 | 宿主状态 |
| --- | --- |
| **进行中** | `active` |
| **已暂停** | `paused` |
| **已结束** | `ended` |

数据源是 `remote.schedule.catalog()`——它返回**全部状态**的任务（`entries()` 不做状态过滤）。某类为空时保留标题并显示空态文案。

默认只展开「进行中」。点击任务条目打开定时任务面板，**无法定位到具体那一条**：宿主把选中任务存在 `TaskManagerPage` 内部的 `useState` 里，没有公开 API 可从外部设置。

## 设置入口 settings path

账号 / 更多浮层只给「展开侧栏」，设置面板由宿主展开后的左下角齿轮打开，插件**无法代为拉起**（ADR-0005 查证表「打开设置面板」行）。2026-12-01 源码级重查的结论：设置的 `open` 状态是 `ui-settings-general` 闭包私有的 shell store——无公开动词、无 Remote 端点、无 preload 桥；`settings.launcher`/`settings.notice` 的 owner props 虽带 `openSettings`，但两槽被宿主账号插件独占；shortcuts 命令 `settings.open` 没有对外 `invoke`；Desktop 合成按键事件也会被 `native` 通道短路。与目录选择器不同（那次是公开通道体验差、私有桥更好，ADR-0005 第 5 条），这里是**唯一通道不在公开面**，插件侧无解，只能由宿主以 `settingsNavigation` 之类的服务把 shell store 提供出来。设置入口在浮层里的路径文案见 `account.settingsPath` 字典键。

## MCP 服务 mcpservers

「MCP 服务」浮层（图标轨 MCP 服务入口）：列出宿主连接器页里的自定义 MCP 服务器（profile 里 `@deepseek-ai/dsh-mcp-manager/server` 的每一行），并允许开/关每一台。

- **数据源**：`dsh-client-ui-connectors` 的私有 remote `connectors/watchServers` 推送流——每帧 `{available, revision, servers:[{id,name,state,error,raw.transport,inherited}]}`；`state` 是宿主归一过的三态：`on` / `off` / `failed`。
- **开关**：`connectors/setServerEnabled(id, enabled, revision)`，必须带最新一帧的 `revision`（过期会得 `connectors/conflict`，UI 提示重试）。返回的是 `RemoteResult` 帧（`{ok:true}` / `{ok:false,error}`），**不抛异常**。
- **本地命令确认**：`stdio` 服务器从 `off` 到 `on` 的启用要求一次明确确认（与宿主连接器页同口径：本地命令以用户权限运行、不经沙箱）；远程 http 服务与关闭不要求。确认判定在 `model/mcp.ts` 的 `needsRunConfirmation`。
- **分区**：「已启用」（`on`）、「未启用」（`off`）、「启动失败」（`failed`）——失败放最后，不打断正常条目。
- **官方 / 自定义**：宿主 `inherited` 为 `true` 的行来自 bundle 等组合层，标「官方」；为 `false` 的行由 profile 补丁添加，标「自定义」。
- **边界**：`remote.connectors` 非宿主公开契约（owner-only，UI 插件自己挂载的命名空间）；缺席/超时/失败都落可见失败态，并从浮层提供「打开面板」回到宿主连接器页。ADR-0005 第 6 条是它的唯一例外记录。

## 界面主题 appearance theme

宿主 `ui-theme` 服务持有的持久化偏好：`light`（浅色）、`dark`（深色）与 `system`（跟随系统，默认）。本插件只镜像读取与转发写入，不把它存进 `dsh.sidebar-rail.v1`。只在图标轨「界面主题」浮层里切换，设置页不提供主题项；宿主缺少主题服务时浮层显示不可用文案。

## 侧栏入口展示 rail entry visibility

设置页「侧栏展示的图标」用 `hiddenEntryIds`（`dsh.sidebar-rail.v1`）记录被隐藏的非工作区入口：`tasks`（定时任务）、`plugins`（插件）、`mcp`（MCP 服务）、`theme`（界面主题）、`more`（更多）、`account`（账号与设置）。

- 默认空数组＝全部展示；**`workspace`（工作区）始终展示，不能隐藏**。
- 隐藏只影响图标轨上的入口按钮；该入口正开着的浮层会立即关闭，其余入口顺序不变。工作区浮层里的行内标记（例如任务时钟）不受影响。
- 隐藏列表可一键恢复（清空 `hiddenEntryIds`），不影响项目范围、排序、置顶等其它偏好。
## 有效更新时间 effective update time

`max(SessionSummary.updatedAt, 该会话最近一次任务投递时刻 lastDelivery.deliveredAt)`。

宿主的 `updatedAt = max(createdAt, lastPromptAt)`，而 `lastPromptAt` 只在 `user/message` 且 `source.kind === 'user'` 时推进；定时任务投递的 `source.kind` 是 `'schedule'`，所以**任务跑完会话的 `updatedAt` 不变**。插件按 `lastDelivery.targetSessionId` 把投递时刻归属到会话（多个任务取最新），用它作为该会话的有效更新时间：排序与相对时间都用它，于是任务每投递一次，目标会话就按更新时间规则正常排到前面。`involvedSessionIds` 里仅创建/编辑任务的会话没有收到投递，不参与；暂停/已结束任务留下的投递记录仍计入。实现见 `model/workspaces.ts` 的 `effectiveUpdatedAt` 与 `model/remote.ts` 的 `sessionActivityTimes`。

配套：订阅 `remote.$on('schedule/changed')`，投递落库后重读任务目录（保留已就绪的行、不闪加载态）；订阅不可用时退化为只在打开浮层时读一次。

## 定时任务标记 scheduled-task mark

会话行行首那个时钟图标，表示「这个会话有活跃的定时任务」。照抄宿主 `ui-schedule` 的 `SessionScheduleMark`。

- **位置**：行首 16px 格，与状态点**争同一格**。
- **互斥**：仅当该行自身状态为 `idle` 时才显示时钟；运行中、有待操作（审批）、已完成未读时那一格让给状态点，时钟不挂载。
- **「活跃」只算 `status === 'active'`**：暂停与已结束的任务不显示标记（宿主注释：只有 active 有定时器义务）。
- **「涉及」判定**：`task.involvedSessionIds` 含该会话，或该任务的目标会话就是它（`target.kind === 'new'` 时看 `lastDelivery.targetSessionId`，否则看 `target.sessionId`）。两者都要查。
- **点击不激活会话**：图标在行按钮内部，点击 `stopPropagation`。
- 数据源是现有的 `remote.schedule.catalog()`，不新增远程调用；工作区浮层打开时也会取一次任务列表，失败或超时则**不显示标记**，不阻塞会话列表。

## 插件分区 plugin sections

插件浮层固定为两个分区：

| 分区标题 | 判据 |
| --- | --- |
| **已启用** | `enabled === true` |
| **未启用** | `installed === true && enabled === false` |

「未启用」**只包含已安装但被关闭的包**，不列尚未安装的官方按需插件（`availability === 'missing'` 的那些）。数据源同样是 `pluginManager/listBundles`。

点击条目打开插件管理面板。

## 侧栏图标轨设置 sidebar rail settings

宿主设置面板里的本插件分区（`settings.section`，`id: 'dsh-sidebar-rail'`、`order: 30`、标签 thunk 跟随 locale）。与轨共享同一个存储键 `dsh.sidebar-rail.v1`，改完即时生效：

- **默认展示会话数量** `recentCount`：每个会话列表默认展示的非空白会话条数，1–100，默认 10；也是「显示更多」每次增加的步长。
- **会话排序规则** `sessionSort`：最近会话与展开项目中的会话共用；`updated-desc`（默认，最新在前）/ `updated-asc`（最早在前）/ `title-asc`（标题字母序）。
- **项目展示范围** `projectScope`：默认 `all` 展示全部项目；选 `selected`（「仅指定项目」）后，`shownWorkspaceIds` 里的项目才在侧栏展示，未选中的项目及其会话不进入图标轨，不删除宿主数据。首次切到 `selected`（存储里还没有该字段）时初始选中全部工作区；清空后保持为空、不展示任何项目。

宿主 `settings.section` 槽从 0.2.1-rc.5 起就存在；插件只增量注册自己的 id，不动宿主分区。
