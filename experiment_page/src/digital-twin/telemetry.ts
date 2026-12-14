import { Color } from 'three'

export type Room = { id: string; label: string; kind: string }
export type Floor = { id: string; label: string; level: number; rooms: Room[] }
export type Reading = {
  id: string
  active_power_w: number | null
  temperature_c?: number | null
  quality?: string
  environment_quality?: string
  interval_energy_kwh?: number | null
  daily_energy_kwh?: number | null
  expected_power_w?: number | null
  area_m2?: number | null
  online?: boolean
  loads?: Record<string, number>
}
export type Alert = {
  scope_id: string
  severity: string
  message?: string
  expected?: { median_w?: number; predicted_w?: number } | null
}
export type Frame = { timestamp: string; readings: readonly Reading[] }
export type Device = { id: string; label: string; location_id: string; profile: string; online?: boolean; quality?: string }
export type ForecastSummary = { scope_id?: string; points: readonly { active_power_w: number }[] }
export type Edge = { from: string; to: string; domain: string }

export const METRICS = {
  power: { label: 'Active power', maximum: 6, unit: 'kW' },
  interval: { label: 'Interval energy', maximum: .5, unit: 'kWh' },
  daily: { label: 'Daily energy · available samples', maximum: 48, unit: 'kWh' },
  intensity: { label: 'Daily energy intensity', maximum: .6, unit: 'kWh/m²' },
  deviation: { label: 'Deviation from expected power', maximum: 100, unit: '%' },
  severity: { label: 'Anomaly severity', maximum: 3, unit: '' },
}
export type Metric = keyof typeof METRICS

const localDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
})
const alertLevels: Record<string, number> = { low: 1, medium: 2, high: 3, critical: 3 }
const lowColor = new Color('#bde3ea')
const midColor = new Color('#36a9bd')
const highColor = new Color('#e29341')

function hasValue(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isGood(reading?: Reading) {
  return !!reading && (reading.quality === undefined || reading.quality === 'GOOD') && reading.online !== false
}

export function dailyTotals(timestamp: string | undefined, history: readonly Frame[] | undefined) {
  const totals = new Map<string, number>()
  const current = Date.parse(timestamp ?? '')
  if (!Number.isFinite(current) || !history?.length) return totals
  const date = localDate.format(current)
  const frames = new Map(history.map(frame => [Date.parse(frame.timestamp), frame.readings]))
  for (const [time, readings] of frames) {
    if (!Number.isFinite(time) || time > current || localDate.format(time) !== date) continue
    for (const row of readings) {
      if (isGood(row) && hasValue(row.interval_energy_kwh)) {
        totals.set(row.id, (totals.get(row.id) ?? 0) + row.interval_energy_kwh)
      }
    }
  }
  return totals
}

export function heatValue(metric: Metric, reading: Reading | undefined, alert: Alert | undefined, daily: number | undefined) {
  if (!isGood(reading) || !reading) return undefined
  const { active_power_w: power, area_m2: area, expected_power_w } = reading
  if (metric === 'severity') return alert ? alertLevels[alert.severity] : 0
  if (metric === 'interval') return reading.interval_energy_kwh
  if (metric === 'daily') return reading.daily_energy_kwh ?? daily
  if (metric === 'intensity') {
    const energy = reading.daily_energy_kwh ?? daily
    return hasValue(area) && area > 0 && hasValue(energy) ? energy / area : undefined
  }
  if (!hasValue(power)) return undefined
  if (metric === 'deviation') {
    const expected = expected_power_w ?? alert?.expected?.median_w ?? alert?.expected?.predicted_w
    return hasValue(expected) && expected > 0 ? Math.abs(power - expected) / expected * 100 : undefined
  }
  return power / 1000
}

export function heatColor(metric: Metric, value: number | null | undefined) {
  if (!hasValue(value)) return '#8b9ca3'
  const ratio = Math.max(0, Math.min(1, value / METRICS[metric].maximum))
  return ratio < .5
    ? lowColor.clone().lerp(midColor, ratio * 2)
    : midColor.clone().lerp(highColor, (ratio - .5) * 2)
}

export const STATES = {
  energized: { color: '#207f9a', label: 'Energized' },
  high: { color: '#6851b4', label: 'High demand' },
  warning: { color: '#bd771d', label: 'Warning' },
  anomaly: { color: '#c62662', label: 'Anomaly' },
  off: { color: '#7f949e', label: 'De-energized' },
  offline: { color: '#596b78', label: 'Offline' },
  unknown: { color: '#8a774e', label: 'Missing / stale' },
}

export function signal(reading?: Reading, alert?: Alert, environment = false) {
  if (reading?.online === false) return 'offline'
  if (alert && alertLevels[alert.severity] >= 3) return 'anomaly'
  const quality = environment && reading?.environment_quality !== 'GOOD' ? reading?.environment_quality ?? reading?.quality : reading?.quality
  if (quality === 'SUSPECT') return 'warning'
  if (!reading || (quality && quality !== 'GOOD') || !hasValue(reading.active_power_w)) return 'unknown'
  if (alert) return 'warning'
  if (reading.active_power_w <= 0) return 'off'
  if (hasValue(reading.expected_power_w) && reading.active_power_w > reading.expected_power_w * 1.2) return 'high'
  return 'energized'
}

export function priorityAlerts(alerts: readonly Alert[] | undefined) {
  const lookup = new Map<string, Alert>()
  for (const alert of alerts ?? []) {
    const priority = alertLevels[alert.severity] ?? 0
    const previous = lookup.get(alert.scope_id)
    if (!previous || priority > (alertLevels[previous.severity] ?? 0)) lookup.set(alert.scope_id, alert)
  }
  return lookup
}

export function schematicTopology(floors: readonly Floor[]): Edge[] {
  return [
    { from: 'substation', to: 'mdb', domain: 'AC' },
    ...floors.flatMap(floor => [
      { from: 'mdb', to: 'meter-' + floor.id, domain: 'AC' },
      ...floor.rooms.map(room => ({ from: 'meter-' + floor.id, to: room.id, domain: 'AC' })),
    ]),
    { from: 'dc-lab', to: 'led-12v', domain: 'DC' },
    { from: 'dc-lab', to: 'fan-12v', domain: 'DC' },
  ]
}
