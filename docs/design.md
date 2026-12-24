# dsh-sidebar-rail · 设计说明

> 本文与实现同步维护。需求与验收见 [PRD](PRD.md)。

客户端静态模块的 `window.__ModuleLoader__.load({ id, factory })` 使用完整包名 `@skylerfee/dsh-sidebar-rail` 作为 `id`，与 `package.json.name` 和 bundle patch 的模块 `name` 一致。宿主按该包名导入工厂；不能把注册 ID 改成去掉作用域的短名。`shell.overlay` 条目 ID 和本地存储键仍使用各自已有的值。

## 实现形态：`src/` 源码 → `lib/` 产物

源码在 `src/`，按职责拆成 TypeScript / TSX 模块：`src/index.ts` 是空的 Host 入口，`src/client/index.tsx` 组织 `inject` / `apply`、locale 与两处槽注册，`client/host-adapter.ts` 封装宿主服务调用与公开类型适配，`client/preferences.ts`、`client/locales.ts`、`client/styles.css` 各自独立，`client/model/*` 是不依赖 React 与 DOM 的纯逻辑，`client/hooks/*` 与 `client/components/*.tsx` 承载交互与渲染。依赖方向是「入口 → 适配器与组件 → 模型」，模型不反向依赖入口或 UI。

`scripts/build.mjs` 用 esbuild 只做转换与打包（类型检查由 `tsc --noEmit` 单独负责），生成 `lib/index.js`（ESM，保留空 `apply`）与 `lib/client.js`（单份静态脚本）。后者把包内相对模块静态打进来，再包进一次 `window.__ModuleLoader__.load({ id, factory })`：包装里的 `module` / `exports` 是工厂局部变量，注册阶段不执行插件副作用，工厂经传入的 `require` 取得宿主 `react` / `react-dom` 并返回客户端的 `inject` / `apply`。JSX 用 classic 转换生成 `React.createElement`，运行时不额外请求 `react/jsx-runtime`；CSS 作为文本进入产物，仍由 `apply` 的 effect 创建带 `data-dsh-sidebar-rail` 标记的 `<style>` 并在卸载时删除。

`lib/` 是生成目录，不提交 Git、不手工维护；改完 `src/` 必须 `npm run build`（开发时用 `npm run dev` 的 watch）。发布包内是这份预构建产物，安装者不需要编译器。工具链决定的背景与被取代的旧选择见 [ADR-0006](adr/0006-typescript-source-and-build.md)；下面的章节描述的是设计与约束，不因源码形态改变而改变。

## 1. 定位：增量插件，只补一个状态

宿主在 **macOS Desktop + 侧栏折叠** 时没有折叠图标轨。此时 `AppFrame` 把左侧列折到 0 宽（`const collapsedWidth = drawer || darwin || windowsTitlebar ? 0 : SIDEBAR_COLLAPSED`，`SIDEBAR_COLLAPSED = 56`），列上还有 `overflow: hidden`。本插件添加默认隐藏、按需唤出的 56px 图标轨，不为轨道占用宿主布局空间。

其余状态一律不渲染：

| 状态 | 宿主已有 | 插件行为 |
| --- | --- | --- |
| macOS Desktop 展开态 | 完整原生侧栏（搜索、视图选项、添加工作区、设置座位、账号菜单） | 不渲染任何节点 |
| Web 折叠态 | 宿主自带 56px 折叠轨（`ui-sidebar` 的 `.collapsed` rail 布局） | 不渲染，避免出现第二条轨 |
| Web 展开态 | 完整原生侧栏 | 不渲染 |
| Windows Desktop | 已在 Windows 11 真机验证 | 渲染（与 macOS 同一路径；顶部留白取 `--dsh-windows-titlebar-height`） |
| Linux Desktop | 宿主保留 56px 折叠轨 | 不渲染（列宽探测自动让位） |
| Web（任意系统） | 宿主自带折叠轨 | 不渲染。2026-12-01 调研确认「隐藏宿主轨、插件接管」在插件侧无干净路径（宿主把折叠列宽硬编码为 TS 常量 `SIDEBAR_COLLAPSED = 56` 并以内联样式写入 frame，改它即违反硬约束 3；伪造 `data-platform='darwin'` 会炸掉 shortcuts 服务的 desktop 桥检查）。干净解法是宿主一行式 PR（`collapsedWidth` 加公开开关，`data-windows-titlebar` 同款 html 属性机制）；插件可独立交付的上限是「共存模式」。详见 [ADR-0005](adr/0005-host-public-api-boundary.md) 查证表 |

判据是 `document.documentElement.dataset.platform === 'darwin'`、宿主 frame 带 `data-sidebar-collapsed` 且视口宽度 ≥ 768px，任一不成立就 `return null`。插件**在宿主设置中提供自己的分区**（`settings.section`，`id: 'dsh-sidebar-rail'`、`order: 30`，标签 thunk 跟随 locale）：可设置默认展示会话数量（1–100，步进与「显示更多」同步）、会话排序规则（默认更新时间倒序，最新在前；另有正序与标题字母序），项目展示范围（默认「全部项目」；选「仅指定项目」后才出现逐个勾选的项目开关与全选/清空），以及「侧栏展示的图标」（工作区始终展示；任务、插件、MCP 服务、更多、账号与设置五个入口可逐个隐藏，默认全部展示；全部隐藏后一键恢复）。旧的插件详情页设置块（`plugins.bundle.config`）不再注册。

## 2. 挂载点：`shell.overlay` list 槽

