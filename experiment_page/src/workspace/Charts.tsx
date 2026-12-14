import { Area, AreaChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { ReactNode } from 'react'
import { type Forecast, type Point, localTime, number } from './api'

export function Panel({ title, description, action, children }: { title: string; description?: string; action?: ReactNode; children: ReactNode }) {
  return <section className="surface p-4 sm:p-5">
    <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="text-[16px] font-bold tracking-tight">{title}</h2>{description && <p className="mt-1 text-xs text-muted">{description}</p>}</div>
      {action}
    </header>
    {children}
  </section>
}

export function Message({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <p role={error ? 'alert' : 'status'} className={`rounded-lg px-4 py-3 text-sm ${error ? 'bg-red-50 text-red-800' : 'bg-canvas text-muted'}`}>{children}</p>
}

const tooltip = { border: '1px solid #dce8e5', borderRadius: '12px', fontSize: 12 }
const ticks = { fill: '#526a6c', fontSize: 11 }

export function TimeChart({ points, metric = 'power' }: { points: Point[]; metric?: 'power' | 'energy' | 'temperature' | 'humidity' | 'lux' }) {
  const values = points.map(({ timestamp, reading }) => ({ timestamp, power: reading.active_power_w / 1000,
    energy: reading.interval_energy_kwh, temperature: reading.environment_quality === 'INVALID' ? null : reading.temperature_c,
    humidity: reading.humidity_pct, lux: reading.illuminance_lux }))
  const series = { power: { label: 'Demand', unit: 'kW', color: '#087866' }, energy: { label: 'Interval energy', unit: 'kWh', color: '#1b798c' },
    temperature: { label: 'Temperature', unit: '°C', color: '#b96129' }, humidity: { label: 'Humidity', unit: '%', color: '#1b798c' },
    lux: { label: 'Illuminance', unit: 'lx', color: '#947123' } }[metric]

  if (points.length < 2) return <Message>At least two intervals are needed to draw this chart.</Message>
  return <figure aria-label={`${series.label} over time`} className="min-w-0">
    <figcaption className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{series.unit}</figcaption>
    <div className="h-56 w-full sm:h-[252px]">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={values} margin={{ top: 10, right: 14, left: -24, bottom: 2 }}>
          <CartesianGrid stroke="#e5eeec" strokeDasharray="4 5" vertical={false} />
          <XAxis dataKey="timestamp" tickFormatter={localTime} minTickGap={24} axisLine={false} tickLine={false} tick={ticks} />
          <YAxis axisLine={false} tickLine={false} tick={ticks} width={60} />
          <Tooltip formatter={(value: number) => [`${number(value, 2)} ${series.unit}`, series.label]} labelFormatter={localTime} contentStyle={tooltip} />
          <Area type="monotone" dataKey={metric} stroke={series.color} fill={series.color} fillOpacity={.12} strokeWidth={2.2} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  </figure>
}

export function ForecastChart({ points, forecast }: { points: Point[]; forecast: Forecast }) {
  const data = points.slice(-24).map(({ timestamp, reading }) => ({ timestamp, actual: reading.active_power_w / 1000,
    predicted: undefined as number | undefined, lower: undefined as number | undefined, upper: undefined as number | undefined }))
  if (data.length) data[data.length - 1].predicted = data[data.length - 1].actual
  return <figure aria-label="Actual demand and short-term forecast">
    <figcaption className="mb-2 flex flex-wrap gap-4 text-xs font-medium text-muted"><span>● Actual kW</span><span className="text-jade">● Forecast kW</span><span>··· Prediction bounds</span></figcaption>
    <div className="h-65 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={[...data, ...forecast.points.map(point => ({ timestamp: point.timestamp, predicted: point.active_power_w / 1000, lower: point.lower_w === null ? null : point.lower_w / 1000, upper: point.upper_w === null ? null : point.upper_w / 1000 }))]} margin={{ top: 10, right: 14, left: -24 }}>
          <CartesianGrid stroke="#e5eeec" strokeDasharray="4 5" vertical={false} />
          <XAxis dataKey="timestamp" tickFormatter={localTime} minTickGap={22} axisLine={false} tickLine={false} tick={ticks} />
          <YAxis axisLine={false} tickLine={false} tick={ticks} width={60} />
          <Tooltip formatter={(value: number, name: string) => [`${number(value, 2)} kW`, name]} labelFormatter={localTime} contentStyle={tooltip} />
          <Line dataKey="actual" stroke="#304851" dot={false} strokeWidth={2} isAnimationActive={false} />
          <Line dataKey="predicted" stroke="#087866" strokeDasharray="5 4" dot={false} strokeWidth={2} isAnimationActive={false} />
          <Line dataKey="lower" stroke="#58a799" strokeDasharray="2 5" dot={false} isAnimationActive={false} />
          <Line dataKey="upper" stroke="#58a799" strokeDasharray="2 5" dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  </figure>
}
