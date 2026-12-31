import { useCallback, useEffect, useMemo, useState } from 'react'
import { default as axios } from "axios";
import { MaterialReactTable, type MRT_ColumnDef } from 'material-react-table';
import {
  Alert, Box, FormControl, Grid, InputLabel, Link, MenuItem, Paper, Select, Stack, Tab, Tabs,
  ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';

import PlotlyLoad from './PlotlyLoad';
import { HeroStat, PageBody, PageHeader, SectionCard, SectionTitle } from './ui/PageParts';
import { TABLE_STYLE } from './ui/tableStyle';
import { ReferenceLinks } from './ui/ReferenceLinks';
import { versionedUrl } from '../versionedUrl';
import PlotlyChart, { axis, COLORS } from './overview/PlotlyChart';
import {
  type AntibodyCount, type CellGroupCount, type CellLineageFile, type DatabaseOverview as Overview, type Experiment,
  countAntibodies, countCellGroups, countLineages, experimentLabel, formatNumber,
  targetExperimentMap,
} from './overview/overviewData';

/*
Home page (/, also the old /explore): what the database holds, from one call to /api/databaseoverview
(and the lineage of each Cell Ontology ID: /data/cell_lineage.json, built by utils/27_web_server_update/cl_lineage.py).

  header                  introduction of ImmunoPheno and the totals of the whole database (ui/PageParts.tsx)
  tissue filter           every chart and table below shows only the experiments of this tissue
  at a glance             cells per tissue (ranked bars; a click on a bar sets the filter), and
                          cell types per lineage (how many cell types each lineage, T cell, B cell, ..., is split into)
  experiments             cells, antibodies and cell types per experiment, three panels on one experiment axis
  target x experiment     map of which experiment measured which antibody target
  tables                  experiments, cell types, antibodies (the table view of every chart), one tab each

Cell types = the database's cell type labels (cells.cellLabel, 251), not their Cell Ontology IDs (cells.idCL).
*/

const URL = "" // empty so NGINX sends /api/ to the node server (as in the other components)
const ALL_TISSUES = 'all';
const TOP_TARGETS = 30;         // antibody targets shown before "All" is chosen (most experiments first)
const BAR_HEIGHT = 22;          // px per bar of a horizontal bar chart
const GLANCE_MARGIN = { l: 206, r: 24, t: 8, b: 40 };   // px; the same for both charts, so their bars get the same width
const EXPERIMENT_PANELS = [[0, 0.29], [0.355, 0.645], [0.71, 1]];   // left and right end of the three equal panels
const LINEAGE_LABELS_SHOWN = 6; // cell types named in the hover of a lineage bar
const LINEAGE_FILE = '/data/cell_lineage.json';
const INITIAL_TABLE_STATE = { density: 'compact' as const, pagination: { pageIndex: 0, pageSize: 10 } };
const NAV_BAR_HEIGHT = 60;      // px; the sticky filter row stays just below the sticky top bar (NavBar.tsx)

// ------------------------------------------------------------------ small building blocks
/** Horizontal ranked bar chart: one bar per row, largest at the top, one hue (or gray when not `emphasized`). */
function rankedBars(labels: string[], values: number[], hover: string[], emphasized?: boolean[]) {
  return {
    type: 'bar',
    orientation: 'h',
    y: labels,
    x: values,
    customdata: hover,
    hovertemplate: '%{customdata}<extra></extra>',
    marker: { color: emphasized ? emphasized.map((on) => (on ? COLORS.series : COLORS.deEmphasis)) : COLORS.series },
  };
}

// ------------------------------------------------------------------ the page
const DatabaseOverview = () => {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tissue, setTissue] = useState<string>(ALL_TISSUES);           // idBTO, or ALL_TISSUES
  const [lineageFile, setLineageFile] = useState<CellLineageFile | null>(null);
  const [targetsShown, setTargetsShown] = useState<'top' | 'all'>('top');
  const [tableTab, setTableTab] = useState<'experiments' | 'cellTypes' | 'antibodies'>('experiments');

  useEffect(() => {
    axios.get(`${URL}/api/databaseoverview`)
      .then((response) => setOverview(response.data))
      .catch((error) => setLoadError(String(error)));
    // Lineages: a static file with every Cell Ontology term, so it fits every state of the database; without it, only
    // the lineage chart is left out
    versionedUrl(LINEAGE_FILE)
      .then((url) => axios.get(url))
      .then((response) => setLineageFile(response.data))
      .catch(() => setLineageFile(null));
  }, []);

  // ---------------------------------------------------------------- counts for the chosen tissue
  const experiments: Experiment[] = useMemo(() => (overview?.experiments ?? [])
    .filter((experiment) => tissue === ALL_TISSUES || experiment.idBTO === tissue), [overview, tissue]);
  const experimentIds = useMemo(() => new Set(experiments.map((e) => e.idExperiment)), [experiments]);
  // Cell types = cell type labels (cells.cellLabel), most cells first
  const cellTypes: CellGroupCount[] = useMemo(
    () => (overview ? countCellGroups(overview, experimentIds, 'label') : []), [overview, experimentIds]);
  const antibodies: AntibodyCount[] = useMemo(
    () => (overview ? countAntibodies(overview, experimentIds) : []), [overview, experimentIds]);
  const targets = useMemo(() => targetExperimentMap(antibodies), [antibodies]);   // measured targets, (n_targets,)
  const lineages = useMemo(
    () => (lineageFile ? countLineages(cellTypes, lineageFile) : []), [cellTypes, lineageFile]);

  // Tissues with their cells (all experiments: this chart is the filter itself), most cells first
  const tissueCells = useMemo(() => (overview?.tissues ?? [])
    .map((t) => {
      const ofTissue = overview!.experiments.filter((e) => e.idBTO === t.idBTO);
      return { ...t, n_cells: ofTissue.reduce((sum, e) => sum + e.n_cells, 0), n_experiments: ofTissue.length };
    })
    .filter((t) => t.n_experiments > 0)
    .sort((a, b) => b.n_cells - a.n_cells), [overview]);

  // Click on a tissue bar: show only that tissue; a second click on it shows all tissues again
  const toggleTissue = useCallback((event: any) => {
    const clickedName = event.points?.[0]?.y;                        // the bar's label = tissue name
    const clicked = tissueCells.find((t) => t.name === clickedName)?.idBTO;
    if (clicked) setTissue((current) => (current === clicked ? ALL_TISSUES : clicked));
  }, [tissueCells]);

  // ---------------------------------------------------------------- chart data (only rebuilt on a filter change)
  const tissueChart = useMemo(() => ({
    data: [rankedBars(
      tissueCells.map((t) => t.name),
      tissueCells.map((t) => t.n_cells),
      tissueCells.map((t) => `<b>${t.name}</b> (${t.idBTO})<br>${formatNumber(t.n_cells)} cells in ${t.n_experiments} experiments`),
      tissueCells.map((t) => tissue === ALL_TISSUES || t.idBTO === tissue))],   // selected tissue blue, others gray
    layout: {
      margin: GLANCE_MARGIN,
      yaxis: axis({ autorange: 'reversed', showgrid: false }),
      xaxis: axis({ title: { text: 'Cells', font: { color: COLORS.textSecondary, size: 12 } } }),
    },
  }), [tissueCells, tissue]);

  // Experiments ranked by cells; the antibody panel shares the same experiment axis (two panels, not two y-scales)
  const experimentChart = useMemo(() => {
    const ranked = [...experiments].sort((a, b) => b.n_cells - a.n_cells);
    const labels = ranked.map((e) => experimentLabel(e));
    const hover = ranked.map((e) => `<b>E${e.idExperiment}</b> ${e.name}<br>${e.tissue} · ${e.type}<br>`
      + `${formatNumber(e.n_cells)} cells · ${e.n_antibodies} antibodies<br>`
      + `${e.n_cell_labels} cell types`);
    const panelTitle = (text: string, axisName: string) =>
      ({ text: `<b>${text}</b>`, xref: `${axisName} domain`, yref: 'paper', x: 0, y: 1, yanchor: 'bottom', showarrow: false });
    return {
      // Three panels on one experiment axis (three x scales side by side, never two scales on one panel)
      data: [
        { ...rankedBars(labels, ranked.map((e) => e.n_cells), hover), xaxis: 'x', yaxis: 'y' },
        { ...rankedBars(labels, ranked.map((e) => e.n_antibodies), hover), xaxis: 'x2', yaxis: 'y' },
        { ...rankedBars(labels, ranked.map((e) => e.n_cell_labels), hover), xaxis: 'x3', yaxis: 'y' },
      ],
      layout: {
        margin: { l: 8, r: 16, t: 28, b: 40 },
        yaxis: axis({ autorange: 'reversed', showgrid: false }),
        xaxis: axis({ domain: EXPERIMENT_PANELS[0] }),
        xaxis2: axis({ domain: EXPERIMENT_PANELS[1], anchor: 'y' }),
        xaxis3: axis({ domain: EXPERIMENT_PANELS[2], anchor: 'y' }),
        annotations: [panelTitle('Cells', 'x'), panelTitle('Antibodies measured', 'x2'), panelTitle('Cell types', 'x3')],
      },
      height: Math.max(160, ranked.length * BAR_HEIGHT + 80),
    };
  }, [experiments]);

  // Lineages ranked by their number of cell types: how finely each broad lineage is annotated
  const lineageChart = useMemo(() => ({
    data: [{
      ...rankedBars(
        lineages.map((l) => l.name),
        lineages.map((l) => l.n_cell_types),
        lineages.map((l) => `<b>${l.name}</b><br>${l.n_cell_types} cell types on ${l.n_cl_terms} CL terms`
          + ` (${l.n_finer} finer than any CL term)<br>${formatNumber(l.n_cells)} cells<br>`
          + `Most cells: ${l.labels.slice(0, LINEAGE_LABELS_SHOWN).join(', ')}`
          + (l.labels.length > LINEAGE_LABELS_SHOWN ? ', …' : ''))),
      text: lineages.map((l) => String(l.n_cell_types)),          // the number at the end of each bar
      textposition: 'outside',
      cliponaxis: false,
      textfont: { color: COLORS.textSecondary, size: 12 },
    }],
    layout: {
      margin: GLANCE_MARGIN,
      yaxis: axis({ autorange: 'reversed', showgrid: false }),
      xaxis: axis({ title: { text: 'Cell types', font: { color: COLORS.textSecondary, size: 12 } } }),
    },
    height: Math.max(160, lineages.length * 30 + 60),
  }), [lineages]);

  // Map: rows = antibody targets (most experiments first), columns = experiments E1, E2, ...; filled = measured
  const shownTargets = useMemo(
    () => (targetsShown === 'top' ? targets.slice(0, TOP_TARGETS) : targets), [targets, targetsShown]);
  const targetMapChart = useMemo(() => {
    const columns = [...experiments].sort((a, b) => a.idExperiment - b.idExperiment);   // E1, E2, ... E22
    const z = shownTargets.map((t) => columns.map((e) => (t.antibodiesIn.has(e.idExperiment) ? 1 : null)));   // (n_targets, n_experiments)
    const hover = shownTargets.map((t) => columns.map((e) => {
      const measuredBy = t.antibodiesIn.get(e.idExperiment) ?? [];
      return `<b>${t.abTarget}</b> · measured in ${t.n_experiments} of ${columns.length} experiments<br>`
        + `E${e.idExperiment} ${experimentLabel(e, 60).split(' · ')[1]}<br>${e.tissue}<br>`
        + measuredBy.map((a) => `${a.idAntibody} (clone ${a.cloneID})`).join('<br>');
    }));
    const rowHeight = shownTargets.length > TOP_TARGETS ? 14 : 18;
    return {
      data: [{
        type: 'heatmap',
        x: columns.map((e) => `E${e.idExperiment}`),
        y: shownTargets.map((t) => t.abTarget),
        z,
        customdata: hover,
        hovertemplate: '%{customdata}<extra></extra>',
        colorscale: [[0, COLORS.presence], [1, COLORS.presence]],   // one fill: measured or not (no scale to read)
        showscale: false,
        hoverongaps: false,                                     // no hover on the empty cells
        xgap: 2,
        ygap: 2,                                                // 2px surface gap between cells
      }],
      layout: {
        margin: { l: 8, r: 8, t: 8, b: 60 },
        yaxis: axis({ autorange: 'reversed', showgrid: false, type: 'category', dtick: 1,
                      tickfont: { color: COLORS.textSecondary, size: rowHeight < 18 ? 10 : 12 } }),
        xaxis: axis({ showgrid: false, type: 'category', tickangle: -45, dtick: 1, side: 'bottom',
                      title: { text: 'Experiment', font: { color: COLORS.textSecondary, size: 12 } } }),
      },
      height: Math.max(220, shownTargets.length * rowHeight + 120),
    };
  }, [experiments, shownTargets]);

  // ---------------------------------------------------------------- table columns
  const experimentColumns = useMemo<MRT_ColumnDef<Experiment>[]>(() => [
    { accessorKey: 'idExperiment', header: 'ID', size: 60 },
    { accessorKey: 'name', header: 'Experiment', size: 300 },
    { accessorKey: 'tissue', header: 'Tissue', size: 150 },
    { accessorKey: 'type', header: 'Type', size: 70 },
    { accessorKey: 'n_cells', header: 'Cells', Cell: ({ cell }) => formatNumber(cell.getValue<number>()) },
    { accessorKey: 'n_antibodies', header: 'Antibodies', size: 100 },
    { accessorKey: 'n_cell_labels', header: 'Cell types', size: 100 },
    {
      id: 'reference', header: 'Reference', enableSorting: false,
      accessorFn: (row) => `${row.pmid ?? ''} ${row.doi ?? ''}`,
      Cell: ({ row }) => <ReferenceLinks pmid={row.original.pmid} doi={row.original.doi} />,
    },
  ], []);

  const cellTypeColumns = useMemo<MRT_ColumnDef<CellGroupCount>[]>(() => [
    { accessorKey: 'name', header: 'Cell type', size: 360 },
    { accessorKey: 'n_cells', header: 'Cells', size: 100, Cell: ({ cell }) => formatNumber(cell.getValue<number>()) },
    { accessorKey: 'n_experiments', header: 'Experiments', size: 100 },
  ], []);

  const antibodyColumns = useMemo<MRT_ColumnDef<AntibodyCount>[]>(() => [
    {
      accessorKey: 'idAntibody', header: 'Antibody ID (RRID)',
      Cell: ({ cell }) => <Link href={`https://scicrunch.org/resolver/RRID:${cell.getValue<string>()}`} target="_blank" rel="noreferrer">{cell.getValue<string>()}</Link>,
    },
    { accessorKey: 'abTarget', header: 'Target' },
    { accessorKey: 'abName', header: 'Name', size: 220 },
    { accessorKey: 'cloneID', header: 'Clone' },
    { accessorKey: 'host', header: 'Host' },
    { accessorKey: 'n_experiments', header: 'Experiments' },
    { id: 'experiments', header: 'Experiment IDs', accessorFn: (row) => row.experiments.join(', '), enableSorting: false },
  ], []);

  // Column order = the order of the column definitions (stated explicitly: MRT may otherwise move a column)
  const columnOrder = (columns: { id?: string; accessorKey?: unknown }[]) =>
    columns.map((column) => String(column.id ?? column.accessorKey));
  const tableOptions = {
    ...TABLE_STYLE,
    enableDensityToggle: false,
    enableFullScreenToggle: false,
    enableColumnActions: false,
    layoutMode: 'grid' as const,   // columns share the card width, so the last columns (e.g. Reference links) stay visible
    muiTableBodyCellProps: { sx: { ...TABLE_STYLE.muiTableBodyCellProps.sx, whiteSpace: 'normal' } },   // long names wrap
  };

  // ---------------------------------------------------------------- render
  if (loadError) {
    return <PageBody><Alert severity="error">The database summary could not be loaded: {loadError}</Alert></PageBody>;
  }
  if (!overview) {
    return (
      <PageBody>
        <PlotlyLoad />
        <Typography align="center" sx={{ color: 'text.secondary' }}>Reading the database (a few seconds the first time)…</Typography>
      </PageBody>
    );
  }

  const totals = overview.totals;
  const tissueName = tissue === ALL_TISSUES ? 'all tissues' : overview.tissues.find((t) => t.idBTO === tissue)?.name;
  const measuredAntibodies = antibodies.filter((a) => a.n_experiments > 0);
  // The two charts side by side (tissues, lineages) get the same height, so their cards end on one line
  const glanceHeight = Math.max(160, tissueCells.length * 30 + 60, lineageFile ? lineageChart.height : 0);

  // Totals of the whole database (not filtered), shown in the header
  const heroStats = [
    { label: 'Cells', value: totals.cells },
    { label: 'Cell types', value: totals.cell_labels },
    { label: 'Antibodies', value: totals.antibodies, note: `${formatNumber(totals.antibodies_measured)} with measurements` },
    { label: 'Antibody targets', value: totals.targets, note: `${formatNumber(totals.clones)} clones` },
    { label: 'Experiments', value: totals.experiments },
    { label: 'Tissues', value: totals.tissues },
    { label: 'Expression values', value: totals.expression_values, note: 'cell × antibody' },
  ];

  return (
    <Box>
      {/* ---------- header: introduction (moved here from the search page) and the totals ---------- */}
      <PageHeader
        eyebrow="Single-cell proteotranscriptomic reference database"
        title="ImmunoPheno"
        description={<>
          Plan and analyze immunophenotyping experiments with published single-cell data. The database brings together
          CITE-seq, Abseq and REAP-seq datasets, which measure proteins and RNA in the same cells.
          <Box component="p" sx={{ mt: 2, mb: 0 }}>
            Choose a task under <b>Start</b> in the menu, or browse every cell type on
            the <Link href="/ontology">Cell Ontology</Link>.
          </Box>
          {/* The limits: MAX_CELLS and the raw counts in cell_annotation.py, the sampled cells of /api/panelcells */}
          <Box component="p" sx={{ mt: 2, mb: 0 }}>
            <b>This website is a lighter version of ImmunoPheno.</b> It computes in your browser, so panel design and cell
            annotation use a sample of the database. Annotation takes raw CITE-seq counts, up to 20,000 cells, and most
            settings are fixed.
          </Box>
          <Box component="p" sx={{ mt: 2, mb: 0 }}>
            <b>For full access, use the <Link href="https://github.com/CamaraLab/ImmunoPheno">ImmunoPheno Python package</Link>.</b> It
            has every function and setting, and also works with larger datasets and cytometry data.
          </Box>
        </>}
      >
        <Grid container columnSpacing={3} rowSpacing={4}>
          {heroStats.map((stat) => (
            <Grid item key={stat.label} xs={6} sm={4} md={3} lg={12 / 7}>
              <HeroStat value={formatNumber(stat.value)} label={stat.label} note={stat.note} />
            </Grid>
          ))}
        </Grid>
        <Typography sx={{ mt: 3, fontSize: 12.5, color: 'text.disabled' }}>Summary built {overview.generated}</Typography>
      </PageHeader>

      <PageBody>
        {/* ---------- filters: one row above every chart, stays in view below the top bar ---------- */}
        <Paper elevation={0} sx={{
          p: 1.5, px: 2, position: 'sticky', top: NAV_BAR_HEIGHT, zIndex: 10, borderRadius: '14px',
          border: '1px solid', borderColor: 'divider', backgroundColor: 'rgba(255,255,255,0.92)', backdropFilter: 'blur(12px)',
        }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
            <FormControl size="small" sx={{ minWidth: 260 }}>
              <InputLabel id="tissue-filter-label">Tissue</InputLabel>
              <Select labelId="tissue-filter-label" label="Tissue" value={tissue} onChange={(event) => setTissue(event.target.value)}>
                <MenuItem value={ALL_TISSUES}>All tissues</MenuItem>
                {tissueCells.map((t) => <MenuItem key={t.idBTO} value={t.idBTO}>{t.name} ({t.n_experiments})</MenuItem>)}
              </Select>
            </FormControl>
            <Typography variant="body2" sx={{ color: 'text.secondary', ml: { md: 'auto !important' } }}>
              Showing <b>{tissueName}</b>: {experiments.length} experiments · {formatNumber(experiments.reduce((s, e) => s + e.n_cells, 0))} cells ·{' '}
              {cellTypes.length} cell types · {measuredAntibodies.length} antibodies
            </Typography>
          </Stack>
        </Paper>

        {/* ---------- at a glance: where the cells come from, and how finely they are annotated ---------- */}
        <SectionTitle eyebrow="At a glance" title="Tissues and cell lineages"
          subtitle={`${formatNumber(totals.cell_labels)} cell types across ${totals.experiments} experiments.`} />
        <Grid container spacing={3}>
          <Grid item xs={12} md={6}>
            <SectionCard title="Cells per tissue" subtitle="Click a bar to show only that tissue; click it again for all tissues." sx={{ height: '100%' }}>
              <PlotlyChart data={tissueChart.data} layout={tissueChart.layout} height={glanceHeight}
                onClick={toggleTissue} ariaLabel="Bar chart of the number of cells per tissue" />
            </SectionCard>
          </Grid>
          {lineageFile && (
            <Grid item xs={12} md={6}>
              <SectionCard title="Cell types per lineage" sx={{ height: '100%' }}
                subtitle={`Lineages from the Cell Ontology (${lineageFile.release}). Hover a bar for its cell types.`}>
                <PlotlyChart data={lineageChart.data} layout={lineageChart.layout} height={lineageChart.height}
                  ariaLabel="Bar chart of the number of cell types per cell lineage" />
              </SectionCard>
            </Grid>
          )}
        </Grid>

        {/* ---------- experiments ---------- */}
        <SectionTitle eyebrow="Experiments" title="What each experiment contributes" />
        <SectionCard title="Cells, antibodies and cell types per experiment" subtitle="Most cells first. Hover a bar for the full name.">
          <PlotlyChart data={experimentChart.data} layout={experimentChart.layout} height={experimentChart.height}
            ariaLabel="Bar charts of cells and antibodies per experiment" />
        </SectionCard>

        {/* ---------- antibodies ---------- */}
        <SectionTitle eyebrow="Antibodies" title="Which experiments measured which targets" />
        <SectionCard title="Antibody targets × experiments"
          subtitle={`Filled = the experiment measured the target (with any antibody). Most widely measured first. ${targetsShown === 'top' ? `Top ${Math.min(TOP_TARGETS, targets.length)} of ${targets.length} targets.` : `All ${targets.length} targets.`}`}
          actions={(
            <ToggleButtonGroup size="small" exclusive color="primary" value={targetsShown}
              onChange={(_, value) => value && setTargetsShown(value)}>
              <ToggleButton value="top">Top {TOP_TARGETS}</ToggleButton>
              <ToggleButton value="all">All {targets.length}</ToggleButton>
            </ToggleButtonGroup>
          )}>
          <PlotlyChart data={targetMapChart.data} layout={targetMapChart.layout} height={targetMapChart.height}
            ariaLabel="Map of which experiment measured which antibody target" />
        </SectionCard>

        {/* ---------- tables: the table view of the charts above, one tab each ---------- */}
        <SectionTitle eyebrow="Browse" title="The data behind the charts" subtitle="Search, sort and page through every table; they follow the tissue filter." />
        <SectionCard>
          <Tabs value={tableTab} onChange={(_, value) => setTableTab(value)} sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
            <Tab value="experiments" label={`Experiments (${experiments.length})`} />
            <Tab value="cellTypes" label={`Cell types (${cellTypes.length})`} />
            <Tab value="antibodies" label={`Antibodies (${measuredAntibodies.length})`} />
          </Tabs>
          {tableTab === 'experiments' && (
            <MaterialReactTable columns={experimentColumns} data={experiments} {...tableOptions}
              initialState={{ ...INITIAL_TABLE_STATE, columnOrder: columnOrder(experimentColumns) }} />
          )}
          {tableTab === 'cellTypes' && (
            <MaterialReactTable columns={cellTypeColumns} data={cellTypes} {...tableOptions}
              initialState={{ ...INITIAL_TABLE_STATE, columnOrder: columnOrder(cellTypeColumns) }} />
          )}
          {tableTab === 'antibodies' && (
            <MaterialReactTable columns={antibodyColumns} data={measuredAntibodies} {...tableOptions}
              initialState={{ ...INITIAL_TABLE_STATE, columnOrder: columnOrder(antibodyColumns) }} />
          )}
        </SectionCard>
      </PageBody>
    </Box>
  );
};

export default DatabaseOverview;
