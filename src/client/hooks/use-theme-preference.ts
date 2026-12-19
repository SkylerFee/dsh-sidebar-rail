/**
 * 订阅宿主主题快照（图标轨主题浮层与设置页共用）。
 */
import { useSyncExternalStore } from 'react'
import { defaultThemeSnapshot } from '../model/theme.ts'
import type { ObservableSource } from '../host-adapter.ts'
import type { ThemeSnapshotLike } from '../model/types.ts'

/** 宿主缺少 theme 服务时的稳定常量源。 */
const EMPTY_SNAPSHOT = defaultThemeSnapshot()
const EMPTY_THEME_SOURCE: ObservableSource<ThemeSnapshotLike> = {
  getSnapshot: () => EMPTY_SNAPSHOT,
  subscribe: () => () => {},
}

/**
 * 读取当前界面主题快照；宿主未注入 theme 源时退化为不可用。
 * @param source - 注入面的主题快照源（可选）。
 * @returns 当前主题快照。
 */
export function useThemeSnapshot(source?: ObservableSource<ThemeSnapshotLike> | undefined): ThemeSnapshotLike {
  const active = source ?? EMPTY_THEME_SOURCE
  return useSyncExternalStore(active.subscribe, active.getSnapshot, active.getSnapshot)
}