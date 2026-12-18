/**
 * MCP 服务器行的归一化与开关结果的判定。
 *
 * 数据来自宿主 `dsh-client-ui-connectors` 的 `connectors/watchServers` 流，
 * 开关走同一个服务的 `connectors/setServerEnabled(id, enabled, revision)`。
 * 两者都不在宿主公开契约里（UI 插件私有 remote），所以这里对输入一律按 unknown
 * 收窄：形状不对时退化成空/失败，而不是把畸形值画到界面上。
 */
import type { McpServerRow, McpServersSnapshot } from './types.ts'

/** 开关一次的结果：成功、revision 冲突、或其他失败。 */
export type McpToggleOutcome =
  | { readonly kind: 'ok' }
  | { readonly kind: 'conflict' }
  | { readonly kind: 'failed'; readonly message: string }

/**
 * 把 `watchServers` 的一帧归一化。
 *
 * 宿主帧形状：`{ available: true, revision, servers: [{ id, name, state, error?, raw?, inherited }] }`，
 * 或 `{ available: false }`（profile 缺少管理自定义服务器的能力）。
 * 未知/畸形输入一律当作 `available: false`，由 UI 走「不可用」失败态。
 * @param frame - 流里的一帧（unknown 边界）。
 * @returns 归一化后的快照；恒带 `servers` 与 `revision`。
 */
export function normalizeMcpFrame(frame: unknown): McpServersSnapshot {
  const unavailable: McpServersSnapshot = { available: false, revision: '', servers: [] }
  if (frame === null || typeof frame !== 'object') return unavailable
  const record = frame as { available?: unknown; revision?: unknown; servers?: unknown }
  if (record.available !== true) return unavailable
  const revision = typeof record.revision === 'string' ? record.revision : ''
  const list = Array.isArray(record.servers) ? record.servers : []
  const servers: McpServerRow[] = []
  for (const item of list) {
    if (item === null || typeof item !== 'object') continue
    const row = item as { id?: unknown; name?: unknown; state?: unknown; error?: unknown; raw?: unknown; inherited?: unknown }
    const id = typeof row.id === 'string' ? row.id : ''
    if (id === '') continue
    const name = typeof row.name === 'string' && row.name !== '' ? row.name : id
    const state = row.state === 'failed' ? 'failed' : row.state === 'off' ? 'off' : 'on'
    const error = state === 'failed' && typeof row.error === 'string' ? row.error : ''
    // 宿主 raw.transport 是这台服务器怎么跑：stdio 是本机命令，其余是远程端点。
    // 冒烟探针核实过当前 5 台：github=streamable-http，其余 4 台=stdio。
    const rawTransport = row.raw !== null && typeof row.raw === 'object'
      ? (row.raw as { transport?: unknown }).transport
      : undefined
    const transport = typeof rawTransport === 'string' ? rawTransport : ''
    // 宿主 `inherited`：不是 profile 补丁插入的行（来自 bundle 等其他组合层）即官方。
    const official = row.inherited === true
    servers.push({ id, name, state, error, transport, official })
  }
  return { available: true, revision, servers }
}

/** 分好组的 MCP 服务器行；三个键恒存在，空分区仍要渲染标题与空态。 */
export interface McpServerGroups {
  /** 已启用（`on`）。 */
  readonly enabled: readonly McpServerRow[]
  /** 已停用（`off`）。 */
  readonly disabled: readonly McpServerRow[]
  /** 启用但启动失败（`failed`）——保留在「已启用」侧的失败可见性。 */
  readonly failed: readonly McpServerRow[]
}

/**
 * 按状态把 MCP 服务器行拆成三个分区。
 *
 * `failed` 单独成组而不是混进 `on`：宿主把它与「已启用」分开呈现，因为用户看到的
 * 是「我已经开了，但它没起来」。
 * @param rows - `normalizeMcpFrame` 的服务行。
 * @returns 三个分组，各自保持宿主顺序。
 */
export function groupMcpServers(rows: readonly McpServerRow[]): McpServerGroups {
  const enabled: McpServerRow[] = []
  const disabled: McpServerRow[] = []
  const failed: McpServerRow[] = []
  for (const row of rows) {
    if (row.state === 'on') enabled.push(row)
    else if (row.state === 'off') disabled.push(row)
    else if (row.state === 'failed') failed.push(row)
  }
  return { enabled, disabled, failed }
}

/**
 * 把一个服务器从 `off` 切到 `on` 是否需要先做运行确认。
 *
 * 宿主自己的连接器页对 `stdio` 服务器开闸前会弹出风险确认：启用本地命令意味着
 * DSH 将以用户本机权限直接运行该命令、不经沙箱。插件照做——只有 `off → on`
 * 且 transport 是 `stdio` 时才要求确认；关掉与远程端点（http）不要求。
 * @param row - 要切换的服务器行。
 * @param next - 目标状态（true = 启用）。
 * @returns 需要确认时为 true。
 */
export function needsRunConfirmation(row: McpServerRow, next: boolean): boolean {
  return next && row.state === 'off' && row.transport === 'stdio'
}

/**
 * 判定一次 `setServerEnabled` 的结果。
 *
 * 0.3 的 Remote 客户端不抛异常，而是 resolve 一个 `RemoteResult` 帧：
 * `{ ok: true, value }` 或 `{ ok: false, error: { code, message?, details? } }`。
 * `connectors/conflict` 是 revision 过期（列表在别处变过），单独归类让 UI 能
 * 提示「列表已更新，请重试」；其余失败给出可读消息。
 * @param answer - `setServerEnabled` resolve 出的值（unknown 边界）。
 * @returns 三种结局之一。
 */
export function mcpToggleOutcome(answer: unknown): McpToggleOutcome {
  if (answer !== null && typeof answer === 'object') {
    const result = answer as { ok?: unknown; error?: unknown }
    if (result.ok === true) return { kind: 'ok' }
    if (result.ok === false) {
      const error = result.error !== null && typeof result.error === 'object'
        ? result.error as { code?: unknown; message?: unknown }
        : undefined
      const code = typeof error?.code === 'string' ? error.code : ''
      if (code === 'connectors/conflict') return { kind: 'conflict' }
      const message = typeof error?.message === 'string' && error.message !== ''
        ? error.message
        : code !== '' ? code : 'MCP server switch was refused'
      return { kind: 'failed', message }
    }
  }
  // 没有帧就 resolve 了：把未知当成失败，不假装成功。
  return { kind: 'failed', message: 'MCP server switch returned no result' }
}