ui-layout 在 frame 上把 `shell.overlay` 声明为 **`kind: 'list'`、`scope: 'root'`** 的增量座位，专门给「自己的整帧浮动面」用：条目按 `id` 并存，不需要声明 `children`，不会和别的插件抢位。实际注册写法（见 `src/client/index.tsx` 的 `apply`；下面按源码简写，`h` 是 classic JSX 工厂）：

```ts
ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
  name: 'shell.overlay',
  id: 'dsh-sidebar-rail.rail',
  order: 10,
  locale: NS,
  inject: () => face,
}, (props) => h(Boundary, { fallbackText: props.fallbackText }, h(RailOverlay, props)))),
'dsh-sidebar-rail: rail overlay')
```

渲染容器是 frame 内的 `.overlayLayer`：`position: absolute; inset: 0; z-index: 20; pointer-events: none`，其直接子元素恢复 `pointer-events: auto`。因此条目自己的根节点默认「透明可穿透」，这正好适合一个把内容 portal 出去的组件。

**关键限制：overlay 条目拿不到 owner props。** 只有 `sidebar` 这类单槽的占用者才会收到 frame 给的 `collapsed / width / drawer`；`shell.overlay` 是列表条目，只有运行时 props 加 `inject` face。所以折叠状态不能靠 props 判断，见下一节。

## 3. 折叠检测：读宿主发布的 DOM 属性

- 宿主在 frame 元素上发布折叠状态：`<div className={css.frame} data-sidebar-collapsed={sidebarCollapsed || undefined} …>`（`ui-layout` 的 `AppFrame.tsx`）。
- 定位 frame：`.overlayLayer` 是 frame 的直接子节点，且带稳定标记 `data-shell-overlay`。用 `document.querySelector('[data-shell-overlay]')?.parentElement` 拿到 frame，**不用** hash 化的 CSS Module 类名（构建一变就失效）。
- 订阅用**属性范围限定的 MutationObserver**：

```js
const observer = new MutationObserver(() => setCollapsed(frame.hasAttribute('data-sidebar-collapsed')))
observer.observe(frame, { attributes: true, attributeFilter: ['data-sidebar-collapsed'] })
return () => { observer.disconnect() }
```

  只观察这一个属性，窗口 resize、无关 re-render 都不会唤醒组件；`useEffect` 清理时 `disconnect()`。

- 兜底：拿不到 frame 时一直按「未折叠」处理（不渲染），不在错误状态下画东西。

## 3.5 窗口焦点：轨只在聚焦时出现

图标轨的唤出靠指针位置，但**指针位置本身不足以说明「人正在用这个窗口」**：macOS 上指针滑进一个未聚焦的窗口，浏览器照样派发 `pointerenter`。切到别的应用后，只要指针扫过窗口左缘那条 12px 热区，轨就会滑出来——而人根本没打算用它。

判据因此是 **`document.hasFocus()`**：它回答「这个文档是否拥有键盘焦点」，窗口失去焦点时变 false。宿主自己也用同一判据做同类判断（`ui-directory-picker-browse` 的 `DirectoryBrowser` 在处理卡片 blur 时先 `if (!document.hasFocus()) return`），所以这条判断在本环境（Electron + `dsh-app://`）是被验证过的，不是猜的。

实现分两半（`hooks/use-rail-visibility.ts` 的 `useWindowFocused` + `components/RailColumn.tsx`）：

1. **唤出收敛成单一入口** `revealRail`，先判焦点再改状态。热区 `pointerenter`、轨自身 `pointerenter`、键盘 `onFocusCapture` 三条路径都走它，门禁只需一处。
2. **失焦立刻收起**。指针可能还停在轨上，但那时人已经切走了；留在屏幕上的轨属于「我刚才在用」。

除 `focus` / `blur` 外还要听 `visibilitychange`：切到别的 Space 或最小化时，focus 事件不保证到达。

键盘路径不需要额外判断：能 `Tab` 聚焦到轨内控件，窗口必然已获得焦点。

### 3.6 焦点在轨与浮层之间移动

轨（`.dsr-rail-float`）和浮层（`.dsr-flyout`）是**两个各自独立的 portal**，都挂到 `document.body`。这带来一个反直觉的后果：**它们之间不会互相冒泡 focus / blur**。

踩过的坑：`Tab` 到头像打开浮层、再 `Tab` 继续走时，轨收起了但浮层留着、头像还是 hover 态。因为

- 焦点从轨走进浮层那一下，轨只看到自己 blur，`relatedTarget` 在浮层里、不在 `currentTarget` 子树内，被 `contains(relatedTarget)` 误判成「离开」。代码用 `open !== null` 放行了这一次，好让焦点能走到浮层；
- 但放行之后**没有任何人再接住**：浮层当时没有 blur 处理，焦点再从浮层 `Tab` 到页面别处时轨根本收不到事件。

修法是不再依赖冒泡，改成主动反查 `document.activeElement` 是否落在轨根元素或浮层根元素的子树里（`focusInsideRailOrFlyout`），并让**轨和浮层各自**在 `blur` 冒泡结束后（排到下一个宏任务，避免与同一轮的 focus 处理赛跑）查这个判据；焦点真的离开整体时，同时收起轨与关掉浮层。

这也是 `panelRef` 必须真的挂到 `.dsr-flyout` 根节点上的原因——它早先只声明未挂载，导致所有基于它的判断（包括「指针是否在浮层内」）实际都是失效的。

## 4. portal 定位与避让

轨本体用 `createPortal(document.body)` 渲染，样式 `.dsr-rail-float`：

