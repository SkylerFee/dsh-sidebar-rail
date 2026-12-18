/**
 * MCP 服务器模型层的纯逻辑测试：帧归一化、状态分组、运行确认判定与开关结果。
 * 这些函数收窄 `connectors/watchServers` 的跨边界输入，都走 unknown 进来。
 */
import { test } from 'node:test'
import { strict as assert } from 'node:assert'

import {
  groupMcpServers,
  mcpToggleOutcome,
  needsRunConfirmation,
  normalizeMcpFrame,
} from '../src/client/model/mcp.ts'

test('normalizeMcpFrame: keeps server rows, states, transport and revision', () => {
  const frame = {
    available: true,
    revision: 'rev-1',
    servers: [
      { id: 'mcp-server-github', name: 'github', state: 'on', raw: { transport: 'streamable-http' } },
      { id: 'mcp-server-codegraph', name: 'codegraph', state: 'off', raw: { transport: 'stdio' } },
      { id: 'mcp-server-dbhub', name: 'dbhub', state: 'failed', error: 'startup timeout', raw: { transport: 'stdio' } },
    ],
  }
  const snap = normalizeMcpFrame(frame)
  assert.equal(snap.available, true)
  assert.equal(snap.revision, 'rev-1')
  assert.equal(snap.servers.length, 3)
  const [github, codegraph, dbhub] = snap.servers
  assert.deepEqual(github, { id: 'mcp-server-github', name: 'github', state: 'on', error: '', transport: 'streamable-http', official: false })
  assert.equal(codegraph?.state, 'off')
  assert.equal(codegraph?.transport, 'stdio')
  assert.equal(dbhub?.state, 'failed')
  assert.equal(dbhub?.error, 'startup timeout')
})

test('normalizeMcpFrame: unavailable and malformed frames degrade safely', () => {
  for (const input of [null, undefined, 'x', 42, [], {}]) {
    const snap = normalizeMcpFrame(input)
    assert.equal(snap.available, false)
    assert.deepEqual(snap.servers, [])
  }
  // available:false 的合法帧同样视为不可用
  assert.equal(normalizeMcpFrame({ available: false }).available, false)
  // 缺 id 的行被丢弃；name 缺省用 id；未知 state 归为 on（宿主只发三种）
  const snap = normalizeMcpFrame({
    available: true,
    revision: '',
    servers: [
      { name: 'no-id' },
      { id: 'x', state: 'weird' },
      null,
    ],
  })
  assert.equal(snap.servers.length, 1)
  assert.deepEqual(snap.servers[0], { id: 'x', name: 'x', state: 'on', error: '', transport: '', official: false })
})

test('normalizeMcpFrame: bundle-provided rows are official, profile-patch rows are custom', () => {
  const snap = normalizeMcpFrame({
    available: true,
    revision: 'r',
    servers: [
      { id: 'official-1', name: 'official', state: 'off', inherited: true },
      { id: 'custom-1', name: 'custom', state: 'off', inherited: false },
    ],
  })
  assert.equal(snap.servers[0]?.official, true)
  assert.equal(snap.servers[1]?.official, false)
})

test('groupMcpServers: splits enabled, disabled and failed keeping host order', () => {
  const rows = [
    { id: 'a', name: 'a', state: 'on' as const, error: '', transport: 'stdio', official: false },
    { id: 'b', name: 'b', state: 'off' as const, error: '', transport: 'stdio', official: false },
    { id: 'c', name: 'c', state: 'failed' as const, error: 'boom', transport: 'stdio', official: false },
    { id: 'd', name: 'd', state: 'on' as const, error: '', transport: 'streamable-http', official: false },
  ]
  const groups = groupMcpServers(rows)
  assert.deepEqual(groups.enabled.map((r) => r.id), ['a', 'd'])
  assert.deepEqual(groups.disabled.map((r) => r.id), ['b'])
  assert.deepEqual(groups.failed.map((r) => r.id), ['c'])
  // 三个键恒存在
  const empty = groupMcpServers([])
  assert.deepEqual(Object.keys(empty).sort(), ['disabled', 'enabled', 'failed'])
})

test('needsRunConfirmation: only stdio off->on requires the local-command confirmation', () => {
  const stdioOff = { id: 'a', name: 'a', state: 'off' as const, error: '', transport: 'stdio', official: false }
  const stdioOn = { id: 'a', name: 'a', state: 'on' as const, error: '', transport: 'stdio', official: false }
  const httpOff = { id: 'b', name: 'b', state: 'off' as const, error: '', transport: 'streamable-http', official: true }
  assert.equal(needsRunConfirmation(stdioOff, true), true)
  assert.equal(needsRunConfirmation(stdioOff, false), false)
  assert.equal(needsRunConfirmation(stdioOn, true), false)
  assert.equal(needsRunConfirmation(httpOff, true), false)
})

test('mcpToggleOutcome: ok, conflict and failures stay distinct', () => {
  assert.deepEqual(mcpToggleOutcome({ ok: true, value: null }), { kind: 'ok' })
  assert.deepEqual(
    mcpToggleOutcome({ ok: false, error: { code: 'connectors/conflict' } }),
    { kind: 'conflict' },
  )
  assert.deepEqual(
    mcpToggleOutcome({ ok: false, error: { code: 'connectors/refused', message: 'refused by profile' } }),
    { kind: 'failed', message: 'refused by profile' },
  )
  assert.deepEqual(
    mcpToggleOutcome({ ok: false, error: { code: 'x/y' } }),
    { kind: 'failed', message: 'x/y' },
  )
  // 未知值不假装成功
  assert.equal(mcpToggleOutcome(undefined).kind, 'failed')
  assert.equal(mcpToggleOutcome(null).kind, 'failed')
  assert.equal(mcpToggleOutcome({ ok: 'yes' }).kind, 'failed')
})