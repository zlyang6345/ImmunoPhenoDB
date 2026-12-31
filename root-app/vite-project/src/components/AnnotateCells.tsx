import { type DragEvent, useEffect, useMemo, useState } from 'react'
import { MaterialReactTable, type MRT_ColumnDef } from 'material-react-table'
import {
  Alert, Autocomplete, Box, Button, FormControlLabel, Grid, LinearProgress, Link, Stack, Switch, TextField, Typography,
} from '@mui/material'
import DownloadIcon from '@mui/icons-material/Download'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import UploadFileIcon from '@mui/icons-material/UploadFile'

import {
  type AnnotatedType, type Annotation, type AntibodyOption, type CountFiles, type FileColumn, type FileContent, type Progress,
  annotateFiles, countGroups, describeFiles, groupOfTypes, labelsAsCsv, MAX_CELLS, NOT_ASSIGNED, stopAnnotation,
} from '../annotation/annotationModel'
import type { CellLineageFile } from './overview/overviewData'
import PlotlyChart, { axis, COLORS } from './overview/PlotlyChart'
import { TissuePicker } from './pickers/Pickers'
import { InfoNote, PageBody, PageHeader, SectionCard } from './ui/PageParts'
import { useRunReminder } from './ui/RunReminder'
import { TABLE_STYLE } from './ui/tableStyle'
import { versionedUrl } from '../versionedUrl'

/*
"Annotate cells" page (/annotate): cell types for the visitor's own cells. They open a table of raw antibody counts and a
list with the RRID of each antibody, check which antibody each column is, and get the cell type of the most similar database cells. The method is the package's
(immunopheno/cell_annotation.py) and runs in the visitor's browser: the files never leave their computer.
*/

const DOWNLOAD_SIZE = '40MB'               // Python with its libraries, and the reference cells (first run only)
const FEW_ANTIBODIES = 20                  // below: the page warns that the labels are less reliable
const MAX_FILE_SIZE = 500e6                // bytes; more does not fit into the browser's memory
const MIN_GROUP_SIZE = 20                  // cells; smaller main groups are left out of the marker chart
const ROW_HEIGHT = 24                      // px per antibody (heatmap), or per main group (bars)
const HEATMAP_COLOURS = [[0, '#ffffff'], [1, '#4a4a4a']]
// Shown first in the marker chart: antibodies that most readers know, by cell type (T, B, NK, monocyte, dendritic, other)
const KNOWN_MARKERS = ['CD3', 'TCR alpha/beta', 'TCR gamma/delta', 'CD4', 'CD8', 'CD19', 'CD20', 'CD56', 'CD16', 'CD14', 'CD11c', 'CD1c',
  'CD123', 'HLA-DR', 'CD38', 'CD138', 'CD34', 'CD41', 'CD235ab', 'CD326']
const STEPS: Record<Progress['step'], string> = {
  normalize: 'Step 1 of 3: normalizing the antibodies',
  reference: 'Step 2 of 3: preparing the reference cells',
  transfer: 'Step 3 of 3: comparing your cells with the reference',
}

const number = (value: number) => value.toLocaleString('en-US')
const percent = (share: number) => `${Math.round(share * 100)}%`
/** Share of the cells, e.g. "37.5%"; a few cells are not "0.0%". */
const cellShare = (share: number) => (share < 0.001 ? '<0.1%' : `${(share * 100).toFixed(1)}%`)

/** Offer `text` as a file download. */
function download(text: string, fileName: string) {
  const address = URL.createObjectURL(new Blob([text], { type: 'text/csv' }))
  const link = Object.assign(document.createElement('a'), { href: address, download: fileName })
  link.click()
  URL.revokeObjectURL(address)
}

/** Field to choose or drop one file. */
const FileField = ({ title, note, file, isDisabled, onFile }: {
  title: string; note: string; file: File | null; isDisabled: boolean; onFile: (file: File) => void;
}) => {
  const handleDrop = (event: DragEvent) => {
    event.preventDefault()
    const dropped = event.dataTransfer.files[0]
    if (dropped && !isDisabled) onFile(dropped)
  }
  return (
    <Box onDragOver={(event) => event.preventDefault()} onDrop={handleDrop}
      sx={{ height: '100%', border: '1px dashed', borderColor: COLORS.axis, borderRadius: '14px', p: 3, textAlign: 'center' }}>
      <Typography sx={{ fontWeight: 600 }}>{title}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{note}</Typography>
      <Button component="label" variant="outlined" startIcon={<UploadFileIcon />} disabled={isDisabled}>
        {file ? 'Choose another file' : 'Choose a file'}
        <input type="file" hidden aria-label={title} accept=".csv,.tsv,.txt,.gz" onChange={(event) => {
          const chosen = event.target.files?.[0]
          event.target.value = ''                              // the same file can be chosen again
          if (chosen) onFile(chosen)
        }} />
      </Button>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5, overflowWrap: 'anywhere' }}>
        {file ? file.name : 'or drop it here'}
      </Typography>
    </Box>
  )
}

