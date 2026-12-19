/**
 * 偏好读写（置顶项目、展开项目、默认展示条数、会话排序、项目范围与侧栏入口）。
 *
 * 存储保存 `pinnedWorkspaceIds`、`expandedProjectIds`、`recentCount`、
 * `sessionSort`、`projectScope`、`shownWorkspaceIds` 与 `hiddenEntryIds`（键 `dsh.sidebar-rail.v1`）；**分区
 * 收起状态与列表水位都不落盘**（spec-0.5.0 §4.2、spec-0.5.1 §4）。
 *
 * 每次写入都是「先重读、再合并」，因此一个字段的写入不会覆盖另一个字段。
 * 由设置页与图标轨共享：设置页改一个偏好，轨下一帧就读到它。
 */
import { STORE_KEY } from './model/constants.ts'
import { DEFAULT_RAIL_PREFERENCES, normalizePreferences, type RailPreferences } from './model/preferences.ts'
import type { ProjectScope, RailEntryId, SessionSortOrder } from './model/types.ts'

/**
 * 持久化的插件状态。
 *
 * 字段都可缺席：旧版本写入的对象可能缺新字段，也可能带着已废弃字段。读路径
 * **不清理**未知字段（读不写盘），合并时原样保留。
 */
export interface StoredRailState {
  readonly pinnedWorkspaceIds?: readonly string[] | undefined
  /** 展开中的项目（工作区 id 数组）；0.5.0 起与置顶字段共用同一个键。 */
  readonly expandedProjectIds?: readonly string[] | undefined
  /** 每个会话列表默认展示的非空白会话条数；缺失时按 `DEFAULT_RECENT_COUNT`。 */
  readonly recentCount?: number | undefined
  /** 会话排序规则；缺失时按更新时间倒序（最新在前）。 */
  readonly sessionSort?: SessionSortOrder | undefined
  /** 展示全部项目（`all`，默认）还是只展示选中项目（`selected`）。 */
  readonly projectScope?: ProjectScope | undefined
  /** `projectScope === 'selected'` 时侧栏展示的工作区 id。 */
  readonly shownWorkspaceIds?: readonly string[] | undefined
  /** 不在侧栏展示的非工作区入口 id；缺失时全部展示。 */
  readonly hiddenEntryIds?: readonly RailEntryId[] | undefined
}

/**
 * 读取持久化的图标轨状态。
 * @returns 解析后的对象；缺失或不可读时返回空对象。
 */
export function readStore(): StoredRailState {
  try {
    const raw = window.localStorage.getItem(STORE_KEY)
    const parsed: unknown = raw === null ? null : JSON.parse(raw)
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as StoredRailState) : {}
  } catch {
    return {}
  }
}

/**
 * 读取归一化后的完整偏好：缺失/畸形字段落回默认值，供设置页与轨共享。
 * @returns 字段齐全的偏好对象。
 */
export function readPreferences(): RailPreferences {
  return normalizePreferences(readStore())
}

/**
 * 更新默认展示数量并落盘；非法值先夹到允许范围。
 * @param count - 目标条数。
 * @returns 实际写入并生效的条数。
 */
export function setRecentCount(count: number): number {
  const normalized = normalizePreferences({ recentCount: count }).recentCount
  writeStore({ recentCount: normalized })
  return normalized
}

/**
 * 更新会话排序规则并落盘；未知值按默认更新时间倒序（最新在前）。
 * @param order - 目标规则。
 * @returns 实际写入的排序规则。
 */
export function setSessionSort(order: SessionSortOrder): SessionSortOrder {
  const normalized = normalizePreferences({ sessionSort: order }).sessionSort
  writeStore({ sessionSort: normalized })
  return normalized
}

