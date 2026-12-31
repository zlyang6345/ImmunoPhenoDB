/*
The "Annotate your cells" page's access to the cell annotation. The model is Python, from the immunopheno package, and runs in
the visitor's browser (annotationWorker.ts). There is no second version of it here.
*/

import type { CellLineageFile } from '../components/overview/overviewData'
import { pythonWorkerClient } from '../python/pythonClient'

export const MAX_CELLS = 20_000           // as in cell_annotation.py: a larger file is sampled
export const NOT_ASSIGNED = 'Not assigned'
const OTHER_GROUP = 'Other'

export interface AntibodyOption { key: string; name: string; clone: string | null }      // target and clone; null = any clone
export interface FileColumn { name: string; rrid: string | null; key: string | null }    // rrid: from the antibody list
export interface FileContent { cells: number; columns: FileColumn[]; choices: AntibodyOption[] }
/** The visitor's files: counts, and the RRID of each antibody (null = none given). */
export interface CountFiles { counts: File; antibodyList: File | null }

export interface Progress { step: 'normalize' | 'reference' | 'transfer'; done: number; total: number }
export interface AnnotatedType { id: string; label: string; cells: number; agreement: number }
export interface Annotation {
  cells: { name: string[]; type: number[]; agreement: (number | null)[] }        // each (n_cells,); type -1 = not assigned
  types: AnnotatedType[]                  // most cells first
  targets: string[]                       // the targets that were used
  positive: number[][]                    // positive cells, (n_targets, n_types)
  cells_in_file: number
  reference: { cells: number; types: string[] }
  not_used: string[]                      // chosen columns that were left out
  is_corrected: boolean                   // false: too few antibodies to correct differences between experiments
}

const python = pythonWorkerClient(() => new Worker(new URL('./annotationWorker.ts', import.meta.url), { type: 'module' }))

/** End Python: cancels a run, and frees its memory (up to 4 GB). The next request starts it again. */
export const stopAnnotation = python.stop

/** The antibodies in a count table. `message`: why it cannot be used. */
export const describeFiles = async ({ counts, antibodyList }: CountFiles) =>
  python.ask<FileContent>('describe_counts', [await antibodyList?.text() ?? null], { file: await counts.arrayBuffer() })

/** Annotate the cells. Parameters: keyOfColumn, position of a column in the file -> key of its antibody; tissueIds, BTO ids
of the reference cells (empty = all). `message`: why there is no result. */
export const annotateFiles = async ({ counts, antibodyList }: CountFiles, keyOfColumn: Record<number, string>, tissueIds: string[],
  onProgress: (progress: Progress) => void) =>
  python.ask<Annotation>('annotate_cells', [keyOfColumn, tissueIds, await antibodyList?.text() ?? null],
    { file: await counts.arrayBuffer(), onProgress })

/** Main group (lineage) of each cell type, e.g. "T cell"; (n_types,) */
export const groupOfTypes = (types: AnnotatedType[], lineages: CellLineageFile) =>
  types.map(({ id }) => lineages.lineage_of[id] ?? OTHER_GROUP)

export interface MainGroup { name: string; cells: number; positive: number[] }   // positive: share per target, (n_targets,)

/** Cells and positive share per main group, most cells first. */
export function countGroups({ types, positive }: Annotation, groups: string[]): MainGroup[] {
  return [...new Set(groups)].map((name) => {
    const members = types.map((_type, i) => i).filter((i) => groups[i] === name)
    const cells = members.reduce((total, i) => total + types[i].cells, 0)
    return { name, cells, positive: positive.map((row) => members.reduce((total, i) => total + row[i], 0) / cells) }
  }).sort((a, b) => b.cells - a.cells)
}

/** The labels as a CSV file, one row per cell. */
export function labelsAsCsv({ cells, types }: Annotation, groups: string[]): string {
  const field = (text: string) => (/[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text)
  const rows = cells.name.map((name, i) => {
    const type = cells.type[i]
    return (type < 0 ? [name, NOT_ASSIGNED, NOT_ASSIGNED, '', '']
      : [name, groups[type], types[type].label, types[type].id, String(cells.agreement[i])]).map(field).join(',')
  })
  return ['cell,main_group,cell_type,cell_ontology_id,agreement', ...rows].join('\n') + '\n'
}
