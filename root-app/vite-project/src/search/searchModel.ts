/*
The model of the Search page, computed in the visitor's browser. The server only hands out two data files
(built by utils/27_web_server_update/search_data.py; see there for why group totals are enough):
  /data/search_model.json.gz   totals per antibody x experiment x cell type   -> coefficients, p-values
  /data/search_boxes.json.gz   cell counts per value range                    -> box plots

Model, fitted once per antibody (REML, as statsmodels' mixedlm on the server):
  normValue ~ cellType (target or background) + random intercept per experiment
*/

import { versionedUrl } from '../versionedUrl';

// ---------------------------------------------------------------- data files
interface ModelData {
  experiments: [string, string][];   // [idExperiment, idBTO]
  cell_types: [string, string][];    // [idCL, label]
  antibodies: [string, string][];    // [idAntibody, abTarget]
  descendants: number[][];           // per cell type: positions of its descendants in cell_types
  // one entry per group in each list, sorted by antibody; the first three are positions in the lists above
  antibody: number[];
  experiment: number[];
  cell_type: number[];
  n: number[];
  sum: number[];
  sum_sq: number[];
  n_background: number[];
}

interface BoxData {
  bin_width: number;
  boxes: Record<string, number[]>;   // "antibody,cell type" -> [min, max, bin, count, bin, count, ...]
}

/** Download and unpack a .json.gz file. The browser keeps it until its SHA-256 changes (versionedUrl). */
async function loadGzipJson<T>(path: string): Promise<T> {
  const response = await fetch(await versionedUrl(path));
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  const bytes = await response.arrayBuffer();
  const start = new Uint8Array(bytes, 0, 2);
  // Some servers (e.g. the Vite dev server) make the browser unpack .gz files itself: then it is plain JSON already
  const isPacked = start[0] === 0x1f && start[1] === 0x8b;
  if (!isPacked) return JSON.parse(new TextDecoder().decode(bytes));
  const unpacked = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(unpacked).json();
}

/** Returns a function that loads the file once; after a failed download the next call tries again. */
function loadOnce<T>(path: string): () => Promise<T> {
  let loading: Promise<T> | null = null;
  return () => {
    loading ??= loadGzipJson<T>(path).catch((error) => { loading = null; throw error; });
    return loading;
  };
}

export const loadModelData = loadOnce<ModelData>('/data/search_model.json.gz');
export const loadBoxData = loadOnce<BoxData>('/data/search_boxes.json.gz');

// ---------------------------------------------------------------- statistics
interface Fit { coefficient: number; standardError: number; pValue: number }

/** Totals of one experiment: all cells, and the background cells among them. */
interface ExperimentTotals { n: number; sum: number; sumSq: number; nBackground: number; sumBackground: number }

/** Two-sided p-value of a normal z score: erfc(|z| / sqrt(2)), exact enough also for tiny p-values. */
export function twoSidedPValue(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  if (x < 2) {                                   // erf as a power series
    let term = x;
    let sum = x;
    for (let k = 1; k < 80; k++) {
      term *= -(x * x) / k;
      sum += term / (2 * k + 1);
    }
    return 1 - (2 / Math.sqrt(Math.PI)) * sum;
  }
  let fraction = 0;                              // erfc as a continued fraction
  for (let k = 100; k > 0; k--) fraction = (k / 2) / (x + fraction);
  return Math.exp(-x * x) / Math.sqrt(Math.PI) / (x + fraction);
}

/** Benjamini-Hochberg q-values, in the order of the p-values. */
export function qValues(pValues: number[]): number[] {
  const order = pValues.map((_, i) => i).sort((a, b) => pValues[b] - pValues[a]);   // largest p first
  const result = new Array<number>(pValues.length);
  let smallest = 1;
  order.forEach((index, i) => {
    smallest = Math.min(smallest, (pValues[index] * pValues.length) / (pValues.length - i));
    result[index] = smallest;
  });
  return result;
}

