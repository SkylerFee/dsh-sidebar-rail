/**
 * Client 半边入口：导出 `inject` 与 `apply`，组织槽注册、locale 与样式生命周期。
 *
 * 槽注册只使用宿主公开面：`shell.overlay` 增量注册（从不替换 sidebar 单槽）。
 * 所有注册都经 `ctx.effect` 持有清理句柄，卸载顺序是「先停消费者，再释放依赖」。
 */
import type { ReactNode } from 'react'
import { h } from './jsx.ts'
import { Boundary } from './components/primitives.tsx'
import { RailOverlay } from './components/RailOverlay.tsx'
import { SettingsRail } from './components/SettingsRail.tsx'
import {
  localeSource,
  panelEntriesSource,
  setHostTheme,
  themeSource,
} from './host-adapter.ts'
import type {
  LocaleFace,
  SlotsFace,
} from './host-adapter.ts'
import { NS } from './model/constants.ts'
import { accountClientMetadata, clientBuildVersion, withAccountExtras, accountSeatState } from './model/account.ts'
import { resolveLocaleId } from './model/formatting.ts'
import { REMOTE_TIMEOUT_MS } from './model/constants.ts'
import { pickDirectoryWithDesktopFallback } from './model/directory-picker.ts'
import { listPluginBundles, subscribeScheduleChanged } from './model/remote.ts'
import { en, zh } from './locales.ts'
import styles from './styles.css'
import type { AccountSeatWithExtras, ThemePreference } from './model/types.ts'

/** 宿主客户端 Context 的最小面：只声明本插件实际使用的服务。 */
interface ClientContext {
  /** 生命周期注册（返回清理句柄）。 */
  effect(run: () => (() => void) | void, label?: string): () => void
  /** 槽注册表。 */
  slots: SlotsFace & {
    /** 注册一个槽入口，返回注册句柄。 */
    register(definition: Record<string, unknown>, component: (props: never) => ReactNode): () => void
    /** 在某个槽上做一次声明式注入。 */
    inject(name: string, run: () => unknown): unknown
  }
  /** locale 服务。 */
  locale: LocaleFace & {
    /** 注册一个命名空间的字典，返回清理句柄。 */
    register(namespace: string, dictionaries: Record<string, Record<string, string>>): () => void
    /** 绑定命名空间的翻译函数；旧宿主若没有该方法需要兜底。 */
    bind?: (namespace: string) => (key: string) => string
  }
  /** 布局服务：面板选择与侧栏折叠。 */
  layout: {
    toggleSidebar(): void
    selectPanel(id: string): void
  }
  /** 工作区/会话导航服务。 */
  uiWorkspace: {
    openWorkspace(workspaceId: string): unknown
    openSession(target: string): void
    startSession(workspaceId: string): void
    pickDirectory(): Promise<unknown>
  }
  /** 可选的远程服务读取入口。 */
  get(name: string): unknown
  /** 事件总线订阅（cordis `ctx.on`）；旧宿主替身可能缺少。 */
  on?(name: string, listener: (snapshot: unknown) => void): (() => void) | undefined
}

/**
 * 从 `ctx.slots` / `ctx.locale` 构造图标轨的注入面。
 *
 * 导航动作是宿主公开动词的薄包装；可选服务经 `ctx.get` 读取，
 * 于是宿主缺少其中一个也不会在注册期抛错。目录选择是唯一的例外：它经
 * `pickDirectoryWithDesktopFallback` 优先走 Desktop preload 桥（私有面，见 ADR-0005），
 * 只为让系统选择器跟随系统语言，桥缺席或失败时仍回到公开的 `pickDirectory()`。
 * @param ctx - 客户端根 Context 的最小面。
 * @returns 图标轨的注入面。
 */
