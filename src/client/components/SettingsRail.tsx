/**
 * 宿主设置里的「侧栏图标轨」页面。
 *
 * 通过 `settings.section` 注册到宿主设置面板，修改直接落盘到插件唯一存储键
 * `dsh.sidebar-rail.v1`（与图标轨共享），因此改完无需重启即可在浮层生效。
 * 页面只读宿主标准 `useWorkspaces` 拿项目列表，不直接读宿主 Context。
 */
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { h } from '../jsx.ts'
import { Boundary, Switch } from './primitives.tsx'
import { rawKeyTranslator, type Translate } from '../locales.ts'
import { useRailPreferences } from '../hooks/use-rail-preferences.ts'
import { useThemeSnapshot } from '../hooks/use-theme-preference.ts'
import { MAX_RECENT_COUNT, MIN_RECENT_COUNT } from '../model/constants.ts'
import { CONFIGURABLE_RAIL_ENTRY_IDS, isRailEntryHidden, normalizeSessionSort } from '../model/preferences.ts'
import { shortPath } from '../model/formatting.ts'
import {
  clearShownWorkspaces,
  selectAllWorkspaces,
  setProjectScope,
  setRecentCount,
  setSessionSort,
  setWorkspaceShown,
  setRailEntryShown,
  showAllRailEntries,
} from '../preferences.ts'
import type { SnapshotSelectorHook } from '../contracts.ts'
import type { ObservableSource } from '../host-adapter.ts'
import type { RailEntryId, ThemeSnapshotLike, ThemePreference, WorkspaceViewLike } from '../model/types.ts'

/** 设置页读取到的宿主工作区快照最小面（标准 `useWorkspaces`）。 */
export interface WorkspaceListSnapshotLike {
  readonly items?: readonly WorkspaceViewLike[] | undefined
}

/** 设置页组件入参：注入的翻译函数 + 宿主标准 `useWorkspaces`。 */
export interface SettingsRailProps {
  /** 插件命名空间的翻译函数（由注册时的 inject 提供）。 */
  readonly t?: Translate | undefined
  /** 宿主标准 `useWorkspaces`（设置分区标准 prop）；旧宿主缺失时退化为空列表。 */
  readonly useWorkspaces?: SnapshotSelectorHook<WorkspaceListSnapshotLike> | undefined
  /** 注入面的主题快照源（设置注册的 inject 提供）。 */
  readonly theme?: ObservableSource<ThemeSnapshotLike> | undefined
  /** 注入面的主题写入（转发给宿主 ui-theme 服务）。 */
  readonly setTheme?: ((preference: ThemePreference) => void) | undefined
}

/** 侧栏入口在设置页展示的名称（与轨上的按钮标签同源）。 */
const ENTRY_LABEL_KEYS: Record<RailEntryId, 'rail.workspace' | 'rail.tasks' | 'rail.plugins' | 'rail.mcp' | 'rail.theme' | 'rail.more' | 'rail.account'> = {
  workspace: 'rail.workspace',
  tasks: 'rail.tasks',
  plugins: 'rail.plugins',
  mcp: 'rail.mcp',
  theme: 'rail.theme',
  more: 'rail.more',
  account: 'rail.account',
}

/** 设置页主题选项：与浮层共享同一组偏好值。 */
const THEME_CHOICES: readonly { readonly id: ThemePreference; readonly key: 'settings.themeLight' | 'settings.themeDark' | 'settings.themeSystem' }[] = [
  { id: 'light', key: 'settings.themeLight' },
  { id: 'dark', key: 'settings.themeDark' },
  { id: 'system', key: 'settings.themeSystem' },
]
/** 工作区列表为空时使用的稳定快照。 */
const EMPTY_WORKSPACE_SNAPSHOT: WorkspaceListSnapshotLike = { items: [] }

