import { axis, COLORS } from './overview/PlotlyChart'
import type { GateCondition, Panel, PanelNode } from '../panel/panelModel'

/*
The Plotly data of one gating plot (GatingPlot.tsx), always a density per cell type:

  contourChart    two antibodies: contour lines, as in flow cytometry
  curveChart      one antibody (the last plot of a gate with an odd number of antibodies): a curve
*/

const BANDWIDTH = 0.3                   // standard deviation of the smoothing (Gaussian), in expression values
const GRID_STEP = 0.1                   // distance between two points of a density, in expression values
const KERNEL_RADIUS = Math.ceil((3.5 * BANDWIDTH) / GRID_STEP)                                   // in grid points
const KERNEL = Array.from({ length: 2 * KERNEL_RADIUS + 1 }, (_, i) => Math.exp(-0.5 * (((i - KERNEL_RADIUS) * GRID_STEP) / BANDWIDTH) ** 2))
const CONTOUR_SHARES = [0.98, 0.9, 0.75, 0.5, 0.25]      // about this share of a cell type's cells is inside each line
const AXIS_START = -1.2                 // room for the smoothed cells at 0
const AXIS_PADDING = 0.6

export interface GatingChart { data: object[]; layout: object }
interface ChartInput {
  panel: Panel
  node: PanelNode
  step: number                          // position in node.steps
  names: Map<string, string>            // short name of each antibody
  colours: string[]                     // colour of each class as #rrggbb, (n_classes,)
}

// ------------------------------------------------------------------ cells and axes
/** Values of an antibody, (n_cells,). */
const valuesOf = (panel: Panel, { antibody }: GateCondition) =>
  panel.cells.values[panel.antibodies.findIndex(({ name }) => name === antibody)]

/** Cells of each class that reached this plot, (n_classes, n_shown of the class). */
const cellsPerClass = ({ panel, node, step }: ChartInput) => panel.classes.map((_, classIndex) =>
  node.passed.flatMap((passed, cell) => (passed >= step && panel.cells.class[cell] === classIndex ? [cell] : [])))

/** Points of an axis from AXIS_START to beyond the highest shown cell or limit, (n_points,). */
function gridOf(values: number[], cells: number[], { above, upTo }: GateCondition): number[] {
  const highest = cells.reduce((largest, cell) => Math.max(largest, values[cell]), Math.max(above ?? 0, upTo ?? 0))
  return Array.from({ length: Math.ceil((highest + AXIS_PADDING - AXIS_START) / GRID_STEP) + 1 }, (_, i) => AXIS_START + i * GRID_STEP)
}

/** Position of a value on the grid. */
const pointOf = (value: number) => Math.round((value - AXIS_START) / GRID_STEP)

const lastOf = (grid: number[]) => grid[grid.length - 1]

function valueAxis(grid: number[], title?: string) {
  const distance = lastOf(grid) > 16 ? 5 : 2
  return axis({
    range: [grid[0], lastOf(grid)], title: { text: title, font: { color: COLORS.textPrimary, size: 13 } },
    tickvals: Array.from({ length: Math.floor(lastOf(grid) / distance) + 1 }, (_, i) => i * distance),
  })
}

/** Sides of the gate on one axis. An open side ends a little inside the plot. */
const gateSides = ({ above, upTo }: GateCondition, grid: number[]) => [above ?? grid[0] + AXIS_PADDING / 4, upTo ?? lastOf(grid) - AXIS_PADDING / 4]

const gateBox = ([x0, x1]: number[], [y0, y1]: number[]) => ({ type: 'rect', line: { color: COLORS.textPrimary, width: 1.5 }, x0, x1, y0, y1 })

/** "#rrggbb" with an opacity from 0 to 1. */
const withOpacity = (colour: string, opacity: number) =>
  `rgba(${[1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16)).join(',')},${opacity})`

// ------------------------------------------------------------------ densities
/** Spread the count of each point over its neighbours, (n_points,) -> (n_points,). */
function smooth(counts: number[]): number[] {
  const smoothed = new Array<number>(counts.length).fill(0)
  counts.forEach((count, i) => {
    if (!count) return
    KERNEL.forEach((weight, k) => {
      const target = i + k - KERNEL_RADIUS
      if (target >= 0 && target < smoothed.length) smoothed[target] += count * weight
    })
  })
  return smoothed
}

const transpose = (rows: number[][]) => rows[0].map((_, column) => rows.map((row) => row[column]))

/** Density of cells in two dimensions, (n_y_points, n_x_points). `xPoints`, `yPoints`: grid position of each cell. */
function density2d(xPoints: number[], yPoints: number[], nX: number, nY: number): number[][] {
  const counts = Array.from({ length: nY }, () => new Array<number>(nX).fill(0))
  xPoints.forEach((x, cell) => { counts[yPoints[cell]][x] += 1 })
  return transpose(transpose(counts.map(smooth)).map(smooth))
}

