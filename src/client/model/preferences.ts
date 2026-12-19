/**
 * 侧栏图标轨偏好的纯模型：默认值、归一化与会话排序。
 *
 * 存储里的值来自可手改的 localStorage，也可能来自旧版本遗留字段，因此所有读写
 * 都先经过这里的纯函数收窄。设置页、轨与分页逻辑读同一份 `RailPreferences`，
 * 不在组件里各自解析。
 */
import {
  DEFAULT_RECENT_COUNT,
  MAX_RECENT_COUNT,
  MIN_RECENT_COUNT,
} from './constants.ts'
import type { ProjectScope, RailEntryId, SessionSortOrder } from './types.ts'

/** 存储归一化后的完整偏好。 */
export interface RailPreferences {
  /** 每个会话列表默认展示的非空白会话条数（也是「显示更多」的步长）。 */
  readonly recentCount: number
  /** 会话排序规则；默认更新时间倒序（最新在前）。 */
  readonly sessionSort: SessionSortOrder
  /** 展示全部项目（默认），还是只展示 `shownWorkspaceIds` 里选中的项目。 */
  readonly projectScope: ProjectScope
  /** `projectScope === 'selected'` 时侧栏只展示的工作区 id；为空表示尚未选择。 */
  readonly shownWorkspaceIds: readonly string[]
  /** 置顶的工作区 id，最近置顶在前。 */
  readonly pinnedWorkspaceIds: readonly string[]
  /** 展开中的项目工作区 id。 */
  readonly expandedProjectIds: readonly string[]
  /** 不在侧栏展示的非工作区入口 id；默认空（全部展示）。 `workspace` 始终显示。 */
  readonly hiddenEntryIds: readonly RailEntryId[]
}

/** 侧栏入口的固定显示顺序（设置页与测试共用）。 */
export const RAIL_ENTRY_IDS: readonly RailEntryId[] = [
  'workspace',
  'tasks',
  'plugins',
  'mcp',
  'theme',
  'more',
  'account',
]

/** 可通过设置隐藏的入口：`workspace` 是核心入口，始终展示。 */
export const CONFIGURABLE_RAIL_ENTRY_IDS: readonly RailEntryId[] = RAIL_ENTRY_IDS.filter((id) => id !== 'workspace') as RailEntryId[]

/** 默认会话排序：按更新时间倒序（最新在前）。 */
export const DEFAULT_SESSION_SORT: SessionSortOrder = 'updated-desc'

/** 默认项目范围：展示全部项目。 */
export const DEFAULT_PROJECT_SCOPE: ProjectScope = 'all'

/** 偏好的默认值：10 条、更新时间倒序、展示全部项目。 */
export const DEFAULT_RAIL_PREFERENCES: RailPreferences = {
  recentCount: DEFAULT_RECENT_COUNT,
  sessionSort: DEFAULT_SESSION_SORT,
  projectScope: DEFAULT_PROJECT_SCOPE,
  shownWorkspaceIds: [],
  pinnedWorkspaceIds: [],
  expandedProjectIds: [],
  hiddenEntryIds: [],
}

/** 存储中可能出现的未知/畸形原始对象。 */
function asRecord(raw: unknown): Record<string, unknown> {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
}

/**
 * 归一化默认展示的会话数量：缺失/畸形回退默认值，越界夹到允许范围。
 * @param value - 存储或输入里的原始值。
 * @returns 1..MAX_RECENT_COUNT 之间的整数。
 */
export function normalizeRecentCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_RECENT_COUNT
  const rounded = Math.round(value)
  return Math.min(MAX_RECENT_COUNT, Math.max(MIN_RECENT_COUNT, rounded))
}

/**
 * 归一化会话排序规则；未知值按默认的更新时间倒序（最新在前）处理。
 * @param value - 存储或输入里的原始值。
 * @returns 受支持的排序规则。
 */
export function normalizeSessionSort(value: unknown): SessionSortOrder {
  return value === 'updated-asc' || value === 'updated-desc' || value === 'title-asc'
    ? value
    : DEFAULT_RAIL_PREFERENCES.sessionSort
}

/**
 * 归一化项目范围；未知值按默认的「展示全部项目」处理。
 * @param value - 存储或输入里的原始值。
 * @returns 受支持的项目范围。
 */
export function normalizeProjectScope(value: unknown): ProjectScope {
  return value === 'selected' ? 'selected' : 'all'
}

/**
 * 归一化「隐藏的侧栏入口」：只接受可配置的入口 id，去重并保持顺序。
 *
 * `workspace` 永远不能隐藏；未知 id 直接丢弃（旧版本或手改的脏数据不能
 * 让入口意外消失）。
 * @param value - 存储或输入里的原始值。
 * @returns 可安全传给渲染层的入口 id 列表。
 */
