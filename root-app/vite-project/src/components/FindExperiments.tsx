import { useMemo, useState } from 'react'
import { default as axios } from 'axios'
import { MaterialReactTable, type MRT_ColumnDef } from 'material-react-table'
import { Alert, Box, Button, Grid, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material'
import SearchIcon from '@mui/icons-material/Search'

import { type AntibodyChoice, AntibodyPicker, CellTypePicker, TissuePicker } from './pickers/Pickers'
import { PageBody, PageHeader, SectionCard } from './ui/PageParts'
import { ReferenceLinks } from './ui/ReferenceLinks'
import { TABLE_STYLE } from './ui/tableStyle'
import { readPageQuery } from '../pageQuery'

/*
"Find experiments" page (/experiments): which experiments have the chosen cell types, antibodies and tissues.
A lookup by the server (flask-api/app/experiment_search.py), the same one as the package's find_experiments().
The page can be opened with cell types in its address: /experiments?target=CL:0000815
*/

interface FoundExperiment {
  idExperiment: number
  nameExp: string
  typeExp: string
  pmid: number | null
  doi: string | null
  tissue: string
  nCells: number               // cells of the chosen cell types (without: all cells)
}

type Match = 'all' | 'any'

/** Rows of the server's answer {column: {index: value}}; a text = nothing found. */
function toRows(answer: string | Record<string, Record<string, unknown>>): FoundExperiment[] {
  if (typeof answer === 'string') return []
  const columns = Object.entries(answer)
  return Object.keys(answer.idExperiment).map((index) =>
    Object.fromEntries(columns.map(([name, values]) => [name, values[index]]))) as unknown as FoundExperiment[]
}

const FindExperiments = () => {
  const [cellTypes, setCellTypes] = useState<string[]>(() => readPageQuery().target)
  const [antibodyKeys, setAntibodyKeys] = useState<string[]>(() => readPageQuery().antibody)
  const [antibodies, setAntibodies] = useState<AntibodyChoice[]>([])
  const [tissues, setTissues] = useState<string[]>(() => readPageQuery().tissue)
  const [match, setMatch] = useState<Match>('all')
  const [isLoading, setIsLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [found, setFound] = useState<{ rows: FoundExperiment[]; hasCellTypes: boolean } | null>(null)   // null = not searched yet

  const nConditions = cellTypes.length + antibodyKeys.length + tissues.length

  const handleSearch = async () => {
    setIsLoading(true)
    setFailed(false)
    try {
      const { data } = await axios.post('/api/findexperiments', {
        ab: antibodies.length ? antibodies.map((choice) => choice.ids) : null,   // one antibody of each item is enough
        idCL: cellTypes.length ? cellTypes : null,
        idBTO: tissues.length ? tissues : null,
        match,
      })
      setFound({ rows: toRows(data), hasCellTypes: cellTypes.length > 0 })
    } catch (error) {
      console.error('Find experiments:', error)
      setFound(null)
      setFailed(true)
    } finally {
      setIsLoading(false)
    }
  }

  const columns = useMemo<MRT_ColumnDef<FoundExperiment>[]>(() => [
    { accessorKey: 'idExperiment', header: 'ID', size: 70 },
    { accessorKey: 'nameExp', header: 'Experiment', size: 420 },
    { accessorKey: 'tissue', header: 'Tissue', size: 180 },
    { accessorKey: 'typeExp', header: 'Type', size: 90 },
    { accessorKey: 'nCells', header: found?.hasCellTypes ? 'Cells of these types' : 'Cells', size: 170,
      Cell: ({ cell }) => cell.getValue<number>().toLocaleString('en-US') },
    { id: 'reference', header: 'Reference', enableSorting: false, size: 150,
      accessorFn: (row) => `${row.pmid ?? ''} ${row.doi ?? ''}`,
      Cell: ({ row }) => <ReferenceLinks pmid={row.original.pmid} doi={row.original.doi} /> },
  ], [found])

  return (
    <Box>
      <PageHeader
        compact
        eyebrow="Experiments"
        title="Find experiments"
        description="Which experiments have the cell types you need, with the antibodies you need? Fill in one field or several."
      />
      <PageBody>
        <SectionCard title="What should the experiment have?" subtitle="A parent cell type, such as lymphocyte, includes all of its subtypes.">
          <Grid container spacing={2.5}>
            <Grid item xs={12} md={6}>
              <CellTypePicker label="Cell types" placeholder="e.g. regulatory T cell" value={cellTypes} onChange={setCellTypes} />
            </Grid>
            <Grid item xs={12} md={6}>
              <AntibodyPicker label="Antibody targets or antibodies" placeholder="e.g. CD25" value={antibodyKeys}
                onChange={(keys, choices) => { setAntibodyKeys(keys); setAntibodies(choices) }} />
            </Grid>
            <Grid item xs={12} md={6}>
              <TissuePicker label="Tissues" placeholder="All tissues" value={tissues} onChange={setTissues}
                helperText="With several tissues, one of them is enough." />
            </Grid>
            <Grid item xs={12} md={6}>
              <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1.5} alignItems="center" justifyContent="space-between">
                <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1.5} alignItems="center">
                  <Typography variant="body2" color="text.secondary">If you list several:</Typography>
                  <ToggleButtonGroup exclusive size="small" value={match} aria-label="How many must be there"
                    onChange={(_event, value: Match | null) => { if (value) setMatch(value) }}>
                    <ToggleButton value="all">All of them</ToggleButton>
                    <ToggleButton value="any">Any of them</ToggleButton>
                  </ToggleButtonGroup>
                </Stack>
                <Button variant="contained" size="large" startIcon={<SearchIcon />} disabled={nConditions === 0 || isLoading} onClick={handleSearch}>
                  Find experiments
                </Button>
              </Stack>
            </Grid>
          </Grid>
        </SectionCard>

        {failed && <Alert severity="error">The search did not work. Please check your connection and try again.</Alert>}

        {found && (
          <SectionCard
            title={found.rows.length === 0 ? 'No experiment fits' : `${found.rows.length} experiment${found.rows.length > 1 ? 's' : ''}`}
            subtitle={found.rows.length === 0
              ? 'Remove a condition, or choose "Any of them".'
              : 'With cell types and antibodies: the antibody was measured on cells of this type.'}
          >
            {found.rows.length > 0 && (
              <MaterialReactTable
                {...TABLE_STYLE}
                columns={columns}
                data={found.rows}
                state={{ isLoading }}
                initialState={{ pagination: { pageSize: 10, pageIndex: 0 } }}
              />
            )}
          </SectionCard>
        )}
      </PageBody>
    </Box>
  )
}

export default FindExperiments
