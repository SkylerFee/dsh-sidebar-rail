/**
 * 订阅本插件偏好（设置页与图标轨共享的响应式读口）。
 *
 * 存储写入经 `writeStore` 落盘后会通知所有订阅者，因此设置页改完默认条数、
 * 会话排序或展示项目后，图标轨下一帧就用新值派生分区与分页。
 */
import { useSyncExternalStore } from 'react'
import { getRailPreferencesSnapshot, subscribeRailPreferences } from '../preferences.ts'
import type { RailPreferences } from '../model/preferences.ts'

/**
 * 读取当前归一化偏好；同一存储原文返回同一引用，满足 `useSyncExternalStore`。
 * @returns 字段齐全的偏好。
 */
export function useRailPreferences(): RailPreferences {
  return useSyncExternalStore(subscribeRailPreferences, getRailPreferencesSnapshot, getRailPreferencesSnapshot)
}
