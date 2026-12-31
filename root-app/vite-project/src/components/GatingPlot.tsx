import { useMemo, useState } from 'react'
import { Box, FormControl, InputLabel, MenuItem, Select, Stack, Typography } from '@mui/material'

import PlotlyChart, { axis, COLORS } from './overview/PlotlyChart'
import { SectionCard } from './ui/PageParts'
import type { GateCondition, Panel, PanelGate } from '../panel/panelModel'
import { BRAND } from '../theme'

/*
Gating plots of one suggested gate, as the package's plot_gates: plot 1 shows all used cells on the first two antibodies,
plot 2 only the cells inside the gate of plot 1, and so on. Which cell reaches which plot comes from the package's model
(gating_steps() in panel_model.py); this file only draws.
*/

const PLOT_HEIGHT = 340                 // px
const MIN_PLOT_WIDTH = 280              // px; plots that do not fit go to the next line
const OTHER_CELLS = '#c4c4c4'
const NOT_DETECTED_DEPTH = 1.5          // cells at 0 are spread over -1.5 to 0, or they would all be one dot
const AXIS_PADDING = 0.6

/** Fixed pseudo-random number (0 to 1) of a cell, so a redraw does not move the dots. */
const spread = (cell: number, seed: number) => {
  const value = Math.sin((cell + 1) * 12.9898 + seed * 78.233) * 43758.5453
  return value - Math.floor(value)
}

/** Axis labels from 0 up: below 0 there are no real values, only the spread out "not detected" cells. */
const ticksUpTo = (highest: number) => {
  const distance = highest > 16 ? 5 : 2
  return Array.from({ length: Math.floor(highest / distance) + 1 }, (_, i) => i * distance)
}

const formatCount = (count: number) => count.toLocaleString('en-US')

interface StepProps { panel: Panel; gate: PanelGate; step: number; names: Map<string, string> }

/** One plot: the cells that reached it, the gate as a box. A last plot with one antibody spreads the cells vertically. */
const GatingStep = ({ panel, gate, step, names }: StepProps) => {
  const [xCondition, yCondition] = gate.steps[step] as [GateCondition, GateCondition | undefined]
  const nShown = useMemo(() => gate.passed.filter((passed) => passed >= step).length, [gate, step])
  const nInside = useMemo(() => gate.passed.filter((passed) => passed > step).length, [gate, step])

  const chart = useMemo(() => {
    const valuesOf = (condition: GateCondition) => panel.cells.values[panel.antibodies.findIndex(({ name }) => name === condition.antibody)]
    const xValues = valuesOf(xCondition)
    const yValues = yCondition ? valuesOf(yCondition) : null
    const shown = gate.passed.flatMap((passed, cell) => (passed >= step ? [cell] : []))
    const position = (values: number[], cell: number, seed: number) =>
      values[cell] > 0 ? values[cell] : -NOT_DETECTED_DEPTH * spread(cell, seed)

    // Axis from below the "not detected" cells to the highest cell or limit
    const range = (values: number[], condition: GateCondition) => [-NOT_DETECTED_DEPTH - AXIS_PADDING,
      Math.max(condition.above ?? 0, condition.upTo ?? 0, ...shown.map((cell) => values[cell])) + AXIS_PADDING]
    const xRange = range(xValues, xCondition)
    const yRange = yValues && yCondition ? range(yValues, yCondition) : [0, 1]

    const classIndex = panel.classes.findIndex(({ id }) => id === gate.class)
    const trace = (isClass: boolean, color: string) => {
      const cells = shown.filter((cell) => (panel.cells.class[cell] === classIndex) === isClass)
      return {
        type: 'scatter', mode: 'markers', marker: { color, size: 4, opacity: 0.55 },
        x: cells.map((cell) => position(xValues, cell, 1)),
        y: cells.map((cell) => (yValues ? position(yValues, cell, 2) : 0.05 + 0.9 * spread(cell, 2))),
        text: cells.map((cell) => panel.classes[panel.cells.class[cell]].label),
        hovertemplate: '%{text}<extra></extra>',
      }
    }

    // The box: open sides end a little inside the plot
    const inset = AXIS_PADDING / 3
    const title = (condition: GateCondition) => ({ text: names.get(condition.antibody), font: { color: COLORS.textPrimary, size: 13 } })
    return {
      data: [trace(false, OTHER_CELLS), trace(true, BRAND.blue)],
      layout: {
        margin: { l: 8, r: 8, t: 8, b: 40 },
        xaxis: axis({ range: xRange, tickvals: ticksUpTo(xRange[1]), title: title(xCondition) }),
        yaxis: yCondition ? axis({ range: yRange, tickvals: ticksUpTo(yRange[1]), title: title(yCondition) }) : axis({ range: yRange, visible: false }),
        shapes: [{
          type: 'rect', line: { color: COLORS.textPrimary, width: 1.5 },
          x0: xCondition.above ?? xRange[0] + inset, x1: xCondition.upTo ?? xRange[1] - inset,
          y0: yCondition ? yCondition.above ?? yRange[0] + inset : 0.01, y1: yCondition ? yCondition.upTo ?? yRange[1] - inset : 0.99,
        }],
      },
    }
  }, [panel, gate, step, names, xCondition, yCondition])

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

/** Card with the plots of the chosen gate. `names`: short name of each antibody; `gateText`: a gate as text. */
const GatingPlot = ({ panel, names, gateText }: { panel: Panel; names: Map<string, string>; gateText: (gate: PanelGate) => string }) => {
  const [chosen, setChosen] = useState(0)                      // position in panel.gates; 0 = the gate with the highest yield
  const gate = panel.gates[chosen]
  const labelOf = (id: string) => panel.classes.find((panelClass) => panelClass.id === id)?.label ?? id

  return (
    <SectionCard title="Gating plot" subtitle="Follow one gate step by step. The cells inside the box go on to the next step.">
      <Stack spacing={2.5}>
        <FormControl fullWidth>
          <InputLabel id="gate-label">Gate</InputLabel>
          <Select labelId="gate-label" label="Gate" value={chosen} onChange={(event) => setChosen(Number(event.target.value))}>
            {panel.gates.map((option, i) => (
              <MenuItem key={i} value={i} sx={{ whiteSpace: 'normal' }}>
                {labelOf(option.class)} ({formatCount(option.cells)} cells): {gateText(option)}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
        <Stack direction="row" useFlexGap flexWrap="wrap" columnGap={3} rowGap={1}>
          <LegendItem color={BRAND.blue} label={labelOf(gate.class)} />
          <LegendItem color={OTHER_CELLS} label="Other cells" />
        </Stack>
        <Box sx={{ display: 'grid', gap: 3, gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${MIN_PLOT_WIDTH}px), 1fr))` }}>
          {gate.steps.map((_conditions, step) => (
            <GatingStep key={`${chosen}-${step}`} panel={panel} gate={gate} step={step} names={names} />
          ))}
        </Box>
        <Typography variant="body2" color="text.secondary">
          Normalized expression. Cells below 0 were not detected (value 0); they are spread out so that you can see them.
          Many values are estimated, see "Measured" above.
        </Typography>
      </Stack>
    </SectionCard>
  )
}

export default GatingPlot
