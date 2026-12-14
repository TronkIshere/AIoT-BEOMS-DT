import { Activity, ArrowUpRight, BarChart3, Blocks, Building2, ChartNoAxesCombined, ChevronRight, CircleHelp, Download, Gauge, LayoutDashboard, Menu, Pause, Play, Radio, RotateCcw, ScanLine, StepForward, Thermometer, TriangleAlert, X, Zap } from 'lucide-react'
import { lazy, Suspense, useEffect, useState } from 'react'
import { type Alert, type Catalog, type Forecast, type Point, type Snapshot, api, localDate, localTime, post, publicDemo, useRemote, watchSimulation, wireId } from './api'
import { DataMate, ForecastView, MonitoringView, OptimizationView, Reports } from './Analysis'
import { Message, Panel } from './Charts'
import { Devices, Energy, EnergyDashboard, Environment, Overview, ScopePicker } from './Dashboard'
import { TwinInspector } from './TwinInspector'

const Twin = lazy(() => import('../digital-twin/Twin').then(module => ({ default: module.Twin })))

const sections = [
  { name: 'Workspace', links: [
    { id: 'overview', name: 'Overview', heading: 'Energy overview', icon: LayoutDashboard },
    { id: 'dashboard', name: 'Energy Dashboard', heading: 'Energy dashboard', icon: BarChart3 },
    { id: 'twin', name: 'Digital Twin', heading: 'HEC Digital Twin', icon: Blocks },
    { id: 'energy', name: 'Energy Monitoring', heading: 'Energy monitoring', icon: Zap },
    { id: 'environment', name: 'Environment', heading: 'Environmental monitoring', icon: Thermometer },
    { id: 'devices', name: 'Devices & Gateway', heading: 'Devices and gateway', icon: Radio },
  ] },
  { name: 'Analysis', links: [
    { id: 'forecast', name: 'Forecasting', heading: 'Demand forecasting', icon: ChartNoAxesCombined },
    { id: 'anomalies', name: 'Anomaly Detection', heading: 'Anomaly detection', icon: TriangleAlert },
    { id: 'optimization', name: 'Optimization', heading: 'Energy optimization', icon: Gauge },
    { id: 'datamate', name: 'DataMate', heading: 'EnergyDataMate', icon: CircleHelp },
  ] },
  { name: 'Simulation', links: [
    { id: 'scenarios', name: 'Scenarios', heading: 'Simulation scenarios', icon: ScanLine },
    { id: 'reports', name: 'Reports & Export', heading: 'Reports and export', icon: Download },
  ] },
] as const

const links = sections.flatMap(section => [...section.links])
type View = typeof links[number]['id']
type Command = { action: 'play' | 'pause' | 'step' | 'speed' | 'scenario' | 'reset' | 'replay' | 'live'; speed?: number; seed?: number; scenario?: string; run_id?: string }
const urlView = () => links.find(link => link.id === window.location.hash.slice(1))?.id ?? 'overview'

