/**
 * 「添加项目」流程的纯编排：选目录 → 三态归一化 → 登记 → 在新项目里打开新会话。
 *
 * 超时只包住登记 RPC（`workspaces.create`），**不包住用户操作**：原生目录选择器
 * 会一直等到用户选中或取消，耗时由人决定。旧实现把整条序列放进同一份
 * `REMOTE_TIMEOUT_MS` 预算里，用户在选择器里多停几秒就会先看到「添加项目失败」，
 * 宿主随后却登记成功（2026-12-24 修复）。
 *
 * 登记成功时把 `workspaceId` 交给调用方：组件据此收起浮层并调用宿主
 * `uiWorkspace.startSession(workspaceId)` 进入该项目的空白新会话界面——与宿主
 * 自己添加工作区后的行为一致（`WorkspacePicker` 在 `createWorkspace` 成功后
 * 调用 `onPick` → `startSession(workspaceId, { clearPreviousDraft: false })`）。
 */
import { pickedDirectory } from './remote.ts'
import { callWithTimeout } from './timeout.ts'
import type { TimerFace } from './timeout.ts'

/** 添加项目流程的结局。 */
export type AddProjectResult =
  /** 登记成功；`workspaceId` 为 null 表示宿主返回里没有可识别的 id（无法跳转，但不影响登记）。 */
  | { readonly kind: 'added'; readonly workspaceId: string | null }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'failed'; readonly reason: 'pick' | 'create' | 'timeout'; readonly detail: unknown }
  | { readonly kind: 'unavailable' }

/** 添加项目流程的入参。 */
export interface AddProjectDeps {
  /** 目录选择函数；缺失时按失败处理（不能读成用户取消）。 */
  readonly pickDirectory?: (() => Promise<unknown> | unknown) | undefined
  /** 登记函数；缺失时给出专门的「能力不可用」结局。 */
  readonly createWorkspace?: ((path: string) => unknown) | undefined
  /** 只作用于登记 RPC 的超时预算。 */
  readonly timeoutMs: number
  /** 计时器面（测试注入）。 */
  readonly timer?: TimerFace | undefined
  /** 告警输出，默认 console。 */
  readonly logger?: { warn(...args: unknown[]): void } | undefined
}

/**
 * 从 `workspaces.create` 的返回值里取出新工作区的 id。
 *
 * 宿主当前返回 `WorkspaceView`（顶层 `workspaceId`）；这里也认旧/替身形状的
 * 嵌套 `workspace.workspaceId`。取不到 id 不算失败——登记本身已经成功，只是
 * 不能跳转，调用方留在浮层里即可。
 * @param value - `createWorkspace` resolve 出的值。
 * @returns 非空的工作区 id；形状不符时返回 null。
 */
export function addedWorkspaceId(value: unknown): string | null {
  if (value === null || typeof value !== 'object') return null
  const record = value as { readonly workspaceId?: unknown; readonly workspace?: unknown }
  if (typeof record.workspaceId === 'string' && record.workspaceId !== '') return record.workspaceId
  const nested = record.workspace
  if (nested !== null && typeof nested === 'object') {
    const id = (nested as { readonly workspaceId?: unknown }).workspaceId
    if (typeof id === 'string' && id !== '') return id
  }
  return null
}

/**
 * 执行一次「添加项目」。
 *
 * 取消是静默结局、选择失败、登记失败与超时分别有确定结局；登记成功时带回
 * `workspaceId`（取不到 id 时为 null，登记本身仍算成功），导航由调用方执行。
 * 本函数不抛错。
 * @param deps - 选择/登记/跳转函数、预算与计时器。
 * @returns 添加项目的结局。
 */
export async function addProjectFlow(deps: AddProjectDeps): Promise<AddProjectResult> {
  const logger = deps.logger ?? console
  let picked: unknown
  try {
    if (typeof deps.pickDirectory !== 'function') {
      logger.warn('[dsh-sidebar-rail] add project pick failed', new Error('directory picker unavailable'))
      return { kind: 'failed', reason: 'pick', detail: 'directory picker unavailable' }
    }
    picked = await deps.pickDirectory()
  } catch (error) {
    logger.warn('[dsh-sidebar-rail] add project pick failed', error)
    return { kind: 'failed', reason: 'pick', detail: error }
  }
  const outcome = pickedDirectory(picked)
  if (outcome.kind === 'cancelled') return { kind: 'cancelled' }
  if (outcome.kind === 'failed') {
    logger.warn('[dsh-sidebar-rail] directory pick failed:', outcome.message)
    return { kind: 'failed', reason: 'pick', detail: outcome.message }
  }
  if (typeof deps.createWorkspace !== 'function') return { kind: 'unavailable' }
  const created = await callWithTimeout(() => deps.createWorkspace!(outcome.path), deps.timeoutMs, deps.timer)
  if (created.kind === 'value') {
    const workspaceId = addedWorkspaceId(created.value)
    if (workspaceId === null) {
      logger.warn('[dsh-sidebar-rail] add project created a workspace without a usable id; skipping navigation')
    }
    return { kind: 'added', workspaceId }
  }
  if (created.kind === 'timeout') {
    logger.warn('[dsh-sidebar-rail] add project create failed', new Error(`workspace create timed out after ${deps.timeoutMs}ms`))
    return { kind: 'failed', reason: 'timeout', detail: 'timeout' }
  }
  logger.warn('[dsh-sidebar-rail] add project create failed', created.error)
  return { kind: 'failed', reason: 'create', detail: created.error }
}
