/**
 * 「添加项目」流程的回归测试：重点锁定 2026-12-24 的缺陷——
 * 用户在选择器里停留超过 `REMOTE_TIMEOUT_MS` 不应被判失败。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addProjectFlow } from '../src/client/model/add-project.ts'
import type { TimerFace } from '../src/client/model/timeout.ts'

/** 手动计时器替身：启用的超时回调可被测试触发。 */
function manualTimer(): { timer: TimerFace; pending(): number[]; fire(handle: number): void } {
  const timers = new Map<number, () => void>()
  let seq = 0
  return {
    timer: {
      setTimeout(callback) {
        seq += 1
        timers.set(seq, callback)
        return seq
      },
      clearTimeout(handle) {
        timers.delete(handle)
      },
    },
    pending: () => [...timers.keys()],
    fire(handle) {
      const callback = timers.get(handle)
      timers.delete(handle)
      callback?.()
    },
  }
}

const quietLogger = { warn() {} }

test('addProjectFlow: a picker that takes longer than the timeout still succeeds', async () => {
  const { timer, pending } = manualTimer()
  let releasePick: ((path: string) => void) | undefined
  const flow = addProjectFlow({
    pickDirectory: () => new Promise<string>((resolve) => { releasePick = resolve }),
    timeoutMs: 5,
    timer,
    createWorkspace: async () => ({ workspace: { workspaceId: 'w1' } }),
    logger: quietLogger,
  })
  // 选择器仍开着：旧实现的整条序列计时器此时已经在倒计时。
  await Promise.resolve()
  assert.deepEqual(pending(), [], 'no timeout is armed while the user is choosing')
  // 用户“停留”很久之后才选中目录。
  releasePick?.('/Users/me/project')
  assert.deepEqual(await flow, { kind: 'added' })
})
test('addProjectFlow: the create RPC is still bounded by the timeout', async () => {
  const { timer, pending, fire } = manualTimer()
  const flow = addProjectFlow({
    pickDirectory: async () => '/Users/me/project',
    createWorkspace: () => new Promise(() => {}),
    timeoutMs: 5,
    timer,
    logger: quietLogger,
  })
  await Promise.resolve()
  await Promise.resolve()
  const handles = pending()
  assert.equal(handles.length, 1, 'a timeout is armed for the create RPC')
  fire(handles[0]!)
  assert.deepEqual(await flow, { kind: 'failed', reason: 'timeout', detail: 'timeout' })
})

test('addProjectFlow: cancelled pick is silent and never calls create', async () => {
  let createCalls = 0
  const result = await addProjectFlow({
    pickDirectory: async () => null,
    createWorkspace: async () => { createCalls += 1 },
    timeoutMs: 1000,
    logger: quietLogger,
  })
  assert.deepEqual(result, { kind: 'cancelled' })
  assert.equal(createCalls, 0)
})

test('addProjectFlow: a picker failure and a reversed create are distinct failures', async () => {
  const rejected = await addProjectFlow({
    pickDirectory: async () => { throw new Error('directory picker unavailable') },
    createWorkspace: async () => undefined,
    timeoutMs: 1000,
    logger: quietLogger,
  })
  assert.equal(rejected.kind, 'failed')
  if (rejected.kind === 'failed') assert.equal(rejected.reason, 'pick')

  const createFailed = await addProjectFlow({
    pickDirectory: async () => '/Users/me/project',
    createWorkspace: async () => { throw new Error('invalid path') },
    timeoutMs: 1000,
    logger: quietLogger,
  })
  assert.equal(createFailed.kind, 'failed')
  if (createFailed.kind === 'failed') assert.equal(createFailed.reason, 'create')
})

test('addProjectFlow: missing verbs are failures, never a silent cancel', async () => {
  const noPicker = await addProjectFlow({ timeoutMs: 1000, logger: quietLogger })
  assert.equal(noPicker.kind, 'failed')
  const noCreate = await addProjectFlow({
    pickDirectory: async () => '/Users/me/project',
    timeoutMs: 1000,
    logger: quietLogger,
  })
  assert.deepEqual(noCreate, { kind: 'unavailable' })
})