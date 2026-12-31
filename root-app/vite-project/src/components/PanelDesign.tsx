import { useEffect, useMemo, useState } from 'react'
import { MaterialReactTable, type MRT_ColumnDef } from 'material-react-table'
import {
  Alert, Box, Button, FormControl, Grid, InputLabel, LinearProgress, MenuItem, Select, Stack, TextField, Typography,
} from '@mui/material'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'

import GatingPlot from './GatingPlot'
import PlotlyChart, { axis, COLORS } from './overview/PlotlyChart'
import { CellTypePicker, TissuePicker } from './pickers/Pickers'
import { InfoNote, PageBody, PageHeader, SectionCard } from './ui/PageParts'
import { useRunReminder } from './ui/RunReminder'
import { TABLE_STYLE } from './ui/tableStyle'
import { type Panel, type PanelAntibody, type PanelGate, designPanel, MERGE_OPTIONS, preparePanel } from '../panel/panelModel'
import { readPageQuery } from '../pageQuery'

/*
"Panel design" page (/panel): the few antibodies that best separate the chosen cell types from each other and from the
background. The model is the package's (immunopheno/panel_model.py: a decision tree) and runs in the visitor's browser,
on a sample of the database's cells, which the server keeps up to date by itself (panelWorker.ts). The page can be opened with cell types in its address:
/panel?target=CL:0000236,CL:0000084&background=CL:0000113
*/

const DEFAULT_PANEL_SIZE = 10
const MAX_PANEL_SIZE = 30
const DOWNLOAD_SIZE = '34MB'            // Python with scikit-learn, and the sampled cells (first run only)
const HEATMAP_ROW_HEIGHT = 30           // px per antibody
const HEATMAP_COLOURS = [[0, '#ffffff'], [1, '#8f8f8f']]   // light to dark; dark text stays readable on all of it
const CLASS_NAME_WIDTH = 18             // characters per line of a column name

/** Share (0 to 1) as text. Only a share of exactly 0 or 1 is shown as 0% or 100%. */
function percent(share: number): string {
  if (share > 0 && share < 0.01) return '< 1%'
  if (share < 1 && share > 0.99) return '> 99%'
  return `${Math.round(share * 100)}%`
}

/** Break a name into lines for a chart axis. */
const wrap = (text: string) => text.split(' ').reduce((lines: string[], word) => {
  const last = lines[lines.length - 1]
  return last !== undefined && `${last} ${word}`.length <= CLASS_NAME_WIDTH ? [...lines.slice(0, -1), `${last} ${word}`] : [...lines, word]
}, []).join('<br>')

/** Short name of each antibody: its target, with an id if two rows have the same target. */
function shortNames(antibodies: PanelAntibody[]): Map<string, string> {
  const targets = antibodies.map((antibody) => antibody.target)
  return new Map(antibodies.map(({ name, target, ids }) => [
    name, targets.filter((other) => other === target).length > 1 ? `${target} (${ids[0]})` : target]))
}

/** Text of a gate, e.g. "CD19 > 9.2 and CD2 ≤ 8.4". */
const gateText = (gate: PanelGate, names: Map<string, string>) => gate.conditions.map(({ antibody, above, upTo }) => {
  const name = names.get(antibody) ?? antibody
  if (above !== null && upTo !== null) return `${above.toFixed(1)} < ${name} ≤ ${upTo.toFixed(1)}`
  return above !== null ? `${name} > ${above.toFixed(1)}` : `${name} ≤ ${upTo!.toFixed(1)}`
}).join(' and ')

