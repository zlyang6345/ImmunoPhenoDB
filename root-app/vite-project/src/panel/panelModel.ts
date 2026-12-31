/*
The "Design an antibody panel" page's access to the panel model. The model is Python, from the immunopheno package, and runs in the
visitor's browser (panelWorker.ts). There is no second version of it here.
*/

import { pythonClient } from '../python/pythonClient'

export interface PanelAntibody {
  name: string                 // as in the package, e.g. "AB_2734246 (CD3)_AB_2800722 (CD3)"
  ids: string[]                // its antibodies (RRIDs): one, or several that were merged
  target: string
  importance: number           // share of the tree's separation, adds up to 1
  measured: number             // share of the used cells with a measured (not estimated) value
}
export interface PanelClass { id: string; label: string; cells: number }        // id: CL id, or "Other" = background
export interface GateCondition { antibody: string; above: number | null; upTo: number | null }
/** A node of the decision tree. An end point (class is not null) is a suggested gate. */
export interface PanelNode {
  parent: number | null        // position in Panel.nodes; null = the root, with all cells
  split: GateCondition | null  // the last condition: separates the node from its sibling
  conditions: GateCondition[]  // all conditions from the root to the node
  steps: GateCondition[][]     // its gating plots: one or two antibodies each
  passed: number[]             // steps passed by each cell, (n_cells,): plot k shows the cells with passed >= k
  cells: number[]              // cells of each class, (n_classes,)
  class: string | null         // cell type of an end point; purity and yield belong to it
  purity: number | null
  yield: number | null
}
export interface Panel {
  antibodies: PanelAntibody[]
  classes: PanelClass[]
  levels: number[][]           // mean value, (n_antibodies, n_classes)
  nodes: PanelNode[]           // the decision tree, every node after its parent
  gates: number[]              // positions of the end points in nodes, highest yield first
  cells: { class: number[]; values: number[][] }   // used cells: position in classes, (n_cells,); (n_antibodies, n_cells)
  candidates: number           // antibodies the model could choose from
}

export const MERGE_OPTIONS = [
  { value: 1, label: 'Same clone' },
  { value: 2, label: 'Same target' },
  { value: 3, label: 'Do not merge' },
]

const callPython = pythonClient(() => new Worker(new URL('./panelWorker.ts', import.meta.url), { type: 'module' }))

/** Download and start Python ahead of the first panel. */
export const preparePanel = () => callPython('start')

/** Parameters: CL ids of the targets and of the background (empty = all other cells), BTO ids of the tissues, number of
antibodies, value of MERGE_OPTIONS. `message`: why there is no panel. */
export const designPanel = (targetIds: string[], backgroundIds: string[], tissueIds: string[], panelSize: number, merge: number) =>
  callPython<Panel>('design_panel', targetIds, backgroundIds, tissueIds, panelSize, merge)
