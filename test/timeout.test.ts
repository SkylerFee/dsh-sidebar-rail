/**
 * `callWithTimeout` 的单测：值/拒绝/超时三态与迟到结果丢弃。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { callWithTimeout } from '../src/client/model/timeout.ts'
import type { TimerFace } from '../src/client/model/timeout.ts'

/** 构造同步可控的计时器替身：捕获回调，测试手动触发。 */
function manualTimer() {
  const timers = new Map<number, () => void>()
  let seq = 0
  const timer: TimerFace = {
    setTimeout(callback) {
      seq += 1
      timers.set(seq, callback)
      return seq
    },
    clearTimeout(handle) {
      timers.delete(handle)
    },
  }
  return { timer, timers, fire(handle: number) {
    const callback = timers.get(handle)
    if (callback !== undefined) {
      timers.delete(handle)
      callback()
    }
  } }
}

test('callWithTimeout: resolves with the returned value and clears its timer', async () => {
  const { timer, timers } = manualTimer()
  const outcome = await callWithTimeout(async () => 42, 1000, timer)
  assert.deepEqual(outcome, { kind: 'value', value: 42 })
  assert.equal(timers.size, 0, 'the timer is cleared when the call settles')
})

test('callWithTimeout: a rejection is reported as rejected with its reason', async () => {
  const { timer, timers } = manualTimer()
  const reason = new Error('nope')
  const outcome = await callWithTimeout(() => Promise.reject(reason), 1000, timer)
  assert.equal(outcome.kind, 'rejected')
  if (outcome.kind === 'rejected') assert.equal(outcome.error, reason)
  assert.equal(timers.size, 0)
})

test('callWithTimeout: a synchronous throw is rejected too, not leaked as a rejection', async () => {
  const { timer } = manualTimer()
  const outcome = await callWithTimeout(() => { throw new Error('sync boom') }, 1000, timer)
  assert.equal(outcome.kind, 'rejected')
})

test('callWithTimeout: an unanswered call times out; late settlement is ignored', async () => {
  const { timer, timers, fire } = manualTimer()
  let resolveLate: ((value: string) => void) | undefined
  const outcomePromise = callWithTimeout(() => new Promise<string>((resolve) => { resolveLate = resolve }), 1000, timer)
  assert.equal(timers.size, 1)
  fire([...timers.keys()][0]!)
  const outcome = await outcomePromise
  assert.deepEqual(outcome, { kind: 'timeout' })
  // 迟到的成功结果不能把结果改写成 value。
  resolveLate?.('/Users/me/project')
  await Promise.resolve()
  assert.deepEqual(await outcomePromise, { kind: 'timeout' })
})

test('callWithTimeout: non-positive or non-finite budgets disable the timer', async () => {
  const { timer, timers } = manualTimer()
  const a = callWithTimeout(async () => 'a', 0, timer)
  const b = callWithTimeout(async () => 'b', Number.NaN, timer)
  assert.equal(timers.size, 0)
  assert.deepEqual(await a, { kind: 'value', value: 'a' })
  assert.deepEqual(await b, { kind: 'value', value: 'b' })
})

test('callWithTimeout: default timer works with the real event loop', async () => {
  const outcome = await callWithTimeout(() => new Promise<string>(() => {}), 5)
  assert.deepEqual(outcome, { kind: 'timeout' })
})