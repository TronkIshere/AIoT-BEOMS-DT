import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useThree } from '@react-three/fiber'
import { BoxGeometry, CanvasTexture, Object3D, SRGBColorSpace, type InstancedMesh } from 'three'

export type Point = [number, number, number]
type BoxSpec = { at: Point; size: Point }

export const CUBE = new BoxGeometry()
export const WIDTH = 64
export const DEPTH = 22
export const STOREY = 3.5
export const BASEMENT = -3.6
export const EXPLODED_GAP = 2.45
const PORTAL_WIDTH = 8.8
const INNER_DEPTH = 17.1
const CONCRETE = '#e3e6df'
const GLASS = '#47616a'
const TURQUOISE = '#42838a'

export function elevation(level: number) {
  return level < 1 ? BASEMENT : (level - 1) * STOREY
}

export function floorPosition(level: number, exploded: boolean) {
  return elevation(level) + (exploded ? Math.max(0, level - 1) * EXPLODED_GAP : 0)
}

export const roomLayout: BoxSpec[] = [
  { at: [-17.8, .89, 3.75], size: [24.5, 1.6, 6.1] },
  { at: [15.8, .89, 3.75], size: [27.1, 1.6, 6.1] },
  { at: [-4.2, .89, -4.7], size: [42, 1.6, 4.8] },
  { at: [15.5, .49, -1.05], size: [26.6, .8, 2.1] },
]
const portalRoomLayout: BoxSpec[] = [
  roomLayout[0],
  { at: [17.8, .89, 3.75], size: [24.5, 1.6, 6.1] },
  { at: [-17.8, .89, -4.7], size: [24.5, 1.6, 4.8] },
  { at: [17.8, .49, -1.05], size: [24.5, .8, 2.1] },
]

export function spacesForLevel(level: number) {
  return level === 1 || level === 2 ? portalRoomLayout : roomLayout
}

function box(x: number, y: number, z: number, w: number, h: number, d: number): BoxSpec {
  return { at: [x, y, z], size: [w, h, d] }
}

export function Solid({ at, size, color, castShadow, receiveShadow }: BoxSpec & {
  color: string; castShadow?: boolean; receiveShadow?: boolean
}) {
  return <mesh geometry={CUBE} position={at} scale={size} castShadow={castShadow} receiveShadow={receiveShadow}>
    <meshStandardMaterial color={color} roughness={.88} />
  </mesh>
}

function BoxBatch({ boxes, color, opacity = 1, shadows = false }: {
  boxes: BoxSpec[]; color: string; opacity?: number; shadows?: boolean
}) {
  const ref = useRef<InstancedMesh>(null)
  const invalidate = useThree(state => state.invalidate)
  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh) return
    const transform = new Object3D()
    boxes.forEach(({ at, size }, index) => {
      transform.position.set(...at)
      transform.scale.set(...size)
      transform.updateMatrix()
      mesh.setMatrixAt(index, transform.matrix)
    })
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingSphere()
    invalidate()
  }, [boxes, invalidate])
  if (boxes.length === 0) return null
  return <instancedMesh ref={ref} args={[CUBE, undefined, boxes.length]} castShadow={shadows} receiveShadow={shadows}>
    <meshStandardMaterial color={color} roughness={.86} opacity={opacity} transparent={opacity < 1} depthWrite={opacity === 1} />
  </instancedMesh>
}

const finWidths = [.29, .48, .2, .35, .21, .61, .25, .42, .22, .31, .51]
const finSpacing = [.62, 1.11, .64, 1.65, .83, 1.38, 1.72, .62, 1.54, .85, 1.94]