/** Standard error of the background coefficient at the fitted ratio, as statsmodels computes it: from the second
derivatives of the log-likelihood in (intercept, slope, ratio) together. The ratio is estimated too, and its
uncertainty makes the standard error larger; this matters when a group has only a few cells.

Without an estimated ratio (one experiment only, or no variance between the experiments: ratio 0) there is no such
uncertainty, and it is the ordinary standard error of weighted least squares.

Returns: number, NaN when it does not exist */
function slopeStandardError(experiments: ExperimentTotals[], ratio: number, intercept: number, slope: number, residual: number): number {
  const nCells = experiments.reduce((total, e) => total + e.n, 0);
  // [value, first, second derivative by the ratio] of the sums in fitMixedModel
  const s11 = [0, 0, 0], s1x = [0, 0, 0], sxx = [0, 0, 0], s1y = [0, 0, 0], sxy = [0, 0, 0], syy = [0, 0, 0];
  let logDeterminant2 = 0;                       // second derivative of the sum of log(1 + n * ratio)
  for (const e of experiments) {
    const scale = 1 + e.n * ratio;
    s11[0] += e.n; s1x[0] += e.nBackground; sxx[0] += e.nBackground;
    [ratio / scale, 1 / scale ** 2, (-2 * e.n) / scale ** 3].forEach((weight, order) => {
      s11[order] -= weight * e.n * e.n;
      s1x[order] -= weight * e.n * e.nBackground;
      sxx[order] -= weight * e.nBackground * e.nBackground;
      s1y[order] -= weight * e.n * e.sum;
      sxy[order] -= weight * e.nBackground * e.sum;
      syy[order] -= weight * e.sum * e.sum;
    });
    logDeterminant2 -= (e.n / scale) ** 2;
  }
  const degrees = nCells - 2;
  const determinant = s11[0] * sxx[0] - s1x[0] ** 2;
  const ordinaryError = Math.sqrt(((residual / degrees) * s11[0]) / determinant);
  if (experiments.length === 1 || ratio === 0) return ordinaryError;

  const determinant1 = s11[1] * sxx[0] + s11[0] * sxx[1] - 2 * s1x[0] * s1x[1];
  const determinant2 = s11[2] * sxx[0] + 2 * s11[1] * sxx[1] + s11[0] * sxx[2] - 2 * s1x[1] ** 2 - 2 * s1x[0] * s1x[2];
  logDeterminant2 += determinant2 / determinant - (determinant1 / determinant) ** 2;

  // Derivatives of the residual sum of squares, with the coefficients kept fixed
  const residualDerivative = (order: number) => syy[order] - 2 * (intercept * s1y[order] + slope * sxy[order])
    + intercept ** 2 * s11[order] + 2 * intercept * slope * s1x[order] + slope ** 2 * sxx[order];
  const infoRatio = 0.5 * (degrees * (residualDerivative(2) / residual - (residualDerivative(1) / residual) ** 2) + logDeterminant2);
  if (!(infoRatio > 0)) return ordinaryError;    // the ratio is not at a maximum inside its range
  const mixed1 = (degrees / residual) * (intercept * s11[1] + slope * s1x[1] - s1y[1]);     // intercept and ratio
  const mixedX = (degrees / residual) * (intercept * s1x[1] + slope * sxx[1] - sxy[1]);     // slope and ratio

  // Information of (intercept, slope) after removing what is shared with the ratio; its inverse is the covariance
  const info11 = (degrees / residual) * s11[0] - mixed1 ** 2 / infoRatio;
  const info1x = (degrees / residual) * s1x[0] - (mixed1 * mixedX) / infoRatio;
  const infoXX = (degrees / residual) * sxx[0] - mixedX ** 2 / infoRatio;
  return Math.sqrt(info11 / (info11 * infoXX - info1x ** 2));
}