```
position: fixed; left: 0; top: var(--dsh-frame-top-clearance, 48px); bottom: 0;
width: 56px; z-index: 60; -webkit-app-region: no-drag;
background: var(--dsw-specific-sidebar-fill); border-right: .5px solid var(--dsw-alias-border-l3);
transform: translateX(-100%);
```

- **默认隐藏**：左缘保留 12px 热区，进入热区或聚焦轨内控件时唤出轨道。宿主折叠态正文抵达窗口左缘，标签行没有为浮轨留位置，因此轨道可见期间仍是临时覆盖层；隐藏后恢复正文入口。热区只负责唤出，指针位置及导航动作决定收起，避免热区被轨盖住时反复触发显隐。
- **为什么必须 portal**：折叠列宽为 0 且 `.sidebarCol { overflow: hidden }`，任何挂在列内的元素都会被裁没。portal 到 `body` 是唯一不被裁剪的面。
- **为什么 top 从 48px 起**：`--dsh-frame-top-clearance` 是宿主声明在**根元素**上的窗口 chrome 带高度（注释明确写了「Declared on the root element rather than the frame so overlays portalled to document.body inherit it too」，macOS 桌面端 48px）。这条带里有：
  - macOS 红绿灯（traffic lights 到 x 68）；
  - 宿主自己挂在 `shell.leading` 的重开 / 新会话控件（`.leadingSeat { top: 11px; left: 88px; z-index: 15 }`，`leadingMounted = drawer || darwin && sidebarCollapsed`）。
  从 48px 起排就同时避开两者；`var(..., 48px)` 的 fallback 保证变量缺失时也不压 chrome。
- **显式 `-webkit-app-region: no-drag`**：Electron 的 app-region 是**几何**而不是 stacking，浮轨盖住窗口拖拽带时必须自己 opt out（即便 body 级 portal 通常已继承 no-drag），否则点图标会拖窗口。
- **窄窗口不渲染**：判定不是 CSS 媒体查询，而是纯函数 `shouldRenderRail(platform, collapsed, viewportWidth)`（阈值 `RAIL_MIN_VIEWPORT = 768`），`RailOverlay` 用 `window.innerWidth` + `resize` 监听驱动；不满足即 `return null`，组件整体卸载。768 = 680（宿主正文最小宽）+ 56（轨宽）+ 32（两侧安全）。为什么不用 CSS：阈值语义是「正文是否还放得下」，与轨自身盒模型无关；做成纯函数还能被单测覆盖边界（`src/client/model/geometry.ts`，由 `test/*.test.ts` 直接导入执行）。为什么不是 900：旧实现的 900 是拍的，与宿主 drawer 断点（768）无对应关系；按 680 正文可读宽推导更可解释。
- **浮层位置**：`.dsr-flyout` 也是 `position: fixed`（portal 到 body），宽 288px，`left = rect.right + 8`。`flyoutPlacement` 根据触发按钮与视口计算顶部或底部距离，并以内联 `maxHeight` 限制剩余可视高度；账号浮层从头像底边向上展开。
- **浮层定高的来历与现状**：0.3.x 曾用「视口 70%」给工作区浮层定高（`workspaceFlyoutHeight` + `WORKSPACE_FLYOUT_VIEWPORT_RATIO`），因为该浮层内容长度差异最大（两条或二十条最近会话）。0.4.0 计划改为**从 chrome 带下沿占到底边**（`flyoutSectionedHeight`），但这条**实际未落地**：三个分区浮层的 `shell()` 调用自 TS 迁移起漏传 `topFlush`，于是走 `flyoutPlacement` 的锚点分支——按触发图标摆放、由内容撑开、以 `maxHeight` 封顶。取舍见 [ADR-0009](adr/0009-flyout-scroll-and-height.md)。
- **单一滚动容器（ADR-0009 的形态；票 #11 已落地）**：浮层 body 用 `.dsr-sections` 承载所有分区，整块内容共用一个 `overflow-y:auto` 滚动区。分区（`.dsr-section`）只是「标题行 + 条目组」，**不是滚动单元**，也没有高度上限：内容多就整页一起滚，标题跟着滚走；内容少就没有滚动条。分区之间的分隔线已移除，分组靠标题字重与留白区分。
- **浮层高度随内容（不是钉死）**：`.dsr-flyout` 不写内联 `height`；面板由内容撑开，`maxHeight` 按锚点以下的剩余空间封顶，超出即整块滚动。分区收起/展开只让内容变短，内容跨过 `maxHeight` 边界之前面板外框不动。`topFlush` 与 `flyoutSectionedHeight` 仍保留在代码里，作为「将来若要恢复全高」的唯一入口，但三个分区浮层当前不传它。见 [ADR-0009](adr/0009-flyout-scroll-and-height.md)。
- **分区折叠的翻转基线是 spec 默认态**（2026-12-24 修复 K2）：`foldedSections` 只记录用户动过的分区（id → 是否已收起），未记录时由各 `buildSection(...)` 的 `defaultOpen` 决定；翻转也必须以它为准。原实现写 `current[id] !== true`，对**默认收起**的 `tasks.paused` / `tasks.ended` 第一次点击算出 `true`（已收起），与默认态相同、视觉上没有变化，要点两次——这是历史 `KNOWN K2`。现在纯函数 `model/geometry.ts` 的 `toggleSectionState(folded, id, defaultOpen)` 先读 `sectionIsOpen` 得到当前开合，再写入它的反值；`FlyoutCommonProps.toggleSection(id, defaultOpen)` / `buildSection` 把 `defaultOpen` 传给 `useFlyout` 的 `toggleSection`。默认展开的分区行为不变。
- **为什么不再分区独立滚动**：0.4.0 的三段式（固定标题 + 独立滚动 + 1/3 限高）在真机上让列表被切碎、多个滚动条并存，与宿主侧栏「一个列表 + 分组标题」的习惯相反。见 [ADR-0009](adr/0009-flyout-scroll-and-height.md)。0.4.0 的旧结构（分区 `max-height`、分区 `border-top`、分区独立 `overflow`）已随票 #11 从源码移除，不再存在两套并行的滚动模型。

