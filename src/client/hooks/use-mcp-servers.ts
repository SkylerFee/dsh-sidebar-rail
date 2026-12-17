/**
 * MCP 服务器列表的订阅与开关操作。
 *
 * 宿主 `dsh-client-ui-connectors` 的 `connectors/watchServers` 是一条推送流：
 * 每次列表或状态变化都推来完整的新列表 + 新 revision。因此这里只需在第一次打开
 * 浮层时建立订阅，之后按帧更新状态；开关带着最近一帧的 revision 调用
 * `connectors/setServerEnabled(id, enabled, revision)`。
 *
 * 边界：`connectors` 不在宿主公开契约里（UI 插件私有 remote），所以整条链按
 * 可选能力处理——缺席/超时/失败都落到可见的失败态，不隐瞒也不崩。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { normalizeMcpFrame, mcpToggleOutcome } from '../model/mcp.ts'
import type { McpServerRow } from '../model/types.ts'
import { REMOTE_TIMEOUT_MS } from '../model/constants.ts'

/** 列表层的失败原因（渲染层映射到字典键）。 */
export type McpLoadFailure = 'unavailable' | 'timeout' | 'error'

/** 开关一次失败了：revision 冲突，或宿主拒绝/出错。 */
export type McpToggleFailure =
  | { readonly kind: 'conflict' }
  | { readonly kind: 'message'; readonly message: string }

/** MCP 列表的状态：未开始、加载中、就绪、失败。 */
export interface McpListState {
  readonly status: 'idle' | 'loading' | 'ready' | 'failed'
  readonly servers: readonly McpServerRow[]
  readonly revision: string
  /** 列表层的失败原因；成功加载后清空。 */
  readonly failure: McpLoadFailure | undefined
  /** 最近一次开关失败；成功或重新加载后清空。 */
  readonly toggleFailure: McpToggleFailure | undefined
  /** 正在提交开关的行 id（同一时刻只允许一个在途开关）。 */
  readonly pendingId: string | undefined
}

/** 注入面上 MCP 相关的动作。 */
export interface McpActions {
  /** 订阅服务器列表；返回清理函数。 */
  mcpWatch(onFrame: (frame: unknown) => void): () => void
  /** 开关一台服务器；resolve 出 RemoteResult 帧。 */
  mcpSetEnabled(id: string, enabled: boolean, revision: string): Promise<unknown>
}

const INITIAL: McpListState = {
  status: 'idle',
  servers: [],
  revision: '',
  failure: undefined,
  toggleFailure: undefined,
  pendingId: undefined,
}

/**
 * 订阅 MCP 服务器列表并暴露开关动作。
 *
 * @param open - 当前打开的浮层 id；等于 `when` 时才建立订阅。
 * @param when - 哪个浮层打开时订阅。
 * @param actions - 注入面的订阅与开关动作。
 * @returns 当前列表状态与切换函数。
 */
export function useMcpServers(open: string | null, when: string, actions: McpActions): McpListState & {
  readonly toggle: (row: McpServerRow, next: boolean) => Promise<void>
} {
  const active = open === when
  const [state, setState] = useState<McpListState>(INITIAL)
  /** 订阅与动作走 ref，避免它们的身份进入 effect 依赖。 */
  const latestActions = useRef(actions)
  latestActions.current = actions
  const started = useRef(false)
  /** 每条订阅的代号；旧订阅的回调或失败不能落到新状态上。 */
  const generation = useRef(0)
  /** 读最新 revision（开关时用）。 */
  const revisionRef = useRef('')
  revisionRef.current = state.revision
  /** 在途开关的代号，防止过期结果覆盖新状态。 */
  const toggleGen = useRef(0)

  useEffect(() => {
    if (!active) {
      started.current = false
      return undefined
    }
    if (started.current) return undefined
    started.current = true
    const gen = ++generation.current
    let live = true
    // 重开浮层时状态从头来：上一轮的在途开关（代号已过期）不能把新列表的开关一直禁用。
    setState((prev) => ({ ...prev, status: 'loading', failure: undefined, toggleFailure: undefined, pendingId: undefined }))
    // 硬约束 8：可选 Host 调用不能把界面留在永久加载态。
    const timer = window.setTimeout(() => {
      if (live && gen === generation.current) {
        setState((prev) => ({ ...prev, status: 'failed', failure: 'timeout' }))
      }
    }, REMOTE_TIMEOUT_MS)
    let unsubscribe: (() => void) | undefined
    try {
      unsubscribe = latestActions.current.mcpWatch((frame) => {
        if (!live || gen !== generation.current) return
        window.clearTimeout(timer)
        const next = normalizeMcpFrame(frame)
        if (!next.available) {
          setState((prev) => ({ ...prev, status: 'failed', servers: [], revision: '', failure: 'unavailable' }))
          return
        }
        setState((prev) => ({
          ...prev,
          status: 'ready',
          servers: next.servers,
          revision: next.revision,
          failure: undefined,
        }))
      })
    } catch (error) {
      console.warn('[dsh-sidebar-rail] mcp subscribe failed', error)
      if (live && gen === generation.current) {
        window.clearTimeout(timer)
        setState((prev) => ({ ...prev, status: 'failed', servers: [], revision: '', failure: 'unavailable' }))
      }
    }
    return () => {
      live = false
      window.clearTimeout(timer)
      try { unsubscribe?.() } catch { /* 清理失败不影响卸载 */ }
    }
  }, [open, active, when])

  const toggle = useCallback(async (row: McpServerRow, next: boolean): Promise<void> => {
    const gen = generation.current
    const myToggle = ++toggleGen.current
    setState((prev) => ({ ...prev, pendingId: row.id, toggleFailure: undefined }))
    const settle = (update: (prev: McpListState) => McpListState): void => {
      if (gen !== generation.current || myToggle !== toggleGen.current) return
      setState((prev) => ({ ...update(prev), pendingId: undefined }))
    }
    try {
      const answer = await latestActions.current.mcpSetEnabled(row.id, next, revisionRef.current)
      const outcome = mcpToggleOutcome(answer)
      if (outcome.kind === 'ok') {
        settle((prev) => ({ ...prev, toggleFailure: undefined }))
        return
      }
      if (outcome.kind === 'conflict') {
        settle((prev) => ({ ...prev, toggleFailure: { kind: 'conflict' } }))
        return
      }
      settle((prev) => ({ ...prev, toggleFailure: { kind: 'message', message: outcome.message } }))
    } catch (error) {
      settle((prev) => ({
        ...prev,
        toggleFailure: {
          kind: 'message',
          message: error instanceof Error && error.message !== '' ? error.message : 'MCP server switch failed',
        },
      }))
    }
  }, [])

  return { ...state, toggle }
}