/** Fit of the mixed model. The coefficient is target minus background: positive = higher in the target.

`ratio` below is the variance between experiments divided by the variance within them. For a given ratio the
coefficients have a formula, so only the ratio has to be searched: first on a grid, then refined around the best.

Returns: Fit, or null when the model has no solution (e.g. one cell in each group) */
function fitMixedModel(experiments: ExperimentTotals[]): Fit | null {
  const nCells = experiments.reduce((total, e) => total + e.n, 0);
  const totalSumSq = experiments.reduce((total, e) => total + e.sumSq, 0);
  if (nCells <= 2 || totalSumSq === 0) return null;

  const solve = (ratio: number) => {
    // sums of the weighted least squares equations; x = 1 for a background cell, 0 for a target cell
    let s11 = 0, s1x = 0, sxx = 0, s1y = 0, sxy = 0, syy = 0, logDeterminant = 0;
    for (const e of experiments) {
      const weight = ratio / (1 + e.n * ratio);
      s11 += e.n - weight * e.n * e.n;
      s1x += e.nBackground - weight * e.n * e.nBackground;
      sxx += e.nBackground - weight * e.nBackground * e.nBackground;
      s1y += e.sum - weight * e.n * e.sum;
      sxy += e.sumBackground - weight * e.nBackground * e.sum;
      syy += e.sumSq - weight * e.sum * e.sum;
      logDeterminant += Math.log1p(e.n * ratio);
    }
    const determinant = s11 * sxx - s1x * s1x;
    const intercept = (sxx * s1y - s1x * sxy) / determinant;
    const slope = (s11 * sxy - s1x * s1y) / determinant;
    const residual = syy - intercept * s1y - slope * sxy;
    const hasSolution = determinant > 0 && residual > 1e-9 * totalSumSq;
    return {
      ratio, intercept, slope, residual,
      logLikelihood: hasSolution
        ? -0.5 * ((nCells - 2) * Math.log(residual) + logDeterminant + Math.log(determinant))
        : -Infinity,
    };
  };

  const at = (logRatio: number) => solve(Math.exp(logRatio)).logLikelihood;
  const GRID_STEP = 0.5;
  let best = -25;
  for (let logRatio = -25; logRatio <= 12; logRatio += GRID_STEP) if (at(logRatio) > at(best)) best = logRatio;

  const GOLDEN = (Math.sqrt(5) - 1) / 2;         // golden-section search around the best grid point
  let low = best - GRID_STEP;
  let high = best + GRID_STEP;
  for (let i = 0; i < 50; i++) {
    const left = high - GOLDEN * (high - low);
    const right = low + GOLDEN * (high - low);
    if (at(left) > at(right)) high = right; else low = left;
  }
  const refined = solve(Math.exp((low + high) / 2));
  const noExperimentEffect = solve(0);
  const fit = noExperimentEffect.logLikelihood >= refined.logLikelihood ? noExperimentEffect : refined;

  if (!Number.isFinite(fit.logLikelihood)) return null;
  const standardError = slopeStandardError(experiments, fit.ratio, fit.intercept, fit.slope, fit.residual);
  if (!Number.isFinite(standardError) || standardError === 0) return null;
  return {
    coefficient: -fit.slope,
    standardError,
    pValue: twoSidedPValue(fit.slope / standardError),
  };
}

// ---------------------------------------------------------------- groups of cells
/** First and one-past-last row of each antibody in the totals (they are sorted by antibody). */
function antibodyRows(data: ModelData): [number, number][] {
  const ranges: [number, number][] = data.antibodies.map(() => [0, 0]);
  data.antibody.forEach((antibody, row) => {
    if (ranges[antibody][1] === 0) ranges[antibody][0] = row;
    ranges[antibody][1] = row + 1;
  });
  return ranges;
}

/** Positions of the cell type `idCL` and all its descendants. */
function family(data: ModelData, idCL: string): Set<number> {
  const index = data.cell_types.findIndex(([id]) => id === idCL);
  return index < 0 ? new Set() : new Set([index, ...data.descendants[index]]);
}

const union = (sets: Set<number>[]) => new Set(sets.flatMap((set) => [...set]));

/** Families of the background cell types without the target cells, so that no cell is in both groups. */
function backgroundFamilies(data: ModelData, targetIds: string[], backgroundIds: string[]): Set<number>[] {
  const target = union(targetIds.map((id) => family(data, id)));
  return backgroundIds.map((id) => new Set([...family(data, id)].filter((cellType) => !target.has(cellType))));
}

/** Fit one antibody (rows [start, end)); `isBackground` is undefined for a cell type in neither group. */
function fitRows(data: ModelData, [start, end]: [number, number], isBackground: (cellType: number) => boolean | undefined) {
  const experiments = new Map<number, ExperimentTotals>();
  let nTarget = 0;
  let nBackground = 0;
  for (let row = start; row < end; row++) {
    const background = isBackground(data.cell_type[row]);
    if (background === undefined) continue;
    let totals = experiments.get(data.experiment[row]);
    if (!totals) {
      totals = { n: 0, sum: 0, sumSq: 0, nBackground: 0, sumBackground: 0 };
      experiments.set(data.experiment[row], totals);
    }
    totals.n += data.n[row];
    totals.sum += data.sum[row];
    totals.sumSq += data.sum_sq[row];
    if (background) {
      totals.nBackground += data.n[row];
      totals.sumBackground += data.sum[row];
      nBackground += data.n[row];
    } else {
      nTarget += data.n[row];
    }
  }
  return nTarget > 0 && nBackground > 0 ? fitMixedModel([...experiments.values()]) : null;
}