## 5. 为什么不改宿主列宽

看起来最「干净」的做法是把折叠列宽从 0 改成 56，再把轨嵌回栅格。未采用，原因：

1. 列宽是宿主算出来的：`AppFrame` 把 `gridTemplateColumns` 作为**内联样式**写在 frame 上，并在 resize、折叠动画、drawer 切换时重算。插件要改只能覆写内联样式 / 用 `!important` 盖宿主 CSS，和宿主的几何契约打架。
2. 折叠是一次带过渡的 track 变化（`--ds-transition-duration-slow`），第三方把宽度钉死会破坏动画与拖拽把手逻辑（`DragHandle` 只在展开时挂载）。
3. 即便改宽，macOS 折叠态列内的内容也不是为 56px 轨排的布；宿主的语义是「折叠即隐藏整个列」。
4. 结论：**不做列宽修改、不用 `!important` 覆盖宿主栅格轨**；改为 portal 浮层，代价是浮在主内容之上（已写进 README 的已知限制）。

## 6. 为什么不替换 `sidebar` 槽

`sidebar` 是 `kind: 'single'`，ui-layout 的槽文档写得很明白：

> registering here replaces the navigation column outright rather than adding to it, and the seats it declares disappear with it.

决定性理由不是「抢占风格」而是**设置会整体不可达**：`ui-sidebar` 在自己的注册里声明了 7 个子槽，其中 `sidebar.settings` 由 `ui-settings-general` 的 `SettingsRoot` 占位。一旦插件替换 `sidebar`，这 7 个子槽随之消失 → `SettingsRoot` 根本不挂载 → 设置（含账号页、主题、插件管理入口）全部没有入口。

替换还会一起带走：搜索、视图选项、添加工作区、拖拽排序、行内重命名 / Fork / 归档菜单、账号菜单。这些正是重构要「交回宿主」的部分。

因此本项目**不允许**重新引入替换 `sidebar` 的实现（`AGENTS.md` 已写成硬约束）。

## 7. z-index 层级取舍

宿主 frame 相关层级（`AppFrame.module.css`）：drag handle 11、`.leadingSeat` 15、`.overlayLayer` 20、drawer 模式下 `.drawerMask` 70 / drawer 列 71。

| 面 | z-index | 理由 |
| --- | --- | --- |
| 浮轨 `.dsr-rail-float` | 60 | 要盖住 overlay 层（20）与 leading seat（15）的视觉层，但不能压过 drawer 体系（70/71）——drawer 只在 <768px 生效，而浮轨在同一阈值下已不渲染（`shouldRenderRail` 的 768），两者不共存 |
| 浮层 `.dsr-flyout` | 2147483000（字面值） | 浮层是 body portal，要压过宿主任意表面；宿主没有提供「浮层层级」token，用极大字面值而不是 `!important` |

热区的 z-index 为 59，轨道为 60；轨道出现时会覆盖左侧 56px 正文及其点击区域，因此默认隐藏，不能据轨宽较小推断「不会挡住正文交互」。

## 8. 事件、计时与清理

| 交互 | 实现 | 清理 |
| --- | --- | --- |
| 悬停打开 | `pointerenter` 后 120ms（`OPEN_DELAY_MS`）定时器 | `clearTimers()` 卸下两个定时器 |
| 移出关闭 | `pointerleave` 后 200ms（`CLOSE_DELAY_MS`）；浮层 `onPointerEnter: cancelClose`，跨间隙不闪断 | 同上 |
| 轨道显隐 | 12px 热区或轨内焦点唤出；在图标间移动只关闭或切换浮层，导航动作同时收起轨道 | 收起定时器及窗口 `pointermove` 监听随组件清理 |
| Escape | `open !== null` 时挂 `window` keydown，关闭浮层 | effect cleanup 摘除监听 |
| 键盘进入 | 顶部功能图标上按 `↓` / `→`，打开浮层并聚焦首个按钮；浮层内 Escape 关闭并返回触发图标 | 焦点只移到当前浮层节点 |
| 定时任务 / 插件数据 | 每次打开拉取（`idle → loading → ready/failed`），10s 超时或服务不可用进入失败态；Promise resolve 后仍判断 `RemoteResult.ok`。任务列表在**任务浮层与工作区浮层**都会加载：后者的用途是给会话行标定时任务时钟（`useFlyoutList` 的 `when: ['tasks', 'workspace']`），两个入口共用同一份状态，只取一次。订阅 `remote.$on('schedule/changed')`：投递落库、编辑与删除后静默重读（保留已就绪的行，不闪回 loading），任务触发后排序随之更新；订阅不可用时退化为只在打开时读一次 | `live` 标记隔离过期结果，清理超时并重置请求标记，切回入口可重试；`$on` 返回的清理函数在关闭浮层或卸载时调用 |
| 账号数据 | 组件挂载后读取登录态；登录时并行读取 profile 与余额，各自保留失败占位。**按 PRD 非目标，不订阅 `account/watch`**，挂载期间切换登录态不会自动刷新，完整信息以宿主账号页为准 | 清理后忽略晚到结果 |
| 槽注册与订阅 | `ctx.effect(...)` 包裹 overlay 注册、locale 字典、panel 条目订阅、locale 订阅 | effect dispose 自动回收 |
| 样式 | `<style data-dsh-sidebar-rail>` 注入 `head` | 卸载时 `style.remove()` |
| 折叠订阅 | 属性限定 MutationObserver | `observer.disconnect()` |