/** Results: the panel, its mean values per cell type, and the gates. */
const PanelResults = ({ panel, wantedSize }: { panel: Panel; wantedSize: number }) => {
  const names = useMemo(() => shortNames(panel.antibodies), [panel])
  const labels = useMemo(() => new Map(panel.classes.map(({ id, label }) => [id, label])), [panel])

  const antibodyColumns = useMemo<MRT_ColumnDef<PanelAntibody>[]>(() => [
    { id: 'rank', header: 'Rank', size: 70, accessorFn: (row) => panel.antibodies.indexOf(row) + 1 },
    { accessorKey: 'target', header: 'Target', size: 130, Cell: ({ cell }) => <b>{cell.getValue<string>()}</b> },
    { id: 'ids', header: 'Antibodies (any of them)', size: 260, accessorFn: (row) => row.ids.join(', ') },
    { accessorKey: 'importance', header: 'Importance', size: 120, Cell: ({ cell }) => percent(cell.getValue<number>()) },
    { accessorKey: 'measured', header: 'Measured', size: 120, Cell: ({ cell }) => percent(cell.getValue<number>()) },
  ], [panel])

  const gateColumns = useMemo<MRT_ColumnDef<PanelGate>[]>(() => [
    { id: 'class', header: 'Cell type', size: 200, accessorFn: (row) => labels.get(row.class) ?? row.class },
    { accessorKey: 'purity', header: 'Purity', size: 90, Cell: ({ cell }) => percent(cell.getValue<number>()) },
    { accessorKey: 'yield', header: 'Yield', size: 90, Cell: ({ cell }) => percent(cell.getValue<number>()) },
    { accessorKey: 'cells', header: 'Cells', size: 90, Cell: ({ cell }) => cell.getValue<number>().toLocaleString('en-US') },
    { id: 'gate', header: 'Gate', size: 520, enableSorting: false, accessorFn: (row) => gateText(row, names) },
  ], [names, labels])

  const heatmap = useMemo(() => {
    const columnNames = panel.classes.map(({ label }) => wrap(label))
    const rowNames = panel.antibodies.map(({ name }) => names.get(name))
    return {
      data: [{
        type: 'heatmap', z: panel.levels, x: columnNames, y: rowNames, xgap: 2, ygap: 2, zmin: 0,
        colorscale: HEATMAP_COLOURS, texttemplate: '%{z:.1f}', showscale: false,
        textfont: { color: COLORS.textPrimary },
        hovertemplate: '<b>%{y}</b> on %{x}<br>mean normalized expression %{z:.1f}<extra></extra>',
      }],
      layout: {
        margin: { l: 8, r: 16, t: 70, b: 8 },
        xaxis: axis({ side: 'top', showgrid: false, tickangle: 0, tickfont: { color: COLORS.textPrimary, size: 13 } }),
        yaxis: axis({ autorange: 'reversed', showgrid: false, type: 'category', ticklabelstandoff: 8,
          tickfont: { color: COLORS.textPrimary, size: 13 } }),
      },
      height: 86 + panel.antibodies.length * HEATMAP_ROW_HEIGHT,
    }
  }, [panel, names])

  return (
    <>
      <SectionCard
        title={`Panel of ${panel.antibodies.length} antibod${panel.antibodies.length > 1 ? 'ies' : 'y'}`}
        subtitle={`Chosen from ${panel.candidates} candidates. ${panel.antibodies.length < wantedSize
          ? `No panel with exactly ${wantedSize} was found; this is the largest one below it.` : ''}`}
      >
        <Stack spacing={2}>
          <InfoNote>
            <b>Importance:</b> how much of the separation comes from this antibody. <b>Measured:</b> share of the cells on
            which it was really measured. The other values are estimated from similar cells, so a low share means: check this
            antibody before you order it.
          </InfoNote>
          <MaterialReactTable {...TABLE_STYLE} columns={antibodyColumns} data={panel.antibodies}
            initialState={{ pagination: { pageSize: 10, pageIndex: 0 } }} />
        </Stack>
      </SectionCard>

      <SectionCard title="Expression per cell type" subtitle="Mean normalized expression. Darker = higher; not detected = 0.">
        <PlotlyChart {...heatmap} ariaLabel="Mean normalized expression of each panel antibody in each cell type" />
      </SectionCard>

      <SectionCard title="Suggested gates" subtitle="Each row is one way to reach a cell type, in normalized expression values. The gates that find the most cells come first.">
        <Stack spacing={2}>
          <InfoNote>
            <b>Purity:</b> share of the cells in the gate that are this cell type. <b>Yield:</b> share of all cells of this
            type that are in the gate. Both are counted on the cells that built the panel (
            {panel.classes.map(({ label, cells }) => `${label}: ${cells.toLocaleString('en-US')}`).join(', ')}), so expect
            lower values on your own cells.
          </InfoNote>
          <MaterialReactTable {...TABLE_STYLE} columns={gateColumns} data={panel.gates}
            initialState={{ pagination: { pageSize: 10, pageIndex: 0 } }} />
        </Stack>
      </SectionCard>

      <GatingPlot panel={panel} names={names} gateText={(gate) => gateText(gate, names)} />
    </>
  )
}

