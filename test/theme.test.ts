/**
 * 宿主主题适配层单测：快照读取、事件订阅、缺失降级与写入转发。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setHostTheme, themeSource } from '../src/client/host-adapter.ts'

test('themeSource: mirrors host snapshot and forwards change events', () => {
  let listener: ((snapshot: unknown) => void) | undefined
  let theme = { preference: 'dark', revision: 1 }
  const source = themeSource(
    { getTheme: () => theme },
    {
      on(name, next) {
        assert.equal(name, 'theme/change')
        listener = next
        return () => { listener = undefined }
      },
    },
  )
  assert.deepEqual(source.getSnapshot(), { preference: 'dark', revision: 1, available: true })
  // 等价快照必须返回同一引用，否则 useSyncExternalStore 会无限重渲染。
  assert.equal(source.getSnapshot(), source.getSnapshot())
  theme = { preference: 'light', revision: 2 }
  let notified = 0
  const off = source.subscribe(() => { notified++ })
  listener?.(theme)
  assert.equal(notified, 1)
  assert.deepEqual(source.getSnapshot(), { preference: 'light', revision: 2, available: true })
  off()
  assert.equal(listener, undefined)
})

test('themeSource: lazy service lookup and unavailable fallback', () => {
  let service: { getTheme(): unknown } | undefined
  const lazy = themeSource(() => service, undefined)
  assert.deepEqual(lazy.getSnapshot(), { preference: 'system', revision: 0, available: false })
  service = { getTheme: () => ({ preference: 'light', revision: 4 }) }
  assert.deepEqual(lazy.getSnapshot(), { preference: 'light', revision: 4, available: true })
  // 缺少事件面时订阅退化为空清理函数，不抛错。
  const off = lazy.subscribe(() => {})
  assert.equal(typeof off, 'function')
  off()
  // getTheme 抛错时不可用，而不是把异常带到渲染期。
  const broken = themeSource({ getTheme: () => { throw new Error('boom') } }, undefined)
  assert.equal(broken.getSnapshot().available, false)
  assert.equal(broken.getSnapshot(), broken.getSnapshot())
})

test('setHostTheme: forwards normalized preference and reports failures', () => {
  const calls: string[] = []
  const ok = setHostTheme({ setTheme: (id: string) => { calls.push(id) } }, 'light')
  assert.equal(ok, true)
  assert.deepEqual(calls, ['light'])
  // 未知值归一化为 system 再交给宿主。
  assert.equal(setHostTheme({ setTheme: (id: string) => { calls.push(id) } }, 'bogus' as never), true)
  assert.deepEqual(calls, ['light', 'system'])
  assert.equal(setHostTheme(undefined, 'dark'), false)
  assert.equal(setHostTheme({}, 'dark'), false)
  assert.equal(setHostTheme({ setTheme: () => { throw new Error('denied') } }, 'dark'), false)
  // 惰性服务解析：服务在写入时出现即可。
  const late = setHostTheme(() => ({ setTheme: (id: string) => { calls.push(id) } }), 'dark')
  assert.equal(late, true)
  assert.deepEqual(calls, ['light', 'system', 'dark'])
})