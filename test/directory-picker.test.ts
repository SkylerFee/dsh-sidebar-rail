/**
 * 目录选择通道决策的纯逻辑测试（ADR-0005 的 Desktop preload 优先通道）。
 *
 * 覆盖的是「选哪条通道」而不是系统对话框本身：桥在/不在、桥形状畸形、
 * 桥抛错或 reject 时的回退，以及「用户取消不能触发第二次弹窗」这条语义。
 * 对话框语言与 sheet 归属只能真机验收，见 docs/design.md 的验收记录。
 */
import { test } from 'node:test'
import { strict as assert } from 'node:assert'

import {
  desktopDirectoryPicker,
  pickDirectoryWithDesktopFallback,
  type DirectoryPickerLogger,
} from '../src/client/model/directory-picker.ts'
import { pickedDirectory } from '../src/client/model/remote.ts'

/** 收集告警的测试 logger，避免用例往终端刷预期内的告警。 */
function collectWarnings(): { logger: DirectoryPickerLogger; lines: string[] } {
  const lines: string[] = []
  return {
    lines,
    logger: { warn: (...args: unknown[]) => { lines.push(args.map(String).join(' ')) } },
  }
}

test('desktopDirectoryPicker 只接受带 pick 函数的对象', () => {
  assert.equal(desktopDirectoryPicker({}), undefined)
  assert.equal(desktopDirectoryPicker({ __DSH_DIRECTORY_PICKER__: undefined }), undefined)
  assert.equal(desktopDirectoryPicker({ __DSH_DIRECTORY_PICKER__: null }), undefined)
  assert.equal(desktopDirectoryPicker({ __DSH_DIRECTORY_PICKER__: 'pick' }), undefined)
  assert.equal(desktopDirectoryPicker({ __DSH_DIRECTORY_PICKER__: {} }), undefined)
  assert.equal(desktopDirectoryPicker({ __DSH_DIRECTORY_PICKER__: { pick: 1 } }), undefined)
  const bridge = desktopDirectoryPicker({ __DSH_DIRECTORY_PICKER__: { pick: async () => null } })
  assert.equal(typeof bridge?.pick, 'function')
})

test('desktopDirectoryPicker 以桥为 this 调用 pick，不丢失上下文', async () => {
  const scope = {
    __DSH_DIRECTORY_PICKER__: {
      marker: '/from/bridge',
      pick(this: { marker: string }) {
        return Promise.resolve(this.marker)
      },
    },
  }
  const bridge = desktopDirectoryPicker(scope)
  assert.equal(await bridge?.pick(), '/from/bridge')
})

test('桥缺席时走公开 API，不打告警', async () => {
  const { logger, lines } = collectWarnings()
  let fallbackCalls = 0
  const answer = await pickDirectoryWithDesktopFallback(
    {},
    () => { fallbackCalls += 1; return Promise.resolve('/host/alpha') },
    logger,
  )
  assert.equal(answer, '/host/alpha')
  assert.equal(fallbackCalls, 1)
  assert.deepEqual(lines, [])
})

test('桥可用时优先走桥，不调用公开 API', async () => {
  const { logger, lines } = collectWarnings()
  let fallbackCalls = 0
  let bridgeCalls = 0
  const answer = await pickDirectoryWithDesktopFallback(
    { __DSH_DIRECTORY_PICKER__: { pick: () => { bridgeCalls += 1; return Promise.resolve('/desktop/beta') } } },
    () => { fallbackCalls += 1; return Promise.resolve('/host/alpha') },
    logger,
  )
  assert.equal(answer, '/desktop/beta')
  assert.equal(bridgeCalls, 1)
  assert.equal(fallbackCalls, 0)
  assert.deepEqual(lines, [])
})

test('桥 resolve null 是用户取消：不再弹公开选择器，归一化为 cancelled', async () => {
  const { logger, lines } = collectWarnings()
  let fallbackCalls = 0
  const answer = await pickDirectoryWithDesktopFallback(
    { __DSH_DIRECTORY_PICKER__: { pick: () => Promise.resolve(null) } },
    () => { fallbackCalls += 1; return Promise.resolve('/host/alpha') },
    logger,
  )
  assert.equal(answer, null)
  assert.equal(fallbackCalls, 0)
  assert.deepEqual(pickedDirectory(answer), { kind: 'cancelled' })
  assert.deepEqual(lines, [])
})

test('桥同步抛错时回退公开 API 并打告警', async () => {
  const { logger, lines } = collectWarnings()
  let fallbackCalls = 0
  const answer = await pickDirectoryWithDesktopFallback(
    { __DSH_DIRECTORY_PICKER__: { pick: () => { throw new Error('bridge gone') } } },
    () => { fallbackCalls += 1; return Promise.resolve('/host/alpha') },
    logger,
  )
  assert.equal(answer, '/host/alpha')
  assert.equal(fallbackCalls, 1)
  assert.equal(lines.length, 1)
  assert.match(lines[0] ?? '', /desktop directory picker threw/)
})

test('桥 reject 时回退公开 API 并打告警', async () => {
  const { logger, lines } = collectWarnings()
  let fallbackCalls = 0
  const answer = await pickDirectoryWithDesktopFallback(
    { __DSH_DIRECTORY_PICKER__: { pick: () => Promise.reject(new Error('ipc failed')) } },
    () => { fallbackCalls += 1; return Promise.resolve('/host/alpha') },
    logger,
  )
  assert.equal(answer, '/host/alpha')
  assert.equal(fallbackCalls, 1)
  assert.equal(lines.length, 1)
  assert.match(lines[0] ?? '', /desktop directory picker rejected/)
})

test('桥形状畸形时视同缺席，直接走公开 API', async () => {
  const { logger, lines } = collectWarnings()
  let fallbackCalls = 0
  const answer = await pickDirectoryWithDesktopFallback(
    { __DSH_DIRECTORY_PICKER__: { pick: 'not-a-function' } },
    () => { fallbackCalls += 1; return Promise.resolve('/host/alpha') },
    logger,
  )
  assert.equal(answer, '/host/alpha')
  assert.equal(fallbackCalls, 1)
  assert.deepEqual(lines, [])
})

test('桥回退后公开 API 自身的拒绝原样抛给调用方归一化', async () => {
  const { logger } = collectWarnings()
  await assert.rejects(
    pickDirectoryWithDesktopFallback(
      { __DSH_DIRECTORY_PICKER__: { pick: () => Promise.reject(new Error('ipc failed')) } },
      () => Promise.reject(new Error('directory-picker/unavailable')),
      logger,
    ),
    /directory-picker\/unavailable/,
  )
})