/**
 * 更新项目范围（全部 / 指定项目）并落盘。
 *
 * 首次切到「指定项目」（存储里还没有 `shownWorkspaceIds` 字段）时，初始选中
 * 当前全部项目，避免刚切过去侧栏突然变空；用户清空后保持为空、不会自动回填。
 * 从「指定项目」切回「全部」时保留已选集合，方便再次切换。
 * @param scope - 目标范围。
 * @param allWorkspaceIds - 当前全部工作区 id（首次初始化用）。
 * @returns 实际写入的范围。
 */
export function setProjectScope(scope: ProjectScope, allWorkspaceIds?: readonly string[]): ProjectScope {
  const store = readStore()
  const normalized = normalizePreferences({ projectScope: scope }).projectScope
  const hasSelection = Array.isArray(store.shownWorkspaceIds)
  if (normalized === 'selected' && !hasSelection && Array.isArray(allWorkspaceIds) && allWorkspaceIds.length > 0) {
    writeStore({ projectScope: normalized, shownWorkspaceIds: normalizePreferences({ shownWorkspaceIds: allWorkspaceIds }).shownWorkspaceIds })
    return normalized
  }
  writeStore({ projectScope: normalized })
  return normalized
}

/**
 * 设置一个工作区是否在「指定项目」中被选中，写盘并返回新的选中列表。
 * @param workspaceId - 工作区 id。
 * @param shown - true 表示选中展示。
 * @returns 更新后的选中列表（去重、保序）。
 */
export function setWorkspaceShown(workspaceId: string, shown: boolean): readonly string[] {
  const current = normalizePreferences(readStore()).shownWorkspaceIds
  const next = shown
    ? (current.includes(workspaceId) ? current : [...current, workspaceId])
    : current.filter((id) => id !== workspaceId)
  writeStore({ shownWorkspaceIds: next })
  return next
}

/** 选中全部工作区（「指定项目」下的一键全选）。 */
export function selectAllWorkspaces(allWorkspaceIds: readonly string[]): readonly string[] {
  const next = normalizePreferences({ shownWorkspaceIds: allWorkspaceIds }).shownWorkspaceIds
  writeStore({ shownWorkspaceIds: next })
  return next
}

/** 清空已选项目（「指定项目」下没有任何项目展示）。 */
export function clearShownWorkspaces(): readonly string[] {
  writeStore({ shownWorkspaceIds: [] })
  return []
}

/**
 * 设置一个侧栏入口是否在图标轨上展示，写盘并返回新的隐藏列表。
 *
 * `workspace` 始终展示，不能隐藏——传入它会被忽略且不改写存储。
 * @param id - 入口 id。
 * @param shown - true 表示展示，false 表示隐藏。
 * @returns 更新后的隐藏入口列表（去重、保序）。
 */
export function setRailEntryShown(id: RailEntryId, shown: boolean): readonly RailEntryId[] {
  const current = normalizePreferences(readStore()).hiddenEntryIds
  if (id === 'workspace') return current
  const next = shown
    ? current.filter((entry) => entry !== id)
    : (current.includes(id) ? current : [...current, id])
  writeStore({ hiddenEntryIds: next })
  return next
}

/** 恢复全部侧栏入口的展示（清空隐藏列表）。 */
export function showAllRailEntries(): readonly RailEntryId[] {
  writeStore({ hiddenEntryIds: [] })
  return []
}

/**
 * 把一个补丁合并进持久化的图标轨状态。
 *
 * 「先重读、再合并」是这里唯一的写入口：调用方只交自己要改的字段，其余字段
 * （置顶、展开项目，以及旧版本遗留的未知字段）原样保留。
 * @param patch - 要合并的部分状态。
 * @returns 无。存储失败只损失持久化，不影响渲染。
 */
export function writeStore(patch: Partial<StoredRailState>): void {
  let written = false
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify({ ...readStore(), ...patch }))
    written = true
  } catch {
    // 被禁用的存储后端绝不能打断渲染。
  }
  if (written) notifyRailPreferences()
}

