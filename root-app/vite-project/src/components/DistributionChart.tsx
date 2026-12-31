import { useEffect, useMemo, useState } from 'react'
import { Box, InputAdornment, TablePagination, TextField, Typography, useMediaQuery } from '@mui/material'
import SearchIcon from '@mui/icons-material/Search'

import PlotlyChart, { axis, COLORS } from './overview/PlotlyChart'   // the site's shared chart style
import type { BoxStatistics } from '../search/searchModel'
import { BRAND } from '../theme'

/*
Box plots of the Search results: one row per antibody or cell type, its name on the left, in the order of the results
table. A few rows per page (some searches have more than 600), and a field to find one by name. The value axis
fits the rows shown: one extreme cell elsewhere in the results would otherwise squeeze every box to the left.
*/

export interface DistributionRow {
  id: string                        // "AB_2734256" or "CL:0000787": in the label shown on hover
  name: string                      // the row's label, e.g. "memory B cell"
  target: BoxStatistics | null
  background?: BoxStatistics | null // second box of the row, when the query has a background
}

const ROWS_PER_PAGE_OPTIONS = [10, 20, 50]
const DEFAULT_ROWS_PER_PAGE = 20
const ROW_HEIGHT = 26               // px per row; more with two boxes in it
const ROW_HEIGHT_TWO_BOXES = 42
const AXIS_HEIGHT = 56              // px above the rows, for the value axis
const LABEL_LENGTH = 48             // characters; longer names are cut, the whole name is in the hover label
const LABEL_LENGTH_NARROW = 20      // the same on a phone

const TARGET_STYLE = { line: { color: COLORS.series, width: 1.25 }, fillcolor: '#d9d9d9' }
const BACKGROUND_STYLE = { line: { color: BRAND.blue, width: 1.25 }, fillcolor: '#cfe1f9' }

const shorten = (name: string, length: number) => (name.length > length ? `${name.slice(0, length - 1).trimEnd()}…` : name)

const describe = (title: string, box?: BoxStatistics | null) => (box
  ? `<br>${title}median ${box.median.toFixed(1)}, middle half ${box.q1.toFixed(1)} – ${box.q3.toFixed(1)}, `
    + `range ${box.min.toFixed(1)} – ${box.max.toFixed(1)}, mean ${box.mean.toFixed(1)}`
  : '')

/** Plotly trace with one horizontal box per row that has a value. `positions`: the row's place on the y axis. */
function boxTrace(boxes: (BoxStatistics | null | undefined)[], style: object) {
  const rows = boxes.flatMap((box, position) => (box ? [{ box, position }] : []))
  return {
    type: 'box',
    orientation: 'h',
    y: rows.map(({ position }) => position),
    q1: rows.map(({ box }) => box.q1),
    median: rows.map(({ box }) => box.median),
    q3: rows.map(({ box }) => box.q3),
    lowerfence: rows.map(({ box }) => box.min),
    upperfence: rows.map(({ box }) => box.max),
    whiskerwidth: 0,                // no end caps: calmer with many rows
    hoverinfo: 'skip',              // the row's own label is used instead (hoverTrace)
    ...style,
  }
}

const LegendItem = ({ color, fill, label }: { color: string; fill: string; label: string }) => (
  <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
    <Box sx={{ width: 14, height: 10, border: `1.25px solid ${color}`, bgcolor: fill }} />
    <Typography variant="body2" component="span">{label}</Typography>
  </Box>
)

