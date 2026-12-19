/**
 * 组件契约：宿主通过标准 props / 注入面交给图标轨的全部输入。
 *
 * 契约集中在这里，让组件之间以「数据 + 回调」相连，而不是传递整个宿主 Context。
 * 字段来源都在注释里标明，运行期仍需收窄（宿主版本可能比这里的描述旧）。
 */
import type { Translate } from './locales.ts'
import type {
  AccountSeatWithExtras,
  SessionListStateLike,
  SessionStatusSnapshotLike,
  ThemePreference,
  ThemeSnapshotLike,
  WorkspaceViewLike,
} from './model/types.ts'
import type { ObservableSource } from './host-adapter.ts'
import type { PanelEntry } from './host-adapter.ts'

/** 一个标准 selector hook：给定选择器，返回选中的切片。 */
export type SnapshotSelectorHook<T> = <Slice>(select: (state: T) => Slice) => Slice

/** 面板信息快照（`usePanelInfo`）：主视图当前选中的面板。 */
export interface PanelInfoLike {
  readonly activePanelId?: string | null | undefined
}

/** 图标轨收到的宿主注入面：导航动作与远程读取。 */
export interface RailInjectFace {
  /** 展开或折叠宿主侧栏。 */
  toggleSidebar(): void
  /** 切换到某个主面板。 */
  selectPanel(id: string): void
  /** 打开一个工作区。 */
  openWorkspace(workspaceId: string): unknown
  /** 打开一个已有会话（宿主同步抛错时不被吞掉）。 */
  openSession(sessionId: string): void
  /** 在某个工作区新建会话。 */
  startSession(workspaceId: string): void
  /** 调起目录选择器。 */
  pickDirectory(): Promise<unknown>
  /** 按绝对路径登记工作区。 */
  createWorkspace(path: string): Promise<unknown> | unknown
  /** 面板条目快照源。 */
  panels: ObservableSource<readonly PanelEntry[]>
  /** locale 快照源。 */
  locale: ObservableSource<{ readonly active: string }>
  /** 读取定时任务目录；服务缺席时 resolve null。 */
  scheduleCatalog(): Promise<unknown>
  /**
   * 订阅宿主的定时任务变更事件（`remote.$on('schedule/changed')`）。
   *
   * 任务投递、编辑与删除后触发；订阅方据此重读任务目录。无法订阅时返回空清理函数。
   * @param listener - 收到变更通知时调用。
   * @returns 取消订阅的函数。
   */
  scheduleWatch(listener: () => void): () => void
  /** 读取 bundle 列表；服务缺席时 resolve null。 */
  pluginInventory(): Promise<unknown>
  /** 读取账号座位（登录态、头像、余额与链接）。 */
  accountSeat(): Promise<AccountSeatWithExtras>
  /** 宿主主题快照源（ui-theme 的偏好与版本号）；服务缺席时为不可用快照。 */
  readonly theme: ObservableSource<ThemeSnapshotLike>
  /** 切换宿主界面主题偏好；写入宿主 ui-theme 的持久化设置。 */
  setTheme(preference: ThemePreference): void
  /**
   * 订阅宿主 MCP 服务器列表（`remote.connectors.watchServers` 流）。
   *
   * 返回清理函数；服务缺席或形状不符时返回空清理函数（不抛错）。
   * @param onFrame - 每收到一帧列表回调一次（原始帧，由调用方归一化）。
   * @returns 取消订阅的函数。
   */
  mcpWatch(onFrame: (frame: unknown) => void): () => void
  /**
   * 开关一台 MCP 服务器（`remote.connectors.setServerEnabled`）。
   *
   * 返回 RemoteResult 帧；以 `Promise.resolve({ ok: false, ... })` 表示服务缺席。
   * @param id - 行 id。
   * @param enabled - 目标状态。
   * @param revision - 做出决定时的列表 revision。
   * @returns RemoteResult 帧。
   */
  mcpSetEnabled(id: string, enabled: boolean, revision: string): Promise<unknown>
  /** 宿主未注入翻译时的兜底文案。 */
  fallbackText: string
}

/**
 * 图标轨的全部 props。
 *
 * 标准 props（`useSessions` / `useWorkspaces` / `usePanelInfo` /
 * `useSessionStatus`）由宿主注入，缺失时组件退化成常量读取而不是抛错；
 * 其余字段来自本插件的 `inject` 面。
 */
export interface RailColumnProps extends RailInjectFace {
  /** 标准 hook：会话列表状态。 */
  readonly useSessions?: SnapshotSelectorHook<SessionListStateLike> | undefined
  /** 标准 hook：工作区列表状态。 */
  readonly useWorkspaces?: SnapshotSelectorHook<{
    readonly items: readonly WorkspaceViewLike[]
    readonly archivedSessionIds: readonly string[]
  }> | undefined
  /** 标准 hook：主面板信息。 */
  readonly usePanelInfo?: SnapshotSelectorHook<PanelInfoLike> | undefined
  /** 标准 hook：每会话的 UI 状态（可选）。 */
  readonly useSessionStatus?: SnapshotSelectorHook<SessionStatusSnapshotLike> | undefined
  /** 翻译函数（`locale:` 座位注入）。 */
  readonly t?: Translate | undefined
}

/** 面板条目源别名，避免组件层重复写泛型。 */
export type PanelsFace = ObservableSource<readonly PanelEntry[]>
