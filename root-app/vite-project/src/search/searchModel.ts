/*
The Search page's access to the search model. The model itself is Python, from the immunopheno package, and runs in the
visitor's browser (searchWorker.ts). There is no second version of it here: this file only passes requests on.
*/

export type ResultRow = Record<string, string | number | null>

export interface BoxStatistics { mean: number; q1: number; median: number; q3: number; min: number; max: number }
export type AntibodyBox = BoxStatistics & { id: string; idAntibody: string; group: 'Target' | 'Background' }
export type CellTypeBox = BoxStatistics & { id: string; idCL: string }

interface Answer<T> { value?: T; message?: string }          // message = why there is no value, for the visitor
interface Request { resolve: (result: any) => void; reject: (error: Error) => void }

let worker: Worker | null = null
let lastId = 0
const waiting = new Map<number, Request>()

function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./searchWorker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = ({ data: { id, result, error } }) => {
    const request = waiting.get(id)
    waiting.delete(id)
    if (error) request?.reject(new Error(error))
    else request?.resolve(result)
  }
  worker.onerror = (event) => {                              // the worker itself could not start: a new one next time
    waiting.forEach((request) => request.reject(new Error(event.message || 'the search worker did not start')))
    waiting.clear()
    worker = null
  }
  return worker
}

/** Run a function of search_model.py (its data arguments are added by the worker). */
function callPython<T>(name: string, ...args: unknown[]): Promise<Answer<T>> {
  return new Promise((resolve, reject) => {
    lastId += 1
    waiting.set(lastId, { resolve, reject })
    getWorker().postMessage({ id: lastId, name, args })
  })
}

/** Download and start Python ahead of the first search, so that the search itself is fast. */
export const prepareSearch = () => callPython('start')

/** Antibodies that mark the target cell types (CL ids), measured in the tissues (BTO ids), compared with the background
cell types (empty = all other cells). `message`: why there are no rows. */
export async function findAntibodies(targetIds: string[], tissueIds: string[], backgroundIds: string[]):
  Promise<{ rows: ResultRow[]; message: string }> {
  const { value: rows = [], message } = await callPython<ResultRow[]>('find_antibodies', targetIds, tissueIds, backgroundIds)
  return { rows, message: message ?? (rows.length > 0 ? '' : 'No results found') }
}

/** Cell types marked by one antibody; empty = no result. */
export const findCellTypes = async (antibodyId: string, tissueIds: string[]) =>
  (await callPython<ResultRow[]>('find_cell_types', antibodyId, tissueIds)).value ?? []

/** Box plots of a findAntibodies result. */
export const antibodyBoxes = async (rows: ResultRow[], targetIds: string[], backgroundIds: string[]) =>
  (await callPython<AntibodyBox[]>('antibody_boxes', rows, targetIds, backgroundIds)).value ?? []

/** Box plots of a findCellTypes result. */
export const cellTypeBoxes = async (antibodyId: string, rows: ResultRow[]) =>
  (await callPython<CellTypeBox[]>('cell_type_boxes', antibodyId, rows)).value ?? []
