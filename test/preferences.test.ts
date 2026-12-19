/**
 * 偏好、排序与项目展示范围的纯逻辑测试。
 *
 * 这些测试只覆盖不依赖 React 的纯函数与偏好存储的合并语义；设置页渲染与
 * 真机交互另按真机记录验收。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_RAIL_PREFERENCES,
  normalizePreferences,
  CONFIGURABLE_RAIL_ENTRY_IDS,
  RAIL_ENTRY_IDS,
  isRailEntryHidden,
  isWorkspaceShown,
  normalizeProjectScope,
  normalizeRailEntryIds,
  normalizeRecentCount,
  normalizeSessionSort,
  normalizeWorkspaceIds,
  sortSessionRows,
} from '../src/client/model/preferences.ts'
import { DEFAULT_RECENT_COUNT, MAX_RECENT_COUNT, MIN_RECENT_COUNT, STORE_KEY } from '../src/client/model/constants.ts'
import { defaultThemeSnapshot, normalizeThemePreference, themeSnapshotOf, THEME_PREFERENCES } from '../src/client/model/theme.ts'
import { deriveSections, projectSessionRows } from '../src/client/model/workspaces.ts'
import {
  clearShownWorkspaces,
  readPreferences,
  selectAllWorkspaces,
  setProjectScope,
  setRecentCount,
  setRailEntryShown,
  setSessionSort,
  setWorkspaceShown,
  showAllRailEntries,
  writeStore,
} from '../src/client/preferences.ts'

/** 安装一个可控的 localStorage 替身。 */
function installStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial))
  const localStorage = {
    getItem(key: string) { return data.has(key) ? data.get(key) ?? null : null },
    setItem(key: string, value: string) { data.set(key, String(value)) },
    removeItem() {},
    clear() {},
    key() { return null },
    length: 0,
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { ...(globalThis.window ?? {}), localStorage } })
  return { data }
}

test('normalizeRecentCount: clamps into range and falls back on junk', () => {
  assert.equal(normalizeRecentCount(undefined), DEFAULT_RECENT_COUNT)
  assert.equal(normalizeRecentCount(Number.NaN), DEFAULT_RECENT_COUNT)
  assert.equal(normalizeRecentCount('5'), DEFAULT_RECENT_COUNT)
  assert.equal(normalizeRecentCount(0), MIN_RECENT_COUNT)
  assert.equal(normalizeRecentCount(MAX_RECENT_COUNT + 10), MAX_RECENT_COUNT)
  assert.equal(normalizeRecentCount(12), 12)
})

test('normalizeSessionSort: unknown values fall back to newest-first', () => {
  assert.equal(normalizeSessionSort('updated-asc'), 'updated-asc')
  assert.equal(normalizeSessionSort('title-asc'), 'title-asc')
  assert.equal(normalizeSessionSort('bogus'), 'updated-desc')
  assert.equal(normalizeSessionSort(undefined), 'updated-desc')
})

test('normalizeProjectScope: unknown values fall back to all projects', () => {
  assert.equal(normalizeProjectScope('selected'), 'selected')
  assert.equal(normalizeProjectScope('all'), 'all')
  assert.equal(normalizeProjectScope('bogus'), 'all')
  assert.equal(normalizeProjectScope(undefined), 'all')
  assert.equal(normalizeProjectScope(42), 'all')
})

test('normalizeWorkspaceIds: keeps non-empty strings, dedupes in order', () => {
  assert.deepEqual(normalizeWorkspaceIds(['b', 1, 'a', 'b', '', null]), ['b', 'a'])
  assert.deepEqual(normalizeWorkspaceIds('x'), [])
})