/** Card 1: the two files. */
const FilesCard = ({ counts, antibodyList, isDisabled, onCounts, onAntibodyList }: {
  counts: File | null; antibodyList: File | null; isDisabled: boolean; onCounts: (file: File) => void; onAntibodyList: (file: File) => void;
}) => (
  <SectionCard step={1} title="Open your files" subtitle="They stay on your computer. Nothing is sent to our server.">
    <Stack spacing={2} useFlexGap>
      <Grid container spacing={2}>
        <Grid item xs={12} md={6}>
          <FileField title="Antibody counts" note="Cells and their raw counts (.csv or .tsv, also .gz)" file={counts} isDisabled={isDisabled} onFile={onCounts} />
        </Grid>
        <Grid item xs={12} md={6}>
          <FileField title="Antibody list" note="The RRID of each antibody (.csv or .tsv)" file={antibodyList} isDisabled={isDisabled} onFile={onAntibodyList} />
        </Grid>
      </Grid>
      <InfoNote>
        <b>Antibody counts:</b> raw counts from CITE-seq or a similar method, one row per cell and one column per antibody (or
        the other way round). Values that are already normalized, and flow or mass cytometry data, do not work here.
        <br />
        <b>Antibody list:</b> one line per antibody with its name, as in the counts, and its RRID, for
        example <code>CD3,AB_2800722</code>. The antibody spreadsheet of the ImmunoPheno package works too.
      </InfoNote>
    </Stack>
  </SectionCard>
)

interface AntibodyRow extends FileColumn { position: number }

const antibodyName = ({ name, clone }: AntibodyOption) => `${name} · ${clone ? `clone ${clone}` : 'any clone'}`

/** Card 2: which antibody each column is. First the columns matched by clone, then by name only, last those not used. */
const AntibodyTable = ({ content, choice, onChoice }: {
  content: FileContent; choice: Record<number, string>; onChoice: (choice: Record<number, string>) => void;
}) => {
  const options = useMemo(() => new Map(content.choices.map((option) => [option.key, option])), [content])
  const rows = useMemo<AntibodyRow[]>(() => {
    const certainty = ({ key }: FileColumn) => (key === null ? 0 : options.get(key)?.clone ? 2 : 1)
    return content.columns.map((column, position) => ({ ...column, position })).sort((a, b) => certainty(b) - certainty(a))
  }, [content, options])
  const columns = useMemo<MRT_ColumnDef<AntibodyRow>[]>(() => [
    { accessorKey: 'name', header: 'In your counts', size: 170 },
    { id: 'rrid', header: 'RRID in your list', size: 150, accessorFn: ({ rrid }) => rrid ?? '-' },
    { id: 'antibody', header: 'Antibody in the database', size: 320,
      accessorFn: ({ position }) => (options.has(choice[position]) ? antibodyName(options.get(choice[position])!) : ''),
      Cell: ({ row: { original: { position, name } } }) => (
        <Autocomplete
          size="small"
          options={content.choices}
          value={options.get(choice[position]) ?? null}
          getOptionLabel={antibodyName}
          getOptionKey={(option) => option.key}
          getOptionDisabled={(option) => Object.values(choice).includes(option.key)}      // an antibody is used once
          onChange={(_event, option) => {
            const { [position]: _before, ...others } = choice
            onChoice(option ? { ...others, [position]: option.key } : others)
          }}
          renderInput={(params) => (
            <TextField {...params} placeholder="Not used" inputProps={{ ...params.inputProps, 'aria-label': `Antibody of ${name}` }} />)}
        />
      ) },
  ], [content, options, choice])
  return (
    <MaterialReactTable {...TABLE_STYLE} columns={columns} data={rows} autoResetPageIndex={false}
      initialState={{ pagination: { pageSize: 10, pageIndex: 0 }, density: 'compact' }} />
  )
}