function buildInjectFace(ctx: ClientContext): Record<string, unknown> {
  return {
    toggleSidebar: () => {
      ctx.layout.toggleSidebar()
    },
    selectPanel: (id: string) => {
      ctx.layout.selectPanel(id)
    },
    openWorkspace: (workspaceId: string) => ctx.uiWorkspace.openWorkspace(workspaceId),
    openSession: (target: string) => {
      ctx.uiWorkspace.openSession(target)
    },
    // 在一个项目里新建会话（ticket #3）。宿主自己的动词返回 void：
    // 它自己切换主视图，因此没有 id 要传递。
    startSession: (workspaceId: string) => {
      ctx.uiWorkspace.startSession(workspaceId)
    },
    // 目录选择与项目登记（ticket #4）。刻意是两个不同的服务：`pickDirectory`
    // 在 `uiWorkspace` 上，而 `create` 是独立 `workspaces` 服务上的命令。
    // 这里用 `ctx.get` 而不是解构，避免宿主缺少其中一个时在注册期抛错。
    //
    // Desktop 下优先 preload 桥（ADR-0005）：公开 `pickDirectory()` 在 macOS 是
    // osascript 的 NSOpenPanel，整窗英文；preload 桥走 Electron 的
    // `dialog.showOpenDialog`，跟随系统语言。桥是私有面，因此探测与失败回退
    // 收敛在 model 的纯函数里，公开 API 永远是兜底，功能不依赖桥的存在。
    // 全局面只声明桥本身（可选字段与 typeof globalThis 没有公共属性，
    // 直接传会被 TS2559 拦下）；其余全局键不在此结构里出现，也不该被读到。
    pickDirectory: () => pickDirectoryWithDesktopFallback(
      globalThis as { __DSH_DIRECTORY_PICKER__?: unknown },
      () => ctx.uiWorkspace.pickDirectory(),
    ),
    createWorkspace: (path: string) => {
      const workspaces = ctx.get('workspaces')
      if (workspaces === null || typeof workspaces !== 'object' || typeof (workspaces as { create?: unknown }).create !== 'function') {
        throw new Error('workspace service unavailable')
      }
      return (workspaces as { create(input: { path: string }): unknown }).create({ path })
    },
    panels: panelEntriesSource(ctx.slots),
    locale: localeSource(ctx.locale),
    // 宿主主题服务（ui-theme）：只镜像读取偏好与转发写入，不把主题写进本插件存储。
    // 服务可能晚于本插件加载，因此传入读取函数而不是当前值。
    theme: themeSource(() => ctx.get('theme'), ctx),
    setTheme: (preference: ThemePreference) => {
      setHostTheme(() => ctx.get('theme'), preference)
    },
    scheduleCatalog: async (): Promise<unknown> => {
      const remote = ctx.get('remote.schedule')
      if (remote === null || typeof remote !== 'object') return null
      const catalog = (remote as { catalog?: unknown }).catalog
      return typeof catalog === 'function' ? (catalog as () => Promise<unknown>).call(remote) : null
    },
    // 定时任务变更：宿主 `schedule/changed` 事件在投递落库、编辑与删除后发出，
    // 订阅后重读目录。`remote.$on` 需要可交互连接；没有就退化为不订阅，
    // 列表仍按原路径在浮层打开时读取一次。
    scheduleWatch: (listener: () => void): (() => void) => {
      const remote = ctx.get('remote')
      return subscribeScheduleChanged(remote, listener)
    },
    // 图标轨列出人安装并启用的东西，因此读 bundle 列表而不是 Loader inventory：
    // 只有 bundle 带 `official`，那正是分开宿主自带插件与用户插件的字段
    // （inventory 只暴露 moduleName/enabled）。
    // 必须显式传 1 个参数：DSH 0.3 起的 Remote 客户端对可选参数同样按参数个数
    // 校验，listBundles() 零参会抛 expected 1 argument(s), got 0（见 model 的
    // listPluginBundles）。
    pluginInventory: async (): Promise<unknown> => listPluginBundles(ctx.get('remote.pluginManager')),
    // 账号座位显示宿主自己的头像，因此读宿主侧栏读的那份资料。失败退化成中性兜底字符。
    // 两次调用，因为它们的失败方式不同：`getState` 不接受身份、只回答登录问题，
    // 于是缺失的构建版本绝不会让我们失去「未登录」渲染。只有已登录账号才会走到
    // `getProfile`，那确实需要身份。
    //
    // 每条路径都经 `withAccountExtras` 返回：`getState` 对未登录账号也携带
    // `links`，在那里丢掉它们会让未登录的人看不到用量/充值入口。整次读取还与
    // `REMOTE_TIMEOUT_MS` 赛跑（AGENTS.md 硬约束 8）：挂起的 Host 调用必须以
    // 可见失败态收场，绝不能停在永远的「余额不可用」座位。
    accountSeat: async (): Promise<AccountSeatWithExtras> => {
      const account = ctx.get('remote.account')
      if (account === null || typeof account !== 'object'
        || typeof (account as { getState?: unknown }).getState !== 'function') {
        return withAccountExtras({ kind: 'unknown', avatarUrl: undefined }, null, null)
      }
      const face = account as {
        getState(): Promise<unknown>
        getProfile?(metadata: unknown): Promise<unknown>
        getBalance?(metadata: unknown): Promise<unknown>
      }
      let timedOut = false
      /** 计时器句柄；每条出口都清掉，于是结束的读取不泄漏任何东西。 */
      let timerId: number | undefined
      const timer = new Promise<null>((resolve) => {
        timerId = window.setTimeout(() => {
          timedOut = true
          console.warn('[dsh-sidebar-rail] account read timed out')
          resolve(null)
        }, REMOTE_TIMEOUT_MS)
      })
      const read = (async (): Promise<AccountSeatWithExtras> => {
        let view: unknown
        try {
          view = await face.getState()
        } catch (error) {
          console.warn('[dsh-sidebar-rail] account state unavailable', error)
          return withAccountExtras({ kind: 'unknown', avatarUrl: undefined }, null, null)
        }
        // `view` 已在手上：即使后续读取提前结束，也带着它的 `links`。
        const viewValue = unwrapValue(view)
        const signedIn = viewValue !== null && typeof viewValue === 'object'
          && (viewValue as { status?: unknown }).status === 'credential-stored'
        if (!signedIn) return withAccountExtras(accountSeatState(view, null), view, null)
        const metadata = accountClientMetadata(
          resolveLocaleId(ctx.locale.getSnapshot?.() ?? null),
          clientBuildVersion(),
          new Date().getTimezoneOffset(),
        )
        if (metadata === null) {
          console.warn('[dsh-sidebar-rail] account calls skipped: no client build version')
          return withAccountExtras({ kind: 'signed-in', avatarUrl: undefined }, view, null)
        }
        if (typeof face.getProfile !== 'function') {
          return withAccountExtras({ kind: 'signed-in', avatarUrl: undefined }, view, null)
        }
        // 资料与余额在宿主侧是两条独立查询，一个失败不能让另一个变空白：
        // 各自保留自己的兜底。
        const [profile, balance] = await Promise.all([
          face.getProfile(metadata).catch((error: unknown) => {
            console.warn('[dsh-sidebar-rail] account profile unavailable', error)
            return null
          }),
          typeof face.getBalance === 'function'
            ? face.getBalance(metadata).catch((error: unknown) => {
              console.warn('[dsh-sidebar-rail] account balance unavailable', error)
              return null
            })
            : Promise.resolve(null),
        ])
        return withAccountExtras(accountSeatState(view, profile), view, balance)
      })()
      try {
        // 竞速的输方自行结束；`read` 已经吞掉自己的失败，迟到的答案也不许写状态
        // （调用方的 `live` 标志覆盖这一点）。
        const result = await Promise.race([read, timer])
        if (timedOut || result === null) {
          return withAccountExtras({ kind: 'unknown', avatarUrl: undefined }, null, null)
        }
        return result
      } finally {
        if (timerId !== undefined) window.clearTimeout(timerId)
      }
    },
    // MCP 服务器（连接器页的自定义 MCP 服务器）：宿主 dsh-client-ui-connectors 的私有
    // remote `remote.connectors`。它不是公开契约（owner-only，UI 插件自己 $mount），
    // 所以按可选能力处理：缺席或形状不符时 mcpWatch / mcpSetEnabled 返回可判定的失败，
    // 由 UI 落到失败态，而不是让插件加载失败。
    mcpWatch: (onFrame: (frame: unknown) => void): (() => void) => {
      // 服务缺席或形状不符（旧宿主没有 connectors bundle）：立即报一帧 `available:false`，
      // 让界面马上显示「当前宿主不提供 MCP 服务管理」，而不是空等 REMOTE_TIMEOUT_MS 超时。
      const unavailable = (): (() => void) => {
        onFrame({ available: false })
        return () => {}
      }
      const connectors = ctx.get('remote.connectors')
      if (connectors === null || typeof connectors !== 'object') return unavailable()
      const watch = (connectors as { watchServers?: unknown }).watchServers
      if (typeof watch !== 'function') return unavailable()
      const controller = new AbortController()
      let live = true
      let iterator: AsyncIterator<unknown> | undefined
      try {
        iterator = (watch as (signal: AbortSignal) => AsyncIterable<unknown>).call(connectors, controller.signal)[Symbol.asyncIterator]()
      } catch (error) {
        console.warn('[dsh-sidebar-rail] mcp watch failed to open', error)
        return unavailable()
      }
      void (async () => {
        try {
          while (live) {
            const next = await iterator.next()
            if (!live || next.done === true) break
            onFrame(next.value)
          }
        } catch (error) {
          if (live) console.warn('[dsh-sidebar-rail] mcp watch stream failed', error)
        }
      })()
      return () => {
        live = false
        controller.abort()
        void iterator.return?.().catch(() => undefined)
      }
    },
    mcpSetEnabled: (id: string, enabled: boolean, revision: string): Promise<unknown> => {
      const connectors = ctx.get('remote.connectors')
      if (connectors === null || typeof connectors !== 'object') {
        return Promise.resolve({ ok: false, error: { code: 'connectors/unavailable' } })
      }
      const set = (connectors as { setServerEnabled?: unknown }).setServerEnabled
      if (typeof set !== 'function') {
        return Promise.resolve({ ok: false, error: { code: 'connectors/unavailable' } })
      }
      try {
        return Promise.resolve(
          (set as (id: string, enabled: boolean, revision: string) => Promise<unknown>).call(connectors, id, enabled, revision),
        )
      } catch (error) {
        return Promise.reject(error)
      }
    },
    fallbackText: 'Sidebar rail unavailable',
  }
}