/** 偏好变化监听者（设置页与图标轨共用同一个快照）。 */
const preferenceListeners = new Set<() => void>()
/** 最近一次读出的原文，用于判断是否要重新解析快照。 */
let preferenceRawKey: string | null | undefined
/** 最近一次解析出的归一化偏好；同一存储原文返回同一引用（`useSyncExternalStore` 要求）。 */
let preferenceSnapshot: RailPreferences = DEFAULT_RAIL_PREFERENCES

/** 标记快照失效并通知所有订阅者。 */
function notifyRailPreferences(): void {
  preferenceRawKey = undefined
  for (const listener of [...preferenceListeners]) {
    try {
      listener()
    } catch {
      // 单个订阅者失败不能阻挡其他订阅者与已完成的写入。
    }
  }
}

/**
 * 读取当前偏好的缓存快照（供 `useSyncExternalStore` 使用）。
 *
 * 存储原文未变时返回同一对象引用，避免 React 无限重渲染；原文变化或被本地
 * 写入失效后重新解析。
 * @returns 归一化后的完整偏好。
 */
export function getRailPreferencesSnapshot(): RailPreferences {
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(STORE_KEY)
  } catch {
    raw = null
  }
  if (raw !== preferenceRawKey) {
    let parsed: unknown = {}
    try {
      parsed = raw === null ? {} : JSON.parse(raw)
    } catch {
      parsed = {}
    }
    preferenceRawKey = raw
    preferenceSnapshot = normalizePreferences(parsed)
  }
  return preferenceSnapshot
}

/**
 * 订阅偏好变化：本地写入立即通知，其他窗口写入由 `storage` 事件通知。
 * @param listener - 变化回调。
 * @returns 取消订阅的函数。
 */
export function subscribeRailPreferences(listener: () => void): () => void {
  preferenceListeners.add(listener)
  const onStorage = (event: StorageEvent): void => {
    if (event.key === null || event.key === STORE_KEY) listener()
  }
  const target = typeof window === 'undefined' ? null : window
  if (target !== null && typeof target.addEventListener === 'function') {
    target.addEventListener('storage', onStorage)
  }
  return () => {
    preferenceListeners.delete(listener)
    if (target !== null && typeof target.removeEventListener === 'function') {
      target.removeEventListener('storage', onStorage)
    }
  }
}

/**
 * 读取持久化的展开项目 id 列表，忽略非字符串项。
 *
 * 存储是手可编辑的明文 JSON，任何畸形值（数字、null、嵌套对象、非数组）都必须
 * 在这里被吸收，绝不能漏到渲染层当键用。失效的工作区 id（项目已被删除）**原样
 * 返回、不写回清理**：读路径不产生写盘，这类 id 只是在 UI 上不产生效果
 * （spec-0.5.0 §4.2 决策 2）。
 * @returns 只含非空字符串的数组（保持存储顺序），缺失或不可读时返回空数组。
 */
export function readExpandedProjectIds(): readonly string[] {
  const stored = readStore().expandedProjectIds
  if (!Array.isArray(stored)) return []
  const out: string[] = []
  for (const entry of stored) {
    if (typeof entry === 'string' && entry !== '') out.push(entry)
  }
  return out
}

/**
 * 写入展开中的项目 id 列表（合并语义）。
 *
 * 走 `writeStore` 的「先重读、再合并」，因此不会覆盖 `pinnedWorkspaceIds`。
 * 传入空数组即清空该字段，其他字段仍保留。
 * @param ids - 展开中的工作区 id；非字符串项被丢弃，重复项去重并保序。
 * @returns 无。存储失败只损失持久化，不影响渲染。
 */
export function writeExpandedProjectIds(ids: readonly string[] | null | undefined): void {
  const unique: string[] = []
  const seen = new Set<string>()
  for (const entry of Array.isArray(ids) ? ids : []) {
    if (typeof entry !== 'string' || entry === '' || seen.has(entry)) continue
    seen.add(entry)
    unique.push(entry)
  }
  writeStore({ expandedProjectIds: unique })
}