function facadeForLevel(level: number) {
  const structural: BoxSpec[] = []
  const fins: BoxSpec[] = []
  const screen: BoxSpec[] = []
  const windows: BoxSpec[] = []
  const accents: BoxSpec[] = []
  const rails: BoxSpec[] = []
  const planting: BoxSpec[] = []
  const hasPortal = level === 1 || level === 2
  const spans = hasPortal
    ? [[-WIDTH / 2, -PORTAL_WIDTH / 2], [PORTAL_WIDTH / 2, WIDTH / 2]]
    : [[-WIDTH / 2, WIDTH / 2]]
  const hasBand = level % 2 === 0
  const bottom = hasBand ? 0 : .08
  const top = level === 8 ? 4.3 : hasBand ? STOREY - .2 : STOREY
  const start = Math.floor((level - 1) / 2) * 3

  for (const [left, right] of spans) {
    structural.push(box((left + right) / 2, -.025, 0, right - left, .34, DEPTH - .35))
    for (const sign of [-1, 1]) {
      const edge = sign * DEPTH / 2
      if (hasBand) {
        structural.push(box((left + right) / 2, STOREY - .2, edge, right - left, .56, .88))
        if (level < 8) {
          for (let x = left + 2; x < right - 1; x += 3.3) {
            planting.push(box(x, STOREY + .14, edge - sign * .12, 1.75 + .34 * Math.sin(x), .22, .54))
          }
        }
      }
      rails.push(box((left + right) / 2, 1.04, edge - sign * .45, right - left, .045, .055))
      let index = start + (sign === 1 ? 0 : 4) + (left > 0 ? 2 : 0)
      for (let x = left + .3; x < right - .14; ) {
        const rhythm = index % finWidths.length
        const depth = .53 + (index % 5) * .14
        fins.push(box(x, (top + bottom) / 2, edge + sign * ((index % 3) * .1), finWidths[rhythm], top - bottom, depth))
        x += finSpacing[rhythm]
        index++
      }
      const wall = sign * INNER_DEPTH / 2
      for (let x = left + 1.7; x < right - 1.1; x += 3.25) {
        screen.push(box(x, 1.43, wall, .54, 2.9, .27))
        screen.push(box(x + 1, .57, wall, 2.2, .93, .18))
        const isDoor = (Math.round((x - left) / 3.25) + level) % 6 === 0
        windows.push(box(x + 1.55, isDoor ? 1.3 : 1.89, wall, isDoor ? 1.04 : 2.42, isDoor ? 2.35 : 1.43, .095))
        if ((Math.round((x - left) / 3.25) + level) % 4 === 0) accents.push(box(x + 1.14, .57, wall + sign * .13, 2.58, .96, .095))
      }
      screen.push(box((left + right) / 2, 2.91, wall, right - left, .49, .2))
    }
  }

  for (const sign of [-1, 1]) {
    const edge = sign * WIDTH / 2
    if (hasBand) structural.push(box(edge, STOREY - .2, 0, .8, .57, DEPTH + .25))
    rails.push(box(edge - sign * .4, 1.04, 0, .05, .045, DEPTH - .6))
    let index = start + (sign === 1 ? 2 : 5)
    for (let z = -DEPTH / 2 + .4; z < DEPTH / 2 - .18; ) {
      const rhythm = index % finWidths.length
      fins.push(box(edge + sign * (index % 3) * .08, (top + bottom) / 2, z, .52 + (index % 4) * .16, top - bottom, finWidths[rhythm]))
      z += finSpacing[rhythm]
      index++
    }
    const wall = sign * (WIDTH / 2 - 1.95)
    screen.push(box(wall, 2.87, 0, .2, .55, INNER_DEPTH))
    for (let z = -7.65; z <= 7; z += 3) {
      screen.push(box(wall, 1.62, z, .25, 2.98, .62))
      screen.push(box(wall, .55, z + 1.12, .18, .9, 2.37))
      windows.push(box(wall, 1.83, z + 1.12, .09, 1.55, 2.1))
    }
  }

  if (hasPortal || level === 3) {
    for (const sign of [-1, 1]) {
      structural.push(box(sign * (PORTAL_WIDTH / 2 + .46), 1.65, 0, .72, 3.66, 2.7))
      structural.push(box(sign * (PORTAL_WIDTH / 2 + .46), 1.65, DEPTH / 2 + .17, .77, 3.66, .95))
      if (hasPortal) structural.push(box(sign * PORTAL_WIDTH / 2, 1.32, 0, .27, 2.66, 10.7))
    }
    if (level === 3) {
      structural.push(box(0, .11, DEPTH / 2 + .17, PORTAL_WIDTH + 1.6, .65, 1.08))
      structural.push(box(0, 3.2, DEPTH / 2 + .17, PORTAL_WIDTH + 1.6, .67, 1.08))
    }
  }

  if (level === 8) {
    structural.push(box(0, 3.18, 0, WIDTH - 2.9, .38, DEPTH - 2.9))
    structural.push(box(-15.7, 3.61, -2.6, 9.1, .77, 6.5))
    structural.push(box(16.6, 3.61, -2.6, 8.4, .77, 6.5))
    structural.push(box(0, 3.48, -1.6, 20.4, .35, 7))
  }
  return { structural, fins, screen, windows, accents, rails, planting }
}