/** Results: warning, main groups, marker check, cell types, download. */
const AnnotationResults = ({ result, lineages, fileName }: { result: Annotation; lineages: CellLineageFile; fileName: string }) => {
  const typeGroups = useMemo(() => groupOfTypes(result.types, lineages), [result, lineages])
  const groups = useMemo(() => countGroups(result, typeGroups), [result, typeGroups])
  const nCells = result.cells.name.length
  const known = useMemo(() => KNOWN_MARKERS.flatMap((marker) =>
    result.targets.filter((name) => name === marker || name.startsWith(`${marker} (`))), [result])
  const [showsAll, setShowsAll] = useState(known.length === 0)
  const shown = showsAll ? result.targets : known
  const nAssigned = groups.reduce((total, group) => total + group.cells, 0)

  const columns = useMemo<MRT_ColumnDef<AnnotatedType>[]>(() => [
    { accessorKey: 'label', header: 'Cell type', size: 280, Cell: ({ cell }) => <b>{cell.getValue<string>()}</b> },
    { id: 'group', header: 'Main group', size: 170, accessorFn: (row) => typeGroups[result.types.indexOf(row)] },
    { accessorKey: 'cells', header: 'Cells', size: 90, Cell: ({ cell }) => number(cell.getValue<number>()) },
    { accessorKey: 'agreement', header: 'Agreement', size: 110, Cell: ({ cell }) => percent(cell.getValue<number>()) },
    { accessorKey: 'id', header: 'Cell Ontology ID', size: 150 },
  ], [result, typeGroups])

  const bars = useMemo(() => {
    const rows = [...groups, ...(nCells > nAssigned ? [{ name: NOT_ASSIGNED, cells: nCells - nAssigned }] : [])]
    return {
      data: [{
        type: 'bar', orientation: 'h', y: rows.map(({ name }) => name), x: rows.map(({ cells }) => cells),
        text: rows.map(({ cells }) => `${number(cells)} (${cellShare(cells / nCells)})`), textposition: 'outside', cliponaxis: false,
        marker: { color: rows.map(({ name }) => (name === NOT_ASSIGNED ? COLORS.deEmphasis : COLORS.series)) },
        hovertemplate: '<b>%{y}</b><br>%{x:,} cells<extra></extra>',
      }],
      layout: {
        margin: { l: 8, r: 110, t: 8, b: 40 },
        xaxis: axis({ title: { text: 'Cells', font: { color: COLORS.textSecondary, size: 12 } }, nticks: 4, tickangle: 0 }),
        yaxis: axis({ autorange: 'reversed', showgrid: false, ticklabelstandoff: 8, tickfont: { color: COLORS.textPrimary, size: 13 } }),
      },
      height: 60 + rows.length * (ROW_HEIGHT + 8),
    }
  }, [groups, nCells, nAssigned])

  const largeGroups = useMemo(() => groups.filter(({ cells }) => cells >= MIN_GROUP_SIZE), [groups])
  const heatmap = useMemo(() => ({
    data: [{
      type: 'heatmap', x: largeGroups.map(({ name }) => name), y: shown,
      z: shown.map((name) => largeGroups.map((group) => group.positive[result.targets.indexOf(name)])),
      zmin: 0, zmax: 1, colorscale: HEATMAP_COLOURS, xgap: 2, ygap: 1,
      colorbar: { tickformat: '.0%', thickness: 10, len: 240, lenmode: 'pixels', y: 1, yanchor: 'top', outlinewidth: 0 },
      hovertemplate: '<b>%{y}</b> on %{x}<br>%{z:.0%} of the cells are positive<extra></extra>',
    }],
    layout: {
      margin: { l: 8, r: 8, t: 8, b: 8 },
      xaxis: axis({ side: 'top', showgrid: false, tickangle: -40, tickfont: { color: COLORS.textPrimary, size: 12 } }),
      yaxis: axis({ autorange: 'reversed', showgrid: false, type: 'category', dtick: 1, ticklabelstandoff: 6, tickfont: { color: COLORS.textPrimary, size: 12 } }),
    },
    height: 150 + shown.length * ROW_HEIGHT,
  }), [largeGroups, result, shown])

  return (
    <>
      <Alert severity="warning">
        <b>Check the labels before you use them.</b> A cell type that is not in the reference still gets a label, the one of
        another cell type. The main group is more reliable than the exact cell type.
      </Alert>

      <SectionCard title="Main groups"
        subtitle={`${number(nAssigned)} of ${number(nCells)} cells got a label.${result.cells_in_file > nCells
          ? ` Your file has ${number(result.cells_in_file)} cells; ${number(nCells)} of them were chosen at random.` : ''}`}
        actions={(
          <Button variant="contained" startIcon={<DownloadIcon />}
            onClick={() => download(labelsAsCsv(result, typeGroups), `${fileName.replace(/(\.(csv|tsv|txt))?(\.gz)?$/i, '')}_cell_types.csv`)}>
            Download labels
          </Button>)}>
        <Stack spacing={2}>
          <PlotlyChart {...bars} ariaLabel="Number of cells in each main group" />
          <InfoNote>
            <b>Not assigned:</b> positive for almost none or almost all of the antibodies, or not similar to any reference cell.
          </InfoNote>
        </Stack>
      </SectionCard>

      <SectionCard title="Check with known markers"
        subtitle={`Share of the cells that are positive for each antibody. For example, T cells should be positive for CD3, and B cells for CD19. Groups with fewer than ${MIN_GROUP_SIZE} cells are not shown.`}
        actions={known.length > 0 && known.length < result.targets.length && (
          <FormControlLabel label={`All ${result.targets.length} antibodies`}
            control={<Switch size="small" checked={showsAll} onChange={(event) => setShowsAll(event.target.checked)} />} />)}>
        <PlotlyChart {...heatmap} ariaLabel="Share of positive cells for each antibody in each main group" />
      </SectionCard>

      <SectionCard title="Cell types">
        <Stack spacing={2}>
          <InfoNote>
            <b>Agreement:</b> how many of the most similar reference cells have the same cell type (mean of the cells). A high
            value does not prove that a label is right.
          </InfoNote>
          <MaterialReactTable {...TABLE_STYLE} columns={columns} data={result.types}
            initialState={{ pagination: { pageSize: 10, pageIndex: 0 } }} />
        </Stack>
      </SectionCard>

      <SectionCard title="How the labels were made">
        <Stack spacing={2}>
          <Typography variant="body2">
            <b>Antibodies:</b> {result.targets.length} were used.
            {result.not_used.length > 0 && ` Left out, because they do not separate positive from negative cells or were measured on too few reference cells: ${result.not_used.join(', ')}.`}
          </Typography>
          {!result.is_corrected && (
            <Typography variant="body2">
              <b>Differences between experiments</b> could not be corrected with these antibodies. Your cells were compared
              with the reference cells directly.
            </Typography>
          )}
          <Typography variant="body2">
            <b>Reference:</b> {number(result.reference.cells)} database cells of these {result.reference.types.length} cell
            types. Other cell types cannot be found: {result.reference.types.join('; ')}.
          </Typography>
        </Stack>
      </SectionCard>
    </>
  )
}