/** Share of the cells whose antibody signal is background, among the cell types that pass `isIncluded` (NaN: no cells). */
function backgroundShare(data: ModelData, [start, end]: [number, number], isIncluded: (cellType: number) => boolean): number {
  let cells = 0;
  let background = 0;
  for (let row = start; row < end; row++) {
    if (!isIncluded(data.cell_type[row])) continue;
    cells += data.n[row];
    background += data.n_background[row];
  }
  return background / cells;
}

const round3 = (value: number) => Math.round(value * 1000) / 1000;

type ResultRow = Record<string, string | number | null>;

/** Add q-values to the rows and sort them from the highest to the lowest coefficient. */
function finishRows(rows: ResultRow[]): ResultRow[] {
  const q = qValues(rows.map((row) => row.p_val as number));
  return rows
    .map((row, i): ResultRow => ({ ...row, q_val: q[i] }))
    .sort((a, b) => (b.coeff as number) - (a.coeff as number));
}

const statistics = (fit: Fit) => ({
  coeff: round3(fit.coefficient), stderr: round3(fit.standardError), p_val: fit.pValue, q_val: 0,
});

// ---------------------------------------------------------------- the two searches
/** Antibodies that mark the target cell types.

Parameters
  targetIds      CL ids; their descendants are included
  tissueIds      BTO ids: only antibodies measured on target cells of these tissues are tested
  backgroundIds  CL ids to compare with (descendants included, target cells removed); empty = all other cells
Returns: one row per antibody (id, target, coeff, stderr, p_val, q_val, share of expressing cells per CL id), and a
  message for the visitor when there is no result */
export function findAntibodies(data: ModelData, targetIds: string[], tissueIds: string[], backgroundIds: string[]):
  { rows: ResultRow[]; message: string } {
  const targetFamilies = targetIds.map((id) => family(data, id));
  const target = union(targetFamilies);

  const label = (idCL: string) => data.cell_types.find(([id]) => id === idCL)?.[1] ?? idCL;
  const insideTarget = backgroundIds.filter((id) => [...family(data, id)].every((cellType) => target.has(cellType)));
  if (insideTarget.length > 0) {
    return { rows: [], message: `The background "${insideTarget.map(label).join('", "')}" is part of your target. `
      + 'Remove it from the background, or choose a narrower target.' };
  }
  const backgrounds = backgroundFamilies(data, targetIds, backgroundIds);
  const background = union(backgrounds);
  const hasBackground = backgroundIds.length > 0;

  const isBackground = (cellType: number) => {
    if (target.has(cellType)) return false;
    return !hasBackground || background.has(cellType) ? true : undefined;
  };

  const rows: ResultRow[] = [];
  antibodyRows(data).forEach((range, antibody) => {
    let measuredInTissues = false;
    for (let row = range[0]; row < range[1] && !measuredInTissues; row++) {
      measuredInTissues = target.has(data.cell_type[row]) && tissueIds.includes(data.experiments[data.experiment[row]][1]);
    }
    const fit = measuredInTissues ? fitRows(data, range, isBackground) : null;
    if (!fit) return;

    const row: ResultRow = { id: data.antibodies[antibody][0], target: data.antibodies[antibody][1], ...statistics(fit) };
    const addShare = (idCL: string, cellTypes: Set<number>) => {
      const share = 1 - backgroundShare(data, range, (cellType) => cellTypes.has(cellType));
      row[idCL] = Number.isNaN(share) ? null : share;      // null: this antibody was not measured on these cells
    };
    targetIds.forEach((id, i) => addShare(id, targetFamilies[i]));
    backgroundIds.forEach((id, i) => addShare(id, backgrounds[i]));
    rows.push(row);
  });
  return { rows: finishRows(rows), message: rows.length > 0 ? '' : 'No results found' };
}