/** Density as contour levels: 1 on the outermost line, 2 on the next one, ... (Plotly only draws lines at equal distances,
but the lines that enclose the CONTOUR_SHARES are not.)

Returns the levels, (n_y_points, n_x_points), and the number of lines: fewer if many cells have the same values. */
function contourLevels(density: number[][], cellDensities: number[]): { levels: number[][]; nLines: number } {
  const sorted = [...cellDensities].sort((a, b) => a - b)
  // Half the density of the cell on the line: the line runs around this cell, not through it, so a single cell is visible
  const limits = CONTOUR_SHARES.map((share) => Math.log(sorted[Math.floor((1 - share) * sorted.length)] / 2))
    .filter((limit, i, all) => i === 0 || limit > all[i - 1] + 1e-6)

  const levelOf = (value: number) => {
    const height = Math.log(Math.max(value, 1e-12))
    const above = limits.findIndex((limit) => height < limit)                    // first line that is not reached
    if (above === 0) return Math.max(0, 1 + height - limits[0])
    if (above === -1) return limits.length + height - limits[limits.length - 1]
    return above + (height - limits[above - 1]) / (limits[above] - limits[above - 1])
  }
  return { levels: density.map((row) => row.map(levelOf)), nLines: limits.length }
}

// ------------------------------------------------------------------ the two charts
/** Every cell type has its own contour lines, so a type with few cells stays visible next to one with many. */
export function contourChart(input: ChartInput): GatingChart {
  const { panel, node, step, names, colours } = input
  const [xCondition, yCondition] = node.steps[step]
  const cells = cellsPerClass(input)
  const xValues = valuesOf(panel, xCondition)
  const yValues = valuesOf(panel, yCondition)
  const xGrid = gridOf(xValues, cells.flat(), xCondition)
  const yGrid = gridOf(yValues, cells.flat(), yCondition)

  const contours = cells.flatMap((ofClass, classIndex) => {
    if (!ofClass.length) return []
    const xPoints = ofClass.map((cell) => pointOf(xValues[cell]))
    const yPoints = ofClass.map((cell) => pointOf(yValues[cell]))
    const density = density2d(xPoints, yPoints, xGrid.length, yGrid.length)
    const { levels, nLines } = contourLevels(density, xPoints.map((x, i) => density[yPoints[i]][x]))
    const colour = colours[classIndex]
    return [{
      type: 'contour', x: xGrid, y: yGrid, z: levels, showscale: false, hoverinfo: 'skip', name: panel.classes[classIndex].label,
      autocontour: false, contours: { start: 1, end: nLines, size: 1, coloring: 'fill' }, line: { color: colour, width: 1 },
      // Outside the lines transparent, then darker with every line
      zauto: false, zmin: 0.5, zmax: nLines + 0.5, colorscale: [[0, withOpacity(colour, 0)], [1, withOpacity(colour, 0.7)]],
    }]
  })
  return {
    data: contours.reverse(),           // the background is the last class: drawn first
    layout: {
      margin: { l: 8, r: 8, t: 8, b: 40 },
      xaxis: valueAxis(xGrid, names.get(xCondition.antibody)),
      yaxis: valueAxis(yGrid, names.get(yCondition.antibody)),
      shapes: [gateBox(gateSides(xCondition, xGrid), gateSides(yCondition, yGrid))],
    },
  }
}

/** Every curve has the same height, so a type with few cells stays visible next to one with many. */
export function curveChart(input: ChartInput): GatingChart {
  const { panel, node, step, names, colours } = input
  const [condition] = node.steps[step]
  const cells = cellsPerClass(input)
  const values = valuesOf(panel, condition)
  const grid = gridOf(values, cells.flat(), condition)

  const curves = cells.flatMap((ofClass, classIndex) => {
    if (!ofClass.length) return []
    const counts = new Array<number>(grid.length).fill(0)
    ofClass.forEach((cell) => { counts[pointOf(values[cell])] += 1 })
    const density = smooth(counts)
    const highest = Math.max(...density)
    return [{
      type: 'scatter', mode: 'lines', x: grid, y: density.map((height) => height / highest),
      line: { color: colours[classIndex], width: 2, shape: 'spline' }, fill: 'tozeroy', fillcolor: withOpacity(colours[classIndex], 0.25),
      hovertemplate: `${panel.classes[classIndex].label} (${ofClass.length.toLocaleString('en-US')} cells)<extra></extra>`,
    }]
  })
  return {
    data: curves.reverse(),             // the background is the last class: drawn first
    layout: {
      margin: { l: 8, r: 8, t: 8, b: 40 },
      xaxis: valueAxis(grid, names.get(condition.antibody)),
      yaxis: axis({ range: [0, 1.1], showticklabels: false, showgrid: false,
        title: { text: 'Density', font: { color: COLORS.textPrimary, size: 13 } } }),
      shapes: [gateBox(gateSides(condition, grid), [0.005, 1.08])],
    },
  }
}
