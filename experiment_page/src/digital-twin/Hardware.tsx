import { Solid } from './architecture'

export const HARDWARE = {
  pi: { label: 'Raspberry Pi 5', form: 'board', detail: 'Virtual acquisition and MQTT gateway', id: 'gateway' },
  esp: { label: 'ESP32-S3', form: 'board', detail: 'Alternative gateway controller' },
  sdm630: { label: 'Eastron SDM630MCT', form: 'meter', detail: 'Three-phase AC reference meter', id: 'mdb' },
  sdm120: { label: 'Eastron SDM120CTM', form: 'meter', detail: 'Single-phase AC branch meter', id: 'branch-f2-class-a' },
  ct: { label: 'Current transformer', form: 'ring', detail: 'Illustrative AC measurement accessory' },
  rs485: { label: 'Isolated RS-485 interface', form: 'board', detail: 'Virtual Modbus RTU interface' },
  pir: { label: 'PIR', form: 'sensor', detail: 'Motion detection sensor' },
  sht31: { label: 'SHT31', form: 'sensor', detail: 'Temperature and relative humidity sensor' },
  bh1750: { label: 'BH1750', form: 'sensor', detail: 'Ambient illuminance sensor' },
  ina226: { label: 'INA226', form: 'board', detail: '12 V DC bench telemetry device', id: 'dc-lab' },
  mosfet: { label: 'MOSFET driver', form: 'board', detail: 'Representative 12 V DC load switching' },
  led: { label: '12 V LED', form: 'led', detail: 'Illustrative DC laboratory load', id: 'dc-lab' },
  fan: { label: '12 V fan', form: 'fan', detail: 'Illustrative DC laboratory load', id: 'dc-lab' },
}
export type HardwareId = keyof typeof HARDWARE

export function Hardware({ id }: { id: HardwareId }) {
  const { form } = HARDWARE[id]
  let component
  if (form === 'meter') {
    const threePhase = id === 'sdm630'
    const width = threePhase ? 10.6 : 5.1
    component = <>
      <Solid at={[0, 2.1, 0]} size={[width, 3.6, 15]} color="#d8dfda" castShadow />
      <Solid at={[0, 4.03, -.8]} size={[width - 1.15, .43, 11.3]} color="#edf0e9" />
      <Solid at={[0, 4.33, -2.45]} size={[width - 2, .2, 3.6]} color="#294750" />
      <Solid at={[0, 4.45, -2.45]} size={[width - 2.5, .1, 2.75]} color="#93cbb7" />
      {[0, 1, 2].map(index => <Solid key={index} at={[(index - 1) * 1.1, 4.4, 1.48]} size={[.57, .27, .88]} color="#395965" />)}
      {Array.from({ length: threePhase ? 6 : 3 }, (_, index) => <group key={index}>
        <Solid at={[(index + .5) * (threePhase ? 1.45 : 1.34) - (threePhase ? 4.35 : 2.01), 3.96, 6.1]} size={[.72, .24, 1.55]} color="#536169" />
        <Solid at={[(index + .5) * (threePhase ? 1.45 : 1.34) - (threePhase ? 4.35 : 2.01), 3.96, -6.4]} size={[.72, .24, 1.36]} color="#536169" />
      </group>)}
    </>
  } else if (form === 'ring' || form === 'fan') {
    component = <>
      {form === 'fan' && <Solid at={[0, 1.12, 0]} size={[12.8, 1.9, 12.8]} color="#39515c" castShadow />}
      <mesh position={[0, 2.31, 0]} rotation={[-Math.PI / 2, 0, 0]} castShadow>
        <torusGeometry args={[form === 'fan' ? 4 : 4.53, form === 'fan' ? .37 : 1.39, 12, 32]} />
        <meshStandardMaterial color="#2d424b" roughness={.85} />
      </mesh>
      {form === 'fan' && Array.from({ length: 5 }, (_, index) => <group key={index} rotation={[0, index * Math.PI * 2 / 5, 0]}>
        <Solid at={[2.04, 2.56, 0]} size={[2.9, .32, .87]} color="#6f98a1" />
      </group>)}
      {form === 'ring' && <Solid at={[0, 2.04, 5.45]} size={[3.8, 2.4, 3.25]} color="#59717a" castShadow />}
    </>
  } else if (form === 'led') {
    component = <>
      <Solid at={[0, 1, 0]} size={[13, .8, 3.2]} color="#e9dfab" castShadow />
      {[-4.5, -2.25, 0, 2.25, 4.5].map(x => <mesh key={x} position={[x, 1.46, 0]}>
        <boxGeometry args={[.95, .35, .95]} />
        <meshStandardMaterial color="#f2efe5" emissive="#f5d174" emissiveIntensity={.58} />
      </mesh>)}
    </>
  } else {
    const small = form === 'sensor' || id === 'ina226' || id === 'mosfet'
    const hasHeader = form === 'board'
    component = <>
      <Solid at={[0, .91, 0]} size={small ? [8.2, .43, 7.3] : [14, .55, 9.2]} color={id === 'esp' ? '#32525b' : '#357962'} castShadow />
      <Solid at={[small ? 0 : -1.7, 1.58, 0]} size={small ? [2.1, .86, 1.73] : [3.2, 1.15, 2.65]} color={id === 'pi' ? '#b4bbba' : '#283b44'} />
      {hasHeader && <>
        <Solid at={[0, 1.44, -2.81]} size={[small ? 5 : 8.6, .64, .72]} color="#c3a55d" />
        <Solid at={[small ? 2.8 : 5.2, 1.58, 1.36]} size={[1.59, 1.02, 2.75]} color="#aebebf" />
      </>}
      {id === 'pir' && <mesh position={[0, 1.95, 0]} castShadow>
        <sphereGeometry args={[1.73, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2]} />
        <meshStandardMaterial color="#eef4ee" roughness={.6} />
      </mesh>}
    </>
  }
  return <group name={'hardware-' + id}>
    <Solid at={[0, -.05, 0]} size={[19, .6, 19]} color="#cedad5" receiveShadow />
    {component}
  </group>
}