/** Cell types marked by one antibody: each cell type of the chosen tissues against all other cells.

Returns: one row per cell type (id, cellType, coeff, stderr, p_val, q_val, expressed); empty = no result */
export function findCellTypes(data: ModelData, antibodyId: string, tissueIds: string[]): ResultRow[] {
  const antibody = data.antibodies.findIndex(([id]) => id === antibodyId);
  if (antibody < 0) return [];
  const range = antibodyRows(data)[antibody];

  const cellTypes = new Set<number>();
  for (let row = range[0]; row < range[1]; row++) {
    if (tissueIds.includes(data.experiments[data.experiment[row]][1])) cellTypes.add(data.cell_type[row]);
  }
  const rows: ResultRow[] = [];
  for (const cellType of cellTypes) {
    const fit = fitRows(data, range, (other) => other !== cellType);
    if (!fit) continue;
    const [id, label] = data.cell_types[cellType];
    rows.push({ id, cellType: label, ...statistics(fit), expressed: 1 - backgroundShare(data, range, (other) => other === cellType) });
  }
  return finishRows(rows);
}

// ---------------------------------------------------------------- box plots
export interface BoxStatistics { mean: number; q1: number; median: number; q3: number; min: number; max: number }

/** Box of one antibody in the given cell types (positions), or null if it was not measured on them. */
function boxStatistics(data: ModelData, boxData: BoxData, antibody: number, range: [number, number], cellTypes: Set<number>):
  BoxStatistics | null {
  const counts = new Map<number, number>();
  let min = Infinity;
  let max = -Infinity;
  for (const cellType of cellTypes) {
    const box = boxData.boxes[`${antibody},${cellType}`];
    if (!box) continue;
    min = Math.min(min, box[0]);
    max = Math.max(max, box[1]);
    for (let i = 2; i < box.length; i += 2) counts.set(box[i], (counts.get(box[i]) ?? 0) + box[i + 1]);
  }
  if (counts.size === 0) return null;
  const bins = [...counts].sort((a, b) => a[0] - b[0]);
  const nCells = bins.reduce((total, [, count]) => total + count, 0);

  /** Value of the cell at `rank` (0 = lowest); the cells of a value range are spread evenly over it. */
  const valueAt = (rank: number) => {
    let before = 0;
    for (const [bin, count] of bins) {
      if (rank < before + count) {
        if (bin === 0) return 0;                                            // bin 0 = exactly 0
        const value = (bin - 1 + (rank - before + 0.5) / count) * boxData.bin_width;
        return Math.min(max, Math.max(min, value));
      }
      before += count;
    }
    return max;
  };
  const quantile = (share: number) => {                                     // between two cells: interpolated, as pandas
    const rank = (nCells - 1) * share;
    const lower = valueAt(Math.floor(rank));
    return lower + (valueAt(Math.ceil(rank)) - lower) * (rank - Math.floor(rank));
  };

  let sum = 0;
  for (let row = range[0]; row < range[1]; row++) if (cellTypes.has(data.cell_type[row])) sum += data.sum[row];
  return { mean: sum / nCells, q1: quantile(0.25), median: quantile(0.5), q3: quantile(0.75), min, max };
}

/** Boxes of the antibodies of a findAntibodies result, in its order: the target's, then the background's (if any). */
export function antibodyBoxes(data: ModelData, boxData: BoxData, rows: ResultRow[], targetIds: string[], backgroundIds: string[]) {
  const groups: ['Target' | 'Background', Set<number>][] = [
    ['Target', union(targetIds.map((id) => family(data, id)))],
    ['Background', union(backgroundFamilies(data, targetIds, backgroundIds))],
  ];
  const ranges = antibodyRows(data);
  const position = new Map(data.antibodies.map(([id], i) => [id, i]));
  return groups.flatMap(([group, cellTypes]) => rows.flatMap((row) => {
    const antibody = position.get(row.id as string)!;
    const box = boxStatistics(data, boxData, antibody, ranges[antibody], cellTypes);
    return box ? [{ idAntibody: `${row.id} (${row.target})`, group, ...box }] : [];
  }));
}

/** Boxes of the cell types of a findCellTypes result, in its order. */
export function cellTypeBoxes(data: ModelData, boxData: BoxData, antibodyId: string, rows: ResultRow[]) {
  const antibody = data.antibodies.findIndex(([id]) => id === antibodyId);
  const range = antibodyRows(data)[antibody];
  const position = new Map(data.cell_types.map(([id], i) => [id, i]));
  return rows.flatMap((row) => {
    const box = boxStatistics(data, boxData, antibody, range, new Set([position.get(row.id as string)!]));
    return box ? [{ idCL: `${row.cellType} (${row.id})`, ...box }] : [];
  });
}
