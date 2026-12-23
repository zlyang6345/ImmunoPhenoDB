/*
Types of the /api/databaseoverview answer, and the counts the "Database contents" page draws from it.

Every count is computed for a chosen set of experiments (the tissue filter), so all charts and tables of the page
always describe the same cells.
*/

// ------------------------------------------------------------------ the API answer
export interface Totals {
  experiments: number;
  cells: number;
  antibodies: number;            // rows of the antibodies table
  antibodies_measured: number;   // antibodies with at least one expression value
  clones: number;
  targets: number;
  cell_types: number;            // distinct Cell Ontology IDs
  cell_labels: number;           // distinct granular labels (cells.cellLabel)
  finer_labels: number;          // granular labels that are not the name of their CL parent
  cells_with_finer_label: number;
  tissues: number;
  expression_values: number;     // rows of antigen_expression
}

export interface Tissue {
  idBTO: string;
  name: string;
}

export interface Experiment {
  idExperiment: number;
  name: string;
  type: string;                  // CITE, REAP or AB
  pmid: number | null;
  doi: string | null;
  idBTO: string;
  tissue: string;
  n_cells: number;
  n_cell_types: number;
  n_cell_labels: number;
  n_antibodies: number;
  n_values: number;
}

export interface CellType {
  idCL: string | null;           // null = cells without a cell type
  label: string;
  n_cells: number;
}

export interface Antibody {
  idAntibody: string;
  abName: string;
  abTarget: string;
  cloneID: string;
  host: string;
  polyclonal: boolean;
  vendor: string | null;
  catalogNum: string | null;
}

export interface DatabaseOverview {
  generated: string;
  totals: Totals;
  tissues: Tissue[];
  experiments: Experiment[];
  cell_types: CellType[];
  cell_type_experiment: [string | null, number, number][];   // [idCL, idExperiment, number of cells]
  cell_label_experiment: [string | null, string | null, number, number][];   // [idCL, cellLabel, idExperiment, cells]
  antibodies: Antibody[];
  antibody_experiment: [string, number, number][];           // [idAntibody, idExperiment, number of values]
}

// ------------------------------------------------------------------ counts for a set of experiments
// The two levels a cell type is shown at
export type CellLevel = 'label' | 'cl';     // granular label (cells.cellLabel) | Cell Ontology ID (cells.idCL)

export interface ClParent {
  idCL: string | null;
  name: string;                  // Cell Ontology name, e.g. "memory B cell"
}

/** One row of the cell type chart/table: a granular label, or a Cell Ontology ID. */
export interface CellGroupCount {
  key: string;                   // the label (level 'label') or the idCL (level 'cl')
  name: string;                  // shown on the axis and in the table
  parents: ClParent[];           // level 'label': its CL parent(s) (8 labels have two); level 'cl': itself
  finer: boolean;                // level 'label': the label is finer than (not the name of) every CL parent
  n_labels: number;              // level 'cl': granular labels under this ID; level 'label': 1
  labels: string[];              // level 'cl': those labels, most cells first
  n_cells: number;
  n_experiments: number;
}

export interface AntibodyCount extends Antibody {
  n_experiments: number;
  experiments: number[];         // idExperiment, ascending
}

export interface TargetCount {
  abTarget: string;
  n_antibodies: number;
  n_experiments: number;
}

/** Short experiment label for axes: "E8 · Time-resolved systems immunology reveals…" */
export function experimentLabel(experiment: Experiment, maxLength: number = 42): string {
  const name = experiment.name.length > maxLength ? experiment.name.slice(0, maxLength - 1) + '…' : experiment.name;
  return `E${experiment.idExperiment} · ${name}`;
}

