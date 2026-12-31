import { useMemo } from 'react'

import DistributionChart, { type DistributionRow } from './DistributionChart'
import PlotlyLoad from './PlotlyLoad'
import type { AntibodyBox, CellTypeBox } from '../search/searchModel'

/*
"Expression distribution" of the "Find marker antibodies" page: turns the boxes of the last search into the rows of DistributionChart.
  "Cell Types" search   one row per antibody, with a target and (if chosen) a background box
  "Antibodies" search   one row per cell type, for the antibody whose results table is open
*/

/** "AB_2734256 (CD19)" -> "CD19 · AB_2734256": several antibodies can have the same target. */
const antibodyName = ({ id, idAntibody }: AntibodyBox) => `${idAntibody.slice(id.length + 2, -1)} · ${id}`

/** "memory B cell (CL:0000787)" -> "memory B cell" */
const cellTypeName = ({ id, idCL }: CellTypeBox) => idCL.slice(0, -(id.length + 3))

/** One row per antibody; its target and background boxes come as separate entries of `boxes`. */
function antibodyRows(boxes: AntibodyBox[]): DistributionRow[] {
  const rows = new Map<string, DistributionRow>()
  for (const box of boxes) {
    const row = rows.get(box.id) ?? { id: box.id, name: antibodyName(box), target: null }
    if (box.group === 'Target') row.target = box
    else row.background = box
    rows.set(box.id, row)
  }
  return [...rows.values()]
}

const cellTypeRows = (boxes: CellTypeBox[]): DistributionRow[] =>
  boxes.map((box) => ({ id: box.id, name: cellTypeName(box), target: box }))

const ModelResultsPlot = ({ radioValue, modelPlotResults, modelPlotIsLoading, modelPlotResultsDict, modelAbKeys, tableIndex }: {
  radioValue: string                              // "Cell Types" or "Antibodies": what is searched
  modelPlotResults: AntibodyBox[]                 // boxes of a "Cell Types" search
  modelPlotIsLoading: boolean
  modelPlotResultsDict: Map<string, CellTypeBox[]>   // boxes of an "Antibodies" search, per antibody
  modelAbKeys: string[]                           // the searched antibodies
  tableIndex: number                              // which of them is shown
}) => {
  const isAntibodySearch = radioValue === 'Antibodies'
  const rows = useMemo(
    () => (isAntibodySearch ? cellTypeRows(modelPlotResultsDict.get(modelAbKeys[tableIndex]) ?? []) : antibodyRows(modelPlotResults)),
    [isAntibodySearch, modelPlotResults, modelPlotResultsDict, modelAbKeys, tableIndex],
  )

  if (modelPlotIsLoading) return <PlotlyLoad />
  if (rows.length === 0) return null
  return <DistributionChart rows={rows} kind={isAntibodySearch ? 'cell type' : 'antibody'} />
}

export default ModelResultsPlot
