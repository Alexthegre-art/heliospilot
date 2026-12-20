import type { ComputeResult, ComputeTask } from './compute'

export function runTask<T extends ComputeResult>(task: ComputeTask, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason)
      return
    }
    const worker = new Worker(new URL('./compute.worker.ts', import.meta.url), { type: 'module' })
    const finish = () => {
      worker.terminate()
      signal?.removeEventListener('abort', abort)
    }
    const abort = () => {
      finish()
      reject(signal?.reason)
    }
    signal?.addEventListener('abort', abort, { once: true })
    worker.onmessage = ({ data }: MessageEvent<{ result?: T; error?: string }>) => {
      finish()
      if (data.result) resolve(data.result)
      else reject(new Error(data.error ?? 'Empty simulation response'))
    }
    worker.onerror = (error) => {
      finish()
      reject(new Error(error.message))
    }
    worker.postMessage(task)
  })
}
