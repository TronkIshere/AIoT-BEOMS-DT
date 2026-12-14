import { Component, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react'
import { addAfterEffect, Canvas, useFrame, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import { Box, Focus, Maximize, MousePointer2, RotateCcw, Search, X } from 'lucide-react'
import { MathUtils, OrthographicCamera, Vector3 } from 'three'
import { BASEMENT, DEPTH, EXPLODED_GAP, STOREY, WIDTH, floorPosition, type Point } from './architecture'
import { FloorModel, Stage, targetCenter, targetFloor, type Mode } from './electrical'
import { HARDWARE, Hardware, type HardwareId } from './Hardware'
import { dailyTotals, METRICS, priorityAlerts, schematicTopology, signal, STATES, type Alert, type Device, type Edge, type Floor, type ForecastSummary, type Frame, type Metric, type Reading } from './telemetry'
import { wireId } from '../workspace/api'
import './twin.css'

export type { Alert, Device, Edge, Floor, ForecastSummary, Frame, Reading } from './telemetry'

const MODES: { id: Mode; name: string }[] = [
  { id: 'architecture', name: 'Architecture' }, { id: 'electrical', name: 'Electrical' },
  { id: 'floor', name: 'Floor' }, { id: 'exploded', name: 'Exploded' },
  { id: 'xray', name: 'X-Ray' }, { id: 'heatmap', name: 'Heatmap' },
  { id: 'monitoring', name: 'Monitoring' }, { id: 'hardware', name: 'Hardware' },
]
const PRESETS: Record<string, { label: string; direction: Point }> = {
  iso: { label: 'Isometric', direction: [.65, .35, 1] },
  front: { label: 'Front', direction: [0, .008, 1] },
  rear: { label: 'Rear', direction: [0, .008, -1] },
  left: { label: 'Left side', direction: [-1, .025, 0] },
  right: { label: 'Right side', direction: [1, .025, 0] },
  top: { label: 'Top', direction: [0, 1, .001] },
}
const EMPTY_DEVICES: Device[] = []
type CameraCommand = { preset: string; focusId: string; revision: number }
type Bounds = { at: Point; size: Point }
type TwinProps = {
  floors: readonly Floor[]
  readings: readonly Reading[]
  selection: string
  onSelect: (id: string) => void
  alerts?: readonly Alert[]
  history?: readonly Frame[]
  timestamp?: string
  focusRevision?: number
  topology?: readonly Edge[]
  devices?: readonly Device[]
  forecast?: ForecastSummary
  dailyEnergy?: Readonly<Record<string, number>>
}

function framing(mode: Mode, floor: Floor | undefined, id: string, devices: readonly Device[]): Bounds {
  if (mode === 'hardware') return { at: [0, 1.8, 0], size: [19, 4, 19] }
  if (floor && ((!id && mode === 'floor') || floor.id === id)) {
    return { at: [0, floorPosition(floor.level, mode === 'exploded') + 1.55, 0], size: [WIDTH + 2, 3.8, DEPTH + 2] }
  }
  if (floor && id && id !== 'hec') return { at: targetCenter(id, floor, mode, devices), size: [34, 7, 16] }
  const bottom = mode === 'architecture' ? -.2 : BASEMENT - .3
  const top = 8 * STOREY + 1.1 + (mode === 'exploded' ? EXPLODED_GAP * 7 : 0)
  return { at: [0, (bottom + top) / 2, 0], size: [WIDTH + 3.2, top - bottom, DEPTH + 2.2] }
}

function CameraRig({ command, bounds, reducedMotion }: { command: CameraCommand; bounds: Bounds; reducedMotion: boolean }) {
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null)
  const { camera, size, invalidate } = useThree()
  const desired = useRef<{ target: Vector3; position: Vector3; zoom: number } | null>(null)
  const [targetX, targetY, targetZ] = bounds.at
  const [width, height, depth] = bounds.size
  const initialized = useRef(false)

  useLayoutEffect(() => {
    const orbit = controls.current
    if (!orbit || !(camera instanceof OrthographicCamera)) return
    const direction = new Vector3(...PRESETS[command.preset].direction).normalize()
    const target = new Vector3(targetX, targetY, targetZ)
    const right = new Vector3(0, 1, 0).cross(direction).normalize()
    const up = direction.clone().cross(right)
    const projection = (axis: Vector3) => Math.abs(axis.x) * width + Math.abs(axis.y) * height + Math.abs(axis.z) * depth
    const zoom = .83 * Math.min(size.width / projection(right), size.height / projection(up))
    const position = target.clone().addScaledVector(direction, 123)
    if (!initialized.current || reducedMotion || camera.position.clone().sub(orbit.target).normalize().dot(direction) < -.6) {
      desired.current = null
      camera.position.copy(position)
      camera.zoom = zoom
      orbit.target.copy(target)
      camera.updateProjectionMatrix()
      orbit.update()
      initialized.current = true
    } else {
      desired.current = { position, target, zoom }
    }
    invalidate()
  }, [camera, command, width, height, depth, targetX, targetY, targetZ, reducedMotion, invalidate, size.width, size.height])

  useFrame((_, delta) => {
    const goal = desired.current
    const orbit = controls.current
    if (!goal || !orbit || !(camera instanceof OrthographicCamera)) return
    const alpha = 1 - Math.exp(-10 * Math.min(.05, delta))
    camera.position.lerp(goal.position, alpha)
    orbit.target.lerp(goal.target, alpha)
    camera.zoom = MathUtils.lerp(camera.zoom, goal.zoom, alpha)
    if (camera.position.distanceToSquared(goal.position) < .002 && Math.abs(camera.zoom - goal.zoom) < .008) {
      camera.position.copy(goal.position)
      orbit.target.copy(goal.target)
      camera.zoom = goal.zoom
      desired.current = null
    } else {
      invalidate()
    }
    camera.updateProjectionMatrix()
    orbit.update()
  })

  return <OrbitControls ref={controls} makeDefault enableDamping={!reducedMotion} dampingFactor={.14}
    minZoom={1.85} maxZoom={76} minPolarAngle={.001} maxPolarAngle={Math.PI * .59}
    onStart={() => { desired.current = null }} />
}

function SceneStatistics({ report }: { report: (calls: number, geometries: number, pixelRatio: number) => void }) {
  const gl = useThree(state => state.gl)
  useEffect(() => addAfterEffect(() => {
    const { calls, frame } = gl.info.render
    if (frame > 0) report(calls, gl.info.memory.geometries, gl.getPixelRatio())
  }), [gl, report])
  return null
}

class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    return this.state.failed
      ? <div className="hec-twin__unavailable" role="status">The 3D renderer is unavailable. Use the floor and object controls to inspect telemetry.</div>
      : this.props.children
  }
}

