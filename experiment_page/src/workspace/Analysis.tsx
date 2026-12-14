import { ArrowUpRight, Download, Send, TriangleAlert } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { type Alert, type DataMateResult, type Forecast, type Monitoring, type Optimization, type Point, downloadReport, localTime, number, post, publicDemo, title, useRemote } from './api'
import { ForecastChart, Message, Panel } from './Charts'

function Evidence({ ids }: { ids?: string[] }) {
  if (!ids?.length) return null
  return <details className="mt-2 text-xs text-muted"><summary className="cursor-pointer font-semibold">{ids.length} evidence reference{ids.length === 1 ? '' : 's'}</summary>
    <ul className="mt-2 space-y-1">{ids.map(id => <li key={id} className="break-all font-mono">{id}</li>)}</ul>
  </details>
}

function showValue(value: unknown) {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'number') return number(value, Number.isInteger(value) ? 0 : 3)
  if (typeof value === 'string' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value)
}

function ResultTable({ rows }: { rows: Record<string, unknown>[] }) {
  if (!rows.length) return null
  const fields = Object.keys(rows[0]).filter(key => !['evidence_ids', 'scope_id', 'source'].includes(key) && typeof rows[0][key] !== 'object')
  if (!fields.length) return null
  return <div className="overflow-x-auto"><table className="w-full">
    <thead><tr>{fields.map(key => <th className="table-cell whitespace-nowrap text-muted" key={key}>{title(key)}</th>)}</tr></thead>
    <tbody>{rows.map((row, index) => <tr key={index}>{fields.map(key => <td className="table-cell" key={key}>{showValue(row[key])}</td>)}</tr>)}</tbody>
  </table></div>
}

export function ForecastView({ result, points }: { result?: Forecast; points?: Point[] }) {
  return <div className="space-y-5">
    <Panel title="Short-term demand" description="Twelve 5-minute intervals · deterministic model selection on available simulated history">
      {result?.status === 'ok' && points ? <>
        <div className="mb-5 flex flex-wrap gap-4 text-xs text-muted"><span>Method <b className="text-ink">{title(result.method ?? 'unavailable')}</b></span><span>Estimated next-hour energy <b className="text-ink">{number(result.estimated_energy_kwh, 3)} kWh</b></span></div>
        <ForecastChart points={points} forecast={result} />
        <Evidence ids={result.evidence_ids} />
      </> : <Message>{result ? 'Insufficient usable history for this scope. Advance the simulation or select another location.' : 'Loading forecast…'}</Message>}
    </Panel>
    {result?.status === 'ok' && <><Panel title="Forecast intervals"><ResultTable rows={result.points.map(point => ({
      time_ict: localTime(point.timestamp), power_kw: point.active_power_w / 1000,
      lower_kw: point.lower_w === null ? null : point.lower_w / 1000, upper_kw: point.upper_w === null ? null : point.upper_w / 1000,
    }))} /></Panel><Panel title="Backtest" description="Validation on synthetic observations"><pre className="overflow-x-auto rounded-lg bg-canvas p-3 text-xs">{JSON.stringify(result.metrics, null, 2)}</pre></Panel></>}
  </div>
}

export function MonitoringView({ alerts, revision, focus }: { alerts?: Alert[]; revision: number; focus: (id: string) => void }) {
  const assessment = useRemote<Monitoring>('monitoring', revision)
  const [severity, setSeverity] = useState('all')
  const filtered = alerts?.filter(event => severity === 'all' || event.severity === severity)
  return <div className="space-y-5">
    <Panel title="EnergyMonitoring assessment" description="Deterministic explanation grounded in synthetic measurements">
      {assessment.error && <Message error>{assessment.error}</Message>}
      {assessment.data && <>
        <p className="mb-4 text-sm"><span className="mr-3 rounded-full bg-mint px-3 py-1 font-semibold text-jade">{title(assessment.data.status)}</span>{assessment.data.needs_human_review ? 'Human review requested' : 'Routine observation'}</p>
        <ul className="divide-y divide-line text-sm">{assessment.data.findings.map((finding, index) => <li className="py-3" key={index}>{finding.message}<Evidence ids={finding.evidence_ids} /></li>)}</ul>
        {assessment.data.recommendations && assessment.data.recommendations.length > 0 && <div className="mt-3 rounded-lg bg-canvas p-3 text-sm text-muted"><h3 className="mb-2 font-semibold text-ink">Suggested checks</h3>{assessment.data.recommendations.map((item, index) => <p key={index}>{showValue(item)}</p>)}</div>}
      </>}
    </Panel>
    <Panel title="Active anomalies" description="Latest simulation interval" action={<label className="flex items-center gap-2 text-xs text-muted">Severity <select className="field" value={severity} onChange={event => setSeverity(event.target.value)}><option value="all">All</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select></label>}>
      {!filtered?.length && <Message>{alerts ? 'No anomalies match this filter.' : 'Loading anomalies…'}</Message>}
      <ul className="divide-y divide-line">{filtered?.map(event => <li key={event.id} className="py-3.5">
        <div className="flex flex-wrap items-start justify-between gap-2"><div className="flex items-center gap-2"><TriangleAlert size={16} className={event.severity === 'high' ? 'text-red-700' : 'text-amber-700'} /><h3 className="text-sm font-semibold">{title(event.code)}</h3><span className="rounded-full bg-canvas px-2 py-1 text-xs text-muted">{title(event.severity)}</span></div>
          <button className="button min-h-8 py-1 text-xs" onClick={() => focus(event.scope_id)}>Locate in twin <ArrowUpRight size={14} /></button></div>
        <p className="mt-1 text-sm text-muted">{event.message} · {localTime(event.timestamp)} ICT</p><Evidence ids={event.evidence_ids} />
      </li>)}</ul>
    </Panel>
  </div>
}