## 9. 卸载恢复

插件卸载 / 禁用后，overlay 注册释放，组件 effect 清理 keydown、pointermove、定时器和 MutationObserver，样式节点与 portal DOM 随之移除。宿主侧栏与正文结构不由插件修改；`localStorage['dsh.sidebar-rail.v1']` 中的置顶与展开项目偏好保留，不写宿主存储。

## 10. 数据来源（全部只读）

| 数据 | 来源 |
| --- | --- |
| 会话 | 标准 prop `useSessions(state => state)` → `{ ids, byId }`，`byId[id]: SessionSummary` |
| 工作区 | 标准 prop `useWorkspaces(state => state.items)` → `WorkspaceView[]` |
| 归档会话 | `useWorkspaces(state => state.archivedSessionIds)` |
| 当前面板 | `usePanelInfo(info => info.activePanelId)` |
| 其他面板条目 | `ctx.slots.entriesOfSlot('sidebar.panellist')` + `ctx.slots.subscribe`（只读别人声明的槽，不注册、不声明） |
| 定时任务 | `ctx.get('remote.schedule')?.catalog()`（可选，失败降级）。打开任务浮层或工作区浮层时各取一次，并订阅 `schedule/changed` 在变化时重读；归一化时额外读出 `involvedSessionIds` / `target` / `lastDelivery.targetSessionId` / `lastDelivery.deliveredAt` / `status`，供会话行的时钟标记与**有效更新时间**判定，**不新增远程调用** |
| 插件 | `ctx.get('remote.pluginManager')?.listBundles()`（可选）。用 bundle 列表而非 `pluginInventory/list`：只有它带 `official` 与 `availability`，这是宿主区分「自带 / 用户安装」的结构化依据 |
| 账号头像与余额 | `remote.account.getState()` 判登录态；登录后用 `getProfile(metadata)` 与 `getBalance(metadata)` 读取头像、主钱包和赠金钱包；元数据版本取自 `__DSH_BOOT__.release.version` |
| 账号链接 | 宿主账号状态提供的用量及充值地址，只接受绝对 http(s) 链接，使用新窗口打开 |
| 会话状态标识 | 标准 prop `useSessionStatus` 提供会话状态，缺失时仅使用 summary 中可用的运行信息 |
| 定时任务标记 | 由上面同一份任务列表推导：`sessionHasActiveTask(tasks, sessionId)` = 存在 `status === 'active'` 且「涉及」该会话的任务（`involvedSessionIds` 命中，或目标会话就是它）。纯函数在 `model/remote.ts` |
| 语言 | `ctx.locale.subscribe` 包装成可订阅快照，驱动相对时间文案 |

**已知细节**：`SessionSummary` 没有 `workspaceId`，也没有归档 / 置顶字段。归属工作区靠 `WorkspaceView.sessionIds` 反查；归档靠 `archivedSessionIds` 过滤；置顶是**工作区级**的插件本地概念，宿主无对应字段。

导航动作走注入的 `layout` / `uiWorkspace`：`toggleSidebar()`、`selectPanel(id)`、`openWorkspace(id)`、`openSession(sessionId)`。**`SessionTarget` 是 `SessionId | SubagentAddress`——传裸 id，不要传 `{ kind, sessionId }` 对象**：宿主会把对象当作「没有指定会话」，释放原会话并落回新建会话空态（这正是曾经的会话跳转 bug）。

## 11. 分组规则与置顶

| 段 | 规则 | 排序 |
| --- | --- | --- |
| 置顶项目 | 命中 `pinnedWorkspaceIds` 的工作区 | 置顶顺序（最近置顶在前） |
| 项目 | 默认全部工作区；`projectScope: 'selected'` 时只含 `shownWorkspaceIds` 选中的项目 | 宿主返回顺序；展开后的会话按设置页排序规则 |
| 最近会话 | 未归档、非子代理的会话；空白会话只保留当前那一个；`selected` 范围下未选中项目的成员不进入（默认 `all` 全部进入） | 由设置页的会话排序规则决定（默认按**有效更新时间**倒序，最新在前；可选正序或标题字母序）；分页显示：默认 `recentCount` 条（默认 10，1–100），注意力行自动突破水位，点「显示更多」再 +`recentCount` |

项目展开列表与它共享两条规则：**子代理会话一律不渲染**（宿主 `sessionVisible` 对所有工作区成员生效），**状态标记同源同判定**；注意力水位同样按「运行中 / 有待操作 / 已完成未读 / 当前会话」自动突破。标记实际渲染在行尾，见 §15 的既有勘误。

