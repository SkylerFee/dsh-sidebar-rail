/**
 * 本插件读写的宿主数据形状。
 *
 * 宿主发布包（`@deepseek-ai/dsh-client-ui-xxx/client`）确实带 `lib/types`，但它们的
 * 类型依赖链里有尚未发布到 npm 的内部包（`@deepseek-ai/dsh-type-meta` 等），
 * 直接 import 会让本项目的 `tsc --noEmit` 无法在干净环境跑通。因此这里按宿主
 * **公开行为**声明本插件真正用到的字段，并在每个接口上注明来源文件；运行时仍然
 * 对跨边界输入做收窄（`unknown` 进来，逐层判定），类型只负责描述已知形状。
 *
 * 约束：模型层不得 import React 或 DOM，也不得 import 组件与入口。
 */

/** 会话 id（宿主 `SessionId` 的字符串形态）。 */
export type SessionId = string

/** 工作区 id（宿主 `WorkspaceId` 的字符串形态）。 */
export type WorkspaceId = string

/**
 * 宿主 `SessionSummary`（ui-session / api-session-controller 公开投影）里本插件读到的字段。
 *
 * - `displayTitle` / `title`：行标题；
 * - `updatedAt`：最近更新时间（epoch 毫秒），用于相对时间与排序；
 * - `running`：状态快照缺失时的兜底运行标志；
 * - `origin` / `blank`：最近会话区据此过滤子代理与空白会话；
 * - `retainedBy.mainView`：主视图当前保留该会话的次数，用于高亮。
 */
export interface SessionSummaryLike {
  /** 宿主对象携带本插件不用的更多字段；索引签名让跨边界替身不必逐字段声明。 */
  readonly [extra: string]: unknown
  readonly id: SessionId
  readonly title?: string | null | undefined
  readonly displayTitle?: string | null | undefined
  readonly updatedAt?: number | undefined
  readonly running?: boolean | undefined
  /**
   * 会话来源标记。`'subagent'` 表示子代理子会话。
   *
   * 显式接受 `null`：跨边界快照里该字段可能缺席或写成 null，过滤逻辑必须
   * 按「不等于 'subagent'」处理，不能假定它一定是字符串。
   */
  readonly origin?: string | null | undefined
  readonly blank?: boolean | undefined
  readonly retainedBy?: { readonly mainView?: number | undefined } | null | undefined
}

/** 按 id 索引的会话摘要表；容忍宿主快照里出现的空洞与畸形值。 */
export type SessionById = Readonly<
  Record<string, SessionSummaryLike | null | undefined>
>

/**
 * 宿主 `SessionListState`（`useSessions` 的标准道具）里本插件读到的部分。
 *
 * 只读 `byId`；其余字段保留在替身里，让「hook 缺失」时的降级对象与宿主形状一致。
 */
export interface SessionListStateLike {
  readonly ids?: readonly SessionId[] | undefined
  readonly byId?: SessionById | null | undefined
  readonly phase?: string | undefined
  readonly projectionsBySession?: Readonly<Record<string, unknown>> | undefined
}

/**
 * 宿主 `WorkspaceView`（ui-workspace 公开投影）里本插件读到的字段。
 *
 * `sessionIds` 决定项目展开后的会话顺序，按宿主成员顺序原样使用。
 */
export interface WorkspaceViewLike {
  /** 同上：宿主工作区视图还有本插件不读取的字段。 */
  readonly [extra: string]: unknown
  readonly workspaceId: WorkspaceId
  readonly title?: string | null | undefined
  readonly path?: string | null | undefined
  readonly sessionIds?: readonly SessionId[] | undefined
}

/**
 * 宿主 `SessionStatus`（`useSessionStatus` 快照条目）里本插件读到的字段。
 *
 * `pendingInteraction.kind` 只认 `approval` / `plan-review` / `question`；
 * `running` 与 `completionUnread` 决定其余两种标记。
 */
export interface SessionStatusLike {
  /** 同上：宿主状态对象还有本插件不读取的字段。 */
  readonly [extra: string]: unknown
  readonly running?: boolean | undefined
  readonly completionUnread?: boolean | undefined
  readonly pendingInteraction?: { readonly kind?: string | undefined } | null | undefined
}

/**
 * `useSessionStatus` 的快照：宿主给的是 `ReadonlyMap`，测试与旧版本可能给普通对象。
 * 两种都接受，畸形值退化成「没有标记」。
 */
export type SessionStatusSnapshotLike =
  | ReadonlyMap<SessionId, SessionStatusLike>
  | Readonly<Record<string, SessionStatusLike | null | undefined>>

