import { useMemo, useRef, type ReactNode } from 'react'
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import { Color, EdgesGeometry, MathUtils, Quaternion, Vector3, type Group } from 'three'
import { wireId } from '../workspace/api'
import { Architecture, BASEMENT, CUBE, DEPTH, Solid, STOREY, WIDTH, floorPosition, spacesForLevel, type Point } from './architecture'
import { heatColor, heatValue, signal, STATES, type Alert, type Device, type Edge, type Floor, type Metric, type Reading } from './telemetry'

export type Mode = 'architecture' | 'electrical' | 'floor' | 'exploded' | 'xray' | 'heatmap' | 'monitoring' | 'hardware'
const edgesGeometry = new EdgesGeometry(CUBE)
const riserX = -28.4
const riserZ = 9.0
const riserHeight = 2.0
const meterPoint: Point = [-24.8, riserHeight, riserZ]
const b1Devices: Record<string, Point> = {
  substation: [-28.4, .91, 6.6], mdb: [-23.65, .91, 6.6], gateway: [-19.25, .91, 6.6],
}
const specialDevices: Record<string, Point> = {
  'branch-f2-class-a': [-18, riserHeight, 5.4],
  'dc-lab': [29, 1.05, -6.6],
}
const deviceLabels: Record<string, string> = {
  substation: 'Incoming supply', mdb: 'Main distribution board', gateway: 'Virtual gateway',
  'dc-lab': 'DC lab bench', 'branch-f2-class-a': 'Classroom branch meter',
}
const vertical = new Vector3(0, 1, 0)
const roomColors: Record<string, string> = {
  classroom: '#80abb2', lab: '#8da0ba', library: '#a79bb4', office: '#8db0ab',
  parking: '#8d9da7', electrical: '#9b8880', services: '#b5a581',
  corridor: '#a8b9b8', lobby: '#88a9a6', hall: '#78a8a8',
}

export function targetFloor(id: string, floors: readonly Floor[], devices: readonly Device[] = []) {
  const location = devices.find(device => device.id === id)?.location_id ?? id
  return floors.find(floor => [id, location].includes(floor.id)
    || id === 'meter-' + floor.id
    || floor.rooms.some(room => room.id === id || room.id === location)
    || (['substation', 'mdb', 'gateway'].includes(id) && floor.level < 1)
    || ((id === 'dc-lab' || id === 'branch-f2-class-a') && floor.level === 2))
}

export function targetCenter(id: string, floor: Floor, mode: Mode, devices: readonly Device[] = []): Point {
  const index = floor.rooms.findIndex(room => room.id === id || room.id === devices.find(device => device.id === id)?.location_id)
  const room = spacesForLevel(floor.level)[index]
  const local = b1Devices[id] ?? specialDevices[id] ?? (id === 'meter-' + floor.id ? meterPoint : room?.at ?? [0, 1.4, 0])
  return [local[0], local[1] + floorPosition(floor.level, mode === 'exploded'), local[2]]
}

function Outline({ at, size, color = '#095b68' }: { at: Point; size: Point; color?: string }) {
  return <lineSegments geometry={edgesGeometry} position={at} scale={size} renderOrder={4}>
    <lineBasicMaterial color={color} toneMapped={false} depthTest={false} />
  </lineSegments>
}

function Pickable({ id, label, onSelect, onHover, children, active = true }: {
  id: string; label: string; onSelect: (id: string) => void; onHover: (label: string) => void; children: ReactNode; active?: boolean
}) {
  const report = (event: ThreeEvent<PointerEvent>, next: string) => {
    event.stopPropagation()
    onHover(next)
  }
  return <group name={id}
    onClick={active ? event => {
      event.stopPropagation()
      if (event.delta <= 6) onSelect(id)
    } : undefined}
    onPointerOver={active ? event => report(event, label) : undefined}
    onPointerOut={active ? event => report(event, '') : undefined}>
    {children}
  </group>
}

