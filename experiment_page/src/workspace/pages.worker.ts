import type { loadPyodide as loadPython } from 'pyodide'

type Job = { id: number; base: string; path: string; params: string; data: string }
type Runtime = { request: (path: string, params: string, data: string) => string; tick: () => string }

async function initialize(base: string): Promise<Runtime> {
  const indexURL = new URL('pyodide/', base).href
  const loader = new URL('pyodide.mjs', indexURL).href
  const { loadPyodide }: { loadPyodide: typeof loadPython } = await import(/* @vite-ignore */ loader)
  const [python, archive] = await Promise.all([loadPyodide({ indexURL }), fetch(new URL('hec-demo.zip', base))])
  if (!archive.ok) throw new Error('Could not load the HEC simulation bundle.')
  python.unpackArchive(await archive.arrayBuffer(), 'zip')
  python.runPython('from pages_runtime import request, tick')
  return { request: python.globals.get('request'), tick: python.globals.get('tick') }
}

let ready: Promise<Runtime> | undefined
let running: Runtime | undefined
self.addEventListener('message', async (event: MessageEvent<Job>) => {
  const { id, base, path, params, data } = event.data
  try {
    running = await (ready ??= initialize(base))
    self.postMessage({ id, ...JSON.parse(running.request(path, params, data)) })
  } catch (error) {
    ready = undefined
    self.postMessage({ id, error: error instanceof Error ? error.message : 'Could not start the browser simulation.' })
  }
})

self.setInterval(() => {
  const frame = running?.tick()
  if (frame && frame !== 'null') self.postMessage({ frame: JSON.parse(frame) })
}, 150)