test('normalizePreferences: fills defaults and keeps valid fields', () => {
  const p = normalizePreferences({ recentCount: 20, sessionSort: 'title-asc', projectScope: 'selected', shownWorkspaceIds: ['w2'], pinnedWorkspaceIds: ['w1'], expandedProjectIds: ['w3'] })
  assert.equal(p.recentCount, 20)
  assert.equal(p.sessionSort, 'title-asc')
  assert.equal(p.projectScope, 'selected')
  assert.deepEqual(p.shownWorkspaceIds, ['w2'])
  assert.deepEqual(p.pinnedWorkspaceIds, ['w1'])
  assert.deepEqual(p.expandedProjectIds, ['w3'])
  assert.deepEqual(normalizePreferences(null), DEFAULT_RAIL_PREFERENCES)
  // 默认：最新在前、展示全部项目。
  assert.equal(DEFAULT_RAIL_PREFERENCES.sessionSort, 'updated-desc')
  assert.equal(DEFAULT_RAIL_PREFERENCES.projectScope, 'all')
  // 旧版的 hiddenWorkspaceIds 不再读取，项目仍默认全部展示。
  const legacy = normalizePreferences({ hiddenWorkspaceIds: ['w2'] })
  assert.equal(legacy.projectScope, 'all')
  assert.deepEqual(legacy.shownWorkspaceIds, [])
})

test('sortSessionRows: newest-first, oldest-first and title modes sort a copy', () => {
  const rows = [
    { id: 'b', title: 'beta', updatedAt: 30 },
    { id: 'a', title: 'alpha', updatedAt: 10 },
    { id: 'c', title: 'gamma', updatedAt: 20 },
  ]
  const before = rows.map((r) => r.id)
  assert.deepEqual(sortSessionRows(rows, 'updated-asc').map((r) => r.id), ['a', 'c', 'b'])
  assert.deepEqual(sortSessionRows(rows, 'updated-desc').map((r) => r.id), ['b', 'c', 'a'])
  assert.deepEqual(sortSessionRows(rows, 'title-asc').map((r) => r.id), ['a', 'b', 'c'])
  assert.deepEqual(rows.map((r) => r.id), before, 'input order must not be mutated')
})

test('preferences store: setters persist, merge, and round-trip', () => {
  const { data } = installStorage()
  assert.deepEqual(readPreferences(), DEFAULT_RAIL_PREFERENCES)
  assert.equal(setRecentCount(15), 15)
  assert.equal(setSessionSort('updated-asc'), 'updated-asc')
  assert.equal(setProjectScope('selected', ['w1', 'w2']), 'selected')
  assert.deepEqual(readPreferences().shownWorkspaceIds, ['w1', 'w2'], 'first switch to selected initializes with all projects')
  assert.deepEqual(setWorkspaceShown('w2', false), ['w1'])
  const stored = JSON.parse(data.get(STORE_KEY) ?? '{}') as Record<string, unknown>
  assert.equal(stored.recentCount, 15)
  assert.equal(stored.sessionSort, 'updated-asc')
  assert.equal(stored.projectScope, 'selected')
  assert.deepEqual(stored.shownWorkspaceIds, ['w1'])
  // 合并语义：写一个字段不覆盖其他字段。
  writeStore({ pinnedWorkspaceIds: ['w1'] })
  assert.deepEqual(readPreferences().shownWorkspaceIds, ['w1'])
  assert.equal(readPreferences().recentCount, 15)
  // 越界输入夹到允许范围后再落盘。
  assert.equal(setRecentCount(999), MAX_RECENT_COUNT)
  assert.equal(readPreferences().recentCount, MAX_RECENT_COUNT)
  // 切回全部项目后保留已选集合；再次切到指定范围不重置。
  assert.equal(setProjectScope('all'), 'all')
  assert.deepEqual(readPreferences().shownWorkspaceIds, ['w1'])
  assert.equal(setProjectScope('selected', ['w1', 'w2']), 'selected')
  assert.deepEqual(readPreferences().shownWorkspaceIds, ['w1'])
  // 全选/清空。
  assert.deepEqual(selectAllWorkspaces(['w1', 'w2']), ['w1', 'w2'])
  assert.deepEqual(setWorkspaceShown('w2', false), ['w1'])
  assert.deepEqual(selectAllWorkspaces(['w1', 'w2']), ['w1', 'w2'])
  assert.deepEqual(setWorkspaceShown('w1', false), ['w2'])
  // 用户清空后已写入空数组：再次切到「指定项目」不会自动回填。
  assert.deepEqual(clearShownWorkspaces(), [])
  assert.equal(setProjectScope('all'), 'all')
  assert.equal(setProjectScope('selected', ['w1', 'w2']), 'selected')
  assert.deepEqual(readPreferences().shownWorkspaceIds, [], 'an explicit empty selection must stay empty')
  assert.equal(readPreferences().projectScope, 'selected')
  // 普通 JSON 写入不被当作偏好解析抛错。
  assert.deepEqual(readPreferencesFrom('not-json'), DEFAULT_RAIL_PREFERENCES)
})