**有效更新时间**（`effectiveUpdatedAt`）：宿主的 `SessionSummary.updatedAt = max(createdAt, lastPromptAt)`，而 `lastPromptAt` 只在 `user/message` 且 `source.kind === 'user'` 时推进——定时任务投递的 `source.kind` 是 `'schedule'`，所以任务跑完后会话的 `updatedAt` 不变。插件改为取 `max(summary.updatedAt, 任务 lastDelivery.deliveredAt)`（按 `lastDelivery.targetSessionId` 归到该会话，多个任务取最新）；相对时间与排序都用这个有效值，因此任务每触发一次，目标会话就按「更新时间」规则正常排到前面。`involvedSessionIds` 里仅创建/编辑任务的会话没有收到投递，不参与；暂停/已结束任务留下的投递记录仍然计入。

**项目行自身也带状态标记**（`projectStatusOf`）：取该项目旗下会话里最值得注意的那一个（优先级表 `STATUS_MARK_RANK`：待操作 3 > 运行中 2 > 已完成未读 1 > 空闲 0），归档会话不参与；全部空闲时 `idle` 不画任何东西。宿主在项目层级不聚合状态（`GroupNode` 只有 `containsCurrent`，项目行也不画点），因此这一格是本插件新增的能力，视觉上复用会话行同一套点/环。折叠的项目同样参与——收起时正是「扫一眼有没有事」的场合。

位置是**行尾固定槽**（`.dsr-project-status`，紧随其后是新建会话按钮）：`.dsr-row-main` 占满可伸缩宽度，状态槽 `flex:none` 不被长标题挤压，于是图标位置恒定、标题只在真正放不下时省略。`.dsr-project-status:empty { display:none }` 保证 idle 项目不留下空槽。另需注意全局那条 `.dsr-row:hover .dsr-row-title { text-overflow: clip }` 是为**会话**标题的 marquee 准备的——项目标题没有 marquee，已在项目行内把省略号恢复回来，否则悬停时标题会被硬切且看不到省略号。

- 置顶持久化：`localStorage['dsh.sidebar-rail.v1'] = { pinnedWorkspaceIds: string[] }`，行内图钉按钮切换，写入用合并语义（`{ ...readStore(), ...patch }`）。展开的项目存在同一键的 `expandedProjectIds`（0.4.0 起），写入同样走合并语义，两个字段互不覆盖。
- 偏好持久化（设置页与轨共享同一份 `dsh.sidebar-rail.v1` 合并存储）：`recentCount`（默认展示会话数量，默认 10、范围 1–100）、`sessionSort`（`updated-desc` 默认（最新在前）/ `updated-asc` / `title-asc`）、`projectScope`（`all` 默认 / `selected`）与 `shownWorkspaceIds`（`selected` 下要展示的项目 id），以及置顶与展开项目。首次切到 `selected`（存储里还没有 `shownWorkspaceIds`）时初始选中当前全部工作区，避免侧栏突然变空；用户清空后保持为空、不会自动回填；切回 `all` 保留已选集合；`selected` 下空集合就是「什么都不展示」，不悄悄退回全部。旧版的 `hiddenWorkspaceIds` 不再读取。`readPreferences` / `setRecentCount` / `setSessionSort` / `setProjectScope` / `setWorkspaceShown` 写走「先重读、再合并」，并通过同一快照通知设置页与轨刷新。
- 列表分页是组件内状态，不落盘：基础一页 = 设置里的 `recentCount`（缺省 `PAGE_SIZE = 10`），自动提升上限 `PAGE_SIZE_AUTO_MAX = 50`，只升不降，「显示更多」每次在当前有效水位上再加一页，浮层 `dismiss` / `retract` 时复位。实现见 `hooks/use-flyout.ts`（水位控制器）与 `model/workspaces.ts`（`watermarkSlice` / `requiredWatermark`），照抄宿主 `WorkspaceBrowser` 的同名机制。
- 折叠状态**不再**由插件持久化：宿主自己持有并持久化，插件只读 `data-sidebar-collapsed`。
- 侧栏入口展示：`hiddenEntryIds` 记录被隐藏的非工作区入口 id（`tasks` / `plugins` / `mcp` / `theme` / `more` / `account`），默认空数组 = 全部展示；`workspace` 始终展示，无法隐藏。`RailSurface` 按它条件渲染入口；若被隐藏的入口正开着浮层，`RailColumn` 的 effect 会立即 `dismiss()`（入口不在轨上，浮层不能无主残留）。隐藏入口只影响图标，不影响工作区浮层里的定时任务时钟等行内标记。
- 侧栏入口还包含「界面主题」（`theme`，排在外链 MCP 之后、更多之前）：浮层列出浅色/深色/跟随系统三项。主题读写**只经宿主 ui-theme 服务**（`ctx.get('theme')` 惰性解析，`getTheme()` 读取并缓存引用稳定化、`setTheme()` 写入、`ctx.on('theme/change')` 订阅变更），宿主服务缺失时显示不可用文案；插件不把主题写进 `dsh.sidebar-rail.v1`。设置页不提供主题项；主题只在图标轨的主题浮层里切换。

## 12. 重构中删除的能力