export function OptimizationView({ revision }: { revision: number }) {
  const result = useRemote<Optimization>('optimization', revision)
  const comparison = result.data?.comparison
  return <div className="space-y-5">
    <Panel title="Matched-interval comparison" description="Estimates for this simulation run · human review required">
      {result.error && <Message error>{result.error}</Message>}
      {comparison ? <>
        <div className="grid gap-3 md:grid-cols-3">{Object.entries({ 'Baseline energy': comparison.baseline_kwh, 'Adjusted energy': comparison.optimized_kwh, 'Estimated difference': comparison.estimated_savings_kwh }).map(([label, value]) => <div key={label} className="rounded-xl bg-canvas p-4"><span className="text-xs text-muted">{label}</span><p className="mt-1 text-2xl font-bold">{showValue(value)} <span className="text-sm font-medium">kWh</span></p></div>)}</div>
        <p className="mt-4 text-sm text-muted">{showValue(comparison.valid_intervals)} matched intervals · {showValue(comparison.estimated_savings_pct)}% modeled difference</p>
        {Array.isArray(comparison.assumptions) && <ul className="mt-2 list-inside list-disc text-sm text-muted">{comparison.assumptions.map((item, index) => <li key={index}>{showValue(item)}</li>)}</ul>}
        <Evidence ids={Array.isArray(comparison.evidence_ids) ? comparison.evidence_ids as string[] : undefined} />
      </> : <Message>{result.data ? 'Advance the simulation to build a comparable interval set.' : 'Calculating comparison…'}</Message>}
    </Panel>
    <Panel title="Operator recommendations">
      {result.data?.recommendations.length ? <ul className="divide-y divide-line">{result.data.recommendations.map((item, index) => <li key={index} className="py-3 text-sm"><strong>{showValue(item.scope_id)}</strong><p className="mt-1 text-muted">{showValue(item.message)}</p><Evidence ids={Array.isArray(item.evidence_ids) ? item.evidence_ids as string[] : undefined} /></li>)}</ul> : <Message>No recommendations for the current evidence.</Message>}
    </Panel>
  </div>
}

const questions = ['How much electricity did the building consume today?', 'Which floor uses the most energy today?', 'What anomalies are active?', 'Compare energy use on floor 2 and floor 3 today.']

export function DataMate({ scope }: { scope: string }) {
  const [question, setQuestion] = useState('')
  const [result, setResult] = useState<DataMateResult>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function ask(event: FormEvent) {
    event.preventDefault()
    if (busy || question.trim().length < 2) return
    setError('')
    setBusy(true)
    try { setResult(await post<DataMateResult>('datamate', { question, scope_id: scope })) }
    catch (failure) { setError((failure as Error).message) }
    finally { setBusy(false) }
  }

  return <div className="space-y-5">
    <Panel title="Ask about HEC energy" description="Read-only tools · verified against the selected simulation run">
      <form onSubmit={ask} className="space-y-3">
        <label htmlFor="question" className="block text-sm font-semibold">Question</label>
        <textarea id="question" className="field min-h-24 w-full resize-y" maxLength={400} value={question} onChange={event => setQuestion(event.target.value)} placeholder="What was the peak demand today?" />
        <button className="primary-button" disabled={busy || question.trim().length < 2} type="submit"><Send size={16} /> {busy ? 'Checking data…' : 'Ask DataMate'}</button>
      </form>
      <div className="mt-5 flex flex-wrap gap-2">{questions.map(text => <button className="button text-xs" key={text} onClick={() => setQuestion(text)}>{text}</button>)}</div>
    </Panel>
    {error && <Message error>{error}</Message>}
    {result && <Panel title={title(result.status)} description={`${title(result.mode)} · SIMULATED`}>
      <p aria-live="polite" className="mb-3 text-sm whitespace-pre-wrap">{result.answer}</p>
      <ResultTable rows={result.rows ?? []} /><Evidence ids={result.evidence_ids} />
      {result.plan !== null && result.plan !== undefined && <details className="mt-3 text-xs text-muted"><summary className="cursor-pointer font-semibold">Validated query plan</summary><pre className="mt-2 overflow-x-auto rounded-lg bg-canvas p-3">{JSON.stringify(result.plan, null, 2)}</pre></details>}
    </Panel>}
  </div>
}

export function Reports({ scope, sampleCount }: { scope: string; sampleCount: number }) {
  const [error, setError] = useState('')
  return <Panel title="Export simulation data" description="Up to the last 288 recorded intervals for the selected location">
    <p className="mb-4 text-sm text-muted">{sampleCount} samples in the current display range. Exports preserve UTC timestamps, units, source and quality.</p>
    {error && <Message error>{error}</Message>}
    <div className="flex flex-wrap gap-3">{['csv', 'json'].map(format => publicDemo
      ? <button className="button" key={format} onClick={() => {
        setError('')
        void downloadReport(scope, format).catch((failure: Error) => setError(failure.message))
      }}><Download size={16} /> Download {format.toUpperCase()}</button>
      : <a className="button" href={`/api/export?scope=${encodeURIComponent(scope)}&format=${format}`} key={format}><Download size={16} /> Download {format.toUpperCase()}</a>)}</div>
  </Panel>
}