/** Cells per cell group within `experimentIds`, most cells first; groups without cells there are left out.

Parameters: overview, experimentIds (the tissue filter), level ('label' = granular labels, 'cl' = Cell Ontology IDs)
Returns: CellGroupCount[], (n_groups,) */
export function countCellGroups(overview: DatabaseOverview, experimentIds: Set<number>, level: CellLevel): CellGroupCount[] {
  const clNames = new Map(overview.cell_types.map((cellType) => [cellType.idCL, cellType.label]));
  const groups = new Map<string, CellGroupCount & { experiments: Set<number>; labelCells: Map<string, number> }>();

  for (const [idCL, cellLabel, idExperiment, nCells] of overview.cell_label_experiment) {
    if (!experimentIds.has(idExperiment)) continue;
    const clName = clNames.get(idCL) ?? 'no cell type';
    const label = cellLabel ?? clName;
    const key = level === 'label' ? label : String(idCL);

    const group = groups.get(key) ?? {
      key, name: level === 'label' ? label : clName, parents: [], finer: true, n_labels: 0, labels: [],
      n_cells: 0, n_experiments: 0, experiments: new Set<number>(), labelCells: new Map<string, number>(),
    };
    if (!group.parents.some((parent) => parent.idCL === idCL)) group.parents.push({ idCL, name: clName });
    if (label === clName) group.finer = false;
    group.n_cells += nCells;
    group.experiments.add(idExperiment);
    group.labelCells.set(label, (group.labelCells.get(label) ?? 0) + nCells);
    groups.set(key, group);
  }

  return [...groups.values()]
    .map(({ experiments, labelCells, ...group }) => ({
      ...group,
      finer: level === 'label' ? group.finer : false,
      n_experiments: experiments.size,
      labels: [...labelCells.entries()].sort((a, b) => b[1] - a[1]).map(([label]) => label),
      n_labels: labelCells.size,
    }))
    .sort((a, b) => b.n_cells - a.n_cells);
}

/** Cells per (cell group key, experiment) at `level`: key `${groupKey}|${idExperiment}` -> number of cells. */
export function cellGroupExperimentCounts(overview: DatabaseOverview, level: CellLevel): Map<string, number> {
  const clNames = new Map(overview.cell_types.map((cellType) => [cellType.idCL, cellType.label]));
  const counts = new Map<string, number>();
  for (const [idCL, cellLabel, idExperiment, nCells] of overview.cell_label_experiment) {
    const key = level === 'label' ? (cellLabel ?? clNames.get(idCL) ?? 'no cell type') : String(idCL);
    counts.set(`${key}|${idExperiment}`, (counts.get(`${key}|${idExperiment}`) ?? 0) + nCells);
  }
  return counts;
}

/** Every antibody with the experiments (within `experimentIds`) that measured it; unmeasured ones have 0. */
export function countAntibodies(overview: DatabaseOverview, experimentIds: Set<number>): AntibodyCount[] {
  const experimentsOf = new Map<string, number[]>();
  for (const [idAntibody, idExperiment] of overview.antibody_experiment) {
    if (!experimentIds.has(idExperiment)) continue;
    experimentsOf.set(idAntibody, [...(experimentsOf.get(idAntibody) ?? []), idExperiment]);
  }
  return overview.antibodies.map((antibody) => {
    const experiments = (experimentsOf.get(antibody.idAntibody) ?? []).sort((a, b) => a - b);
    return { ...antibody, experiments, n_experiments: experiments.length };
  });
}

/** Per antibody target: antibodies and distinct experiments that measured it, most experiments first. */
export function countTargets(antibodies: AntibodyCount[]): TargetCount[] {
  const byTarget = new Map<string, { antibodies: number; experiments: Set<number> }>();
  for (const antibody of antibodies) {
    if (antibody.n_experiments === 0) continue;
    const target = byTarget.get(antibody.abTarget) ?? { antibodies: 0, experiments: new Set<number>() };
    target.antibodies += 1;
    antibody.experiments.forEach((idExperiment) => target.experiments.add(idExperiment));
    byTarget.set(antibody.abTarget, target);
  }
  return [...byTarget.entries()]
    .map(([abTarget, target]) => ({ abTarget, n_antibodies: target.antibodies, n_experiments: target.experiments.size }))
    .sort((a, b) => b.n_experiments - a.n_experiments || a.abTarget.localeCompare(b.abTarget));
}

/** Number formatting used everywhere on the page: 165697 -> "165,697" */
export function formatNumber(value: number): string {
  return value.toLocaleString('en-US');
}