function routePieces(points: Point[]) {
  return points.slice(1).flatMap((end, index) => {
    const from = new Vector3(...points[index])
    const to = new Vector3(...end)
    const length = from.distanceTo(to)
    if (length < .001) return []
    const midpoint = from.clone().lerp(to, .5)
    const direction = to.sub(from).normalize()
    return [{ at: midpoint, direction, length, rotation: new Quaternion().setFromUnitVectors(vertical, direction) }]
  })
}

function Trace({ points, color, selected, id, edge, state, reading, roomId }: {
  points: Point[]; color: string; selected: boolean; id: string; edge: Edge
  state: keyof typeof STATES; reading?: Reading; roomId?: string
}) {
  const pieces = routePieces(points)
  const thickness = selected ? .29 : .19
  const dashed = ['off', 'offline', 'unknown'].includes(state)
  const meterId = edge.to.startsWith('meter-') || edge.to === 'mdb' ? edge.to
    : edge.from.startsWith('meter-') ? edge.from : undefined
  const phase = edge.domain === 'DC' ? 'DC' : roomId ? 'AC' : '3P'
  return <group name={id} userData={{
    branchId: id, source: edge.from, destination: edge.to, meterId, phase, roomId,
    powerW: reading?.active_power_w ?? null, quality: reading?.quality ?? 'UNAVAILABLE', state,
  }}>
    {pieces.flatMap(({ at, direction, length, rotation }, index) => {
      const count = dashed ? Math.min(24, Math.max(1, Math.ceil(length / .9))) : 1
      const step = length / count
      return Array.from({ length: count }, (_, segment) => {
        // Each orthogonal edge uses a box so unavailable telemetry can be shown as a dashed line.
        const position = at.clone().addScaledVector(direction, (segment - (count - 1) / 2) * step)
        return <mesh key={index + ':' + segment} geometry={CUBE} position={position} quaternion={rotation}
          scale={[thickness, step * (dashed ? .52 : 1.015), thickness]}>
          <meshBasicMaterial color={color} toneMapped={false} />
        </mesh>
      })
    })}
  </group>
}

function DeviceMarker({ id, label, at, color, selected, onSelect, onHover }: {
  id: string; label: string; at: Point; color: string; selected: boolean
  onSelect: (id: string) => void; onHover: (label: string) => void
}) {
  const [x, y, z] = at
  return <Pickable id={id} label={label} onSelect={onSelect} onHover={onHover}>
    <Solid at={at} size={id === 'mdb' ? [2.1, 1.7, .9] : [1.06, .83, .83]} color="#2d4e5b" />
    <mesh geometry={CUBE} position={[x, y + .18, z + .45]} scale={[.53, .2, .1]}>
      <meshBasicMaterial color={color} toneMapped={false} />
    </mesh>
    {selected && <Outline at={at} size={[1.24, 1.12, 1.12]} color="#075657" />}
  </Pickable>
}

export type LayerData = {
  readings: ReadonlyMap<string, Reading>
  alerts: ReadonlyMap<string, Alert>
  daily: ReadonlyMap<string, number>
  topology: readonly Edge[]
  devices: readonly Device[]
}

type LayerProps = {
  mode: Mode; metric: Metric; floor: Floor; data: LayerData; selected: string; reducedMotion: boolean
  onSelect: (id: string) => void; onHover: (label: string) => void; detached: boolean;
}

