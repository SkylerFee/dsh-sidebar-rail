/**
 * 偏好、排序与隐藏项目的纯逻辑测试。
 *
 * 这些测试只覆盖不依赖 React 的纯函数与偏好存储的合并语义；设置页渲染与
 * 真机交互另按真机记录验收。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_RAIL_PREFERENCES,
  normalizePreferences,
  normalizeRecentCount,
  normalizeSessionSort,
  normalizeWorkspaceIds,
  sortSessionRows,
} from '../src/client/model/preferences.ts'
import { DEFAULT_RECENT_COUNT, MAX_RECENT_COUNT, MIN_RECENT_COUNT, STORE_KEY } from '../src/client/model/constants.ts'
import { deriveSections, projectSessionRows } from '../src/client/model/workspaces.ts'
import { readPreferences, setRecentCount, setSessionSort, setWorkspaceHidden, writeStore } from '../src/client/preferences.ts'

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

test('normalizeSessionSort: unknown values fall back to updated-time ascending', () => {
  assert.equal(normalizeSessionSort('updated-desc'), 'updated-desc')
  assert.equal(normalizeSessionSort('title-asc'), 'title-asc')
  assert.equal(normalizeSessionSort('bogus'), 'updated-asc')
  assert.equal(normalizeSessionSort(undefined), 'updated-asc')
})

test('normalizeWorkspaceIds: keeps non-empty strings, dedupes in order', () => {
  assert.deepEqual(normalizeWorkspaceIds(['b', 1, 'a', 'b', '', null]), ['b', 'a'])
  assert.deepEqual(normalizeWorkspaceIds('x'), [])
})

test('normalizePreferences: fills defaults and keeps valid fields', () => {
  const p = normalizePreferences({ recentCount: 20, sessionSort: 'title-asc', hiddenWorkspaceIds: ['w2'], pinnedWorkspaceIds: ['w1'], expandedProjectIds: ['w3'] })
  assert.equal(p.recentCount, 20)
  assert.equal(p.sessionSort, 'title-asc')
  assert.deepEqual(p.hiddenWorkspaceIds, ['w2'])
  assert.deepEqual(p.pinnedWorkspaceIds, ['w1'])
  assert.deepEqual(p.expandedProjectIds, ['w3'])
  assert.deepEqual(normalizePreferences(null), DEFAULT_RAIL_PREFERENCES)
})

test('sortSessionRows: default ascending puts oldest first; desc reverses; leaves input unchanged', () => {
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
  assert.equal(setSessionSort('updated-desc'), 'updated-desc')
  assert.deepEqual(setWorkspaceHidden('w2', true), ['w2'])
  const stored = JSON.parse(data.get(STORE_KEY) ?? '{}') as Record<string, unknown>
  assert.equal(stored.recentCount, 15)
  assert.equal(stored.sessionSort, 'updated-desc')
  assert.deepEqual(stored.hiddenWorkspaceIds, ['w2'])
  // 合并语义：写一个字段不覆盖其他字段。
  writeStore({ pinnedWorkspaceIds: ['w1'] })
  assert.deepEqual(readPreferences().hiddenWorkspaceIds, ['w2'])
  assert.equal(readPreferences().recentCount, 15)
  // 越界输入夹到允许范围后再落盘。
  assert.equal(setRecentCount(999), MAX_RECENT_COUNT)
  assert.equal(readPreferences().recentCount, MAX_RECENT_COUNT)
  // 取消隐藏。
  assert.deepEqual(setWorkspaceHidden('w2', false), [])
  // 普通 JSON 写入不被当作偏好解析抛错。
  assert.deepEqual(readPreferencesFrom('not-json'), DEFAULT_RAIL_PREFERENCES)
})

/** 读取给定原文的偏好（隔离存储替身）。 */
function readPreferencesFrom(raw: string) {
  installStorage({ [STORE_KEY]: raw })
  return readPreferences()
}

test('deriveSections: hidden projects are omitted and their sessions stay out of recent rows', () => {
  const workspaces = [
    { workspaceId: 'w1', title: 'Alpha', path: '/a', sessionIds: ['s1', 's2'] },
    { workspaceId: 'w2', title: 'Beta', path: '/b', sessionIds: ['s3'] },
  ]
  const sessions = { byId: {
    s1: { id: 's1', title: 'one', updatedAt: 10 },
    s2: { id: 's2', title: 'two', updatedAt: 20 },
    s3: { id: 's3', title: 'three', updatedAt: 30 },
  } }
  const sections = deriveSections(workspaces, sessions, [], [], 'en', false, undefined, 'updated-asc', ['w2'])
  assert.deepEqual(sections.normalRows.map((r) => r.id), ['w1'])
  assert.deepEqual(sections.recentRows.map((r) => r.id), ['s1', 's2'])
})

test('deriveSections: session sort applies to recent rows and project rows', () => {
  const workspaces = [{ workspaceId: 'w1', title: 'Alpha', sessionIds: ['s2', 's1', 's3'] }]
  const sessions = { byId: {
    s1: { id: 's1', title: 'one', updatedAt: 30 },
    s2: { id: 's2', title: 'two', updatedAt: 10 },
    s3: { id: 's3', title: 'three', updatedAt: 20 },
  } }
  const sections = deriveSections(workspaces, sessions, [], [], 'en', false, undefined, 'updated-asc')
  assert.deepEqual(sections.recentRows.map((r) => r.id), ['s2', 's3', 's1'])
  const projectRows = projectSessionRows(['s2', 's1', 's3'], sessions.byId, 'en', [], undefined, undefined, 'updated-asc')
  assert.deepEqual(projectRows.map((r) => r.id), ['s2', 's3', 's1'])
  const desc = projectSessionRows(['s2', 's1', 's3'], sessions.byId, 'en', [], undefined, undefined, 'updated-desc')
  assert.deepEqual(desc.map((r) => r.id), ['s1', 's3', 's2'])
})
