import { ArrowUpRight, Bolt, Gauge, Thermometer, TriangleAlert, Zap } from 'lucide-react'
import type { ReactNode } from 'react'
import { type Alert, type Catalog, type Forecast, type Point, type Reading, type Snapshot, localTime, number, title, useRemote } from './api'
import { ForecastChart, Message, Panel, TimeChart } from './Charts'

export function Metric({ label, value, unit, detail, icon }: { label: string; value: string; unit?: string; detail: string; icon: ReactNode }) {
  return <div className="surface p-4 sm:p-5">
    <div className="mb-4 flex min-w-0 items-center justify-between gap-2">
      <span className="text-xs font-semibold text-muted">{label}</span><span className="rounded-lg bg-mint p-2 text-jade">{icon}</span>
    </div>
    <div className="flex flex-wrap items-baseline gap-x-1.5"><strong className="text-[29px] leading-none font-bold tracking-tight tabular-nums">{value}</strong>{unit && <span className="text-sm font-medium text-muted">{unit}</span>}</div>
    <div className="mt-3 text-xs text-muted">{detail}</div>
  </div>
}

export function ScopePicker({ catalog, scope, onScope }: { catalog: Catalog; scope: string; onScope: (scope: string) => void }) {
  return <label className="flex flex-wrap items-center gap-2 text-xs font-semibold text-muted">Location
    <select className="field max-w-[200px] text-ink" value={scope} onChange={event => onScope(event.target.value)}>
      <option value="hec">Whole building</option>
      {catalog.floors.map(floor => <optgroup key={floor.id} label={floor.label}>
        <option value={floor.id}>{floor.label} total</option>
        {floor.rooms.map(room => <option key={room.id} value={room.id}>{room.label}</option>)}
      </optgroup>)}
      <option value="dc-lab">12 V DC laboratory bench</option>
    </select>
  </label>
}

function Distribution({ rows, onSelect }: { rows: { id: string; label: string; value: number }[]; onSelect?: (id: string) => void }) {
  const maximum = Math.max(1, ...rows.map(row => row.value))
  return <ul className="space-y-3">
    {rows.map(row => <li key={row.id}>
      <div className="mb-1.5 flex justify-between gap-2 text-xs">
        {onSelect ? <button className="text-left font-semibold text-ink hover:text-jade hover:underline" onClick={() => onSelect(row.id)}>{row.label}</button> : <span>{row.label}</span>}
        <span className="shrink-0 font-medium text-muted tabular-nums">{number(row.value / 1000, 2)} kW</span>
      </div>
      <div aria-hidden="true" className="h-1.5 rounded-full bg-mint"><div className="h-full rounded-full bg-jade/80" style={{ width: `${row.value / maximum * 100}%` }} /></div>
    </li>)}
  </ul>
}

export function loadBreakdown(snapshot: Snapshot, scope: string) {
  const rooms = snapshot.readings.filter(item => item.id === scope && item.loads ||
    item.kind === 'room' && (scope === 'hec' || item.parent_id === scope))
  const loads: Record<string, number> = {}
  for (const room of rooms) for (const [name, watts] of Object.entries(room.loads ?? {})) loads[name] = (loads[name] ?? 0) + watts
  return Object.entries(loads).map(([id, value]) => ({ id, label: id === 'hvac' ? 'Cooling / HVAC' : title(id), value }))
    .sort((a, b) => b.value - a.value)
}