/** Parameters: rows, (n_results,), highest coefficient first; kind, what a row is: "cell type" or "antibody". */
const DistributionChart = ({ rows, kind }: { rows: DistributionRow[]; kind: string }) => {
  const [page, setPage] = useState(0)
  const [rowsPerPage, setRowsPerPage] = useState(DEFAULT_ROWS_PER_PAGE)
  const [searchText, setSearchText] = useState('')
  const isNarrow = useMediaQuery('(max-width: 700px)')

  useEffect(() => { setPage(0); setSearchText('') }, [rows])     // new results: start again at the top

  const found = useMemo(() => {
    const text = searchText.trim().toLowerCase()
    return text ? rows.filter((row) => `${row.name} ${row.id}`.toLowerCase().includes(text)) : rows
  }, [rows, searchText])

  const hasBackground = rows.some((row) => row.background)
  const shown = useMemo(() => found.slice(page * rowsPerPage, (page + 1) * rowsPerPage), [found, page, rowsPerPage])
  const highest = useMemo(() => Math.max(1, ...shown.flatMap((row) => [row.target?.max ?? 0, row.background?.max ?? 0])), [shown])

  const { data, layout } = useMemo(() => {
    const positions = shown.map((_, position) => position)
    // An invisible bar over the whole row: its label shows wherever the pointer is in the row
    const hoverTrace = {
      type: 'bar',
      orientation: 'h',
      y: positions,
      x: positions.map(() => highest * 1.03),
      width: 1,
      marker: { color: 'rgba(0,0,0,0)' },
      hovertemplate: shown.map((row) => `<b>${row.name}</b> (${row.id})`
        + describe(hasBackground ? 'Target: ' : '', row.target) + describe('Background: ', row.background) + '<extra></extra>'),
    }
    return {
      data: [
        hoverTrace,
        boxTrace(shown.map((row) => row.target), TARGET_STYLE),
        ...(hasBackground ? [boxTrace(shown.map((row) => row.background), BACKGROUND_STYLE)] : []),
      ],
      layout: {
        margin: { l: 8, r: 16, t: AXIS_HEIGHT, b: 8 },
        boxmode: 'group',
        boxgap: 0.35,
        boxgroupgap: 0.15,
        xaxis: axis({
          side: 'top',
          range: [Math.min(0, -highest * 0.01), highest * 1.03],
          title: { text: 'Normalized expression', font: { color: COLORS.textSecondary, size: 12 }, standoff: 8 },
        }),
        yaxis: axis({
          range: [shown.length - 0.5, -0.5],                     // first row at the top
          tickvals: positions,
          ticktext: shown.map((row) => shorten(row.name, isNarrow ? LABEL_LENGTH_NARROW : LABEL_LENGTH)),
          tickfont: { color: COLORS.textPrimary, size: 13 },
          ticklabelstandoff: 8,
          showgrid: false,
        }),
      },
    }
  }, [shown, hasBackground, highest, isNarrow])

  return (
    <Box>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 2, mb: 1 }}>
        <TextField
          size="small"
          placeholder={`Find ${kind === 'antibody' ? 'an antibody' : 'a cell type'}`}
          value={searchText}
          onChange={(event) => { setSearchText(event.target.value); setPage(0) }}
          inputProps={{ 'aria-label': `Find in the plot: ${kind}` }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
          sx={{ width: 280 }}
        />
        {hasBackground && <>
          <LegendItem color={TARGET_STYLE.line.color} fill={TARGET_STYLE.fillcolor} label="Target" />
          <LegendItem color={BACKGROUND_STYLE.line.color} fill={BACKGROUND_STYLE.fillcolor} label="Background" />
        </>}
      </Box>
      {shown.length > 0
        ? <PlotlyChart
            data={data}
            layout={layout}
            height={AXIS_HEIGHT + 8 + shown.length * (hasBackground ? ROW_HEIGHT_TWO_BOXES : ROW_HEIGHT)}
            ariaLabel={`Box plots of normalized expression, ${shown.length} of ${rows.length} rows, one per ${kind}`}
          />
        : <Typography color="text.secondary" sx={{ py: 4 }}>Nothing in these results matches "{searchText}".</Typography>}
      <TablePagination
        component="div"
        count={found.length}
        page={page}
        onPageChange={(_event, newPage) => setPage(newPage)}
        rowsPerPage={rowsPerPage}
        rowsPerPageOptions={isNarrow ? [] : ROWS_PER_PAGE_OPTIONS}     // no room for this menu on a phone
        onRowsPerPageChange={(event) => { setRowsPerPage(Number(event.target.value)); setPage(0) }}
      />
    </Box>
  )
}

export default DistributionChart
