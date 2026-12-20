import { compute } from './compute'
import type { ComputeTask } from './compute'

const scope = self as unknown as DedicatedWorkerGlobalScope
scope.onmessage = ({ data }: MessageEvent<ComputeTask>) => {
  try {
    scope.postMessage({ result: compute(data) })
  } catch (error) {
    scope.postMessage({ error: error instanceof Error ? error.message : String(error) })
  }
}