function SceneLights({ mode, hardware }: { mode: Mode; hardware: HardwareId }) {
  const { gl, invalidate } = useThree()
  const room = mode === 'hardware'
  const exterior = mode === 'architecture'
  const shadowWidth = room ? 14 : 48
  useLayoutEffect(() => {
    gl.shadowMap.autoUpdate = false
    gl.shadowMap.needsUpdate = exterior || room
    invalidate()
    return () => { gl.shadowMap.autoUpdate = true }
  }, [exterior, gl, hardware, invalidate, room])
  return <>
    <hemisphereLight args={['#ffffff', '#a2b6b4', 1.86]} />
    <directionalLight position={[-29, 57, 43]} color="#fff8ed" intensity={2.18} castShadow={exterior || room}
      shadow-mapSize={[1024, 1024]} shadow-camera-left={-shadowWidth} shadow-camera-right={shadowWidth}
      shadow-camera-top={49} shadow-camera-bottom={-35} shadow-camera-far={160} shadow-bias={-.00025} shadow-normalBias={.045} />
    <directionalLight position={[31, 28, -30]} intensity={.48} color="#d5f7fa" />
  </>
}

export function Twin({ floors, readings, selection, onSelect, alerts, history, timestamp, focusRevision, topology, devices = EMPTY_DEVICES, forecast, dailyEnergy }: TwinProps) {
  const [mode, setMode] = useState<Mode>('architecture')
  const [metric, setMetric] = useState<Metric>('power')
  const [hardware, setHardware] = useState<HardwareId>('sdm630')
  const [command, setCommand] = useState<CameraCommand>({ preset: 'iso', focusId: '', revision: 0 })
  const [hovered, setHovered] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [reducedMotion, setReducedMotion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const viewport = useRef<HTMLDivElement>(null)
  const focusSequence = useRef(focusRevision)
  const layerData = useMemo(() => ({
    readings: new Map(readings.map(reading => [reading.id, reading])),
    alerts: priorityAlerts(alerts),
    daily: dailyEnergy ? new Map(Object.entries(dailyEnergy)) : dailyTotals(timestamp, history),
    topology: topology ?? schematicTopology(floors),
    devices,
  }), [alerts, dailyEnergy, devices, floors, history, readings, timestamp, topology])

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReducedMotion(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  const selectedWire = layerData.topology.find(edge => wireId(edge) === selection)
  const focusedId = selectedWire ? selectedWire.domain === 'DC' ? selectedWire.from : selectedWire.to : selection
  const focusedFloor = targetFloor(focusedId, floors, devices)
  const isolated = focusedFloor ?? floors.find(floor => floor.id === 'f1') ?? floors[0]
  const commandFloor = mode === 'floor' ? isolated : targetFloor(command.focusId, floors, devices)
  const bounds = framing(mode, commandFloor, command.focusId, devices)
  const selectedName = selectedWire ? selectedWire.domain + ' branch' : devices.find(device => device.id === selection)?.label
    ?? focusedFloor?.rooms.find(room => room.id === selection)?.label
    ?? (selection.startsWith('meter-') && focusedFloor ? focusedFloor.label + ' meter' : focusedFloor?.label)
    ?? 'HEC Building'
  const roomResults = floors.flatMap(floor => floor.rooms.map(room => ({ id: room.id, label: floor.label + ' · ' + room.label })))
  const branchResults = ['electrical', 'exploded', 'xray', 'monitoring'].includes(mode)
    ? layerData.topology.map(edge => ({ id: wireId(edge), label: edge.domain + ' · ' + edge.from + ' → ' + edge.to })) : []
  const resultOptions = [...roomResults, ...devices.map(device => ({ id: device.id, label: device.label })), ...branchResults]
  const results = resultOptions.filter(item => (item.label + ' ' + item.id).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())).slice(0, 10)

  const focus = (id: string) => {
    const floor = targetFloor(id, floors, devices)
    if (floor && id !== floor.id) setMode(current => current === 'architecture' || current === 'hardware' ? 'xray' : current)
    setCommand(current => ({ preset: 'iso', focusId: id, revision: current.revision + 1 }))
  }
  useEffect(() => {
    if (focusRevision === undefined || focusSequence.current === focusRevision) return
    focusSequence.current = focusRevision
    const floor = targetFloor(selection, floors, devices)
    if (floor && selection !== floor.id) setMode(current => current === 'architecture' || current === 'hardware' ? 'xray' : current)
    setCommand(current => ({ preset: 'iso', focusId: selection, revision: current.revision + 1 }))
  }, [focusRevision, selection, floors, devices])

  function changeMode(next: Mode) {
    setHovered('')
    if (next === 'hardware') {
      const profile = devices.find(device => device.id === selection)?.profile
      if (profile === 'SDM630MCT' || selection === 'mdb') setHardware('sdm630')
      if (profile === 'SDM120CTM' || selection === 'branch-f2-class-a') setHardware('sdm120')
      if (profile === 'INA226' || selection === 'dc-lab') setHardware('ina226')
      if (profile === 'gateway' || selection === 'gateway') setHardware('pi')
    }
    setMode(next)
    setCommand(current => ({ ...current, focusId: '', revision: current.revision + 1 }))
  }

  function selectFloor(floor: Floor) {
    onSelect(floor.id)
    if (mode === 'architecture' && floor.level < 1) changeMode('floor')
    else if (mode === 'floor') setCommand(current => ({ ...current, focusId: '', revision: current.revision + 1 }))
  }

  function chooseResult(id: string) {
    setSearchOpen(false)
    setQuery('')
    onSelect(id)
    const edge = layerData.topology.find(item => wireId(item) === id)
    focus(edge ? edge.domain === 'DC' ? edge.from : edge.to : id)
  }

  function reset() {
    setCommand(current => ({ preset: 'iso', focusId: '', revision: current.revision + 1 }))
  }

  const legends = mode === 'monitoring' ? [STATES.anomaly, STATES.warning, STATES.unknown, STATES.offline]
    : mode === 'electrical' ? [STATES.energized, STATES.high, STATES.warning, STATES.anomaly, STATES.off, STATES.offline, STATES.unknown] : []
  const hardwareInfo = HARDWARE[hardware]
  const buildingAlert = layerData.alerts.get('hec')
  const buildingState = signal(layerData.readings.get('hec'), buildingAlert)
  const forecastScope = forecast?.scope_id ?? 'hec'
  const currentPower = layerData.readings.get(forecastScope)?.active_power_w
  const forecastPeak = Math.max(-Infinity, ...(forecast?.points.map(point => point.active_power_w) ?? []))
  return <section className="hec-twin" aria-label="HEC 3D digital twin">
    <div className="hec-twin__modes" role="group" aria-label="Visualization mode">
      {MODES.map(item => <button key={item.id} type="button" aria-pressed={mode === item.id} onClick={() => changeMode(item.id)}>{item.name}</button>)}
    </div>
    <div className="hec-twin__viewport" ref={viewport} data-testid="twin-viewport" data-mode={mode} data-selection={selection}>
      <SceneBoundary>
        <Canvas orthographic camera={{ position: [65, 54, 100], zoom: 8, near: .1, far: 430 }}
          dpr={[1, 1.5]} shadows frameloop="demand" gl={{ alpha: true, antialias: true, powerPreference: 'high-performance' }}
          onPointerMissed={() => { if (mode !== 'hardware') onSelect('hec') }}
          fallback={<div className="hec-twin__unavailable">WebGL is unavailable. Select a floor or room using the controls.</div>}>
          <CameraRig command={command} bounds={bounds} reducedMotion={reducedMotion} />
          <SceneStatistics report={(calls, geometries, dpr) => {
            const dataset = viewport.current?.dataset
            if (!dataset) return
            if (dataset.drawCalls !== String(calls)) dataset.drawCalls = String(calls)
            if (dataset.geometries !== String(geometries)) dataset.geometries = String(geometries)
            if (dataset.dpr !== String(dpr)) dataset.dpr = String(dpr)
          }} />
          <SceneLights mode={mode} hardware={hardware} />
          {mode === 'hardware' ? <Hardware id={hardware} /> : <>
            <Stage mode={mode} />
            {floors.map(floor => {
              if ((mode === 'architecture' && floor.level < 1) || (mode === 'floor' && floor !== isolated)) return null
              return <FloorModel key={floor.id} floor={floor} mode={mode} metric={metric} data={layerData}
                selected={selection} reducedMotion={reducedMotion} onSelect={onSelect} onHover={setHovered}
                detached={mode === 'exploded' || mode === 'floor'} />
            })}
          </>}
        </Canvas>
      </SceneBoundary>
      <div className="hec-twin__view-label"><Box size={15} aria-hidden="true" />
        <span>{mode === 'hardware' ? 'Virtual hardware' : mode === 'floor' ? isolated?.label : 'HEC · ' + PRESETS[command.preset].label}</span>
      </div>
      {mode === 'monitoring' && buildingAlert && <button type="button" className="hec-twin__building-alert"
        style={{ borderColor: STATES[buildingState].color }} onClick={() => chooseResult('hec')}>
        HEC · {STATES[buildingState].label}
      </button>}
      {mode !== 'hardware' && <div className="hec-twin__floors" role="group" aria-label="Select floor">
        {[...floors].sort((a, b) => b.level - a.level).map(floor => <button key={floor.id} type="button"
          aria-label={'Select ' + floor.label} title={floor.label} aria-pressed={mode === 'floor' ? isolated === floor : focusedFloor === floor}
          onClick={() => selectFloor(floor)}>{floor.level < 1 ? 'B1' : 'L' + floor.level}</button>)}
      </div>}
      {hovered && <output className="hec-twin__hover"><MousePointer2 size={13} aria-hidden="true" />{hovered}</output>}
      {mode === 'architecture' && <div className="hec-twin__orientation" aria-hidden="true"><span>↑</span>FRONT · NGUYỄN VĂN LINH</div>}
    </div>
    {mode === 'heatmap' && <div className="hec-twin__legend hec-twin__legend--heat">
      <label>Energy metric <select value={metric} onChange={event => setMetric(event.target.value as Metric)}>
        {Object.entries(METRICS).map(([id, option]) => <option key={id} value={id}>{option.label}</option>)}
      </select></label>
      <span>{metric === 'severity' ? 'None' : '0'}</span><span className="hec-twin__ramp" aria-hidden="true" />
      <span>{metric === 'severity' ? 'High' : METRICS[metric].maximum + ' ' + METRICS[metric].unit}</span>
      <span><i style={{ background: '#8b9ca3' }} />Unavailable</span>
    </div>}
    {legends.length > 0 && <div className="hec-twin__legend" aria-label={mode === 'electrical' ? 'Electrical states' : 'Monitoring states'}>
      {legends.map(item => <span key={item.label}><i style={{ background: item.color }} />{item.label}</span>)}
      {mode === 'monitoring' && typeof currentPower === 'number' && forecastPeak > currentPower &&
        <button type="button" className="hec-twin__forecast" onClick={() => chooseResult(forecastScope)}>Forecast peak {(forecastPeak / 1000).toFixed(1)} kW</button>}
    </div>}
    {mode === 'hardware' && <div className="hec-twin__legend">
      <label>Device <select value={hardware} onChange={event => {
        const id = event.target.value as HardwareId
        setHardware(id)
        const option = HARDWARE[id]
        if ('id' in option) onSelect(option.id)
      }}>
        {Object.entries(HARDWARE).map(([id, item]) => <option key={id} value={id}>{item.label}</option>)}
      </select></label><span>{hardwareInfo.detail}</span>
    </div>}
    <div className="hec-twin__tools">
      <div className="hec-twin__tools-group">
        <label><span className="hec-twin__sr">Camera view</span>
          <select value={command.preset} onChange={event => setCommand({ preset: event.target.value, focusId: '', revision: command.revision + 1 })}>
            {Object.entries(PRESETS).map(([id, preset]) => <option key={id} value={id}>{preset.label}</option>)}
          </select>
        </label>
        <button type="button" aria-label="Fit building" title="Fit building" onClick={() => setCommand(current => ({ ...current, focusId: '', revision: current.revision + 1 }))}><Maximize size={15} aria-hidden="true" /></button>
        <button type="button" aria-label="Focus selection" title="Focus selection" onClick={() => focus(focusedId)}><Focus size={15} aria-hidden="true" /></button>
        <button type="button" aria-label="Reset camera" title="Reset camera" onClick={reset}><RotateCcw size={15} aria-hidden="true" /></button>
      </div>
      <div className="hec-twin__tools-group hec-twin__tools-group--selection">
        <button type="button" title="Select building" onClick={() => onSelect('hec')}>HEC</button>
        {focusedFloor && <><span aria-hidden="true">/</span><button type="button" onClick={() => selectFloor(focusedFloor)}>{focusedFloor.label}</button></>}
        {selection !== 'hec' && focusedFloor?.id !== selection && <><span aria-hidden="true">/</span><span title={selectedName}>{selectedName}</span></>}
        <button type="button" className="hec-twin__search-button" aria-label="Find room or device" aria-expanded={searchOpen} onClick={() => setSearchOpen(value => !value)}>
          {searchOpen ? <X size={16} aria-hidden="true" /> : <Search size={16} aria-hidden="true" />}
        </button>
      </div>
    </div>
    {searchOpen && <form className="hec-twin__search" onSubmit={event => { event.preventDefault(); if (results[0]) chooseResult(results[0].id) }}>
      <label>Find room or device <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Room name or ID" /></label>
      {results.length ? <ul>{results.map(item => <li key={item.id}><button type="button" onClick={() => chooseResult(item.id)}>{item.label}</button></li>)}</ul>
        : <p>No matching rooms or devices.</p>}
    </form>}
    <p className="hec-twin__note">{mode === 'electrical' ? 'Illustrative single-line routing · AC branches and separate DC bench'
      : mode === 'exploded' ? 'Separated floor groups · riser gaps indicate schematic connections'
      : mode === 'hardware' ? 'Illustrative device geometry · simulation only'
      : 'Drag to orbit · right-drag to pan · scroll to zoom · illustrative floor layouts'}</p>
  </section>
}