export function Overview({ snapshot, catalog, scope, points, alerts, forecast, today, openTwin, onScope }: {
  snapshot: Snapshot; catalog: Catalog; scope: string; points?: Point[]; alerts?: Alert[]; forecast?: Forecast; today?: number
  openTwin: () => void; onScope: (scope: string) => void
}) {
  const selected = snapshot.readings.find(row => row.id === scope) ?? snapshot.readings[0]
  const building = snapshot.readings[0]
  const peak = points?.reduce<Point | undefined>((best, point) => !best || point.reading.active_power_w > best.reading.active_power_w ? point : best, undefined)
  const period = points?.reduce((sum, point) => sum + point.reading.interval_energy_kwh, 0)
  const floors = [...snapshot.readings.filter(row => row.kind === 'floor')].reverse()
  const rooms = snapshot.readings.filter(row => row.kind === 'room' && (scope === 'hec' || row.parent_id === scope))
  const devices = snapshot.readings.filter(row => row.kind === 'device' && row.online !== undefined)
  const connected = devices.filter(row => row.online && row.profile !== 'network-node').length

  return <div className="space-y-5">
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4 xl:gap-4">
      <Metric label="Live building demand" value={number(building.active_power_w / 1000, 2)} unit="kW" icon={<Zap size={17} />} detail={`Limit ${number(snapshot.demand_limit_w / 1000, 0)} kW`} />
      <Metric label="Building energy today" value={number(today, 2)} unit="kWh" icon={<Bolt size={17} />} detail={`${number(period, 2)} kWh in selected scope and range`} />
      <Metric label="Peak demand in range" value={number(peak ? peak.reading.active_power_w / 1000 : undefined, 2)} unit="kW" icon={<Gauge size={17} />} detail={peak ? `${localTime(peak.timestamp)} ICT · ${selected.label}` : 'Awaiting history'} />
      <Metric label="Active anomalies" value={number(alerts?.length, 0)} icon={<TriangleAlert size={17} />} detail={`${connected} virtual meters online`} />
    </div>
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1.9fr)_minmax(268px,1fr)]">
      <Panel title="Power demand" description={`${selected.label} · 5-minute intervals · local time`} action={<ScopePicker catalog={catalog} scope={scope} onScope={onScope} />}>
        {points ? <TimeChart points={points} /> : <Message>Loading demand history…</Message>}
      </Panel>
      <Panel title="Demand by floor" description="Live power · AC domain" action={<button className="button min-h-8 px-2 py-1 text-xs" onClick={openTwin}>Open twin <ArrowUpRight size={14} /></button>}>
        <Distribution rows={floors.map(row => ({ id: row.id, label: row.label, value: row.active_power_w }))} onSelect={onScope} />
      </Panel>
    </div>
    <div className="grid gap-5 xl:grid-cols-2">
      <Panel title="Energy per interval" description="Energy consumed between samples">{points && <TimeChart points={points} metric="energy" />}</Panel>
      <Panel title="Load categories" description={`${selected.label} · instant power`}>
        {loadBreakdown(snapshot, scope).length > 0 ? <Distribution rows={loadBreakdown(snapshot, scope)} /> : <Message>Choose a building, floor or room with modeled loads.</Message>}
      </Panel>
      <Panel title="Monitored locations" description={`${snapshot.readings.filter(row => row.kind === 'room').length} simulated rooms · ${floors.length} levels · ${points?.length ?? 0} recorded intervals`}>
        {rooms.length ? <Distribution rows={[...rooms].sort((a, b) => b.active_power_w - a.active_power_w).slice(0, 6).map(row => ({ id: row.id, label: row.label, value: row.active_power_w }))} onSelect={onScope} /> : <Message>{selected.label} is selected.</Message>}
      </Panel>
      <Panel title="Actual and forecast" description="Next hour · numerical forecast">
        {forecast?.status === 'ok' && points ? <ForecastChart points={points} forecast={forecast} /> : <Message>Recent samples are needed for a forecast.</Message>}
      </Panel>
    </div>
  </div>
}

