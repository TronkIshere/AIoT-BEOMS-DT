import type { Snapshot } from './api'

type Reply = { id?: number; data?: unknown; error?: string; frame?: Snapshot }
type Pending = (reply: Reply) => void

const pending = new Map<number, Pending>()
const listeners = new Set<(frame: Snapshot) => void>()
let worker: Worker | undefined
let nextId = 0

function bridge() {
  if (worker) return worker
  worker = new Worker(new URL('./pages.worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = ({ data }: MessageEvent<Reply>) => {
    if (data.frame) {
      const frame = data.frame
      listeners.forEach(listener => listener(frame))
    } else if (data.id !== undefined) {
      pending.get(data.id)?.(data)
    }
  }
  worker.onerror = () => {
    worker?.terminate()
    worker = undefined
    pending.forEach(finish => finish({ error: 'The browser simulation stopped. Retry to start a new session.' }))
  }
  return worker
}

export function browserRequest<T>(path: string, init?: RequestInit) {
  return new Promise<T>((resolve, reject) => {
    const [endpoint, query = ''] = path.split('?', 2)
    const id = nextId++
    const signal = init?.signal
    const abort = () => finish({ error: 'aborted' })
    const finish: Pending = ({ data, error }) => {
      pending.delete(id)
      signal?.removeEventListener('abort', abort)
      if (signal?.aborted) reject(new DOMException('Request aborted', 'AbortError'))
      else if (error) reject(new Error(error))
      else resolve(data as T)
    }
    if (signal?.aborted) return abort()
    const instance = bridge()
    pending.set(id, finish)
    signal?.addEventListener('abort', abort, { once: true })
    instance.postMessage({ id, path: endpoint, base: new URL(import.meta.env.BASE_URL, document.baseURI).href,
      params: JSON.stringify(Object.fromEntries(new URLSearchParams(query))), data: init?.body ?? 'null' })
  })
}

export function browserSubscribe(listener: (frame: Snapshot) => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
