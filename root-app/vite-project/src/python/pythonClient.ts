/*
The page's side of a Python worker (pythonWorker.ts): sends a request, returns the answer as a promise.
*/

export interface Answer<T> { value?: T; message?: string }          // message = why there is no value, for the visitor
interface Request { resolve: (result: any) => void; reject: (error: Error) => void }

/** Parameters: startWorker, creates the worker; it is started with the first request, and again after it failed.
Returns: function (name of the Python function, its arguments without the data) -> Promise<Answer> */
export function pythonClient(startWorker: () => Worker) {
  let worker: Worker | null = null
  let lastId = 0
  const waiting = new Map<number, Request>()

  function getWorker(): Worker {
    if (worker) return worker
    worker = startWorker()
    worker.onmessage = ({ data: { id, result, error } }) => {
      const request = waiting.get(id)
      waiting.delete(id)
      if (error) request?.reject(new Error(error))
      else request?.resolve(result)
    }
    worker.onerror = (event) => {                              // the worker itself could not start: a new one next time
      waiting.forEach((request) => request.reject(new Error(event.message || 'the Python worker did not start')))
      waiting.clear()
      worker = null
    }
    return worker
  }

  return <T,>(name: string, ...args: unknown[]): Promise<Answer<T>> => new Promise((resolve, reject) => {
    lastId += 1
    waiting.set(lastId, { resolve, reject })
    getWorker().postMessage({ id: lastId, name, args })
  })
}
