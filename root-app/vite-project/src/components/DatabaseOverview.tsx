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
import PlotlyChart, { axis, COLORS, GREY_SCALE } from './overview/PlotlyChart';
import {
  type AntibodyCount, type CellGroupCount, type DatabaseOverview as Overview, type Experiment,
  cellGroupExperimentCounts, countAntibodies, countCellGroups, countTargets, experimentLabel, formatNumber,
} from './overview/overviewData';

/*
Home page (/, also the old /explore): what the database holds, from one call to /api/databaseoverview.

  header                  introduction of ImmunoPheno and the totals of the whole database (ui/PageParts.tsx)
  tissue filter           every chart and table below shows only the experiments of this tissue
  cells per tissue        ranked bars; a click on a bar sets the filter
  experiments             cells, antibodies and cell types per experiment, three panels on one experiment axis
  cell types              ranked bars of cells per cell type
  cell type x experiment  heatmap of cell counts (log scale)

Cell types = the database's cell type labels (cells.cellLabel, 251), not their Cell Ontology IDs (cells.idCL).
  antibodies              experiments per antibody, and the most widely measured targets
  tables                  experiments, cell types, antibodies (the table view of every chart), one tab each
*/

const URL = "" // empty so NGINX sends /api/ to the node server (as in the other components)
const ALL_TISSUES = 'all';
const TOP_CELL_TYPES = 30;      // cell types shown before "All" is chosen
const TOP_TARGETS = 30;
const BAR_HEIGHT = 22;          // px per bar of a horizontal bar chart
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
  const [cellTypesShown, setCellTypesShown] = useState<'top' | 'all'>('top');
  const [tableTab, setTableTab] = useState<'experiments' | 'cellTypes' | 'antibodies'>('experiments');

  useEffect(() => {
    axios.get(`${URL}/api/databaseoverview`)
      .then((response) => setOverview(response.data))
      .catch((error) => setLoadError(String(error)));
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
  const targets = useMemo(() => countTargets(antibodies), [antibodies]);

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
        xaxis: axis({ domain: [0, 0.42] }),
        xaxis2: axis({ domain: [0.48, 0.72], anchor: 'y' }),
        xaxis3: axis({ domain: [0.78, 1], anchor: 'y' }),
        annotations: [panelTitle('Cells', 'x'), panelTitle('Antibodies measured', 'x2'), panelTitle('Cell types', 'x3')],
      },
      height: Math.max(160, ranked.length * BAR_HEIGHT + 80),
    };
  }, [experiments]);

  const shownCellTypes = cellTypesShown === 'top' ? cellTypes.slice(0, TOP_CELL_TYPES) : cellTypes;

  const cellTypeChart = useMemo(() => ({
    data: [rankedBars(
      shownCellTypes.map((c) => c.name),
      shownCellTypes.map((c) => c.n_cells),
      shownCellTypes.map((c) => `<b>${c.name}</b><br>${formatNumber(c.n_cells)} cells in ${c.n_experiments} experiments`))],
    layout: {
      yaxis: axis({ autorange: 'reversed', showgrid: false }),
      xaxis: axis({ title: { text: 'Cells', font: { color: COLORS.textSecondary, size: 12 } } }),
    },
    height: Math.max(160, shownCellTypes.length * BAR_HEIGHT + 60),
  }), [shownCellTypes]);

  // Heatmap: rows = the cell types above, columns = experiments in order of their number (E1, E2, ...). Color = log10(cells); empty = none.
  const heatmapChart = useMemo(() => {
    if (!overview) return null;
    const columns = [...experiments].sort((a, b) => a.idExperiment - b.idExperiment);   // E1, E2, ... E22 (tissue: in the hover)
    const cellCount = cellGroupExperimentCounts(overview, 'label');   // `${label}|${idExperiment}` -> cells
    const z = shownCellTypes.map((c) => columns.map((e) => {
      const n = cellCount.get(`${c.key}|${e.idExperiment}`);
      return n ? Math.log10(n) : null;
    }));                                                    // (n_cell_types, n_experiments)
    const hover = shownCellTypes.map((c) => columns.map((e) => {
      const n = cellCount.get(`${c.key}|${e.idExperiment}`) ?? 0;
      return `<b>${c.name}</b><br>E${e.idExperiment} ${experimentLabel(e, 60).split(' · ')[1]}<br>${e.tissue}<br>${formatNumber(n)} cells`;
    }));
    const maxLog = Math.max(1, ...z.flat().filter((v): v is number => v !== null));
    const ticks = [0, 1, 2, 3, 4, 5].filter((t) => t <= Math.ceil(maxLog));
    return {
      data: [{
        type: 'heatmap',
        x: columns.map((e) => `E${e.idExperiment}`),
        y: shownCellTypes.map((c) => c.name),
        z,
        customdata: hover,
        hovertemplate: '%{customdata}<extra></extra>',
        colorscale: GREY_SCALE,
        zmin: 0,
        zmax: maxLog,
        xgap: 2,
        ygap: 2,                                            // 2px surface gap between cells
        colorbar: {
          title: { text: 'Cells', side: 'top', font: { color: COLORS.textSecondary, size: 12 } },
          tickvals: ticks,
          ticktext: ticks.map((t) => formatNumber(10 ** t)),
          tickfont: { color: COLORS.textSecondary, size: 11 },
          thickness: 12,
          outlinewidth: 0,
        },
      }],
      layout: {
        margin: { l: 8, r: 8, t: 8, b: 60 },
        yaxis: axis({ autorange: 'reversed', showgrid: false, type: 'category' }),
        xaxis: axis({ showgrid: false, type: 'category', tickangle: -45, dtick: 1,   // dtick 1: label every experiment
                      title: { text: 'Experiment', font: { color: COLORS.textSecondary, size: 12 } } }),
      },
      height: Math.max(220, shownCellTypes.length * 18 + 120),
    };
  }, [overview, experiments, shownCellTypes]);

  // Antibodies: how many experiments measured each one (column chart over 1..max)
  const antibodyCoverageChart = useMemo(() => {
    const measured = antibodies.filter((a) => a.n_experiments > 0);
    const maxExperiments = Math.max(1, ...measured.map((a) => a.n_experiments));
    const nExperiments = Array.from({ length: maxExperiments }, (_, i) => i + 1);
    const nAntibodies = nExperiments.map((k) => measured.filter((a) => a.n_experiments === k).length);
    return {
      data: [{
        type: 'bar',
        x: nExperiments,
        y: nAntibodies,
        hovertemplate: '%{y} antibodies measured in %{x} experiment(s)<extra></extra>',
        marker: { color: COLORS.series },
      }],
      layout: {
        xaxis: axis({ dtick: 1, showgrid: false, title: { text: 'Experiments that measured the antibody', font: { color: COLORS.textSecondary, size: 12 } } }),
        yaxis: axis({ title: { text: 'Antibodies', font: { color: COLORS.textSecondary, size: 12 } } }),
      },
    };
  }, [antibodies]);

  const targetChart = useMemo(() => {
    const top = targets.slice(0, TOP_TARGETS);
    return {
      data: [rankedBars(
        top.map((t) => t.abTarget),
        top.map((t) => t.n_experiments),
        top.map((t) => `<b>${t.abTarget}</b><br>${t.n_experiments} experiments · ${t.n_antibodies} antibodies`))],
      layout: {
        yaxis: axis({ autorange: 'reversed', showgrid: false }),
        xaxis: axis({ dtick: experiments.length > 10 ? 2 : 1, title: { text: 'Experiments', font: { color: COLORS.textSecondary, size: 12 } } }),
      },
      height: Math.max(160, top.length * BAR_HEIGHT + 60),
    };
  }, [targets, experiments]);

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
      // pmid 0 / empty doi = none; a ternary, not &&: `0 && ...` would print the 0
      Cell: ({ row }) => (
        <Stack direction="row" spacing={1}>
          {row.original.pmid ? <Link href={`https://pubmed.ncbi.nlm.nih.gov/${row.original.pmid}`} target="_blank" rel="noreferrer">PubMed</Link> : null}
          {row.original.doi ? <Link href={`https://doi.org/${row.original.doi.replace(/^https?:\/\/(dx\.)?doi\.org\//, '')}`} target="_blank" rel="noreferrer">DOI</Link> : null}
        </Stack>
      ),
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
          A computational platform for the design and analysis of immunophenotyping experiments, built on published
          proteotranscriptomic datasets (CITE-seq, Abseq, REAP-seq). The ImmunoPheno database holds their structured,
          harmonized data. This web application lets you query it without installing
          the <Link href="https://github.com/CamaraLab/ImmunoPheno">ImmunoPheno</Link> Python package, to find antibodies
          that mark specific cell populations for your panel. To begin, go to <Link href="/search">Search</Link> and
          look up antibodies or cell types; browse every annotated cell type on the <Link href="/ontology">Cell Ontology</Link>.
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
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="body2" sx={{ color: 'text.secondary', whiteSpace: 'nowrap' }}>Cell types shown</Typography>
              <ToggleButtonGroup size="small" exclusive color="primary" value={cellTypesShown}
                onChange={(_, value) => value && setCellTypesShown(value)}>
                <ToggleButton value="top">Top {TOP_CELL_TYPES}</ToggleButton>
                <ToggleButton value="all">All {cellTypes.length}</ToggleButton>
              </ToggleButtonGroup>
            </Stack>
            <Typography variant="body2" sx={{ color: 'text.secondary', ml: { md: 'auto !important' } }}>
              Showing <b>{tissueName}</b>: {experiments.length} experiments · {formatNumber(experiments.reduce((s, e) => s + e.n_cells, 0))} cells ·{' '}
              {cellTypes.length} cell types · {measuredAntibodies.length} antibodies
            </Typography>
          </Stack>
        </Paper>

        {/* ---------- at a glance ---------- */}
        <SectionTitle eyebrow="At a glance" title="Tissues and antibody coverage" />
        <Grid container spacing={3}>
          <Grid item xs={12} md={5}>
            <SectionCard title="Cells per tissue" subtitle="Click a bar to show only that tissue; click it again for all tissues." sx={{ height: '100%' }}>
              <PlotlyChart data={tissueChart.data} layout={tissueChart.layout} height={Math.max(160, tissueCells.length * 30 + 60)}
                onClick={toggleTissue} ariaLabel="Bar chart of the number of cells per tissue" />
            </SectionCard>
          </Grid>
          <Grid item xs={12} md={7}>
            <SectionCard title="Experiments per antibody" subtitle="How many experiments measured each antibody." sx={{ height: '100%' }}>
              <PlotlyChart data={antibodyCoverageChart.data} layout={antibodyCoverageChart.layout} height={Math.max(160, tissueCells.length * 30 + 60)}
                ariaLabel="Column chart of the number of antibodies per number of experiments that measured them" />
            </SectionCard>
          </Grid>
        </Grid>

        {/* ---------- experiments ---------- */}
        <SectionTitle eyebrow="Experiments" title="What each experiment contributes" />
        <SectionCard title="Cells, antibodies and cell types per experiment" subtitle="Most cells first. Hover a bar for the full name.">
          <PlotlyChart data={experimentChart.data} layout={experimentChart.layout} height={experimentChart.height}
            ariaLabel="Bar charts of cells and antibodies per experiment" />
        </SectionCard>

        {/* ---------- cell types ---------- */}
        <SectionTitle eyebrow="Cell types" title="How granular the annotation is"
          subtitle={`${formatNumber(totals.cell_labels)} cell types across ${totals.experiments} experiments.`} />
        <SectionCard title="Cells per cell type"
          subtitle={cellTypesShown === 'top' ? `Top ${Math.min(TOP_CELL_TYPES, cellTypes.length)} of ${cellTypes.length}.` : `All ${cellTypes.length}.`}>
          <PlotlyChart data={cellTypeChart.data} layout={cellTypeChart.layout} height={cellTypeChart.height}
            ariaLabel="Bar chart of the number of cells per cell type" />
        </SectionCard>
        <SectionCard title="Cell types × experiments" subtitle="Cells of each cell type in each experiment (log colour scale). Empty = no cells.">
          {heatmapChart && <PlotlyChart data={heatmapChart.data} layout={heatmapChart.layout} height={heatmapChart.height}
            ariaLabel="Heatmap of the number of cells per cell type and experiment" />}
        </SectionCard>

        {/* ---------- antibodies ---------- */}
        <SectionTitle eyebrow="Antibodies" title="Most widely measured targets" />
        <SectionCard title={`Top ${Math.min(TOP_TARGETS, targets.length)} of ${targets.length} antibody targets`}
          subtitle="Number of experiments that measured the target with any antibody.">
          <PlotlyChart data={targetChart.data} layout={targetChart.layout} height={targetChart.height}
            ariaLabel="Bar chart of the number of experiments per antibody target" />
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
