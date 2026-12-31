/*
Types of the /api/databaseoverview answer (and of /data/cell_lineage.json), and the counts the home page
(DatabaseOverview.tsx) draws from them.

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

// ------------------------------------------------------------------ lineages (/data/cell_lineage.json)
/** The lineage file, built by utils/27_web_server_update/cl_lineage.py from the Cell Ontology release. */
export interface CellLineageFile {
  release: string;                             // CL release, e.g. "2026-11-13"
  lineages: { name: string; roots: string[] }[];   // (n_lineages,), the order of precedence
  lineage_of: Record<string, string>;          // CL id -> lineage name, every term of the release
}

/** One bar of the "Cell types per lineage" chart. */
export interface LineageCount {
  name: string;                  // e.g. "T cell"
  n_cell_types: number;          // cell labels (granular cell types) in the lineage
  n_finer: number;               // of them: finer than any CL term
  n_cl_terms: number;            // distinct CL ids of them
  n_cells: number;
  labels: string[];              // the cell labels, most cells first
}

/** Cell types (cell labels) per lineage, most cell types first; lineages without cell types are left out.

Parameters: cellTypes (countCellGroups(..., 'label'): already filtered by tissue), lineageFile
Returns: LineageCount[], (n_lineages,) */
export function countLineages(cellTypes: CellGroupCount[], lineageFile: CellLineageFile): LineageCount[] {
  const lineages = new Map<string, LineageCount & { clTerms: Set<string> }>();
  for (const cellType of cellTypes) {
    // A label with two CL parents: both are in the same lineage in the database (checked by cl_lineage.py's output)
    const idCL = cellType.parents[0]?.idCL;
    const name = (idCL && lineageFile.lineage_of[idCL]) || 'Other';
    const lineage = lineages.get(name) ?? {
      name, n_cell_types: 0, n_finer: 0, n_cl_terms: 0, n_cells: 0, labels: [], clTerms: new Set<string>(),
    };
    lineage.n_cell_types += 1;
    lineage.n_finer += cellType.finer ? 1 : 0;
    lineage.n_cells += cellType.n_cells;
    lineage.labels.push(cellType.name);      // cellTypes come most cells first, so the labels do too
    cellType.parents.forEach((parent) => parent.idCL && lineage.clTerms.add(parent.idCL));
    lineages.set(name, lineage);
  }
  return [...lineages.values()]
    .map(({ clTerms, ...lineage }) => ({ ...lineage, n_cl_terms: clTerms.size }))
    .sort((a, b) => b.n_cell_types - a.n_cell_types || b.n_cells - a.n_cells);
}

// ------------------------------------------------------------------ antibody targets per experiment
/** One row of the target x experiment map. */
export interface TargetExperiments {
  abTarget: string;
  n_experiments: number;
  antibodiesIn: Map<number, AntibodyCount[]>;   // idExperiment -> the antibodies of the target it measured
}

/** Antibody targets with the antibodies each experiment measured, most experiments first (then by name).

Parameters: antibodies (countAntibodies: already filtered by tissue)
Returns: TargetExperiments[], (n_targets,), measured targets only */
export function targetExperimentMap(antibodies: AntibodyCount[]): TargetExperiments[] {
  const byTarget = new Map<string, Map<number, AntibodyCount[]>>();
  for (const antibody of antibodies) {
    if (antibody.n_experiments === 0) continue;
    const antibodiesIn = byTarget.get(antibody.abTarget) ?? new Map<number, AntibodyCount[]>();
    for (const idExperiment of antibody.experiments) {
      antibodiesIn.set(idExperiment, [...(antibodiesIn.get(idExperiment) ?? []), antibody]);
    }
    byTarget.set(antibody.abTarget, antibodiesIn);
  }
  return [...byTarget.entries()]
    .map(([abTarget, antibodiesIn]) => ({ abTarget, n_experiments: antibodiesIn.size, antibodiesIn }))
    .sort((a, b) => b.n_experiments - a.n_experiments || a.abTarget.localeCompare(b.abTarget));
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

/** Number formatting used everywhere on the page: 165697 -> "165,697" */
export function formatNumber(value: number): string {
  return value.toLocaleString('en-US');
}