function ScenarioControls({ catalog, snapshot, command, busy }: { catalog: Catalog; snapshot: Snapshot; command: (value: Command) => void; busy: boolean }) {
  const [scenario, setScenario] = useState(snapshot.scenario)
  const [seed, setSeed] = useState(`${snapshot.seed}`)
  const [replayId, setReplayId] = useState('')
  const runs = useRemote<{ id: string; scenario: string; seed: number; started_at: string }[]>('runs', snapshot.revision)
  return <div className="grid gap-5 xl:grid-cols-[1.3fr_1fr]">
    <Panel title="Start a scenario" description="A new run begins with the chosen seed. Previous runs stay available for replay.">
      <form onSubmit={event => { event.preventDefault(); if (window.confirm('Start a new simulated run with these conditions?')) command({ action: 'scenario', scenario, seed: Number(seed) }) }} className="space-y-3">
        <label className="block text-sm font-semibold">Scenario<select className="field mt-2 block w-full" value={scenario} onChange={event => setScenario(event.target.value)}>{catalog.scenarios.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
        <p className="min-h-10 text-sm text-muted">{catalog.scenarios.find(item => item.id === scenario)?.description}</p>
        <label className="block text-sm font-semibold">Deterministic seed<input className="field mt-2 block w-full" value={seed} min="0" max="2147483647" required type="number" onChange={event => setSeed(event.target.value)} /></label>
        <button className="primary-button" type="submit" disabled={busy}>Load scenario</button>
      </form>
    </Panel>
    <Panel title="Replay saved history" description="Read-only playback of recorded simulation intervals">
      <label className="block text-sm font-semibold">Saved run<select className="field mt-2 block w-full" value={replayId} onChange={event => setReplayId(event.target.value)}>
        <option value="">Select a run</option>{runs.data?.map(run => <option value={run.id} key={run.id}>{catalog.scenarios.find(item => item.id === run.scenario)?.label ?? run.scenario} · seed {run.seed} · {localTime(run.started_at)}</option>)}
      </select></label>
      <div className="mt-4 flex flex-wrap gap-3"><button className="button" disabled={!replayId || busy} onClick={() => command({ action: 'replay', run_id: replayId })}>Open replay</button>
        <button className="button" disabled={!snapshot.status.replay || busy} onClick={() => command({ action: 'live' })}>Return to live run</button></div>
    </Panel>
    <Panel title="Scenario catalog" description={`${catalog.scenarios.length} reproducible scenarios`}>
      <ul className="divide-y divide-line">{catalog.scenarios.map(item => <li key={item.id} className="py-2.5"><button className="text-left text-sm font-semibold text-jade hover:underline" onClick={() => setScenario(item.id)}>{item.label}</button><p className="mt-1 text-xs text-muted">{item.description}</p></li>)}</ul>
    </Panel>
  </div>
}

export function App() {
  const [view, setView] = useState<View>(urlView)
  const [drawer, setDrawer] = useState(false)
  const [scope, setScope] = useState('hec')
  const [selection, setSelection] = useState('hec')
  const [focusRevision, setFocusRevision] = useState(0)
  const [limit, setLimit] = useState(144)
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [stream, setStream] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [reconnect, setReconnect] = useState(0)
  const catalogue = useRemote<Catalog>('catalog', reconnect)
  const catalog = catalogue.data
  const revision = snapshot?.revision ?? 0
  const isScopeView = ['overview', 'dashboard', 'energy', 'environment', 'forecast', 'datamate', 'reports'].includes(view)
  const edge = view === 'twin' ? catalog?.topology.find(item => wireId(item) === selection) : undefined
  const twinScope = edge?.domain === 'DC' ? edge.from : edge?.to ?? selection
  const activeScope = view === 'twin' ? snapshot?.readings.find(row => row.id === twinScope)?.id ?? 'hec' : scope
  const history = useRemote<Point[]>(snapshot && (isScopeView || view === 'twin') ? `energy/history?scope=${activeScope}&limit=${limit}` : null, revision)
  const forecast = useRemote<Forecast>(snapshot && ['overview', 'forecast', 'twin'].includes(view) ? `forecast?scope=${activeScope}` : null, revision)
  const daily = useRemote<Record<string, number>>(snapshot && ['overview', 'dashboard', 'twin'].includes(view) ? 'energy/daily' : null, revision)
  const alerts = useRemote<Alert[]>(snapshot && ['overview', 'twin', 'anomalies'].includes(view) ? 'anomalies' : null, revision)

  useEffect(() => {
    const handler = () => { setView(urlView()); setDrawer(false) }
    window.addEventListener('hashchange', handler)
    return () => window.removeEventListener('hashchange', handler)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const update = (frame: Snapshot) => setSnapshot(current => !current || frame.revision >= current.revision ? frame : current)
    api<Snapshot>('simulation', { signal: controller.signal }).then(frame => {
      update(frame)
      if (publicDemo) setStream(true)
    }).catch((failure: Error) => {
      if (failure.name !== 'AbortError') setError(failure.message)
    })
    const close = watchSimulation(update, setStream)
    return () => { controller.abort(); close() }
  }, [reconnect])

  function goTo(next: View) {
    setView(next)
    setDrawer(false)
    window.location.hash = next
    window.scrollTo(0, 0)
  }

  function focus(id: string) {
    setSelection(id)
    setFocusRevision(previous => previous + 1)
    goTo('twin')
  }

  async function command(value: Command) {
    if (busy) return
    setBusy(true)
    setError('')
    try { setSnapshot(await post<Snapshot>('simulation', value)) }
    catch (failure) { setError((failure as Error).message) }
    finally { setBusy(false) }
  }

  const selected = snapshot?.readings.find(row => row.id === scope) ?? snapshot?.readings[0]
  const section = links.find(link => link.id === view)!
  const scenario = catalog?.scenarios.find(item => item.id === snapshot?.scenario)
  const displayedError = error || catalogue.error || snapshot?.error || history.error || alerts.error || forecast.error
  const frameHistory = history.data?.map(point => ({ timestamp: point.timestamp, readings: [point.reading] }))

  return <div className="min-h-screen lg:grid lg:grid-cols-[222px_minmax(0,1fr)]">
    <a className="sr-only focus:not-sr-only focus:fixed focus:z-50 focus:bg-white focus:p-3" href="#main-content" onClick={event => { event.preventDefault(); document.getElementById('main-content')?.focus() }}>Skip to content</a>
    {drawer && <button aria-label="Close navigation backdrop" className="fixed inset-0 z-20 bg-black/35 lg:hidden" onClick={() => setDrawer(false)} />}
    <aside className={`${drawer ? 'flex' : 'hidden'} fixed inset-y-0 left-0 z-30 w-[222px] flex-col overflow-y-auto bg-naval text-[#eaf4ef] lg:sticky lg:top-0 lg:flex lg:h-screen`} aria-label="Workspace sidebar">
      <div className="flex items-center gap-3 border-b border-white/10 px-4 py-5">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-[#a8ebcd] text-naval"><Building2 size={22} strokeWidth={1.8} /></span>
        <div><div className="text-sm font-bold tracking-wide text-white">HEC Energy</div><div className="mt-0.5 text-xs text-[#a6c2bd]">Research workspace</div></div>
        <button aria-label="Close menu" className="ml-auto rounded p-1 lg:hidden" onClick={() => setDrawer(false)}><X size={18} /></button>
      </div>
      <nav aria-label="Workspace navigation" className="flex-1 space-y-5 px-3 py-5">
        {sections.map(group => <div key={group.name}><p className="mb-2 px-2 text-[10px] font-semibold tracking-[.14em] text-[#a6c2bd] uppercase">{group.name}</p><ul className="space-y-1">
          {group.links.map(link => <li key={link.id}><a href={`#${link.id}`} aria-current={view === link.id ? 'page' : undefined} onClick={event => { event.preventDefault(); goTo(link.id) }} className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-[13px] ${view === link.id ? 'bg-[#234746] font-bold text-[#c5fce7]' : 'font-medium text-[#d2e5df] hover:bg-white/10'}`}><link.icon size={16} strokeWidth={1.8} />{link.name}</a></li>)}
        </ul></div>)}
      </nav>
      <div className="border-t border-white/10 px-5 py-4 text-xs text-[#a6c2bd]"><p className="flex items-center gap-2 font-semibold text-[#ddf2ea]"><Activity size={14} /> Simulation only</p><p className="mt-1">Synthetic telemetry</p></div>
    </aside>
    <div className="min-w-0">
      <header className="border-b border-line bg-white px-4 sm:px-7">
        <div className="mx-auto flex min-h-[58px] max-w-[1600px] items-center justify-between gap-3 text-xs">
          <div className="flex min-w-0 items-center gap-2 text-muted"><button aria-label="Open menu" className="button mr-1 min-h-8 px-2 py-1 lg:hidden" onClick={() => setDrawer(true)}><Menu size={17} /></button><span className="hidden sm:inline">HEC Building</span><ChevronRight className="hidden sm:block" size={13} /><span className="truncate font-semibold text-ink">{section.name}</span></div>
          <div className="flex items-center gap-2 sm:gap-4"><span className="hidden items-center gap-1.5 text-muted sm:flex"><span className={`size-1.5 rounded-full ${stream ? 'bg-emerald-600' : 'bg-amber-600'}`} />{publicDemo ? stream ? 'Browser simulation' : 'Loading simulator' : stream ? 'Data connected' : 'Connecting'}</span><span className="rounded-full bg-mint px-2.5 py-1 text-[10px] font-bold tracking-wide text-jade uppercase">Simulated</span></div>
        </div>
      </header>
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-[1600px] px-4 py-5 outline-none sm:px-7 sm:py-6">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div><p className="mb-1 text-xs font-semibold text-jade">Van Hien University · Original HEC</p><h1 className="text-[29px] leading-tight font-bold tracking-tight sm:text-[33px]">{section.heading}</h1></div>
          {view === 'overview' && <button className="primary-button" onClick={() => focus('hec')}>Explore digital twin <ArrowUpRight size={16} /></button>}
        </div>
        {displayedError && <div className="mb-4"><Message error>{displayedError} <button className="ml-2 underline" onClick={() => { setError(''); setReconnect(value => value + 1) }}>Retry</button></Message></div>}
        {!snapshot || !catalog || !selected ? <Message>Loading the HEC workspace…</Message> : <>
          <div className="surface mb-5 flex flex-wrap items-center justify-between gap-3 px-3.5 py-3 sm:px-4">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"><span className="flex items-center gap-2 font-bold"><BarChart3 size={16} className="text-jade" />{snapshot.status.replay ? 'Replay' : scenario?.label ?? snapshot.scenario}</span><span className="text-muted">{localDate(snapshot.timestamp)} · {localTime(snapshot.timestamp)} ICT</span><span className="rounded-full bg-canvas px-2 py-1 font-semibold text-muted">{snapshot.status.running ? 'Running' : 'Paused'}</span></div>
            <div className="flex flex-wrap gap-1.5"><button className="primary-button min-h-8 px-2.5 py-1 text-xs" onClick={() => command({ action: snapshot.status.running ? 'pause' : 'play' })} disabled={busy}>{snapshot.status.running ? <><Pause size={14} /> Pause</> : <><Play size={14} /> Play</>}</button>
              <button title="Advance one 5-minute interval" className="button min-h-8 px-2 py-1 text-xs" onClick={() => command({ action: 'step' })} disabled={busy}><StepForward size={14} /> Step</button>
              <button title="Restart the simulated run" className="button min-h-8 px-2 py-1 text-xs" onClick={() => { if (window.confirm('Restart the simulated run? Its history will remain available for replay.')) command({ action: 'reset' }) }} disabled={busy}><RotateCcw size={14} /> Reset</button>
              <select className="field px-2 py-1 text-xs" aria-label="Simulation speed" value={snapshot.status.speed} disabled={busy} onChange={event => command({ action: 'speed', speed: Number(event.target.value) })}>{[1, 10, 60, 360].map(value => <option key={value} value={value}>{value}×</option>)}</select></div>
          </div>
          {isScopeView && <div className="mb-4 flex flex-wrap items-center justify-end gap-3">
            {view !== 'overview' && <ScopePicker catalog={catalog} scope={scope} onScope={setScope} />}
            {view !== 'datamate' && <label className="flex items-center gap-2 text-xs font-semibold text-muted">Range<select className="field py-1.5" value={limit} onChange={event => setLimit(Number(event.target.value))}><option value="24">Last 2 hours</option><option value="72">Last 6 hours</option><option value="144">Last 12 hours</option><option value="288">Last 24 hours</option></select></label>}
          </div>}
          {view === 'overview' && <Overview snapshot={snapshot} catalog={catalog} scope={scope} points={history.data} alerts={alerts.data} forecast={forecast.data} today={daily.data?.hec} openTwin={() => focus('hec')} onScope={setScope} />}
          {view === 'dashboard' && <EnergyDashboard row={selected} snapshot={snapshot} catalog={catalog} points={history.data} today={daily.data?.[scope]} openTwin={() => focus(scope)} />}
          {view === 'twin' && <div className={'grid min-w-0 gap-4 ' + (selection === 'hec' ? '' : 'xl:grid-cols-[minmax(0,1fr)_272px]')}>
            <Suspense fallback={<Message>Preparing the interactive scene…</Message>}><Twin floors={catalog.floors} readings={snapshot.readings} selection={selection} onSelect={setSelection} alerts={alerts.data} history={frameHistory} timestamp={snapshot.timestamp} topology={catalog.topology} devices={catalog.devices} focusRevision={focusRevision} dailyEnergy={daily.data} forecast={forecast.data ? { ...forecast.data, scope_id: activeScope } : undefined} /></Suspense>
            <TwinInspector catalog={catalog} snapshot={snapshot} selection={selection} points={history.data} today={daily.data?.[selection]} forecast={forecast.data} alerts={alerts.data} onSelect={focus} />
          </div>}
          {view === 'energy' && <Energy row={selected} points={history.data} />}
          {view === 'environment' && <Environment row={selected} points={history.data} snapshot={snapshot} />}
          {view === 'devices' && <Devices revision={revision} />}
          {view === 'forecast' && <ForecastView result={forecast.data} points={history.data} />}
          {view === 'anomalies' && <MonitoringView alerts={alerts.data} revision={revision} focus={focus} />}
          {view === 'optimization' && <OptimizationView revision={revision} />}
          {view === 'datamate' && <DataMate scope={scope} />}
          {view === 'scenarios' && <ScenarioControls key={`${snapshot.run_id}-${snapshot.status.replay}`} catalog={catalog} snapshot={snapshot} command={command} busy={busy} />}
          {view === 'reports' && <Reports scope={scope} sampleCount={history.data?.length ?? 0} />}
        </>}
        <footer className="mt-6 border-t border-line py-4 text-xs text-muted">HEC energy research simulator · Ho Chi Minh City time (UTC+7)</footer>
      </main>
    </div>
  </div>
}
