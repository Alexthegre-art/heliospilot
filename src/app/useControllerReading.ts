import { useEffect, useState } from 'react'
import type { ControllerReading } from '../hardware/controllerStatus'

const statuses = new Set(['unconfigured', 'invalid-configuration', 'unavailable', 'live'])

export function useControllerReading() {
  const [reading, setReading] = useState<ControllerReading | null>()
  const [monitored, setMonitored] = useState(false)
  useEffect(() => {
    let request: AbortController | undefined

    function offline() {
      request?.abort()
      setReading(null)
    }

    async function refresh() {
      if (document.visibilityState === 'hidden') return
      request?.abort()
      const current = new AbortController()
      request = current
      const timeout = window.setTimeout(() => {
        if (!current.signal.aborted) offline()
      }, 5000)
      try {
        const response = await fetch('/api/controller/status', { signal: current.signal, cache: 'no-store' })
        if (!response.ok) throw new Error('Controller unavailable')
        const value = await response.json() as ControllerReading | null
        if (!value || !statuses.has(value.status) || (value.enabled !== null && typeof value.enabled !== 'boolean')) {
          throw new Error('Invalid controller response')
        }
        if (!current.signal.aborted) {
          // Keep the measured view during outages, even when readings expire.
          setMonitored([value.status, value.heatPump?.status]
            .some(status => status === 'live' || status === 'unavailable'))
          setReading(value)
        }
      } catch {
        if (!current.signal.aborted) setReading(null)
      } finally {
        window.clearTimeout(timeout)
      }
    }

    void refresh()
    const timer = window.setInterval(() => { void refresh() }, 15_000)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('online', refresh)
    window.addEventListener('offline', offline)
    return () => {
      request?.abort()
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', offline)
    }
  }, [])
  return { reading, monitored }
}