/**
 * 剥掉 `RemoteResult` 外壳取出内层值；没有外壳时原样返回。
 * @param answer - 任意远程答案。
 * @returns 内层值或原输入。
 */
function unwrapValue(answer: unknown): unknown {
  return answer !== null && typeof answer === 'object' && 'value' in answer
    ? (answer as { readonly value?: unknown }).value
    : answer
}

/** 客户端的模块导出面：宿主按这个形状物化插件。 */
export const inject = ['slots', 'locale', 'layout', 'uiWorkspace', 'workspaces', 'remote']

/**
 * 注册图标轨外壳、字典与样式表。
 *
 * Client 插件的 apply 在页面启动期运行。这里任何一抛都会让人失去图标轨，
 * 因此注册被 try/catch 包住并只记录一次；已发布的侧栏无论如何都不受影响。
 * @param ctx - 客户端根 Context。
 * @returns 无。
 */
export function apply(ctx: ClientContext): void {
  try {
    ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-sidebar-rail: dictionaries')
    ctx.effect(() => {
      const style = document.createElement('style')
      style.setAttribute('data-dsh-sidebar-rail', '')
      style.textContent = styles
      document.head.appendChild(style)
      return () => {
        style.remove()
      }
    }, 'dsh-sidebar-rail: styles')

    const face = buildInjectFace(ctx)

    // 只做增量：已发布的侧栏从不被替换，于是搜索、视图选项、设置座位与账号菜单
    // 都保持宿主的原样。宿主唯一留空的状态是 macOS 折叠列（零宽、无轨），
    // 那正是本插件填上的座位。
    const registerOverlay = (): () => void => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay',
      id: 'dsh-sidebar-rail.rail',
      order: 10,
      locale: NS,
      inject: () => face,
    }, (props: { fallbackText?: string }) => h(Boundary, { fallbackText: props.fallbackText },
      h(RailOverlay, props as never)))) as () => void

    ctx.effect(registerOverlay, 'dsh-sidebar-rail: rail overlay')

    // 宿主设置里的本插件分区。`settings.section` 是宿主公开扩展点（0.2.1 起
    // 即存在）：用独立 id 增量注册，不改动宿主自带分区；标签 thunk 每次投影
    // 重新求值，因此切换语言无需重新注册。
    const registerSettingsSection = (): (() => void) => ctx.slots.inject('settings.section', () => ctx.slots.register({
      name: 'settings.section',
      id: 'dsh-sidebar-rail',
      order: 30,
      label: () => {
        const bound = typeof ctx.locale.bind === 'function' ? ctx.locale.bind(NS) : undefined
        // 旧宿主若没有 bind 方法（0.2.1 起已具备），退回注册时读到的字典文案。
        return typeof bound === 'function' ? String(bound('settings.nav')) : zh['settings.nav']
      },
      locale: NS,
      inject: () => face,
    }, (props: never) => h(SettingsRail, props))) as () => void

    ctx.effect(registerSettingsSection, 'dsh-sidebar-rail: settings section')
  } catch (error) {
    console.error('[dsh-sidebar-rail] apply failed; the shipped sidebar is unaffected', error)
  }
}
