import { useEffect, useState } from 'react'
import { browserRequest, browserSubscribe } from './pages'

export const publicDemo = import.meta.env.MODE === 'pages'

export type Floor = { id: string; label: string; level: number; rooms: { id: string; label: string; kind: string }[] }
export type Device = { id: string; label: string; location_id: string; profile: string; unit?: number; online?: boolean; quality?: string; last_poll?: string; last_successful_poll?: string | null; error?: string }
export type Link = { from: string; to: string; domain: string }
export const wireId = (link: Link) => 'wire-' + link.from + '-' + link.to
export type Scenario = { id: string; label: string; description: string }
export type Catalog = { building: { label: string; campus: string }; floors: Floor[]; devices: Device[]; topology: Link[]; scenarios: Scenario[]; schedules: Record<string, { start: string; end: string } | string> }
export type Reading = {
  id: string; label: string; kind: string; parent_id: string | null; domain: string; quality: string; source: string
  active_power_w: number; voltage_v: number; current_a: number; power_factor: number | null; phase_current_a: number[]
  reactive_power_var: number | null; apparent_power_va: number | null; frequency_hz: number | null
  cumulative_import_energy_kwh: number; interval_energy_kwh: number; temperature_c: number | null
  humidity_pct: number | null; illuminance_lux: number | null; estimated_occupancy: number | null
  scheduled_occupancy: number | null; environment_quality?: string; motion_detected?: boolean | null
  last_motion_at?: string | null; loads?: Record<string, number>; online?: boolean; profile?: string; room_kind?: string
  monthly_import_energy_kwh: number
}
export type Snapshot = {
  run_id: string; seed: number; timestamp: string; scenario: string; tick: number; revision: number; error: string | null
  readings: Reading[]; weather: { outdoor_temperature_c: number; outdoor_humidity_pct: number; outdoor_illuminance_lux: number }
  demand_limit_w: number; status: { running: boolean; replay: boolean; speed: number }
}
export type Point = { timestamp: string; reading: Reading; tick: number }
export type Alert = { id: string; code: string; scope_id: string; severity: string; message: string; evidence_ids: string[]; timestamp: string; category: string }
export type Forecast = {
  status: string; method?: string; mode: string; estimated_energy_kwh?: number
  points: { timestamp: string; active_power_w: number; lower_w: number | null; upper_w: number | null }[]
  metrics?: Record<string, unknown>; evidence_ids?: string[]
}
export type Monitoring = {
  assessment_id: string; status: string; severity: string; needs_human_review: boolean
  findings: { message: string; evidence_ids: string[] }[]; mode: string; missing_information?: unknown[]; uncertainty?: unknown
  recommendations?: unknown[]; possible_causes?: unknown[]
}
export type Optimization = { mode: string; status: string; recommendations: Record<string, unknown>[]; comparison?: Record<string, unknown> | null }
export type DataMateResult = { status: string; answer: string; plan?: unknown; rows?: Record<string, unknown>[]; evidence_ids?: string[]; time_range?: unknown; provenance?: unknown; mode: string }

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  if (publicDemo) return browserRequest<T>(path, init)
  const response = await fetch(`/api/${path}`, init)
  if (!response.ok) {
    const result: { detail?: unknown } = await response.json().catch(() => ({}))
    throw new Error(typeof result.detail === 'string' ? result.detail : `Request failed (${response.status}).`)
  }
  return response.json() as Promise<T>
}

export function watchSimulation(onFrame: (frame: Snapshot) => void, onConnection: (connected: boolean) => void) {
  if (publicDemo) return browserSubscribe(onFrame)
  const events = new EventSource('/api/events')
  events.onmessage = event => onFrame(JSON.parse(event.data) as Snapshot)
  events.onopen = () => onConnection(true)
  events.onerror = () => onConnection(false)
  return () => events.close()
}

export async function downloadReport(scope: string, format: string) {
  const path = 'export?scope=' + encodeURIComponent(scope) + '&format=' + format
  const data = await api<string>(path)
  const href = URL.createObjectURL(new Blob([data], { type: format === 'csv' ? 'text/csv' : 'application/json' }))
  const link = document.createElement('a')
  link.href = href
  link.download = 'hec-' + scope + '.' + format
  link.click()
  setTimeout(() => URL.revokeObjectURL(href), 1000)
}

export function post<T>(path: string, body: unknown) {
  return api<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
}

export function useRemote<T>(path: string | null, revision = 0) {
  const [result, setResult] = useState<{ path: string; data: T }>()
  const [failure, setFailure] = useState<{ path: string; error: string }>()
  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    api<T>(path, { signal: controller.signal }).then(data => {
      setResult({ path, data })
      setFailure(undefined)
    }).catch((error: Error) => {
      if (error.name !== 'AbortError') setFailure({ path, error: error.message })
    })
    return () => controller.abort()
  }, [path, revision])
  return { data: result?.path === path ? result.data : undefined, error: failure?.path === path ? failure.error : undefined }
}

export const localTime = (value: string) => new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(new Date(value))

export const localDate = (value: string) => new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', day: 'numeric', month: 'short', year: 'numeric',
}).format(new Date(value))

export const number = (value: number | null | undefined, digits = 1) =>
  typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('en-GB', { maximumFractionDigits: digits, minimumFractionDigits: digits }) : '—'

export const title = (value: string) => value.replaceAll('_', ' ').replaceAll('-', ' ').replace(/^./, initial => initial.toUpperCase())
