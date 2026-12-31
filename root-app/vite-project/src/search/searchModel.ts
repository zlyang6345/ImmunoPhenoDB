/*
The "Find marker antibodies" page's access to the search model. The model itself is Python, from the immunopheno package, and runs in the
visitor's browser (searchWorker.ts). There is no second version of it here: this file only passes requests on.
*/

import { pythonClient } from '../python/pythonClient'

export type ResultRow = Record<string, string | number | null>

export interface BoxStatistics { mean: number; q1: number; median: number; q3: number; min: number; max: number }
export type AntibodyBox = BoxStatistics & { id: string; idAntibody: string; group: 'Target' | 'Background' }
export type CellTypeBox = BoxStatistics & { id: string; idCL: string }

const callPython = pythonClient(() => new Worker(new URL('./searchWorker.ts', import.meta.url), { type: 'module' }))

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