/** 会话行的状态标记；`idle` 由渲染层画成空。 */
export type SessionMark = 'warning' | 'ongoing' | 'done' | 'idle'

/**
 * 侧栏图标轨的会话排序规则。
 *
 * - `updated-desc`：按更新时间倒序（最新在前），默认；
 * - `updated-asc`：按更新时间正序（最早在前）；
 * - `title-asc`：按标题字母序。
 */
export type SessionSortOrder = 'updated-desc' | 'updated-asc' | 'title-asc'

/**
 * 侧栏展示哪些项目。
 *
 * - `all`：默认，展示全部项目；
 * - `selected`：只展示 `shownWorkspaceIds` 里选中的项目（此时项目选择才可用）。
 */
export type ProjectScope = 'all' | 'selected'

/**
 * 侧栏图标轨上的入口 id，与 {@link FlyoutKind} 同集合。
 *
 * - `workspace`：工作区（始终显示，不可隐藏）；
 * - 其余入口可在设置页逐个关闭显示。
 */
export type RailEntryId = 'workspace' | 'tasks' | 'plugins' | 'mcp' | 'theme' | 'more' | 'account'

/** 主题偏好（宿主 ui-theme 的持久化值）：浅色、深色或跟随系统。 */
export type ThemePreference = 'light' | 'dark' | 'system'

/** 主题快照的最小面（宿主标准 `useTheme` 与 `theme` 服务 `getTheme()` 同形，另带可用性）。 */
export interface ThemeSnapshotLike {
  /** 已持久化的偏好（可能是 'system'）。 */
  readonly preference: ThemePreference
  /** 主题变更计数；注册或激活变化时递增。 */
  readonly revision: number
  /** 宿主是否提供主题服务；false 时控件应显示不可用而不是假装生效。 */
  readonly available: boolean
}


/** 一个工作区行（置顶区与普通区共用）。 */
export interface WorkspaceRow {
  readonly id: WorkspaceId
  readonly title: string
  readonly sessionIds: readonly SessionId[]
}

/** 项目展开后的一个会话行。 */
export interface ProjectSessionRow {
  readonly id: SessionId
  readonly title: string
  readonly meta: string
  /** 最近更新时间（epoch 毫秒）；缺失时按 0，用于排序。 */
  readonly updatedAt?: number | undefined
  readonly archived: boolean
  readonly current: boolean
  /**
   * 宿主会话状态标记，与最近会话行同一判定（{@link SessionMark}）。
   *
   * 两个列表必须对同一个会话给出相同说法，否则用户会在同一浮层里看到
   * 「最近会话有状态点、项目列表没有」。`idle` 由渲染层画成空。
   */
  readonly status: SessionMark
  /**
   * 该行是否为空白会话。
   *
   * 只有「主视图当前的空白会话」会被保留下来（非当前的空白会话在
   * `projectSessionRows` 里就被过滤掉），因此这一位在本列表里最多命中一行。
   * 水位函数据此让它**恒显示且不占名额**（宿主 `watermarkRows` 的 blank 分支）。
   */
  readonly blank?: boolean | undefined
}

/** 最近会话区的一行。 */
export interface RecentSessionRow {
  readonly id: SessionId
  readonly title: string
  readonly meta: string
  readonly updatedAt: number
  readonly active: boolean
  readonly status: SessionMark
  /**
   * 该行是否为空白会话。
   *
   * 同 `ProjectSessionRow.blank`：只有当前那个空白会话会留下来，水位函数据此
   * 让它恒显示且不占名额，否则它会把水位顶高、让整列一次性全展开。
   */
  readonly blank?: boolean | undefined
}

/** `deriveSections` 的返回值。 */
export interface RailSections {
  readonly pinnedRows: readonly WorkspaceRow[]
  readonly normalRows: readonly WorkspaceRow[]
  readonly recentRows: readonly RecentSessionRow[]
}

/** 一条定时任务行（`normalizeTasks` 产出）。 */
export interface TaskRow {
  readonly id: string
  readonly title: string
  readonly meta: string
  readonly status: string
  /**
   * 该任务「涉及」的会话 id。
   *
   * 来源是宿主 `ScheduleCatalogEntry.involvedSessionIds`：创建/编辑该任务的 Agent
   * 会话，加上每个已存在或预留的目标会话。**`kind: 'new'` 目标创建的会话不在其中**
   * ——那种任务每次投递都新建会话，只能靠 `lastDeliveryTargetSessionId` 命中。
   */
  readonly involvedSessionIds?: readonly string[] | undefined
  /** 投递目标的形态；`new` 没有 sessionId，其余两种的 sessionId 见下一字段。 */
  readonly targetKind?: 'session' | 'new_once' | 'new' | undefined
  /** 目标会话；`kind: 'new'` 时缺席（它没有固定目标）。 */
  readonly targetSessionId?: string | undefined
  /** 最近一次已确认投递落到的会话；`kind: 'new'` 只能靠它命中。 */
  readonly lastDeliveryTargetSessionId?: string | undefined
  /** 最近一次投递被宿主确认落库的时间（`lastDelivery.deliveredAt` 的 epoch 毫秒）。 */
  readonly lastDeliveredAt?: number | undefined
}

