/*
Lists of what the database holds, for the pickers of the pages. Each is asked for once per visit.
*/

import { default as axios } from 'axios'
import type { Antibody, DatabaseOverview, Tissue } from './components/overview/overviewData'

export interface CellTypeOption {
  idCL: string
  label: string
  nCells: number               // cells of the subtypes included
  nSubtypes: number            // > 0: a parent type, e.g. "lymphocyte"
}

/** Function that asks the server once, and again only if it failed. */
function once<T>(ask: () => Promise<T>): () => Promise<T> {
  let answer: Promise<T> | null = null
  return () => {
    answer ??= ask().catch((error) => { answer = null; throw error })
    return answer
  }
}

/** Every cell type with cells of its own or below it, by name. */
export const cellTypeOptions = once<CellTypeOption[]>(async () => (await axios.get('/api/celltypelist')).data)

const overview = once<DatabaseOverview>(async () => (await axios.get('/api/databaseoverview')).data)
export const antibodyList = async (): Promise<Antibody[]> => (await overview()).antibodies
export const tissueList = async (): Promise<Tissue[]> => (await overview()).tissues