export function EnergyDashboard({ row, snapshot, catalog, points, today, openTwin }: {
  row: Reading; snapshot: Snapshot; catalog: Catalog; points?: Point[]; today?: number; openTwin: () => void
}) {
  const peak = points?.length ? Math.max(...points.map(point => point.reading.active_power_w)) : undefined
  const total = points?.reduce((sum, point) => sum + point.reading.interval_energy_kwh, 0)
  const loads = loadBreakdown(snapshot, row.id)
  const meters = catalog.devices.filter(device => device.unit && (row.id === 'hec' ||
    device.location_id === row.id || row.kind === 'floor' &&
    catalog.floors.find(floor => floor.id === row.id)?.rooms.some(room => room.id === device.location_id)))
  const building = snapshot.readings.find(item => item.id === 'hec')!
  const utilization = building.active_power_w / snapshot.demand_limit_w * 100

  return <div className="space-y-5">
    <div className="surface flex flex-wrap items-center justify-between gap-3 p-4">
      <div><h2 className="font-bold">{row.label}</h2><p className="mt-1 text-xs text-muted">{row.domain} · {row.source} · {row.quality}</p></div>
      <button className="button" onClick={openTwin}>Locate in Digital Twin <ArrowUpRight size={15} /></button>
    </div>
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      <Metric label="Current demand" value={number(row.active_power_w / 1000, 2)} unit="kW" detail="Latest sample" icon={<Zap size={17} />} />
      <Metric label="Energy today" value={number(today, 2)} unit="kWh" detail="Ho Chi Minh City time" icon={<Bolt size={17} />} />
      <Metric label="Range peak" value={number(peak === undefined ? undefined : peak / 1000, 2)} unit="kW" detail="Selected range" icon={<Gauge size={17} />} />
      <Metric label="Energy in range" value={number(total, 2)} unit="kWh" detail={points ? points.length + ' recorded samples' : 'Loading history'} icon={<Bolt size={17} />} />
    </div>
    <div className="grid gap-5 xl:grid-cols-2">
      <Panel title="Demand trend" description="Active power · 5-minute intervals">{points ? <TimeChart points={points} /> : <Message>Loading history…</Message>}</Panel>
      <Panel title="Interval consumption" description="Energy used in each 5-minute interval">{points ? <TimeChart points={points} metric="energy" /> : <Message>Loading history…</Message>}</Panel>
      <Panel title="Load composition" description="Live power by load category">{loads.length ? <Distribution rows={loads} /> : <Message>No detailed loads are available for this location.</Message>}</Panel>
      <Panel title="Building demand limit" description="Whole-building AC demand · simulated threshold">
        <div className="mb-2 flex justify-between gap-3 text-sm"><strong>{number(building.active_power_w / 1000, 2)} kW</strong><span className="text-muted">{number(snapshot.demand_limit_w / 1000, 0)} kW limit</span></div>
        <progress aria-label="Building demand as a share of the simulated limit" className="h-2 w-full accent-jade" max={100} value={Math.min(utilization, 100)} />
        <p className={utilization > 100 ? 'text-sm font-bold text-red-700' : 'text-sm text-muted'}>{number(utilization, 0)}% of limit</p>
        <h3 className="mt-5 mb-2 text-sm font-bold">Virtual meters in scope</h3>
        {!meters.length && <p className="text-sm text-muted">No dedicated AC meter for this location.</p>}
        <ul className="divide-y divide-line">{meters.map(device => {
          const reading = snapshot.readings.find(item => item.id === device.id)
          return <li key={device.id} className="flex justify-between gap-2 py-2 text-xs"><span>{device.label}</span><span className={reading?.online === false ? 'font-semibold text-red-700' : 'font-semibold text-muted'}>{reading?.online === false ? 'Offline' : reading?.quality ?? 'Unavailable'}</span></li>
        })}</ul>
      </Panel>
    </div>
  </div>
}

export function ReadingDetails({ row }: { row: Reading }) {
  const measurements = [
    ['Demand', `${number(row.active_power_w / 1000, 3)} kW`], ['Voltage', `${number(row.voltage_v, 1)} V`],
    ['Current', `${number(row.current_a, 2)} A`], ['Power factor', number(row.power_factor, 2)],
    ['Reactive power', row.reactive_power_var === null ? '—' : `${number(row.reactive_power_var, 1)} var`],
    ['Apparent power', row.apparent_power_va === null ? '—' : `${number(row.apparent_power_va, 1)} VA`],
    ['Frequency', row.frequency_hz === null ? '—' : `${number(row.frequency_hz, 1)} Hz`],
    ['Interval energy', `${number(row.interval_energy_kwh, 4)} kWh`],
    ['Cumulative import', `${number(row.cumulative_import_energy_kwh, 3)} kWh`], ['Quality', row.quality],
  ]
  return <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
    {measurements.map(([key, value]) => <div key={key} className="rounded-lg bg-canvas px-3 py-2.5"><dt className="text-xs text-muted">{key}</dt><dd className="mt-1 text-sm font-bold tabular-nums">{value}</dd></div>)}
  </dl>
}

export function Energy({ row, points }: { row: Reading; points?: Point[] }) {
  return <div className="space-y-5">
    <Panel title={row.label} description={`${row.domain} electrical domain · ${row.source}`}><ReadingDetails row={row} /></Panel>
    <div className="grid gap-5 xl:grid-cols-2">
      <Panel title="Active power over time">{points ? <TimeChart points={points} /> : <Message>Loading history…</Message>}</Panel>
      <Panel title="Consumption per interval">{points ? <TimeChart points={points} metric="energy" /> : <Message>Loading history…</Message>}</Panel>
    </div>
    <Panel title="Recent measurements"><div className="overflow-x-auto"><table className="w-full whitespace-nowrap">
      <thead><tr>{['Time (ICT)', 'Power (kW)', 'Interval (kWh)', 'Cumulative (kWh)', 'Quality'].map(value => <th key={value} className="table-cell text-muted">{value}</th>)}</tr></thead>
      <tbody>{points?.slice(-12).reverse().map(({ timestamp, reading }) => <tr key={timestamp}>{[localTime(timestamp), number(reading.active_power_w / 1000, 3), number(reading.interval_energy_kwh, 4), number(reading.cumulative_import_energy_kwh, 4), reading.quality].map((value, index) => <td key={index} className="table-cell tabular-nums">{value}</td>)}</tr>)}</tbody>
    </table></div></Panel>
  </div>
}