/** 任务行的三个分组；三个键恒存在，空分区仍要渲染标题与空态。 */
export interface TaskGroups {
  readonly active: readonly TaskRow[]
  readonly paused: readonly TaskRow[]
  readonly ended: readonly TaskRow[]
}

/** 一条插件行（`normalizePlugins` 产出）。 */
export interface PluginRow {
  readonly name: string
  readonly meta?: string | undefined
  readonly enabled: boolean
  readonly installed: boolean
}

/** 插件行的两个分组；两个键恒存在。 */
export interface PluginGroups {
  readonly enabled: readonly PluginRow[]
  readonly disabled: readonly PluginRow[]
}

/** 账号座位的三种形态。 */
export type AccountSeatKind = 'unknown' | 'signed-in' | 'signed-out'

/** 账号座位：登录态与可选头像。 */
export interface AccountSeat {
  readonly kind: AccountSeatKind
  readonly avatarUrl: string | undefined
}

/** 一行钱包余额。 */
export interface BalanceRow {
  readonly currency: 'USD' | 'CNY'
  readonly text: string
}

/** 钱包余额集合：普通钱包与赠金钱包。 */
export interface AccountBalances {
  readonly wallets: readonly BalanceRow[]
  readonly bonusWallets: readonly BalanceRow[]
}

/** 账号页的两个平台跳转目标；不可用时整条省略。 */
export interface AccountLinks {
  readonly usageUrl?: string | undefined
  readonly topUpUrl?: string | undefined
}

/** 账号座位加上只读附加信息（余额与链接）。 */
export interface AccountSeatWithExtras extends AccountSeat {
  readonly balances: AccountBalances
  readonly links: AccountLinks
}

/** 分区收起状态：分区 id → 是否已收起。 */
export type FoldedSections = Readonly<Record<string, boolean | undefined>>

/** 目录选择器的三种结局。 */
export type PickedDirectory =
  | { readonly kind: 'picked'; readonly path: string }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'failed'; readonly message: string }

/**
 * 一条 MCP 服务器行（`normalizeMcpServers` 产出）。
 *
 * 来源是 `dsh-client-ui-connectors` 的 `connectors/watchServers` 流：每台服务器
 * 在 profile 组合里是一条 `@deepseek-ai/dsh-mcp-manager/server` 行。
 * `state` 是宿主归一过的三态——`on` 已启用、`off` 已停用、`failed` 启用但没启动。
 */
export interface McpServerRow {
  /** 行 id（profile patch 里的 id），开关时用它寻址。 */
  readonly id: string
  /** 展示名（宿主 `serverName`，缺省用行 id）。 */
  readonly name: string
  /** 宿主状态：`on` 已启用、`off` 已停用、`failed` 已启用但启动失败。 */
  readonly state: 'on' | 'off' | 'failed'
  /** `failed` 时的原因；其余状态为空串。 */
  readonly error: string
  /** 传输方式（宿主 `raw.transport`）：`stdio` / `streamable-http`；读不到时为空串。 */
  readonly transport: string
  /**
   * 是否由 bundle 等组合层（非 profile 补丁）提供的“官方”服务器行。
   * 宿主 `CustomServerView.inherited` 直接给出：`true` = 其它层（bundle）添加，
   * `false` = profile 补丁新增（用户在连接器页添加的“自定义”行）。
   */
  readonly official: boolean
}

/** `watchServers` 一帧归一化后的形状。 */
export interface McpServersSnapshot {
  /** profile 是否具备管理自定义服务器的能力（编辑器/插件管理器/MCP 管理器齐全）。 */
  readonly available: boolean
  /** 当前列表的 revision；开关必须回传最新一帧的值。 */
  readonly revision: string
  /** 服务器行，保持宿主顺序。 */
  readonly servers: readonly McpServerRow[]
}

/** 远程答案的三态分类：就绪、结构化失败、服务缺失。 */
export type RemoteOutcome =
  | { readonly kind: 'ready'; readonly value: unknown; readonly error: undefined }
  | { readonly kind: 'failed'; readonly value: undefined; readonly error: unknown }
  | { readonly kind: 'unavailable'; readonly value: undefined; readonly error: undefined }