const PanelDesign = () => {
  const [targets, setTargets] = useState<string[]>(() => readPageQuery().target)
  const [background, setBackground] = useState<string[]>(() => readPageQuery().background)
  const [tissues, setTissues] = useState<string[]>(() => readPageQuery().tissue)
  const [panelSize, setPanelSize] = useState(String(DEFAULT_PANEL_SIZE))   // text, so that the field can be emptied
  const [merge, setMerge] = useState(MERGE_OPTIONS[0].value)
  const [isRunning, setIsRunning] = useState(false)
  const [message, setMessage] = useState('')                               // why there is no panel
  const [result, setResult] = useState<{ panel: Panel; wantedSize: number } | null>(null)

  const size = Number(panelSize)
  const isValidSize = Number.isInteger(size) && size >= 1 && size <= MAX_PANEL_SIZE

  const run = async () => {
    setIsRunning(true)
    setMessage('')
    setResult(null)
    try {
      const { value, message: reason } = await designPanel(targets, background, tissues, size, merge)
      if (value) setResult({ panel: value, wantedSize: size })
      else setMessage(reason ?? 'No panel was found.')
    } catch (error) {
      console.error('Panel model:', error)
      setMessage('The model could not be loaded. Please check your connection and try again.')
    } finally {
      setIsRunning(false)
    }
  }
  const [handleRunClick, reminder] = useRunReminder({ onRun: run, runLabel: 'Design panel', downloadSize: DOWNLOAD_SIZE })

  // Start Python in the background with the first target. A failure is reported by "Design panel", which tries again
  const hasTarget = targets.length > 0
  useEffect(() => { if (hasTarget) preparePanel().catch(() => {}) }, [hasTarget])

  return (
    <Box>
      <PageHeader
        compact
        eyebrow="Panel design"
        title="Design an antibody panel"
        description="Which few antibodies best separate your cell types from each other and from the rest? A decision tree picks them from the antibodies in the database, and suggests gates."
      />
      <PageBody>
        <SectionCard title="Your question" subtitle="A parent cell type, such as lymphocyte, includes all of its subtypes.">
          <Grid container spacing={2.5}>
            <Grid item xs={12} md={6}>
              <CellTypePicker label="Target cell types" placeholder="e.g. B cell" value={targets} onChange={setTargets} excluded={background}
                helperText="Several targets are also separated from each other." />
            </Grid>
            <Grid item xs={12} md={6}>
              <CellTypePicker label="Compare with (background)" placeholder="All other cells" value={background} onChange={setBackground}
                excluded={targets} helperText="Empty = all other cells in the database." />
            </Grid>
            <Grid item xs={12} md={6}>
              <TissuePicker label="Tissues" placeholder="All tissues" value={tissues} onChange={setTissues}
                helperText="Only cells of these tissues are used." />
            </Grid>
            <Grid item xs={6} md={3}>
              <TextField fullWidth type="number" label="Number of antibodies" value={panelSize} error={!isValidSize}
                onChange={(event) => setPanelSize(event.target.value)} inputProps={{ min: 1, max: MAX_PANEL_SIZE }}
                helperText={`1 to ${MAX_PANEL_SIZE}`} />
            </Grid>
            <Grid item xs={6} md={3}>
              <FormControl fullWidth>
                <InputLabel id="merge-label">Merge antibodies</InputLabel>
                <Select labelId="merge-label" label="Merge antibodies" value={merge} onChange={(event) => setMerge(Number(event.target.value))}>
                  {MERGE_OPTIONS.map(({ value, label }) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
                </Select>
              </FormControl>
            </Grid>
          </Grid>
          <Stack direction="row" justifyContent="flex-end" sx={{ mt: 2 }}>
            <Button variant="contained" size="large" startIcon={<PlayArrowIcon />} onClick={handleRunClick}
              disabled={!hasTarget || !isValidSize || isRunning}>
              Design panel
            </Button>
          </Stack>
        </SectionCard>
        {reminder}

        {isRunning && (
          <Box role="status">
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              Designing the panel in your browser. This can take up to a minute, and longer after an update of the database.
            </Typography>
            <LinearProgress />
          </Box>
        )}
        {message && <Alert severity="info">{message}</Alert>}
        {result && <PanelResults {...result} />}
      </PageBody>
    </Box>
  )
}

export default PanelDesign