const AnnotateCells = () => {
  const [counts, setCounts] = useState<File | null>(null)
  const [antibodyList, setAntibodyList] = useState<File | null>(null)
  const [content, setContent] = useState<FileContent | null>(null)
  const [choice, setChoice] = useState<Record<number, string>>({})         // position of the column -> key of its antibody
  const [tissues, setTissues] = useState<string[]>([])
  const [activity, setActivity] = useState<'reading' | 'annotating' | null>(null)
  const [progress, setProgress] = useState<Progress | null>(null)
  const [message, setMessage] = useState('')                               // why there is no result
  const [result, setResult] = useState<Annotation | null>(null)
  const [lineages, setLineages] = useState<CellLineageFile | null>(null)

  useEffect(() => stopAnnotation, [])                                      // leaving the page: free the memory

  /** Run one step; its errors become a message for the visitor. */
  const runStep = async (name: 'reading' | 'annotating', step: () => Promise<string | undefined>) => {
    setActivity(name)
    setMessage('')
    setResult(null)
    try {
      setMessage(await step() ?? '')
    } catch (error) {
      if (String(error).includes('stopped')) return                        // cancelled by the visitor
      console.error('Cell annotation:', error)
      stopAnnotation()
      setMessage(/memory/i.test(String(error))
        ? 'Your browser ran out of memory. Please close other tabs, or use a file with fewer cells.'
        : 'Something went wrong. Please check your connection and try again.')
    } finally {
      setActivity(null)
      setProgress(null)
    }
  }

  /** Read the files again after one of them was chosen. */
  const openFiles = (files: CountFiles) => {
    setContent(null)
    if (files.counts.size > MAX_FILE_SIZE) {
      setResult(null)
      setMessage(`This file is too large for a browser (more than ${MAX_FILE_SIZE / 1e6} MB). Please use a part of the cells, or the package.`)
      return
    }
    runStep('reading', async () => {
      const { value, message: reason } = await describeFiles(files)
      if (value) {
        setContent(value)
        setChoice(Object.fromEntries(value.columns.flatMap(({ key }, position) => (key ? [[position, key]] : []))))
      }
      return reason
    })
  }
  const handleCounts = (file: File) => { setCounts(file); openFiles({ counts: file, antibodyList }) }
  const handleAntibodyList = (file: File) => { setAntibodyList(file); if (counts) openFiles({ counts, antibodyList: file }) }

  const annotate = () => runStep('annotating', async () => {
    setLineages(lineages ?? await (await fetch(await versionedUrl('/data/cell_lineage.json'))).json())
    const { value, message: reason } = await annotateFiles({ counts: counts!, antibodyList }, choice, tissues, setProgress)
    stopAnnotation()                                                       // frees up to 4 GB; a next run starts again
    if (value) setResult(value)
    return reason
  })
  const [handleRunClick, reminder] = useRunReminder({ onRun: annotate, runLabel: 'Annotate cells', downloadSize: DOWNLOAD_SIZE })

  const nChosen = Object.keys(choice).length
  const cloneOfKey = useMemo(() => new Map(content?.choices.map(({ key, clone }) => [key, clone])), [content])
  const nByClone = Object.values(choice).filter((key) => cloneOfKey.get(key)).length
  return (
    <Box>
      <PageHeader
        compact
        eyebrow="Annotate cells"
        title="Find the cell types in your data"
        description="Open your antibody counts and the list of your antibodies. Each of your cells gets the cell type of the most similar cells in the database."
      />
      <PageBody>
        <FilesCard counts={counts} antibodyList={antibodyList} isDisabled={activity !== null} onCounts={handleCounts} onAntibodyList={handleAntibodyList} />
        {activity === 'reading' && (
          <Box role="status">
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              Reading your files in your browser. The first time, this also downloads about {DOWNLOAD_SIZE}.
            </Typography>
            <LinearProgress />
          </Box>
        )}

        {content && (
          <SectionCard step={2} title="Check the antibodies"
            subtitle={`${number(content.cells)} cells. ${nChosen} of ${content.columns.length} columns are used: ${nByClone} matched by clone, ${nChosen - nByClone} by target only.${nChosen < content.columns.length ? ' Those not used are at the end of the table.' : ''} Correct a wrong one, or empty it to leave it out.`}>
            <Stack spacing={2.5}>
              {!antibodyList && (
                <Alert severity="info">
                  <b>The antibody list is missing.</b> The antibodies were matched by name, and any clone against the same
                  target is used. Add your list in step 1 to match them by clone.
                </Alert>)}
              <AntibodyTable content={content} choice={choice} onChoice={setChoice} />
              {nChosen < FEW_ANTIBODIES && (
                <Alert severity="info">With fewer than {FEW_ANTIBODIES} antibodies, similar cell types are hard to tell apart.</Alert>)}
              {content.cells > MAX_CELLS && (
                <Alert severity="info">
                  {number(MAX_CELLS)} of your cells are chosen at random, because more do not fit into a browser. For all cells, use
                  the <Link href="https://immunopheno.readthedocs.io/" target="_blank" rel="noreferrer" underline="always">ImmunoPheno Python package</Link>.
                </Alert>)}
            </Stack>
          </SectionCard>
        )}
        {content && (
          <SectionCard step={3} title="Choose the reference" subtitle="The database cells that yours are compared with.">
            <Grid container spacing={2.5} alignItems="flex-start">
              <Grid item xs={12} md={8}>
                <TissuePicker label="Tissues" placeholder="All tissues" value={tissues} onChange={setTissues}
                  helperText="Choose the tissue of your cells, if it is in the list. Otherwise leave this empty." />
              </Grid>
              <Grid item xs={12} md={4}>
                <Stack direction="row" justifyContent="flex-end">
                  <Button variant="contained" size="large" startIcon={<PlayArrowIcon />} onClick={handleRunClick} disabled={activity !== null}>
                    Annotate cells
                  </Button>
                </Stack>
              </Grid>
            </Grid>
          </SectionCard>
        )}
        {reminder}

        {activity === 'annotating' && (
          <Box role="status">
            <Stack direction="row" spacing={2} alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
              <Typography variant="body2" color="text.secondary">
                {progress ? `${STEPS[progress.step]}${progress.total > 1 ? ` (${Math.min(progress.done + 1, progress.total)} of ${progress.total})` : ''}. ` : 'Starting. '}
                This can take a few minutes. Please keep this tab open.
              </Typography>
              <Button size="small" onClick={stopAnnotation}>Cancel</Button>
            </Stack>
            {progress && progress.total > 1
              ? <LinearProgress variant="determinate" value={100 * progress.done / progress.total} />
              : <LinearProgress />}
          </Box>
        )}
        {message && <Alert severity="info">{message}</Alert>}
        {result && lineages && <AnnotationResults result={result} lineages={lineages} fileName={counts?.name ?? 'cells'} />}
      </PageBody>
    </Box>
  )
}

export default AnnotateCells
