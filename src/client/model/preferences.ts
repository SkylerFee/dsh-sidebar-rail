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
import type { SessionSortOrder } from './types.ts'

/** 存储归一化后的完整偏好。 */
export interface RailPreferences {
  /** 每个会话列表默认展示的非空白会话条数（也是「显示更多」的步长）。 */
  readonly recentCount: number
  /** 会话排序规则。 */
  readonly sessionSort: SessionSortOrder
  /** 不在侧栏展示的工作区 id。 */
  readonly hiddenWorkspaceIds: readonly string[]
  /** 置顶的工作区 id，最近置顶在前。 */
  readonly pinnedWorkspaceIds: readonly string[]
  /** 展开中的项目工作区 id。 */
  readonly expandedProjectIds: readonly string[]
}

/** 默认会话排序：按更新时间正序（最早在前）。 */
export const DEFAULT_SESSION_SORT: SessionSortOrder = 'updated-asc'

/** 偏好的默认值：10 条、更新时间正序、展示全部项目。 */
export const DEFAULT_RAIL_PREFERENCES: RailPreferences = {
  recentCount: DEFAULT_RECENT_COUNT,
  sessionSort: DEFAULT_SESSION_SORT,
  hiddenWorkspaceIds: [],
  pinnedWorkspaceIds: [],
  expandedProjectIds: [],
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
 * 归一化会话排序规则；未知值按默认的更新时间正序处理。
 * @param value - 存储或输入里的原始值。
 * @returns 受支持的排序规则。
 */
export function normalizeSessionSort(value: unknown): SessionSortOrder {
  return value === 'updated-asc' || value === 'updated-desc' || value === 'title-asc'
    ? value
    : DEFAULT_RAIL_PREFERENCES.sessionSort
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
 * @param raw - `readStore()` 读出的对象或任何跨边界输入。
 * @returns 字段齐全、可直接渲染的偏好。
 */
export function normalizePreferences(raw: unknown): RailPreferences {
  const record = asRecord(raw)
  return {
    recentCount: normalizeRecentCount(record.recentCount),
    sessionSort: normalizeSessionSort(record.sessionSort),
    hiddenWorkspaceIds: normalizeWorkspaceIds(record.hiddenWorkspaceIds),
    pinnedWorkspaceIds: normalizeWorkspaceIds(record.pinnedWorkspaceIds),
    expandedProjectIds: normalizeWorkspaceIds(record.expandedProjectIds),
  }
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