const facade = Array.from({ length: 8 }, (_, index) => facadeForLevel(index + 1))
const basement = [
  box(0, -.04, 0, WIDTH - 1.6, .32, DEPTH - 1.6),
  box(-30.9, 1.15, 0, .34, 2.55, DEPTH - 1.7),
  box(30.9, 1.15, 0, .34, 2.55, DEPTH - 1.7),
  box(0, 1.15, -10.05, WIDTH - 1.7, 2.55, .35),
]
const portalSlabs = [
  box(-(WIDTH + PORTAL_WIDTH) / 4, -.05, 0, (WIDTH - PORTAL_WIDTH) / 2, .27, DEPTH - .55),
  box((WIDTH + PORTAL_WIDTH) / 4, -.05, 0, (WIDTH - PORTAL_WIDTH) / 2, .27, DEPTH - .55),
]
const inspectionSlab = [box(0, -.055, 0, WIDTH - .45, .24, DEPTH - .55)]

function RoofSign() {
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 1036
    canvas.height = 192
    const context = canvas.getContext('2d')!
    context.textAlign = 'center'
    context.font = 'bold 75px Arial'
    context.fillStyle = '#166489'
    context.strokeStyle = '#f3faf8'
    context.lineWidth = 4
    context.strokeText('ĐẠI HỌC VĂN HIẾN', 518, 87)
    context.fillText('ĐẠI HỌC VĂN HIẾN', 518, 87)
    context.font = 'bold 39px Arial'
    context.strokeText('VAN HIEN UNIVERSITY', 518, 137)
    context.fillText('VAN HIEN UNIVERSITY', 518, 137)
    const result = new CanvasTexture(canvas)
    result.colorSpace = SRGBColorSpace
    return result
  }, [])
  useEffect(() => () => texture.dispose(), [texture])
  return <mesh position={[0, 3.94, DEPTH / 2 + .72]}>
    <planeGeometry args={[22.5, 4.16]} />
    <meshBasicMaterial map={texture} transparent depthWrite={false} toneMapped={false} />
  </mesh>
}

export function Architecture({ level, variant }: {
  level: number; variant: 'exterior' | 'inspection' | 'ghost'
}) {
  if (level < 1) return <BoxBatch boxes={basement} color="#98a9a8" opacity={variant === 'ghost' ? .32 : 1} />
  if (variant === 'inspection') {
    return <BoxBatch boxes={level <= 2 ? portalSlabs : inspectionSlab} color="#c9d1cd" shadows />
  }
  const parts = facade[level - 1]
  if (!parts) return null
  if (variant === 'ghost') return <>
    <BoxBatch boxes={level <= 2 ? portalSlabs : inspectionSlab} color="#a7b7b8" opacity={.29} />
    <BoxBatch boxes={parts.fins} color="#aabbbd" opacity={.13} />
  </>
  return <>
    <BoxBatch boxes={parts.structural} color={CONCRETE} shadows />
    <BoxBatch boxes={parts.fins} color="#f4f3eb" shadows />
    <BoxBatch boxes={parts.screen} color="#a8b6b3" shadows />
    <BoxBatch boxes={parts.windows} color={GLASS} />
    <BoxBatch boxes={parts.accents} color={TURQUOISE} />
    <BoxBatch boxes={parts.rails} color="#788d8c" />
    <BoxBatch boxes={parts.planting} color="#738d62" />
    {level === 8 && <RoofSign />}
  </>
}