/**
 * 把可能缺席的标准 selector hook 退化为常量读取，避免设置页因宿主缺 prop 而崩溃。
 * @param candidate - 宿主注入的 `useWorkspaces`。
 * @returns 总能调用的选择器。
 */
function workspaceSelector(candidate: SettingsRailProps['useWorkspaces']): SnapshotSelectorHook<WorkspaceListSnapshotLike> {
  if (typeof candidate === 'function') return candidate
  return (select) => select(EMPTY_WORKSPACE_SNAPSHOT)
}

/** 一个项目在设置页显示的名称：与浮层同口径（工作区名优先，缺失退回路径末段或 id）。 */
function workspaceTitle(item: WorkspaceViewLike): string {
  const title = item.title
  if (typeof title === 'string' && title !== '') return title
  const path = shortPath(item.path)
  return path !== '' ? path : String(item.workspaceId)
}

/** 默认展示数量步进与输入控件的入参。 */
interface CountFieldProps {
  readonly t: Translate
  readonly value: number
  readonly onChange: (next: number) => number
}

/**
 * 默认展示会话数量的数字输入 + 减/加步进控件。
 *
 * 输入框保留用户正在输入的原文（draft），合法数字即时落盘；失焦或回车时
 * 把越界/畸形输入夹回允许范围。步进按钮在边界处禁用。
 * @param props - 翻译函数、当前条数与变更回调（返回夹取后的实际值）。
 * @returns 控件元素。
 */
function CountField({ t, value, onChange }: CountFieldProps): ReactNode {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => {
    setDraft(String(value))
  }, [value])
  /**
   * 提交一个原始值：非数字回退当前值，数字交给上层夹取。
   * @param raw - 输入框原始字符串。
   */
  const commit = (raw: string): void => {
    const parsed = Number(raw)
    const next = raw.trim() !== '' && Number.isFinite(parsed) ? onChange(parsed) : value
    setDraft(String(next))
  }
  /**
   * 步进一次并按边界夹取。
   * @param delta - 增量。
   */
  const step = (delta: number): void => {
    const next = onChange(value + delta)
    setDraft(String(next))
  }
  return h('div', { className: 'dsr-settings-stepper' },
    h('button', {
      type: 'button',
      className: 'dsr-settings-step-btn',
      'aria-label': t('settings.countDecrease'),
      disabled: value <= MIN_RECENT_COUNT,
      onClick: () => step(-1),
    }, '−'),
    h('input', {
      type: 'number',
      className: 'dsr-settings-count-input',
      'aria-label': t('settings.countLabel'),
      min: MIN_RECENT_COUNT,
      max: MAX_RECENT_COUNT,
      step: 1,
      value: draft,
      onChange: (event: { target: { value: string } }) => {
        const raw = String(event.target.value)
        setDraft(raw)
        const parsed = Number(raw)
        if (raw.trim() !== '' && Number.isFinite(parsed)) {
          // 合法数字即时落盘：上层按 1..MAX 夹取并通知轨刷新。
          onChange(parsed)
        }
      },
      onBlur: (event: { target: { value: string } }) => {
        commit(String(event.target.value))
      },
      onKeyDown: (event: { key: string; currentTarget: { blur?: () => void } }) => {
        if (event.key === 'Enter') event.currentTarget.blur?.()
      },
    }),
    h('button', {
      type: 'button',
      className: 'dsr-settings-step-btn',
      'aria-label': t('settings.countIncrease'),
      disabled: value >= MAX_RECENT_COUNT,
      onClick: () => step(1),
    }, '+'))
}