export function normalizeRailEntryIds(value: unknown): readonly RailEntryId[] {
  if (!Array.isArray(value)) return []
  const out: RailEntryId[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    if (typeof entry !== 'string' || seen.has(entry)) continue
    if (!CONFIGURABLE_RAIL_ENTRY_IDS.includes(entry as RailEntryId)) continue
    seen.add(entry)
    out.push(entry as RailEntryId)
  }
  return out
}

/**
 * 判断一个入口是否应隐藏：`workspace` 永远展示。
 * @param id - 入口 id。
 * @param hiddenEntryIds - 偏好里记录的隐藏入口。
 * @returns 应隐藏时为 true。
 */
export function isRailEntryHidden(id: RailEntryId, hiddenEntryIds: readonly RailEntryId[]): boolean {
  return id !== 'workspace' && hiddenEntryIds.includes(id)
}

/**
 * 归一化工作区 id 列表：只保留非空字符串、去重并保持顺序。
 * @param value - 存储或输入里的原始值。
 * @returns 可安全传给渲染层的只读数组。
 */
export function normalizeWorkspaceIds(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    if (typeof entry !== 'string' || entry === '' || seen.has(entry)) continue
    seen.add(entry)
    out.push(entry)
  }
  return out
}

/**
 * 把存储里的原始对象归一化成完整偏好（缺失字段取默认值）。
 *
 * 旧版的 `hiddenWorkspaceIds` 不再使用：项目展示改为 `projectScope` +
 * `shownWorkspaceIds`（默认展示全部项目，不迁移旧的黑名单）。
 * @param raw - `readStore()` 读出的对象或任何跨边界输入。
 * @returns 字段齐全、可直接渲染的偏好。
 */
export function normalizePreferences(raw: unknown): RailPreferences {
  const record = asRecord(raw)
  return {
    recentCount: normalizeRecentCount(record.recentCount),
    sessionSort: normalizeSessionSort(record.sessionSort),
    projectScope: normalizeProjectScope(record.projectScope),
    shownWorkspaceIds: normalizeWorkspaceIds(record.shownWorkspaceIds),
    pinnedWorkspaceIds: normalizeWorkspaceIds(record.pinnedWorkspaceIds),
    expandedProjectIds: normalizeWorkspaceIds(record.expandedProjectIds),
    hiddenEntryIds: normalizeRailEntryIds(record.hiddenEntryIds),
  }
}

/**
 * 判断一个工作区是否应在侧栏展示。
 *
 * `all` = 全部项目；`selected` = 只在明确选中的集合里。空选择不展示任何项目
 * （用户选了「指定项目」但还没勾选时，正是空白——不要悄悄退回全部）。
 * @param workspaceId - 工作区 id。
 * @param preferences - 当前偏好。
 * @returns 在侧栏展示了为 true。
 */
export function isWorkspaceShown(workspaceId: string, preferences: Pick<RailPreferences, 'projectScope' | 'shownWorkspaceIds'>): boolean {
  if (preferences.projectScope !== 'selected') return true
  return preferences.shownWorkspaceIds.includes(workspaceId)
}

/** 可排序的会话行最小面：标题与最近更新时间。 */
export interface SortableSessionRow {
  readonly id: string
  readonly title: string
  readonly updatedAt?: number | undefined
}

/**
 * 求一条会话的排序用更新时间：非法/缺失值按 0 处理。
 * @param row - 会话行。
 * @returns 有限的 epoch 毫秒。
 */
function updatedAtOf(row: SortableSessionRow): number {
  const value = row.updatedAt
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

/**
 * 按规则返回排好序的新数组（不修改入参）；相等时保持原有顺序。
 * @param rows - 待排序的会话行。
 * @param sort - 排序规则。
 * @param language - 当前 locale id（标题排序比较用）。
 * @returns 排好序的新数组。
 */
export function sortSessionRows<T extends SortableSessionRow>(
  rows: readonly T[],
  sort: SessionSortOrder,
  language?: string | null,
): T[] {
  const copy = rows.slice()
  if (sort === 'title-asc') {
    const locale = typeof language === 'string' && language !== '' ? language : undefined
    return copy.sort((a, b) => String(a.title).localeCompare(String(b.title), locale, { sensitivity: 'base' }))
  }
  const direction = sort === 'updated-desc' ? -1 : 1
  return copy.sort((a, b) => (updatedAtOf(a) - updatedAtOf(b)) * direction)
}
