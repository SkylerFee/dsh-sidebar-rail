/**
 * 界面主题偏好的纯模型：宿主 ui-theme 的三种内置选项与归一化。
 *
 * 主题本身由宿主 ui-theme 服务持有并持久化；插件只镜像读取和转发写入，
 * 不把主题写进自己的 localStorage。
 */
import type { ThemePreference, ThemeSnapshotLike } from './types.ts'

/** 内置主题偏好，按设置页与浮层展示顺序排列。 */
export const THEME_PREFERENCES: readonly ThemePreference[] = ['light', 'dark', 'system']

/** 宿主设置缺失时的默认主题偏好。 */
export const DEFAULT_THEME_PREFERENCE: ThemePreference = 'system'

/**
 * 归一化主题偏好：未知值回退为跟随系统。
 * @param value - 宿主返回或手改的原始值。
 * @returns 合法的主题偏好。
 */
export function normalizeThemePreference(value: unknown): ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system' ? value : DEFAULT_THEME_PREFERENCE
}

/** 不可用快照的稳定引用（`useSyncExternalStore` 要求未变时返回同一引用）。 */
const UNAVAILABLE_THEME_SNAPSHOT: ThemeSnapshotLike = Object.freeze({
  preference: DEFAULT_THEME_PREFERENCE,
  revision: 0,
  available: false,
})

/** 不可用快照：宿主缺少 theme 服务时供 UI 安全降级。 */
export function defaultThemeSnapshot(): ThemeSnapshotLike {
  return UNAVAILABLE_THEME_SNAPSHOT
}

/**
 * 从宿主主题服务快照（或任意原始值）收窄出最小面。
 * @param raw - `theme.getTheme()` 的返回值或等价对象。
 * @returns 偏好、版本号与可用性；畸形输入回退为不可用快照。
 */
export function themeSnapshotOf(raw: unknown): ThemeSnapshotLike {
  if (raw === null || typeof raw !== 'object') return defaultThemeSnapshot()
  const record = raw as Record<string, unknown>
  const revision = typeof record.revision === 'number' && Number.isFinite(record.revision) ? record.revision : 0
  return { preference: normalizeThemePreference(record.preference), revision, available: true }
}