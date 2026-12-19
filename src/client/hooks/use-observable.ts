/**
 * 用 `useSyncExternalStore` 订阅一个可观察快照，并选取其中切片。
 */
import { useCallback, useSyncExternalStore } from 'react'

/**
 * 订阅可观察快照并映射切片。
 * @param source - 暴露 getSnapshot/subscribe 的对象。
 * @param selector - 把快照映射成被订阅的切片。
 * @returns 选中的切片。
 */
export function useObservable<T, Slice>(
  source: { getSnapshot(): T; subscribe(listener: () => void): () => void },
  selector: (snapshot: T) => Slice,
): Slice {
  const read = useCallback(() => selector(source.getSnapshot()), [source, selector])
  return useSyncExternalStore(source.subscribe, read, read)
}