export function FloorModel({ mode, metric, floor, data, selected, onSelect, onHover, reducedMotion, detached }: LayerProps) {
  const ref = useRef<Group>(null)
  const invalidate = useThree(state => state.invalidate)
  const initial = useRef(floorPosition(floor.level, mode === 'exploded'))
  const target = floorPosition(floor.level, mode === 'exploded')
  const architectural = mode === 'architecture'
  const showsNetwork = mode === 'electrical' || mode === 'floor' || mode === 'xray' || mode === 'exploded'
    || (mode === 'monitoring' && targetFloor(selected, [floor], data.devices) === floor)
  const investigation = mode === 'monitoring'
  const roomShapes = spacesForLevel(floor.level)
  const meterId = 'meter-' + floor.id
  const selectedFloor = selected === floor.id
  const floorAlert = data.alerts.get(floor.id)
  const floorState = signal(data.readings.get(floor.id), floorAlert, true)
  const flaggedFloor = investigation && (floorAlert || ['anomaly', 'warning', 'offline', 'unknown'].includes(floorState))
  const basementVisible = floor.level < 1
  const networkEdges = useMemo(() => data.topology.filter(edge => edge.to === meterId || edge.from === meterId
    || (edge.from === 'substation' && floor.level < 1)
    || (edge.from === 'dc-lab' && floor.level === 2)), [data.topology, floor.level, meterId])

  useFrame(({ gl }, delta) => {
    const group = ref.current
    if (!group) return
    const elapsed = mode === 'floor' || reducedMotion ? 1 : Math.min(.05, delta)
    const wasMoving = Math.abs(group.position.y - target) > .012
    group.position.y = MathUtils.damp(group.position.y, target, 8.8, elapsed)
    if (Math.abs(group.position.y - target) > .012) invalidate()
    else {
      group.position.y = target
      if (wasMoving && architectural) gl.shadowMap.needsUpdate = true
    }
  })

  const markerIds = [meterId]
  if (basementVisible) markerIds.push(...Object.keys(b1Devices))
  if (floor.level === 2) markerIds.push(...Object.keys(specialDevices))

  return <group ref={ref} position={[0, initial.current, 0]}>
    <Pickable id={floor.id} label={floor.label} onHover={onHover} onSelect={onSelect} active={mode !== 'xray'}>
      <Architecture level={floor.level} variant={architectural ? 'exterior' : mode === 'xray' ? 'ghost' : 'inspection'} />
    </Pickable>
    {(selectedFloor || mode === 'floor' || flaggedFloor) && <Outline at={[0, -.05, 0]}
      size={[WIDTH + .42, .28, DEPTH + .35]} color={flaggedFloor ? STATES[floorState].color : undefined} />}
    {!architectural && floor.rooms.map((room, index) => {
      const shape = roomShapes[index]
      if (!shape) return null
      const isSelected = selected === room.id || selected === 'branch-' + room.id
      const reading = data.readings.get(room.id)
      const alert = data.alerts.get(room.id)
      const state = signal(reading, alert, true)
      const value = heatValue(metric, reading, alert, data.daily.get(room.id))
      const flagged = ['anomaly', 'warning', 'offline', 'unknown', 'high'].includes(state)
      const paint = mode === 'heatmap' ? heatColor(metric, value)
        : investigation && flagged ? STATES[state].color
        : roomColors[room.kind] ?? '#a4b4bc'
      const shallow = mode === 'electrical' || mode === 'xray'
      const { size, at } = shape
      const shapeHeight = shallow ? .74 : size[1]
      const volume: Point = [size[0], shapeHeight, size[2]]
      const position: Point = [at[0], .12 + shapeHeight / 2, at[2]]
      return <Pickable key={room.id} id={room.id}
        label={investigation && flagged ? room.label + ' · ' + STATES[state].label : room.label}
        onSelect={onSelect} onHover={onHover}>
        <mesh geometry={CUBE} position={position} scale={volume} receiveShadow>
          <meshStandardMaterial color={isSelected ? '#43b6a9' : paint} roughness={.9}
            transparent={mode === 'xray'} opacity={mode === 'xray' ? .68 : 1} />
        </mesh>
        {!shallow && <Solid at={[at[0], .4, at[2] + size[2] / 2 + .013]} size={[size[0] * .76, .11, .028]} color="#d4e3e3" />}
        {(isSelected || (investigation && flagged)) && <Outline at={position}
          size={[volume[0] + .18, volume[1] + .07, volume[2] + .18]} color={isSelected ? '#075657' : STATES[state].color} />}
      </Pickable>
    })}
    {showsNetwork && networkEdges.map(edge => {
      const roomIndex = floor.rooms.findIndex(room => room.id === edge.to)
      const destination = roomShapes[roomIndex]?.at
      let points: Point[]
      if (edge.to === meterId) {
        points = detached
          ? [[riserX, riserHeight, riserZ], meterPoint]
          : [[riserX, floor.level < 1 ? .92 : riserHeight - STOREY, riserZ], [riserX, riserHeight, riserZ], meterPoint]
      } else if (edge.from === 'substation') {
        points = [b1Devices.substation, b1Devices.mdb, [b1Devices.mdb[0], .91, riserZ], [riserX, .91, riserZ]]
      } else if (edge.from === 'dc-lab') {
        const end: Point = [29, 1.05, edge.to === 'led-12v' ? -9.75 : -3.45]
        points = [specialDevices['dc-lab'], end]
      } else if (destination) {
        points = [meterPoint, [destination[0], riserHeight, riserZ], [destination[0], riserHeight, destination[2]], [destination[0], .72, destination[2]]]
      } else {
        return null
      }
      const dcReading = data.readings.get('dc-lab')
      const dcLoad = edge.to === 'led-12v' ? dcReading?.loads?.led : dcReading?.loads?.fan
      const reading = data.readings.get(edge.to) ?? (edge.from === 'dc-lab' && dcReading ? { ...dcReading, active_power_w: dcLoad ?? null } : undefined)
      const status = signal(reading, data.alerts.get(edge.to) ?? data.alerts.get(edge.from))
      const id = wireId(edge)
      const isSelected = selected === id || selected === edge.to || (selected === 'branch-' + edge.to)
      const color = edge.domain === 'DC' && status === 'energized' ? '#7456a5' : STATES[status].color
      return <Pickable key={id} id={id}
        label={edge.domain + ' · ' + STATES[status].label} onSelect={onSelect} onHover={onHover}>
        <Trace points={points} color={isSelected ? '#088f85' : color} selected={isSelected}
          state={status} reading={reading} roomId={destination ? edge.to : undefined} id={id} edge={edge} />
      </Pickable>
    })}
    {(showsNetwork || investigation) && markerIds.map(id => {
      const at = b1Devices[id] ?? specialDevices[id] ?? meterPoint
      const device = data.devices.find(entry => entry.id === id)
      const reading = data.readings.get(id)
      const alert = data.alerts.get(id)
      const status = device?.online === false ? 'offline' : signal(reading, alert)
      if (!showsNetwork && !alert && (status === 'energized' || status === 'off' || (!reading && status === 'unknown'))) return null
      const label = device?.label ?? deviceLabels[id] ?? floor.label + ' meter'
      return <DeviceMarker key={id} id={id} at={at} label={label + ' · ' + STATES[status].label}
        color={new Color(STATES[status].color).lerp(new Color('#ffffff'), .32).getStyle()}
        selected={selected === id || selected === id.replace(/^branch-/, '')} onSelect={onSelect} onHover={onHover} />
    })}
  </group>
}

export function Stage({ mode }: { mode: Mode }) {
  const ground = mode === 'architecture' ? -.24 : BASEMENT - .4
  if (mode === 'floor' || mode === 'hardware') return null
  return <group position={[0, ground, 0]}>
    <Solid at={[0, -.42, 0]} size={[WIDTH + 9, .75, DEPTH + 8]} color="#b9c6c4" receiveShadow />
    <Solid at={[0, 0, 0]} size={[WIDTH + 8.4, .15, DEPTH + 7.4]} color="#d7e0d8" receiveShadow />
    <gridHelper args={[144, 36, '#a5bfc2', '#d6e3e2']} position={[0, -.81, 0]} />
  </group>
}
