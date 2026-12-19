/**
 * 懒加载远程列表：一次浮层打开只请求一次，切走后旧答案落地不算数。
 *
 * 两条规则都是踩过的坑（0.2.x 的「浮层永远加载中」）：
 *   - effect 只依赖 `open`。把阶段写进依赖会让「刚设成 loading」立刻再次触发
 *     effect，而 React 的清理随即把 `live` 置 false 并清掉计时器——于是
 *     Promise 结果永远被丢掉。
 *   - 加载器经 ref 读取：注入 props 每次渲染都是新对象，把函数身份放进依赖
 *     会在每次渲染重跑同一个 effect，重新引入上面的缺陷。
 */
import { useEffect, useRef, useState } from 'react'
import { REMOTE_TIMEOUT_MS } from '../model/constants.ts'
import { remoteOutcome } from '../model/remote.ts'

/** 列表的阶段：未开始、加载中、就绪、失败。 */
export type ListPhase = 'idle' | 'loading' | 'ready' | 'failed'

/** 一个远程列表的状态；只有 `ready` 携带行。 */
export interface ListState<Row> {
  readonly phase: ListPhase
  readonly rows: readonly Row[]
}

/** 未开始时的状态常量，避免每次渲染都造新对象。 */
export const IDLE_LIST: { readonly phase: 'idle'; readonly rows: readonly never[] } = {
  phase: 'idle',
  rows: [],
}

/** `useFlyoutList` 的入参。 */
export interface FlyoutListOptions<Row> {
  /** 当前打开的浮层 id；null 表示没有打开。 */
  readonly open: string | null
  /**
   * 哪个浮层打开时加载这份列表。
   *
   * 可以是单个浮层 id，也可以是一组——任务列表就是一组：任务浮层要它来画分区，
   * 工作区浮层要它来给会话行标定时任务时钟（spec-0.5.1 §5）。两处共用同一份
   * 状态，因此只加载一次。
   */
  readonly when: string | readonly string[]
  /** 远程调用；服务缺席时 resolve null（于是归为 unavailable→failed）。 */
  readonly load: () => Promise<unknown>
  /** 就绪行的归一化函数。 */
  readonly normalize: (rows: readonly unknown[]) => readonly Row[]
  /** 日志标签，指出是哪一份列表。 */
  readonly label: string
  /**
   * 可选的变更订阅：在列表所属浮层打开期间调用，收到信号后重读。
   *
   * 用于定时任务目录（宿主 `schedule/changed`）：任务投递落库会让目标会话的
   * 有效更新时间前进，重读后排序才能「每次触发后」自动更新，而不用重开浮层。
   * 不传或订阅失败时行为与之前一致（仅打开时读一次）。
   */
  readonly watch?: ((listener: () => void) => () => void) | undefined
}

/**
 * 按浮层打开事件加载一份远程列表。
 *
 * 结局只有四种：未开始、加载中、就绪、失败。可选服务缺席（`unavailable`）
 * 归为失败而不是空列表——那是可以让人采取行动的失败（AGENTS.md 硬约束 8）。
 * @param options - 浮层 id、加载器、归一化函数与日志标签。
 * @returns 当前列表状态。
 */
