/**
 * 目录选择器的通道决策：Desktop preload 优先，宿主公开 API 兜底。
 *
 * 为什么不是只走公开 `uiWorkspace.pickDirectory()`：那条路经 Remote 到 Host，
 * 在 macOS 上是 `osascript` 跑的 JXA `NSOpenPanel`，标题硬编码英文
 * （`Select Workspace Directory`），且 osascript 进程不带宿主 app 的本地化
 * Info.plist，AppKit 自身字符串也按英文渲染。Desktop preload 暴露的
 * `__DSH_DIRECTORY_PICKER__.pick()` 走 Electron 主进程
 * `dialog.showOpenDialog(window, { properties: ['openDirectory', 'createDirectory'] })`，
 * 没有任何自定义文案，系统控件与按钮跟随系统语言，且是挂在本窗口上的 sheet。
 *
 * 两条通道的返回契约一致（`Promise<string | null>`，取消 resolve null），
 * 因此调用方的三态归一化与超时预算不需要分叉。这里只负责「选哪条通道」，
 * 选中/取消/失败的收敛仍在 `pickedDirectory`。
 */

/**
 * Desktop preload 桥的最小形状。
 *
 * 来自宿主 `apps/desktop/src/preload-app.ts` 的
 * `contextBridge.exposeInMainWorld('__DSH_DIRECTORY_PICKER__', { pick })`。
 * 它是渲染进程 main world 上的普通全局对象，插件与宿主 UI 同进程同 world，
 * 直接读取即可，不需要任何运行时依赖。
 */
export interface DesktopDirectoryPicker {
  /** 调起系统目录选择器；取消时 resolve null。 */
  pick(): Promise<string | null>
}

/** 读取 preload 桥所依赖的全局对象面。 */
export interface DirectoryPickerScope {
  /** Desktop preload 注入的目录选择器桥；非 Desktop 环境下不存在。 */
  __DSH_DIRECTORY_PICKER__?: unknown
}

/** 打日志所需的最小 console 面，便于测试注入。 */
export interface DirectoryPickerLogger {
  /** 记录一条非致命告警。 */
  warn(...args: unknown[]): void
}

/**
 * 探测 preload 桥是否可用。
 *
 * 只做形状探测，不发起调用：对象存在且 `pick` 是函数才认为可用。
 * 其余形态（undefined、null、非对象、pick 非函数）一律视为不可用，
 * 让调用方落到公开 API——Web 浏览器、SSH/远程后端都没有这个桥。
 * @param scope - 要读取的全局面（通常是 globalThis）。
 * @returns 可用时返回桥对象，否则 undefined。
 */
export function desktopDirectoryPicker(scope: DirectoryPickerScope): DesktopDirectoryPicker | undefined {
  const bridge = scope.__DSH_DIRECTORY_PICKER__
  if (bridge === null || typeof bridge !== 'object') return undefined
  const pick = (bridge as { pick?: unknown }).pick
  if (typeof pick !== 'function') return undefined
  return { pick: () => (pick as () => Promise<string | null>).call(bridge) }
}

/**
 * 组装目录选择动作：优先 preload 桥，失败回退公开 API。
 *
 * 回退只在两种情况下发生：
 * 1. 桥不存在或形状不符（非 Desktop 环境的常态）；
 * 2. 桥的 `pick()` 同步抛错或 Promise reject——私有桥没有兼容承诺，宿主升级后
 *    最坏结果是静静退回英文选择器，绝不能让「添加项目」整个失败。
 *
 * 桥正常 settle（包括 resolve null 表示用户取消）时不回退：取消是用户的真实意图，
 * 再弹一次公开 API 的选择器等于无视取消。
 * @param scope - 全局面，用于探测 preload 桥。
 * @param fallback - 宿主公开的 `uiWorkspace.pickDirectory()`。
 * @param logger - 告警输出，默认 console。
 * @returns 与两条通道契约一致的 `Promise<unknown>`。
 */
export function pickDirectoryWithDesktopFallback(
  scope: DirectoryPickerScope,
  fallback: () => Promise<unknown>,
  logger: DirectoryPickerLogger = console,
): Promise<unknown> {
  const desktop = desktopDirectoryPicker(scope)
  if (desktop === undefined) return fallback()
  let attempt: Promise<string | null>
  try {
    attempt = desktop.pick()
  } catch (error) {
    logger.warn('[dsh-sidebar-rail] desktop directory picker threw; falling back to host API', error)
    return fallback()
  }
  return attempt.catch((error: unknown) => {
    logger.warn('[dsh-sidebar-rail] desktop directory picker rejected; falling back to host API', error)
    return fallback()
  })
}