/** 读取给定原文的偏好（隔离存储替身）。 */
function readPreferencesFrom(raw: string) {
  installStorage({ [STORE_KEY]: raw })
  return readPreferences()
}

test('deriveSections: all projects show by default; selected scope shows only chosen projects and their sessions', () => {
  const workspaces = [
    { workspaceId: 'w1', title: 'Alpha', path: '/a', sessionIds: ['s1', 's2'] },
    { workspaceId: 'w2', title: 'Beta', path: '/b', sessionIds: ['s3'] },
  ]
  const sessions = { byId: {
    s1: { id: 's1', title: 'one', updatedAt: 10 },
    s2: { id: 's2', title: 'two', updatedAt: 20 },
    s3: { id: 's3', title: 'three', updatedAt: 30 },
  } }
  // 默认范围：全部项目，不按旧黑名单过滤。
  const all = deriveSections(workspaces, sessions, [], [], 'en', false)
  assert.deepEqual(all.normalRows.map((r) => r.id), ['w1', 'w2'])
  assert.deepEqual(all.recentRows.map((r) => r.id), ['s3', 's2', 's1'])
  // 指定范围：只展示选中的 w1，w2 及其会话不进入任何分区。
  const selected = deriveSections(workspaces, sessions, [], [], 'en', false, undefined, 'updated-desc', 'selected', ['w1'])
  assert.deepEqual(selected.normalRows.map((r) => r.id), ['w1'])
  assert.deepEqual(selected.recentRows.map((r) => r.id), ['s2', 's1'])
  // 指定范围但没选任何项目：项目与最近会话都为空（不悄悄退回全部）。
  const none = deriveSections(workspaces, sessions, [], [], 'en', false, undefined, 'updated-desc', 'selected', [])
  assert.deepEqual(none.normalRows.map((r) => r.id), [])
  assert.deepEqual(none.recentRows.map((r) => r.id), [])
})

test('isWorkspaceShown: all shows every project; selected requires membership', () => {
  assert.equal(isWorkspaceShown('w1', { projectScope: 'all', shownWorkspaceIds: [] }), true)
  assert.equal(isWorkspaceShown('w1', { projectScope: 'selected', shownWorkspaceIds: ['w1'] }), true)
  assert.equal(isWorkspaceShown('w2', { projectScope: 'selected', shownWorkspaceIds: ['w1'] }), false)
})

test('deriveSections: session sort applies to recent rows and project rows', () => {
  const workspaces = [{ workspaceId: 'w1', title: 'Alpha', sessionIds: ['s2', 's1', 's3'] }]
  const sessions = { byId: {
    s1: { id: 's1', title: 'one', updatedAt: 30 },
    s2: { id: 's2', title: 'two', updatedAt: 10 },
    s3: { id: 's3', title: 'three', updatedAt: 20 },
  } }
  // 默认最新在前。
  const sections = deriveSections(workspaces, sessions, [], [], 'en', false)
  assert.deepEqual(sections.recentRows.map((r) => r.id), ['s1', 's3', 's2'])
  const projectRows = projectSessionRows(['s2', 's1', 's3'], sessions.byId, 'en')
  assert.deepEqual(projectRows.map((r) => r.id), ['s1', 's3', 's2'])
  // 显式选择最早在前。
  const asc = deriveSections(workspaces, sessions, [], [], 'en', false, undefined, 'updated-asc')
  assert.deepEqual(asc.recentRows.map((r) => r.id), ['s2', 's3', 's1'])
  const ascProject = projectSessionRows(['s2', 's1', 's3'], sessions.byId, 'en', [], undefined, undefined, 'updated-asc')
  assert.deepEqual(ascProject.map((r) => r.id), ['s2', 's3', 's1'])
})

