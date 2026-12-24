/**
 * 可选 Host 调用的超时保护（AGENTS.md 硬约束 8）。
 *
 * 超时只包住**单个 RPC 本身**，不包住等待用户操作的系统对话框：
 * `pickDirectory` 在原生选择器打开期间可能挂起数分钟直到用户选中/取消，把这段
 * 时间算进预算会把「还在挑目录」误判成「添加失败」，而宿主随后照常完成登记，
 * 界面却停在失败态。
 */

/** 一次受保护调用的结局。 */
export type TimedOutcome<T> =
  | { readonly kind: 'value'; readonly value: T }
  | { readonly kind: 'rejected'; readonly error: unknown }
  | { readonly kind: 'timeout' }

/** 计时器面：默认用全局的 setTimeout/clearTimeout，测试可注入替身。 */
export interface TimerFace {
  setTimeout(callback: () => void, ms: number): number
  clearTimeout(handle: number): void
}

const DEFAULT_TIMER: TimerFace = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms) as unknown as number,
  clearTimeout: (handle) => { globalThis.clearTimeout(handle) },
}

/**
 * 让一次异步调用与超时赛跑，把三种结局收敛成确定形状。
 *
 * 超时后原始 Promise 仍可能 resolve/reject，这里用 `settled` 丢弃迟到结果，
 * 调用方只会看到 `timeout`，不会在用户面前从失败跳回成功。
 * @param run - 发起调用的函数（同步抛错按 rejected 处理）。
 * @param timeoutMs - 预算毫秒数；非正数/非有限数直接按无超时执行。
 * @param timer - 计时器面（测试注入）。
 * @returns 值、拒绝原因或超时三态之一。
 */
export function callWithTimeout<T>(
  run: () => Promise<T> | T,
  timeoutMs: number,
  timer: TimerFace = DEFAULT_TIMER,
): Promise<TimedOutcome<T>> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return Promise.resolve().then(run).then(
      (value): TimedOutcome<T> => ({ kind: 'value', value }),
      (error): TimedOutcome<T> => ({ kind: 'rejected', error }),
    )
  }
  return new Promise<TimedOutcome<T>>((resolve) => {
    let settled = false
    const handle = timer.setTimeout(() => {
      if (settled) return
      settled = true
      resolve({ kind: 'timeout' })
    }, timeoutMs)
    const settle = (outcome: TimedOutcome<T>): void => {
      if (settled) return
      settled = true
      timer.clearTimeout(handle)
      resolve(outcome)
    }
    Promise.resolve()
      .then(run)
      .then(
        (value) => settle({ kind: 'value', value }),
        (error) => settle({ kind: 'rejected', error }),
      )
  })
}
