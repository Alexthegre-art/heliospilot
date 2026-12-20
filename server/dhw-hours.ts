export function dhwHours(env: NodeJS.ProcessEnv) {
  const start = env.HELIOPILOT_DHW_QUIET_FROM ?? '00:00'
  const end = env.HELIOPILOT_DHW_QUIET_UNTIL ?? '08:00'
  const clock = /^(?:[01]\d|2[0-3]):(?:00|15|30|45)$/
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: env.HELIOPILOT_DHW_TIME_ZONE ?? 'Europe/Athens', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })

  function allows(at: number) {
    if (!clock.test(start) || !clock.test(end) || start === end || !Number.isFinite(at)) return false
    const time = formatter.format(at)
    const quiet = start < end ? time >= start && time < end : time >= start || time < end
    return !quiet
  }

  return { start, end, allows }
}
