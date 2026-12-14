import type { ReactNode } from 'react'
import { type Alert, type Catalog, type Device, type Forecast, type Optimization, type Point, type Snapshot, localDate, localTime, number, title, useRemote, wireId } from './api'
import { loadBreakdown } from './Dashboard'
import { Message, TimeChart } from './Charts'

function Details({ fields }: { fields: [string, ReactNode][] }) {
  return <dl className="space-y-2">{fields.map(([key, value]) => <div key={key} className="flex justify-between gap-3 text-xs">
    <dt className="text-muted">{key}</dt><dd className="text-right font-semibold tabular-nums">{value}</dd>
  </div>)}</dl>
}

export function TwinInspector({ catalog, snapshot, selection, points, today, forecast, alerts, onSelect }: {
  catalog: Catalog; snapshot: Snapshot; selection: string; points?: Point[]; today?: number; forecast?: Forecast
  alerts?: Alert[]; onSelect: (id: string) => void
}) {
  const row = snapshot.readings.find(item => item.id === selection)
  const wire = catalog.topology.find(item => wireId(item) === selection)
  const endpoint = wire && snapshot.readings.find(item => item.id === (wire.domain === 'DC' ? wire.from : wire.to))
  const branchMeter = wire && catalog.devices.find(item => item.location_id === wire.to && item.profile === 'SDM120CTM')
  const device = catalog.devices.find(item => item.id === selection)
  const deviceInfo = useRemote<Device>(device ? 'devices/' + device.id : null, snapshot.revision)
  const gateway = useRemote<{ connected: boolean; buffered: number; dropped: number; rejected: number; messages: { received_at: string; device_id: string }[] }>(
    selection === 'gateway' ? 'telemetry?limit=100' : null, snapshot.revision)
  const inventory = useRemote<Device[]>(selection === 'gateway' ? 'devices' : null, snapshot.revision)
  const transport = useRemote<{ mqtt: string; modbus: string }>(selection === 'gateway' ? 'health' : null)
  const optimization = useRemote<Optimization>(row?.kind === 'room' || selection === 'hec' ? 'optimization' : null, snapshot.revision)
  const floor = catalog.floors.find(item => item.id === (row?.parent_id ?? device?.location_id))
  const roomList = row?.kind === 'floor' ? snapshot.readings.filter(item => item.kind === 'room' && item.parent_id === row.id)
    .sort((a, b) => b.active_power_w - a.active_power_w) : []
  const scopedAlerts = alerts?.filter(item => selection === 'hec' || item.scope_id === selection || roomList.some(room => room.id === item.scope_id))
  const peak = points?.length ? Math.max(...points.map(point => point.reading.active_power_w)) : undefined
  const forecastW = forecast?.status === 'ok' ? forecast.points[0]?.active_power_w : undefined
  const recommendations = optimization.data?.recommendations.filter(item => selection === 'hec' || item.scope_id === selection).slice(0, 2) ?? []
  const format = (value?: number | null, unit = '', digits = 1) => value == null ? 'Unavailable' : number(value, digits) + unit
  const schedule = catalog.schedules[snapshot.scenario === 'exam' ? 'exam' : 'normal']
  const heartbeat = gateway.data?.messages.find(item => item.device_id === 'gateway')

  return <aside aria-label="Selected object details" className="surface min-w-0 self-start p-4">
    <p className="text-[10px] font-bold tracking-wide text-jade uppercase">{wire ? 'Electrical branch' : row?.kind === 'lab' ? 'DC laboratory' : title(row?.kind ?? device?.profile ?? 'Selection')}</p>
    <h2 className="mt-1 mb-3 text-base font-bold tracking-tight">{row?.label ?? device?.label ?? (wire ? wire.from + ' → ' + wire.to : title(selection))}</h2>
    {row && <>
      <Details fields={[
        ['ID', row.id], ...(floor ? [['Location', floor.label] as [string, string]] : []),
        ['Demand', format(row.active_power_w / 1000, ' kW', 2)], ['Energy today', format(today, ' kWh', 3)],
        ['Source', row.source], ['Quality', row.quality], ['Simulated at', localDate(snapshot.timestamp) + ' · ' + localTime(snapshot.timestamp) + ' ICT'],
      ]} />
      {row.kind === 'building' && <div className="mt-4 border-t border-line pt-3"><Details fields={[
        ['Month in this run', format(row.monthly_import_energy_kwh, ' kWh', 2)], ['Peak in range', format(peak === undefined ? undefined : peak / 1000, ' kW')],
        ['Monitored levels', catalog.floors.length], ['Configured rooms', catalog.floors.reduce((sum, item) => sum + item.rooms.length, 0)],
        ['Usable readings', snapshot.readings.filter(item => item.quality === 'GOOD').length + ' / ' + snapshot.readings.length],
      ]} /></div>}
      {!!roomList.length && <div className="mt-4 border-t border-line pt-3"><h3 className="mb-2 text-xs font-bold">Rooms by demand</h3><ul className="space-y-2 text-xs">{roomList.map(item => <li key={item.id} className="flex justify-between gap-2">
        <button className="text-left font-semibold text-jade hover:underline" onClick={() => onSelect(item.id)}>{item.label}</button><span>{format(item.active_power_w / 1000, ' kW', 2)}</span>
      </li>)}</ul></div>}
      {row.kind === 'room' && <div className="mt-4 grid gap-3 border-t border-line pt-3">
        <Details fields={[
          ['Space type', title(row.room_kind ?? 'room')], ['Interval energy', format(row.interval_energy_kwh, ' kWh', 4)],
          ['Voltage', format(row.voltage_v, ' V')], ['Current', format(row.current_a, ' A', 2)], ['Power factor', format(row.power_factor, '', 2)],
          ['Hours', snapshot.scenario === 'weekend' || snapshot.scenario === 'holiday' ? 'Restricted schedule' : typeof schedule === 'object' ? schedule.start + '–' + schedule.end : 'Unavailable'],
          ['Scheduled occupancy', format(row.scheduled_occupancy, '', 0)], ['Estimated occupants', format(row.estimated_occupancy, '', 0)],
        ]} />
        <details className="rounded-lg bg-canvas p-2.5 text-xs" open>
          <summary className="mb-2 cursor-pointer font-bold">Environmental sensors</summary>
          <Details fields={[
            ['Temperature', format(row.temperature_c, ' °C')], ['Humidity', format(row.humidity_pct, '%')],
            ['Illuminance', format(row.illuminance_lux, ' lx', 0)], ['Motion', row.motion_detected == null ? 'Unavailable' : row.motion_detected ? 'Detected' : 'Not detected'],
            ['Sensor quality', row.environment_quality ?? 'Unavailable'],
          ]} />
        </details>
        <details className="rounded-lg bg-canvas p-2.5 text-xs"><summary className="mb-2 cursor-pointer font-bold">Connected loads</summary>
          <Details fields={loadBreakdown(snapshot, row.id).map(item => [item.label, format(item.value, ' W', 0)])} />
        </details>
        {points && points.length > 1 && <details className="rounded-lg bg-canvas p-2.5 text-xs"><summary className="mb-2 cursor-pointer font-bold">Interval history</summary><TimeChart points={points.slice(-24)} metric="energy" /></details>}
      </div>}
      {(row.kind === 'device' || row.kind === 'lab') && <div className="mt-4 border-t border-line pt-3"><Details fields={[
        ['Profile', device?.profile ?? row.domain], ['AC/DC', row.domain], ['Unit', device?.unit ?? '—'],
        ['Voltage', format(row.voltage_v, ' V')], ['Current', format(row.current_a, ' A', 2)], ['Frequency', format(row.frequency_hz, ' Hz')],
        ['Reactive', format(row.reactive_power_var, ' var')], ['Apparent', format(row.apparent_power_va, ' VA')], ['PF', format(row.power_factor, '', 2)],
        ['Phase current', row.phase_current_a.length ? row.phase_current_a.map(value => number(value, 2)).join(' / ') + ' A' : 'Unavailable'],
        ['Cumulative import', format(row.cumulative_import_energy_kwh, ' kWh', 3)],
        ['Communication', deviceInfo.data?.online === false ? 'Offline' : deviceInfo.data?.online ? 'Online' : 'Virtual'],
        ['Last valid poll', deviceInfo.data?.last_successful_poll ? localTime(deviceInfo.data.last_successful_poll) + ' ICT' : 'Unavailable'],
      ]} /></div>}
      <div className="mt-4 border-t border-line pt-3"><Details fields={[
        ['Next forecast interval', format(forecastW === undefined ? undefined : forecastW / 1000, ' kW', 2)],
        ['Active alerts', scopedAlerts?.length ?? '—'],
      ]} />
        {scopedAlerts?.length ? <ul className="mt-2 space-y-2 text-xs text-muted">{scopedAlerts.slice(0, 3).map(alert => <li key={alert.id}>{alert.message}</li>)}</ul> : null}
        {recommendations.length ? <ul className="mt-2 space-y-2 text-xs text-muted">{recommendations.map((item, index) => <li key={index}>{String(item.message)}</li>)}</ul> : null}
      </div>
    </>}
    {selection === 'gateway' && <Details fields={[
      ['Reference device', 'Raspberry Pi 5'], ['Modbus', transport.data?.modbus ?? '—'], ['MQTT', transport.data?.mqtt ?? '—'],
      ['Connection', gateway.data ? gateway.data.connected ? 'Connected' : 'Reconnecting' : '—'],
      ['Online virtual meters', inventory.data?.filter(item => item.online).length ?? '—'],
      ['Last heartbeat', heartbeat ? localTime(heartbeat.received_at) + ' ICT' : 'Unavailable'],
      ['Buffered', gateway.data?.buffered ?? '—'], ['Dropped', gateway.data?.dropped ?? '—'], ['Rejected', gateway.data?.rejected ?? '—'],
    ]} />}
    {wire && <Details fields={[
      ['Branch ID', selection], ['Parent', wire.from], ['Connected load', endpoint?.label ?? wire.to],
      ['Domain', wire.domain], ['Phase', wire.domain === 'DC' ? 'DC' : (endpoint?.phase_current_a.length ?? 0) === 3 ? '3-phase' : 'Single phase'],
      ['Coverage', branchMeter ? branchMeter.profile + ' branch meter' : endpoint?.kind === 'room' ? 'Upstream virtual meter' : 'Virtual profile'],
      ['Modeled load', format(wire.domain === 'DC' ? endpoint?.loads?.[wire.to === 'led-12v' ? 'led' : 'fan'] : endpoint?.active_power_w, ' W', 1)],
      ['Source', 'SIMULATED'], ['Quality', endpoint?.quality ?? 'Unavailable'],
    ]} />}
    {!row && !device && !wire && <Message>Measurements are unavailable for this selection.</Message>}
  </aside>
}