export function Environment({ row, points, snapshot }: { row: Reading; points?: Point[]; snapshot: Snapshot }) {
  return <div className="space-y-5">
    <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
      <Metric label="Indoor temperature" value={number(row.temperature_c)} unit="°C" icon={<Thermometer size={16} />} detail={`Outdoor ${number(snapshot.weather.outdoor_temperature_c)} °C · ${row.environment_quality ?? 'aggregate'}`} />
      <Metric label="Indoor humidity" value={number(row.humidity_pct)} unit="%" icon={<Thermometer size={16} />} detail={`Outdoor ${number(snapshot.weather.outdoor_humidity_pct)}%`} />
      <Metric label="Indoor illuminance" value={number(row.illuminance_lux, 0)} unit="lx" icon={<Bolt size={16} />} detail={`Outdoor ${number(snapshot.weather.outdoor_illuminance_lux, 0)} lx`} />
      <Metric label="Estimated occupancy" value={number(row.estimated_occupancy, 0)} icon={<Gauge size={16} />} detail={`Scheduled ${number(row.scheduled_occupancy, 0)}`} />
    </div>
    <Panel title="Motion and occupancy" description="The schedule model estimates occupancy. PIR reports motion.">
      <p className="text-sm text-muted">{row.motion_detected === true ? 'Motion detected' : row.motion_detected === false ? 'No motion in this sample' : 'Motion detail available for individual rooms'}. {row.last_motion_at && `Last motion at ${localTime(row.last_motion_at)} ICT.`}</p>
    </Panel>
    {points && <div className="grid gap-5 xl:grid-cols-2"><Panel title="Temperature history"><TimeChart points={points} metric="temperature" /></Panel>
      <Panel title="Humidity history"><TimeChart points={points} metric="humidity" /></Panel><Panel title="Illuminance history"><TimeChart points={points} metric="lux" /></Panel></div>}
  </div>
}

export function Devices({ revision }: { revision: number }) {
  const devices = useRemote<Catalog['devices']>('devices', revision)
  const transport = useRemote<{ database: string; mqtt: string; modbus: string }>('health')
  const telemetry = useRemote<{ connected: boolean; duplicates: number; rejected: number; dropped: number; buffered: number; messages: { id: string; received_at: string; topic: string; quality: string }[] }>('telemetry', revision)
  return <div className="space-y-5">
    <Panel title="Virtual gateway" description="Raspberry Pi 5 reference · no physical device control">
      <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
        {Object.entries({ Modbus: transport.data?.modbus, MQTT: transport.data?.mqtt, Database: transport.data?.database,
          Connection: telemetry.data ? telemetry.data.connected ? 'Connected' : 'Reconnecting' : undefined,
          Duplicates: telemetry.data?.duplicates, Rejected: telemetry.data?.rejected, Buffered: telemetry.data?.buffered, Dropped: telemetry.data?.dropped }).map(([label, value]) => <div key={label}><dt className="text-muted">{label}</dt><dd className="font-bold">{value ?? '—'}</dd></div>)}
      </dl>
    </Panel>
    <Panel title="Device inventory">
      {devices.error && <Message error>{devices.error}</Message>}
      {devices.data && <div className="overflow-x-auto"><table className="w-full whitespace-nowrap">
        <thead><tr>{['Device', 'Profile', 'Location', 'State', 'Quality'].map(label => <th className="table-cell text-muted" key={label}>{label}</th>)}</tr></thead>
        <tbody>{devices.data.map(row => <tr key={row.id}>{[row.label, row.profile, row.location_id, row.online === false ? 'Offline' : row.online ? 'Online' : 'Virtual', row.quality ?? '—'].map((value, index) => <td key={index} className="table-cell">{value}</td>)}</tr>)}</tbody>
      </table></div>}
    </Panel>
    <Panel title="Recent messages" description="Receive time · local time">
      {telemetry.error && <Message error>{telemetry.error}</Message>}
      {telemetry.data && <ul className="divide-y divide-line text-sm">{telemetry.data.messages.map(message => <li className="flex flex-wrap justify-between gap-2 py-2" key={message.id}><code className="break-all text-xs">{message.topic}</code><span>{message.quality} · {localTime(message.received_at)}</span></li>)}</ul>}
    </Panel>
  </div>
}
