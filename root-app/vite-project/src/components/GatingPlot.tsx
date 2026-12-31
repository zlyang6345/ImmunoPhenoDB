import { useMemo, useState } from 'react'
import { Box, FormControlLabel, Stack, Switch, Typography } from '@mui/material'

import DecisionTree, { conditionText, pathToRoot, percent } from './DecisionTree'
import { contourChart, curveChart } from './gatingCharts'
import PlotlyChart from './overview/PlotlyChart'
import { SectionCard } from './ui/PageParts'
import type { Panel, PanelNode } from '../panel/panelModel'
import { BRAND } from '../theme'

/*
The decision tree of the panel, and the gating plots of the node chosen in it, as the package's plot_gates: plot 1 shows
all used cells on the first two antibodies, plot 2 only the cells inside the gate of plot 1, and so on. Which cell reaches
which plot comes from the package's model (gating_steps() in panel_model.py); this file and gatingCharts.ts only draw.
*/

const PLOT_HEIGHT = 340                 // px
const MIN_PLOT_WIDTH = 280              // px; plots that do not fit go to the next line
const BACKGROUND_COLOUR = '#c4c4c4'
// Colours of the target cell types, in this order; neighbours stay distinct for colour-blind readers. More targets than
// colours share the last one (their names are shown on hover)
const TARGET_COLOURS = [BRAND.blue, '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#4a3aa7']
const MORE_TARGETS_COLOUR = '#6b6b6b'
const SMALL_YIELD = 0.01                // gates that find less than this share of their cell type are hidden at first

const formatCount = (count: number) => count.toLocaleString('en-US')

interface StepProps { panel: Panel; gate: PanelNode; step: number; names: Map<string, string>; colours: string[] }

/** One plot: the cells that reached it, the gate as a box. Two antibodies: contour lines; one: density curves. */
const GatingStep = ({ panel, gate, step, names, colours }: StepProps) => {
  const nShown = useMemo(() => gate.passed.filter((passed) => passed >= step).length, [gate, step])
  const nInside = useMemo(() => gate.passed.filter((passed) => passed > step).length, [gate, step])

  const chart = useMemo(() => {
    const drawChart = gate.steps[step].length === 2 ? contourChart : curveChart
    return drawChart({ panel, node: gate, step, names, colours })
  }, [panel, gate, step, names, colours])

  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>Step {step + 1}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {formatCount(nInside)} of {formatCount(nShown)} cells are inside the box
      </Typography>
      <PlotlyChart {...chart} height={PLOT_HEIGHT}
        ariaLabel={`Gating step ${step + 1}: ${nInside} of ${nShown} cells inside the gate on ${gate.steps[step].map(({ antibody }) => names.get(antibody)).join(' and ')}`} />
    </Box>
  )
}

const LegendItem = ({ color, label }: { color: string; label: string }) => (
  <Stack direction="row" spacing={1} alignItems="center">
    <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: color }} />
    <Typography variant="body2">{label}</Typography>
  </Stack>
)

/** Card with the decision tree and the plots of the chosen node. `names`: short name of each antibody. */
const GatingPlot = ({ panel, names }: { panel: Panel; names: Map<string, string> }) => {
  const { nodes, classes, gates } = panel
  const firstChoice = gates.find((node) => nodes[node].class === classes[0].id) ?? gates[0]   // best gate of the first target
  const [chosen, setChosen] = useState(firstChoice)            // position in nodes
  const [showSmall, setShowSmall] = useState(false)
  const gate = nodes[chosen]

  // The background is always the last class
  const colours = useMemo(() => classes.map((_, i) =>
    (i === classes.length - 1 ? BACKGROUND_COLOUR : TARGET_COLOURS[i] ?? MORE_TARGETS_COLOUR)), [classes])

  // Without the small gates: the other gates (and the first choice), with everything on the way to them
  const smallGates = gates.filter((node) => nodes[node].yield! < SMALL_YIELD && node !== firstChoice)
  const isShown = useMemo(() => {
    const hidden = new Set(showSmall ? [] : smallGates)
    const shown = new Set(gates.filter((node) => !hidden.has(node)).flatMap((node) => pathToRoot(nodes, node)))
    return nodes.map((_, i) => shown.has(i))
  // eslint-disable-next-line react-hooks/exhaustive-deps -- smallGates follows from panel
  }, [panel, showSmall])

  const handleSmallChange = (show: boolean) => {
    setShowSmall(show)
    if (!show && smallGates.includes(chosen)) setChosen(firstChoice)
  }

  const nCells = gate.cells.reduce((total, count) => total + count, 0)
  const content = classes.flatMap(({ label }, i) => (gate.cells[i] ? [`${percent(gate.cells[i] / nCells)} ${label}`] : [])).join(', ')

  return (
    <SectionCard title="Decision tree and gating plots"
      subtitle="Click a node to see how to gate its cells. Thicker lines carry more cells.">
      <Stack spacing={2.5}>
        <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" columnGap={3} rowGap={1}>
          {classes.map(({ id, label }, i) => <LegendItem key={id} color={colours[i]} label={label} />)}
          {smallGates.length > 0 && (
            <FormControlLabel sx={{ ml: { xs: 0, sm: 'auto' }, mr: 0 }} slotProps={{ typography: { variant: 'body2' } }}
              control={<Switch size="small" checked={showSmall} onChange={(event) => handleSmallChange(event.target.checked)} sx={{ mr: 1 }} />}
              label={`Show ${smallGates.length} small gate${smallGates.length > 1 ? 's' : ''} (yield below ${percent(SMALL_YIELD)})`} />
          )}
        </Stack>
        <DecisionTree panel={panel} names={names} colours={colours} isShown={isShown} chosen={chosen} onChoose={setChosen} />

        <Box aria-live="polite" sx={{ pt: 2.5, borderTop: `1px solid ${BRAND.line}` }}>
          <Typography sx={{ fontWeight: 600 }}>
            {gate.conditions.map((condition) => conditionText(condition, names)).join(' and ')}
          </Typography>
          <Typography variant="body2" color="text.secondary">{formatCount(nCells)} cells: {content}</Typography>
        </Box>
        <Box sx={{ display: 'grid', gap: 3, gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${MIN_PLOT_WIDTH}px), 1fr))` }}>
          {gate.steps.map((_conditions, step) => (
            <GatingStep key={`${chosen}-${step}`} panel={panel} gate={gate} step={step} names={names} colours={colours} />
          ))}
        </Box>
        <Typography variant="body2" color="text.secondary">
          Follow the plots step by step: the cells inside the box go on to the next step. The plots show where the cells of
          each cell type are: the darker, the more cells. The outermost line holds about 98% of them, so single cells
          outside the lines are not shown. A step with only one antibody shows density curves, each scaled to the same
          height. Values are normalized expression, 0 = not detected. Many values are estimated, see "Measured" above.
        </Typography>
      </Stack>
    </SectionCard>
  )
}

export default GatingPlot