| 能力 | 现状 |
| --- | --- |
| 自绘展开态列（品牌行 / 新会话 / 面板行 / 分组列表 / 设置入口） | 删除。展开态完全交给宿主原生侧栏 |
| native 模式（`nativeExpanded` 开关、声明并渲染 `sidebar` 子槽、停用 `ui-sidebar`） | 删除。`docs/native-mode.md` 一并移除，不得再描述为可选能力 |
| 插件自己的折叠状态持久化（store 里的 `collapsed`、挂载时 `toggleSidebar()` 校正） | 删除。折叠状态归宿主 |
| `openSettings` 命令探测 | 删除。账号 / 更多浮层只给「展开侧栏」，把设置入口交回宿主。2026-12-01 源码级复查确认这一删除不可逆：设置面板的 shell store 是宿主闭包私有（无公开 API / Remote 端点 / preload 桥，shortcuts 亦无 `invoke`），插件侧不存在拉起通道，完整排除链见 [ADR-0005](adr/0005-host-public-api-boundary.md) 查证表 |
| `workspaceSessions` 辅助函数 | 删除。会话归属改用 `WorkspaceView.sessionIds` 反查 |
| 插件详情页设置块（`plugins.bundle.config`）与 `RailSettings` | 删除（0.4.0），改为宿主公开 `settings.section` 中的独立设置分区（`SettingsRail`，`id: 'dsh-sidebar-rail'`）；最近会话条数由该分区中的 `recentCount` 重建（默认 10，范围 1–100），并新增会话排序与项目展示开关 |

## 13. 容错

| 场景 | 行为 |
| --- | --- |
| 组件渲染抛错 | 自有 `Boundary` 拦截并渲染 `.dsr-fallback` 占位；overlay 条目不会把宿主侧栏或正文拖崩 |
| `remote.schedule` 缺失 / 失败 | 任务浮层显示失败文案 + 「打开面板」，成功空列表另显示空态；工作区浮层里则只是**不显示定时任务时钟**，会话列表照常渲染 |
| `remote.pluginManager` 缺失 / 失败 | 插件浮层同上 |
| 头像或余额不可用 | 头像使用占位；主钱包不可用显示「余额暂不可用」；账号完整信息留给宿主账号页 |
| 标准 hooks 缺失 | `selectorHook` 回退到常量读取器，不会白屏 |
| `localStorage` 不可用 / 内容损坏 | 置顶与项目展开不持久但界面可用（分页状态本就不落盘） |
| `apply` 整体异常 | `try/catch` 包住注册，只 `console.error` 一次，宿主侧栏不受影响 |
| 无工作区 / 无会话 | 对应段不渲染；空态文案 |

## 14. 与宿主的边界

- 只 `require` 平台种子模块 `react` 与 `react-dom`，不 `require` 任何宿主 Client 内部包。
- 不注册服务、不加宿主事件类型、不写宿主存储。
- 不修改宿主 DOM 结构与样式：不替换槽、不改宿主列宽、不用 `!important` 覆盖宿主栅格轨、不 toggle 宿主 class；只新增自己的 `<style data-dsh-sidebar-rail>` 与 body 级 portal 节点。
- 读取宿主 DOM 仅两处：`[data-shell-overlay]` 的父元素（定位 frame）及其 `data-sidebar-collapsed`；`<html>` 上的 `data-platform`。

## 15. 样式与可访问性

- 文字：`--dsw-alias-label-primary / secondary / tertiary`；悬停：`--dsw-alias-interactive-bg-hover / active`；浮层底：`--dsw-alias-bg-overlay`；边框：`--dsw-alias-border-l1`（浮层内）/ `--dsw-alias-border-l3`（浮轨右边框）；当前态与展开按钮：`--dsw-specific-sidebar-nav-item-active`；浮轨底色：`--dsw-specific-sidebar-fill`。
- 圆角用 `--dsw-radius-sm`（按钮、行）与 `--dsw-radius-lg`（浮层），阴影用 `--dsw-shadow-lv3`，与宿主 `HoverCard` 的组合一致。这些变量由 `ui-theme`（`styles/base.css`、`styles/gradient-shadow-text.css`，经 `styles.ts` 内联注入）全局提供，但**不在 Theme token 注册表**里，因此 `Theme.listTokens` 查不到它们——不能据此判断变量不存在。仅当变量缺失时才落到括号里的 fallback。
- 几何：浮轨 56px、按钮 36×36、图标 20px、头像 26px、浮层 288px。
- 可访问性：每个图标按钮有 `aria-label`；当前面板用 `aria-current="page"`；浮层 `role="dialog"` + `aria-label`；顶部功能图标支持方向键进入浮层，浮层内 Escape 返回触发按钮；`prefers-reduced-motion: reduce` 关闭浮层入场与轨道滑动动画。实现支持不等于完整键盘路径已验收。
- **MCP 服务**：图标轨第 5 个入口（`rail.mcp`）打开「MCP 服务」浮层，列宿主连接器页的自定义 MCP 服务器（`remote.connectors.watchServers` 推送流，`model/mcp.ts` 归一化为 on/off/failed 三态）并允许开关（`setServerEnabled(id, enabled, revision)`）。`stdio` 服务器从 off 到 on 前要求一次明确确认（与宿主同口径：本地命令以用户权限运行、不经沙箱）。`remote.connectors` 是 `dsh-client-ui-connectors` 的私有 remote（ADR-0005 第 6 条例外）：缺席/超时/失败落可见失败态并提供「打开面板」入口；开关结果按 `RemoteResult` 帧判 `ok`，冲突（revision 过期）提示重试。
  - 三分区顺序：已启用 → 未启用 → 启动失败（失败放最后）。来源标签按宿主的 `inherited`：`true` = 官方（bundle 等组合层添加），`false` = 自定义（profile 补丁添加）。
  - 旧宿主（未加载 `dsh-client-ui-connectors` bundle，例如 0.2.x，或 `remote.connectors` 形状不符）：`mcpWatch` 立即回调 `{ available: false }`，界面显示「当前宿主不提供 MCP 服务管理」，不空等 `REMOTE_TIMEOUT_MS`；其余入口照旧。
