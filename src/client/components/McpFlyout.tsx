/**
 * 「MCP 服务」浮层：列出宿主连接器页里的 MCP 服务器，并允许开关。
 *
 * 数据来自 `useMcpServers`（`connectors/watchServers` 流）；每行一个开关，
 * 开着本地命令（stdio）的服务器在启用前要求一次明确确认——与宿主连接器页
 * 同一安全口径（启用本地命令会以用户权限运行，不经沙箱）。
 */
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { h } from '../jsx.ts'
import type { FlyoutShell } from './flyout-shell.tsx'
import { buildSection } from './flyouts.tsx'
import type { FlyoutCommonProps } from './flyouts.tsx'
import { ActionRow, Empty, Switch } from './primitives.tsx'
import type { McpListState } from '../hooks/use-mcp-servers.ts'
import { groupMcpServers, needsRunConfirmation } from '../model/mcp.ts'
import type { McpServerRow } from '../model/types.ts'

/** 「MCP 服务」浮层的入参。 */
export interface McpFlyoutProps extends FlyoutCommonProps {
  readonly state: McpListState
  /** 切换一台服务器；已处理失败态，不抛。 */
  readonly toggle: (row: McpServerRow, next: boolean) => Promise<void>
  /** 打开宿主的插件页（连接器入口）。 */
  readonly openPanel: () => void
  /** 浮层面板根节点；行跨分区移动后据它恢复开关焦点。 */
  readonly panelRef: { readonly current: HTMLDivElement | null }
  readonly shell: FlyoutShell
}

/**
 * 「MCP 服务」浮层。
 *
 * 三个分区：已启用、未启用、启动失败（失败放最后，不打断正常条目）。
 * 每行带来源标签（官方 / 自定义）。加载中/失败/不可用显示对应空态。
 * @param props - 列表状态、开关回调、共享浮层入参。
 * @returns 浮层元素。
 */
export function McpFlyout(props: McpFlyoutProps): ReactNode {
  const { t, state, shell } = props
  /** 等待确认的 stdio 服务器（null 表示没有）。 */
  const [confirming, setConfirming] = useState<McpServerRow | null>(null)
  const groups = groupMcpServers(state.servers)
  /** 待恢复焦点的开关行 id；行跨分区移动会重建 DOM 节点、焦点会丢。 */
  const restoreId = useRef<string | undefined>(undefined)

  // 布局阶段把焦点还给同一行的新开关：此时 DOM 已更新，早于 blur 派发的宏任务。
  // 只在焦点确实掉到 body 时恢复——行跨分区移动会拆掉原 DOM 节点；若用户
  // 已在提交期间主动把焦点移到别处，就不把焦点拉回来。
  useLayoutEffect(() => {
    const id = restoreId.current
    if (id === undefined) return
    const active = document.activeElement
    if (active !== null && active !== document.body) {
      restoreId.current = undefined
      return
    }
    const btn = props.panelRef.current?.querySelector<HTMLButtonElement>(
      'button[data-dsr-id="' + id + '"]',
    )
    restoreId.current = undefined
    if (btn !== null && btn !== undefined) btn.focus({ preventScroll: true })
  }, [state.servers, props.panelRef])

  /**
   * 处理一行的开关点击：stdio 从关到开先确认，其余直接切换。
   * @param row - 服务器行。
   * @param next - 目标状态。
   */
  const requestToggle = useCallback((row: McpServerRow, next: boolean): void => {
    if (needsRunConfirmation(row, next)) {
      setConfirming(row)
      return
    }
    restoreId.current = row.id
    void props.toggle(row, next)
  }, [props.toggle])

  /**
   * 确认启用本地命令。
   */
  const confirmEnable = useCallback((): void => {
    const row = confirming
    setConfirming(null)
    if (row !== null) {
      restoreId.current = row.id
      void props.toggle(row, true)
    }
  }, [confirming, props.toggle])

  /**
   * 渲染一行的内容：来源标签 + 标题 + 次级文案（失败原因）+ 开关。
   * @param rows - 该分区的行。
   * @returns 行元素数组或空态。
   */
  const body = (rows: readonly McpServerRow[]): ReactNode => {
    if (state.status === 'loading' || state.status === 'idle') return h(Empty, null, t('mcp.loading'))
    if (state.status === 'failed') {
      if (state.failure === 'unavailable') return h(Empty, null, t('mcp.unavailable'))
      if (state.failure === 'timeout') return h(Empty, null, t('mcp.timeout'))
      return h(Empty, null, t('mcp.loadFailed'))
    }
    if (rows.length === 0) return h(Empty, null, t('mcp.empty'))
    return rows.map((row) => {
      const on = row.state !== 'off'
      const meta = row.state === 'failed' && row.error !== ''
        ? t('mcp.failed') + '：' + row.error
        : ''
      return h('div', {
        key: 'mcp-' + row.id,
        className: 'dsr-mcp-row',
        'data-mcp-state': row.state,
        'data-mcp-source': row.official ? 'official' : 'custom',
      },
      h('span', { className: 'dsr-row-main' },
        h('span', { className: 'dsr-mcp-head' },
          h('span', { className: 'dsr-row-title' }, row.name),
          h('span', { className: 'dsr-mcp-source' },
            t(row.official ? 'mcp.sourceOfficial' : 'mcp.sourceCustom'))),
        meta === '' ? null : h('span', { className: 'dsr-row-meta' }, meta)),
      h(Switch, {
        checked: on,
        label: t(on ? 'mcp.disableLabel' : 'mcp.enableLabel', { name: row.name }),
        disabled: state.pendingId !== undefined,
        dataId: row.id,
        onChange: (next: boolean) => { requestToggle(row, next) },
      }))
    })
  }

  const notices: ReactNode = state.toggleFailure === undefined
    ? null
    : h('div', { className: 'dsr-hint', role: 'alert' },
      state.toggleFailure.kind === 'conflict'
        ? t('mcp.conflict')
        : t('mcp.toggleFailed', { message: state.toggleFailure.message }))

  const sections = [
    buildSection(props, 'mcp', 'enabled', t('section.mcpEnabled'), true, body(groups.enabled)),
    buildSection(props, 'mcp', 'disabled', t('section.mcpDisabled'), true, body(groups.disabled)),
    buildSection(props, 'mcp', 'failed', t('section.mcpFailed'), true, body(groups.failed)),
  ]

  const confirmDialog: ReactNode = confirming === null
    ? null
    : h('div', { className: 'dsr-mcp-confirm', role: 'alertdialog', 'aria-label': t('mcp.stdioTitle') },
      h('div', { className: 'dsr-mcp-confirm-title' }, t('mcp.stdioTitle')),
      h('div', { className: 'dsr-mcp-confirm-body' }, t('mcp.stdioBody')),
      h('div', { className: 'dsr-mcp-confirm-actions' },
        h(ActionRow, { onClick: () => { setConfirming(null) } }, t('mcp.stdioCancel')),
        h(ActionRow, { onClick: confirmEnable }, t('mcp.stdioConfirm'))))

  return shell(t('rail.mcp'), [
    ...sections,
    confirmDialog === null ? null : confirmDialog,
    notices === null ? null : notices,
    h(ActionRow, { key: 'mcp-open', onClick: props.openPanel }, t('mcp.openPanel')),
  ], h('div', { className: 'dsr-hint' }, t('mcp.settingsHint')), undefined, undefined, true)
}