/** 设置页内部内容组件（已带错误边界）。 */
function SettingsRailBody(props: SettingsRailProps): ReactNode {
  const t = typeof props.t === 'function' ? props.t : rawKeyTranslator
  const preferences = useRailPreferences()
  const readWorkspaces = workspaceSelector(props.useWorkspaces)
  const workspacesAvailable = typeof props.useWorkspaces === 'function'
  const workspaceItems = readWorkspaces((snapshot) => snapshot.items)
  const items: readonly WorkspaceViewLike[] = Array.isArray(workspaceItems) ? workspaceItems : []
  const allIds = items.map((item) => String(item.workspaceId))
  const scope = preferences.projectScope
  const selected = new Set<string>(preferences.shownWorkspaceIds.map(String))
  const hiddenEntries = preferences.hiddenEntryIds
  const theme = useThemeSnapshot(props.theme)

  const body = items.length === 0
    ? h('p', { className: 'dsr-settings-hint' }, workspacesAvailable ? t('settings.projectsEmpty') : t('settings.projectsUnavailable'))
    : h('div', { className: 'dsr-settings-project-list' }, items.map((item) => {
      const id = String(item.workspaceId)
      const title = workspaceTitle(item)
      const checked = selected.has(id)
      const path = shortPath(item.path)
      return h('div', { key: `project-${id}`, className: 'dsr-settings-project' },
        h('div', { className: 'dsr-settings-project-main' },
          h('div', { className: 'dsr-settings-project-title-row' },
            h('span', { className: 'dsr-settings-project-title' }, title)),
          path !== '' && path !== title
            ? h('div', { className: 'dsr-settings-project-path' }, path)
            : null),
        h(Switch, {
          checked,
          label: t('settings.showLabel', { name: title }),
          dataId: id,
          onChange: (nextVisible: boolean) => {
            setWorkspaceShown(id, nextVisible)
          },
        }))
    }))

  return h('div', { className: 'dsr-settings' },
    h('h2', { className: 'dsr-settings-title' }, t('settings.title')),
    h('p', { className: 'dsr-settings-intro' }, t('settings.intro')),
    h('div', { className: 'dsr-settings-card' },
      h('div', { className: 'dsr-settings-row' },
        h('div', { className: 'dsr-settings-row-main' },
          h('div', { className: 'dsr-settings-row-label' }, t('settings.countLabel')),
          h('div', { className: 'dsr-settings-row-hint' }, t('settings.countHint', { max: MAX_RECENT_COUNT }))),
        h(CountField, {
          t,
          value: preferences.recentCount,
          onChange: (next: number) => setRecentCount(next),
        })),
      h('div', { className: 'dsr-settings-row' },
        h('div', { className: 'dsr-settings-row-main' },
          h('div', { className: 'dsr-settings-row-label' }, t('settings.sortLabel')),
          h('div', { className: 'dsr-settings-row-hint' }, t('settings.sortHint'))),
        h('select', {
          className: 'dsr-settings-select',
          'aria-label': t('settings.sortLabel'),
          value: preferences.sessionSort,
          onChange: (event: { target: { value: string } }) => {
            setSessionSort(normalizeSessionSort(event.target.value))
          },
        },
        h('option', { value: 'updated-desc' }, t('settings.sortDesc')),
        h('option', { value: 'updated-asc' }, t('settings.sortAsc')),
        h('option', { value: 'title-asc' }, t('settings.sortTitle'))))),
    h('div', { className: 'dsr-settings-card' },
      h('div', { className: 'dsr-settings-row' },
        h('div', { className: 'dsr-settings-row-main' },
          h('div', { className: 'dsr-settings-row-label' }, t('settings.projectsLabel')),
          h('div', { className: 'dsr-settings-row-hint' }, t('settings.projectsHint'))),
        h('select', {
          className: 'dsr-settings-select',
          'aria-label': t('settings.projectsLabel'),
          value: scope,
          onChange: (event: { target: { value: string } }) => {
            setProjectScope(event.target.value === 'selected' ? 'selected' : 'all', allIds)
          },
        },
        h('option', { value: 'all' }, t('settings.scopeAll')),
        h('option', { value: 'selected' }, t('settings.scopeSelected')))),
      ...(scope === 'selected' ? [
        h('div', { key: 'project-actions', className: 'dsr-settings-project-actions' },
          h('span', { className: 'dsr-settings-project-count' }, t('settings.selectedCount', { count: items.filter((item) => selected.has(String(item.workspaceId))).length })),
          selected.size > 0
            ? h('button', { type: 'button', className: 'dsr-settings-text-btn', onClick: () => clearShownWorkspaces() }, t('settings.clearAll'))
            : null,
          allIds.length > 0
            ? h('button', { type: 'button', className: 'dsr-settings-text-btn', onClick: () => selectAllWorkspaces(allIds) }, t('settings.selectAll'))
            : null),
        selected.size === 0 && items.length > 0
          ? h('p', { className: 'dsr-settings-hint' }, t('settings.projectsNoneSelected'))
          : null,
        body,
      ] : [])),
    h('div', { className: 'dsr-settings-card' },
      h('div', { className: 'dsr-settings-row' },
        h('div', { className: 'dsr-settings-row-main' },
          h('div', { className: 'dsr-settings-row-label' }, t('settings.themeLabel')),
          h('div', { className: 'dsr-settings-row-hint' }, t('settings.themeHint'))),
        theme.available
          ? h('div', { className: 'dsr-settings-theme-options', role: 'group', 'aria-label': t('settings.themeLabel') },
            THEME_CHOICES.map(({ id, key }) => h('button', {
              key: id,
              type: 'button',
              className: 'dsr-settings-theme-btn',
              'aria-pressed': theme.preference === id,
              'data-active': theme.preference === id ? 'true' : undefined,
              onClick: () => { props.setTheme?.(id) },
            }, t(key))))
          : h('span', { className: 'dsr-settings-theme-unavailable' }, t('settings.themeUnavailable')))),
    h('div', { className: 'dsr-settings-card' },
      h('div', { className: 'dsr-settings-row dsr-settings-row-top' },
        h('div', { className: 'dsr-settings-row-main' },
          h('div', { className: 'dsr-settings-row-label' }, t('settings.entriesLabel')),
          h('div', { className: 'dsr-settings-row-hint' }, t('settings.entriesHint'))),
        hiddenEntries.length > 0
          ? h('button', {
            type: 'button',
            className: 'dsr-settings-text-btn',
            onClick: () => showAllRailEntries(),
          }, t('settings.entriesShowAll'))
          : null),
      h('div', { className: 'dsr-settings-project-list' },
        CONFIGURABLE_RAIL_ENTRY_IDS.map((id) => {
          const label = t(ENTRY_LABEL_KEYS[id])
          const isHidden = isRailEntryHidden(id, hiddenEntries)
          return h('div', { key: `entry-${id}`, className: 'dsr-settings-project' },
            h('div', { className: 'dsr-settings-project-main' },
              h('div', { className: 'dsr-settings-project-title-row' },
                h('span', { className: 'dsr-settings-project-title' }, label)),
              isHidden
                ? h('div', { className: 'dsr-settings-project-path' }, t('settings.entryHiddenHint'))
                : null),
            h(Switch, {
              checked: !isHidden,
              label: t('settings.showLabel', { name: label }),
              dataId: `entry-${id}`,
              onChange: (nextVisible: boolean) => {
                setRailEntryShown(id, nextVisible)
              },
            }))
        }))),
    h('p', { className: 'dsr-settings-note' }, t('settings.savedHint')))
}

/**
 * 宿主设置中的「侧栏图标轨」分区。
 *
 * 自带错误边界：页面渲染异常时只在设置分区内显示兜底文案，不影响宿主设置与图标轨。
 * @param props - 注入翻译函数与标准 `useWorkspaces`。
 * @returns 设置页元素。
 */
export function SettingsRail(props: SettingsRailProps): ReactNode {
  const fallback = typeof props.t === 'function' ? props.t('settings.fallbackText') : 'Sidebar rail settings unavailable'
  return h(Boundary, { fallbackText: fallback }, h(SettingsRailBody, props))
}