test('rail entries: workspace is fixed; only the other six entries are configurable', () => {
  assert.deepEqual(RAIL_ENTRY_IDS, ['workspace', 'tasks', 'plugins', 'mcp', 'theme', 'more', 'account'])
  assert.deepEqual(CONFIGURABLE_RAIL_ENTRY_IDS, ['tasks', 'plugins', 'mcp', 'theme', 'more', 'account'])
  assert.equal(isRailEntryHidden('workspace', ['workspace']), false, 'workspace can never be hidden')
  assert.equal(isRailEntryHidden('tasks', []), false)
  assert.equal(isRailEntryHidden('tasks', ['tasks']), true)
})

test('normalizeRailEntryIds: keeps known configurable ids, drops workspace, duplicates and junk', () => {
  assert.deepEqual(normalizeRailEntryIds(['tasks', 'tasks', 'workspace', 'mcp', 'bogus', 42, '', null]), ['tasks', 'mcp'])
  assert.deepEqual(normalizeRailEntryIds('tasks'), [])
  assert.deepEqual(normalizeRailEntryIds(undefined), [])
  assert.equal(DEFAULT_RAIL_PREFERENCES.hiddenEntryIds.length, 0, 'all entries show by default')
  assert.deepEqual(normalizePreferences({ hiddenEntryIds: ['more', 'workspace'] }).hiddenEntryIds, ['more'])
})

test('rail entry setters: hide, show and restore all persist with merge semantics', () => {
  const { data } = installStorage()
  assert.deepEqual(setRailEntryShown('tasks', false), ['tasks'])
  assert.deepEqual(setRailEntryShown('account', false), ['tasks', 'account'])
  assert.deepEqual(readPreferences().hiddenEntryIds, ['tasks', 'account'])
  // workspace 始终展示：尝试隐藏它不写盘。
  assert.deepEqual(setRailEntryShown('workspace', false), ['tasks', 'account'])
  const stored = JSON.parse(data.get(STORE_KEY) ?? '{}') as Record<string, unknown>
  assert.deepEqual(stored.hiddenEntryIds, ['tasks', 'account'])
  assert.equal(stored.projectScope, undefined, 'hiding an entry must not touch project scope')
  // 合并语义：其他偏好不受影响，反之亦然。
  writeStore({ projectScope: 'selected', shownWorkspaceIds: ['w1'] })
  assert.deepEqual(readPreferences().hiddenEntryIds, ['tasks', 'account'])
  setRailEntryShown('tasks', true)
  assert.deepEqual(readPreferences().hiddenEntryIds, ['account'])
  assert.equal(readPreferences().projectScope, 'selected')
  assert.deepEqual(showAllRailEntries(), [])
  assert.deepEqual(readPreferences().hiddenEntryIds, [])
  assert.deepEqual(readPreferences().shownWorkspaceIds, ['w1'], 'restoring icons does not clear the project filter')
})

test('normalizeThemePreference: accepts light/dark/system and falls back to system', () => {
  assert.deepEqual(THEME_PREFERENCES, ['light', 'dark', 'system'])
  assert.equal(normalizeThemePreference('light'), 'light')
  assert.equal(normalizeThemePreference('dark'), 'dark')
  assert.equal(normalizeThemePreference('system'), 'system')
  assert.equal(normalizeThemePreference('bogus'), 'system')
  assert.equal(normalizeThemePreference(undefined), 'system')
})

test('themeSnapshotOf: reads preference/revision and marks unavailable on junk', () => {
  assert.deepEqual(themeSnapshotOf({ preference: 'dark', revision: 3 }), { preference: 'dark', revision: 3, available: true })
  assert.deepEqual(themeSnapshotOf({ preference: 'bogus' }), { preference: 'system', revision: 0, available: true })
  assert.equal(themeSnapshotOf(null).available, false)
  assert.equal(themeSnapshotOf('light').available, false)
  assert.deepEqual(defaultThemeSnapshot(), { preference: 'system', revision: 0, available: false })
})