- **添加项目**：`workspaces.create({ path })` 登记目录，选择器通道由 `model/directory-picker.ts` 的纯函数决策（ADR-0005 第 5 条）——Desktop 优先 preload 桥 `__DSH_DIRECTORY_PICKER__.pick()`（Electron `dialog.showOpenDialog`，跟随系统语言、窗口级 sheet），桥缺席/形状畸形/抛错/reject 时回退公开的 `uiWorkspace.pickDirectory()` 并打告警；桥 resolve `null` 是用户取消，不再弹第二次。两条通道共用 `pickedDirectory` 三态归一化。**选择阶段不设超时**（等用户在原生对话框里选中/取消，耗时由人决定）；只有登记 RPC `workspaces.create` 与 `REMOTE_TIMEOUT_MS` 赛跑，超时进入失败态。超时只包住单个 RPC，不能包住等待用户操作的时间（否则用户在对话框里多停留几秒会被误判为「添加项目失败」，而宿主随后照常登记成功）。回退到公开 API 时在 macOS 上仍是英文对话框（`osascript` 的 `NSOpenPanel`，标题硬编码 `Select Workspace Directory`），那是宿主侧本地化缺口。真机验收（对话框语言、sheet 归属、取消语义）按 CODING_STANDARDS 第 1 条在 PR 记录。 **登记成功后跳进新项目的空白新会话**（2026-12-24）：`addProjectFlow` 从 `workspaces.create` 的返回值（宿主 `WorkspaceView`，顶层 `workspaceId`）取出 id 交回组件，组件先收起浮层再调用宿主公开的 `uiWorkspace.startSession(workspaceId)`——与宿主自己添加工作区后的行为一致（宿主 `WorkspacePicker` 在 `createWorkspace` 成功后 `onPick` → `startSession(workspaceId, { clearPreviousDraft: false })`）。取不到可识别的 id 时登记仍算成功，只是留在浮层里不跳转；跳转失败只打告警，不把已成功的登记改判为失败。
- **会话行尾那一格**（`.dsr-row-mark`，16×16）：定时任务时钟与状态点**互斥**。规格原写「行首 16px 格」，但 `Row()` 里 `SessionMarkCell` 排在 `.dsr-row-main` 之后，实际渲染在行尾；2026-11-11 的真机验收指出了该落差，按用户裁决保持现状、如实记录——只有该行状态为 `idle` 且存在活跃定时任务时才画时钟，否则画状态点。时钟 SVG 自绘（16px 视框、`stroke-width: 1`、`currentColor`，照抄宿主 `clock-outline` artwork），不 import 宿主包；图标 `aria-hidden`，含义由 `.dsr-visually-hidden` 文本送达读屏。点击时钟 `stopPropagation`，不触发行的打开。
- **唤出只由 `pointermove` 驱动，`pointerenter` 不参与**（`model/geometry.ts` 的 `pointerInHotzone` + `RailColumn` 的单条 pointermove effect）：`onPointerEnter` 到达热区**不等于**指针真在左缘。React 的 `onPointerEnter` 由**冒泡的 `pointerover`** 合成，`relatedTarget` 为 null 即视为「进入」；当 DSH 右边框贴着屏幕右缘、右侧还有另一块屏时，指针从 DSH 右缘移出会派发这样一次 pointerover，而**它的 `clientX` 会被钳进视口、恰好落在热区范围内**——所以连坐标门禁也拦不住（第一版修法正是因此失效）。结论是判据必须取连续移动的 `pointermove`，它在指针真实位于窗口内时才给可信坐标；`clientX` 相对视口，与是否全屏、是否有副屏无关（`screenX` 在多屏下是全局坐标，会误判）。键盘焦点路径没有指针事件，仍直接放行。收起判据 `keepsRailRevealed` 方向安全：跨屏时坐标被钳向左侧，只会让它保持展开而不会误收起。
- **标题溢出时的滚动显示**（`hooks/use-title-marquee.ts` + `model/formatting.ts`）：会话标题超出所在格子时，指针停在行上期间以恒定速度滚到末端并停在那里，指针离开则一步回到起点。逐字照抄宿主 `ui-workspace` 的 `useTitleMarquee`：速度 `0.03 px/ms`、静止阈值 `8px`（溢出不大于它就不动，为几像素滚动读起来像抖动）、`prefers-reduced-motion` 直接跳到末端而不逐帧、触屏点按不触发。离开时一步回位而非反向滚回——静止态有省略号且格子更窄，反向途中文字会与省略号相撞。
  - DOM 契约与宿主一致：标题元素自身 `overflow:hidden` 并承载 `scrollLeft`，两个 `data-` 标记驱动两端 12px 渐隐遮罩（`data-scrolled` 表示已离开起点、需要左渐隐；`data-clipped` 表示右侧仍有内容在外、需要右渐隐；到末端时右渐隐熄灭，最后一个字满强度显示）。遮罩加在标题自身而不是行上，因此行首的状态点/时钟与行尾的图钉保持原色。
  - 与宿主的两处有意差异：遮罩的渐变色标用 `currentColor` 而非宿主写的黑色字面量（遮罩只读取色标的 alpha，`currentColor` 解析为行自身不透明的文字色，效果等价，但符合本仓库「样式表不写死颜色」的检查规则）；纯判定抽到 `model/formatting.ts` 的 `titleScrollRange` / `shouldMarqueeTitle` / `titleMarqueeFrame`，因此边界可在无 DOM 环境下单测。
- 样式作用域统一 `.dsr-*` 前缀，样式节点带 `data-dsh-sidebar-rail` 标记，避免影响其他插件。