export function useFlyoutList<Row>(options: FlyoutListOptions<Row>): ListState<Row> {
  const { open, load, normalize, label, watch } = options
  // 数组 join 成稳定字符串：它进 effect 依赖，引用不稳会每次渲染重跑。
  const when = Array.isArray(options.when) ? options.when.join(',') : options.when
  const whenKey = String(when)
  /** 当前打开的浮层是否属于这份列表的主人。 */
  const active = open !== null && whenKey.split(',').includes(open)
  const [state, setState] = useState<ListState<Row>>(IDLE_LIST)
  /** 加载器经 ref 读取，避免函数身份进入 effect 依赖。 */
  const loader = useRef(load)
  loader.current = load
  const normalizer = useRef(normalize)
  normalizer.current = normalize
  const started = useRef(false)
  /** 打开期间收到的变更通知次数；变化即重读，同时保留已就绪的行避免闪烁。 */
  const [revision, setRevision] = useState(0)
  /** 重读失败只丢刷新，不把已经显示过的就绪行打成失败态。 */
  const keepReady = (fallback: ListState<Row>): ((current: ListState<Row>) => ListState<Row>) => (current) =>
    current.phase === 'ready' ? current : fallback

  // 数据在浮层打开期间发生变化时（宿主 schedule/changed），收到信号后重读。
  // watch 经 ref 读取：注入面对象可能每次渲染都是新引用，直接进依赖会反复订阅。
  const watchRef = useRef(watch)
  watchRef.current = watch
  useEffect(() => {
    if (!active) return undefined
    const subscribe = watchRef.current
    if (typeof subscribe !== 'function') return undefined
    let dispose: (() => void) | undefined
    try {
      dispose = subscribe(() => setRevision((value) => value + 1))
    } catch {
      dispose = undefined
    }
    return () => {
      try {
        dispose?.()
      } catch {
        // 取消订阅失败不能影响卸载。
      }
    }
  }, [active])

  useEffect(() => {
    // 关闭的浮层忘掉自己的尝试，于是重开会重试一次挂起的调用。
    if (!active) {
      started.current = false
      return undefined
    }
    if (started.current) return undefined
    started.current = true
    let live = true
    // 首次读显示加载态；变更通知触发的重读保留已就绪的行（相位与内容都不动），
    // 避免排序与定时任务时钟因为一次后台刷新闪回旧状态。
    setState((current) => current.phase === 'ready' ? current : { phase: 'loading', rows: [] })
    // AGENTS.md 硬约束 8：可选 Host 调用绝不能把界面留在永久加载态。
    const timer = window.setTimeout(() => {
      if (live) setState(keepReady({ phase: 'failed', rows: [] }))
    }, REMOTE_TIMEOUT_MS)
    Promise.resolve()
      .then(() => loader.current())
      .then((answer) => {
        if (!live) return
        const outcome = remoteOutcome(answer)
        if (outcome.kind !== 'ready') {
          // 'unavailable' 表示可选远程缺席——那是人可行动的失败，绝不是空列表。
          setState(keepReady({ phase: 'failed', rows: [] }))
          return
        }
        const rows = normalizer.current(Array.isArray(outcome.value) ? outcome.value : [])
        if (rows.length !== (Array.isArray(outcome.value) ? outcome.value.length : 0)) {
          // CODING_STANDARDS §6：归一化会丢掉宿主发来的行（不认识的任务状态、
          // 未安装的 bundle），静默丢弃在「我的插件怎么不见了」时无从解释。
          const received = Array.isArray(outcome.value) ? outcome.value.length : 0
          console.info('[dsh-sidebar-rail] %s: kept %d of %d rows', label, rows.length, received)
        }
        setState({ phase: 'ready', rows })
      })
      .catch(() => {
        if (live) setState(keepReady({ phase: 'failed', rows: [] }))
      })
      .finally(() => {
        window.clearTimeout(timer)
      })
    // 清理在浮层切走时运行。`live` 挡住旧答案落地；`started` 必须在这里
    // 一起复位——它是「本轮已经发过请求」的标记，而这一轮的请求已经作废。
    //
    // 不复位的后果是一个永久加载态：列表同时挂在两个浮层上（任务的
    // `when: ['tasks', 'workspace']`）时，在取数完成前从工作区切到任务，
    // 清理会置 live=false 并清掉超时，而新 effect 因 `active && started` 提前
    // 返回——旧答案落不了地、新请求不发起、连 5 秒超时也消失了。
    return () => {
      live = false
      window.clearTimeout(timer)
      started.current = false
    }
  }, [open, active, whenKey, label, revision])

  return state
}