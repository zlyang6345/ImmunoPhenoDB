/*
The page's side of a Python worker (pythonWorker.ts): sends a request, returns the answer as a promise.
*/

export interface Answer<T> { value?: T; message?: string }          // message = why there is no value, for the visitor
interface Request { resolve: (result: any) => void; reject: (error: Error) => void; onProgress?: (progress: any) => void }
interface RequestOptions {
  file?: ArrayBuffer                                                // a file of the visitor; handed over, not copied
  onProgress?: (progress: any) => void
}

/** A Python worker with all options. Parameters: startWorker, creates the worker; it is started with the first request,
and again after it failed or was stopped.
Returns: ask (name of the Python function, its arguments without the data, options) -> Promise<Answer>; stop, ends the
worker and frees its memory (a request that still waits is rejected) */
export function pythonWorkerClient(startWorker: () => Worker) {
  let worker: Worker | null = null
  let lastId = 0
  const waiting = new Map<number, Request>()

  function rejectAll(reason: string) {
    waiting.forEach((request) => request.reject(new Error(reason)))
    waiting.clear()
    worker = null                                              // the next request starts a new one
  }

  function getWorker(): Worker {
    if (worker) return worker
    worker = startWorker()
    worker.onmessage = ({ data: { id, result, error, progress } }) => {
      const request = waiting.get(id)
      if (progress) { request?.onProgress?.(progress); return }
      waiting.delete(id)
      if (error) request?.reject(new Error(error))
      else request?.resolve(result)
    }
    worker.onerror = (event) => rejectAll(event.message || 'the Python worker did not start')
    return worker
  }

  const ask = <T,>(name: string, args: unknown[] = [], { file, onProgress }: RequestOptions = {}): Promise<Answer<T>> =>
    new Promise((resolve, reject) => {
      lastId += 1
      waiting.set(lastId, { resolve, reject, onProgress })
      getWorker().postMessage({ id: lastId, name, args, file }, file ? [file] : [])
    })

  const stop = () => {
    worker?.terminate()
    rejectAll('stopped')
  }
  return { ask, stop }
}

/** Short form for models without files and progress: function (name, ...arguments) -> Promise<Answer> */
export function pythonClient(startWorker: () => Worker) {
  const { ask } = pythonWorkerClient(startWorker)
  return <T,>(name: string, ...args: unknown[]) => ask<T>(name, args)
}
