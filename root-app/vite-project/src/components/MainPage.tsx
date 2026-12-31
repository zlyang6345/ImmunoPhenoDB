import React, { useCallback, useMemo, useState, useEffect, useRef } from 'react'
import TissuesTable from './TissuesTable'
import RadioSearchField from './RadioSearchField';
import SelectionTable from './SelectionTable';
import Cart from './Cart';
import ModelResultsTable from './ModelResultsTable';
import ModelResultsPlot from './ModelResultsPlot';

import { Box, Grid, Stack } from '@mui/material';
import { InfoNote, PageBody, PageHeader, SectionCard, StepNumber } from './ui/PageParts';
import { cellTypeOptions } from '../databaseLists';
import { readPageQuery } from '../pageQuery';

/*
"Marker search" page (/search): the linear mixed effects model of ImmunoPheno, in four steps (the cards are numbered):
  1 Choose tissues (TissuesTable)   2 Search antibodies or cell types (RadioSearchField + SelectionTable)
  3 Your query (Cart: Clear, Run)   4 Results (ModelResultsTable), then the expression plot (ModelResultsPlot)
The state below is shared by these components; only the layout of this page changed in 2026-12.
*/

// The four steps of a search, shown in the page header
const SEARCH_STEPS = ['Choose tissues', 'Search antibodies or cell types', 'Add them to your query', 'Run the model'];

const MainPage = () => {

  // Props for TissueTable.tsx
  const [tissueRows, setTissueRows] = useState({});

  // Note:
  // When radioValue = antibodies, we are calling find_celltypes (given antibodies)
  // When radioValue = cell types, we are calling find_antibodies (given cell types)

  // Props for RadioSearchField.tsx
  const pageQuery = useMemo(readPageQuery, [])                   // cell types in the page's address (from the Cell Ontology page)
  const hasPageQuery = pageQuery.target.length + pageQuery.background.length > 0
  const [radioValue, setRadioValue] = useState(hasPageQuery ? "Cell Types" : "Antibodies");   // Radio button selection
  const [searchQuery, setSearchQuery] = useState("");           // Textfield query
  const [searchResults, setSearchResults] = useState([]);       // Rows in the selection table
  const [searchColumns, setSearchColumns] = useState<{ accessorKey: string; header: string }[]>([]);       // Column names in selection table
  const [searchIsLoading, setSearchIsLoading] = useState(false);// Loading animation for selection table
  const [cartColumns, setCartColumns] = useState<{ accessorKey: string; header: string }[]>([]);            // Set columns for cart later


  // Not sure what these do atm -- now i see, it's for later. when you change the radio, clear these values too
  // These are used later for the modelResult table, holding the normalized values
  const [modelResults, setModelResults] = useState([]);         // Model results table (used for cell types radioValue option)
  const [modelColumns, setModelColumns] = useState([]);         // Column names for result table
  const [modelIsLoading, setModelIsLoading] = useState(false);  // Loading animation for result table
  
  const [modelAbKeys, setModelAbKeys] = useState([])   // what? -- now i see, this api returns a dictionary where keys are ab names. Linear Mixed Model Antibody Keys (for antibodies radiovalue/find_celltypes)
  const [modelResultsDict, setModelResultsDict] = useState({})
  console.log("modelResults:", modelResults)

  // Props for SelectionTable.tsx
  const [searchRowSelection, setSearchRowSelection] = useState([]) // Starting off with nothing selected
  const [cartData, setCartData] = useState([])
  const [emptyResultsError, setEmptyResultsError] = useState(false) // Error handling for table AND plots

  // Background cell types ("Cell Types" search only): what the query is compared with. Empty = every other cell
  const [backgroundRows, setBackgroundRows] = useState<any[]>([])
  const [modelBackground, setModelBackground] = useState<string[]>([])   // labels of the background of the results on screen
  const [modelMessage, setModelMessage] = useState("")                   // why the model gave no result (shown above the table)

  // Put the cell types of the page's address into the query. This runs after SelectionTable has emptied it (on opening)
  useEffect(() => {
    if (!hasPageQuery) return
    cellTypeOptions().then((options) => {
      const rowsOf = (ids: string[]): any => options.filter((option) => ids.includes(option.idCL))
      setSearchRowSelection(rowsOf(pageQuery.target))
      setBackgroundRows(rowsOf(pageQuery.background))
    }).catch((error) => console.error('Cell types of the address:', error))
  }, [])

  // Props for Cart.tsx use the ones defined above
  const [modelPlotIsLoading, setModelPlotIsLoading] = useState(false) // load plot animation
  const [modelPlotResults, setModelPlotResults] = useState([]) // needs to have empty array?, or else we read undefined ((used for cell types radioValue option))
  console.log("setModelPlotResults", modelPlotResults)
//   const [modelPlotResultsDict, setModelPlotResultsDict] = useState([]) // used for antibodies radioValue
  const [modelPlotResultsDict, setModelPlotResultsDict] = useState(new Map()); // using Map



  // Props for ModelResultsTable.tsx
  const [tableIndex, setTableIndex] = useState(0) // Used for "Antibodies"

  // Interfaces for format of selection table, and format of search cart
interface AntibodyTable {
    idAntibody: string;
    abName: string;
    abTarget: string;
    clonality: string;
    citation: string;
    comments: string;
    cloneID: string;
    host: string;
    vendor: string;
    catalogNum: string;
    idExperiment: string[];
  };

interface CellTypeTable {
    idCL: string;
    label: string;
    idExperiment: string[];
}

interface AntibodyCart {
    idAntibody: string;
    abTarget: string;
}

interface CellTypeCart {
    idCL: string;
    label: string;
}

  const AntibodyColumns = [
      {
        accessorKey: 'idAntibody',
        header: 'Antibody ID',
        // size: 125,
      },
      {
        accessorKey: 'abName',
        header: 'Antibody Name',
      },
      {
        accessorKey: 'abTarget',
        header: 'Antibody Target',
      },
      {
        accessorKey: 'clonality',
        header: 'Clonality',
      },
      {
        accessorKey: 'citation',
        header: 'Citation',
      },
      {
        accessorKey: 'comments',
        header: 'Comments',
      },
      {
        accessorKey: 'cloneID',
        header: 'Clone ID',
      },
      {
        accessorKey: 'host',
        header: 'Host Organism',
      },
      {
        accessorKey: 'vendor',
        header: 'Vendor',
      },
      {
        accessorKey: 'catalogNum',
        header: 'Catalog Number',
      },
      {
        accessorKey: 'idExperiment',
        header: 'Found in Experiment(s)',
      },
      //end
    ]

  const CellTypeColumns = [
        {
          accessorKey: "idCL",
          header: "Cell Ontology ID",
        },
        {
          accessorKey: "label",
          header: "Cell Type"
        },
        {
          accessorKey: 'idExperiment',
          header: 'Found in Experiment(s)',
        }
        //end
    ]

  const AntibodyCart = [
        {
            accessorKey: 'idAntibody',
            header: 'Antibody ID',
            // size: 125,
        },
        {
            accessorKey: 'abTarget',
            header: 'Antibody Target',
        },
      ]

  const CellTypeCart = [
        {
            accessorKey: "idCL",
            header: "Cell Ontology ID",
        },
        {
            accessorKey: "label",
            header: "Cell Type"
        },
      ]

// // // Need to add useEffect hook here to reset table, plot, cart values when radio changes?
// // // On initial load, display antibodies table and cart
// useEffect(() => {
//     setSearchColumns(AntibodyColumns)
//     setCartColumns(AntibodyCart)
// }, [])

// // Clear any text and search table results upon load/reload
// useEffect(() => {
//     setSearchQuery("")
//     setSearchResults([])
//     setSearchIsLoading(false)
//     if (radioValue === "Antibodies") {
//         setSearchColumns(AntibodyColumns)
//         setCartColumns(AntibodyCart)
        
//       } else if (radioValue === "Cell Types") {
//         setSearchColumns(CellTypeColumns)
//         setCartColumns(CellTypeCart)
//       }
//  }, [radioValue]) //dependency array, useEffect will execute whatever when this array changes
  return (
    <Box>
      {/* ---------- header: what the search does and its four steps ---------- */}
      <PageHeader
        compact
        eyebrow="Marker search"
        title="Find antibodies and cell types"
        description={<>
          A linear mixed effects model finds antibodies that mark one or more cell populations (when you search by
          cell type), or cell types marked by one or more antibodies (when you search by antibody).
        </>}
      >
        {/* the four steps as one quiet line: (1) Choose tissues  (2) ... */}
        <Stack direction="row" useFlexGap flexWrap="wrap" columnGap={3} rowGap={1.5}>
          {SEARCH_STEPS.map((step, i) => (
            <Stack key={step} direction="row" spacing={1} alignItems="center" sx={{ fontSize: 15, color: 'text.secondary' }}>
              <StepNumber n={i + 1} />
              <span>{step}</span>
            </Stack>
          ))}
        </Stack>
      </PageHeader>

      <PageBody>
        {/* Wide screens: steps 1 | 2 in the first row, 3 | 4 in the second. Narrow screens: 1, 2, 3, 4 stacked.
            The two cards of a row have the same height (sx height 100%; the row stretches its items). */}
        <Grid container spacing={3} alignItems="stretch">
          <Grid item xs={12} md={5} xl={4} sx={{ minWidth: 0 }}>
            <SectionCard step={1} title="Choose tissues" subtitle="Only antibodies and cell types found in the ticked tissues are tested. The model then compares cells from all tissues." sx={{ height: '100%' }}>
              <TissuesTable setTissueRows={setTissueRows} />
            </SectionCard>
          </Grid>

          <Grid item xs={12} md={7} xl={8} sx={{ minWidth: 0 }}>
            <SectionCard step={2} title="Search the database" subtitle="Pick what to search, type a phrase, then tick the rows you want. A parent cell type, such as lymphocyte, includes all of its subtypes." sx={{ height: '100%' }}>
              <Stack spacing={2}>
                <RadioSearchField
                  radioValue={radioValue}
                  setRadioValue={setRadioValue}
                  setSearchQuery={setSearchQuery}
                  setSearchResults={setSearchResults}
                  setSearchColumns={setSearchColumns}
                  setSearchIsLoading={setSearchIsLoading}
                  setCartColumns={setCartColumns}
                  setModelColumns={setModelColumns}
                  setModelResults={setModelResults}
                  setModelAbKeys={setModelAbKeys}
                  setModelResultsDict={setModelResultsDict}
                  setModelPlotResults={setModelPlotResults}
                  setModelPlotResultsDict={setModelPlotResultsDict}
                />
                <SelectionTable
                  searchResults={searchResults}
                  searchColumns={searchColumns}
                  searchIsLoading={searchIsLoading}
                  searchRowSelection={searchRowSelection}
                  setSearchRowSelection={setSearchRowSelection}
                  setCartData={setCartData}
                  backgroundRows={backgroundRows}
                  setBackgroundRows={setBackgroundRows}
                  radioValue={radioValue}
                />
              </Stack>
            </SectionCard>
          </Grid>

          <Grid item xs={12} md={5} xl={4} sx={{ minWidth: 0 }}>
            <SectionCard step={3} title="Your query" subtitle={`The ${radioValue === 'Antibodies' ? 'antibodies' : 'cell types'} you added. Run the model on them.`} sx={{ height: '100%' }}>
              <Cart
                cartData={cartData}
                cartColumns={cartColumns}
                tissueRows={tissueRows}
                setCartData={setCartData}
                setSearchRowSelection={setSearchRowSelection}
                radioValue={radioValue}
                setEmptyResultsError={setEmptyResultsError}
                setModelColumns={setModelColumns}
                setModelIsLoading={setModelIsLoading}
                setModelPlotIsLoading={setModelPlotIsLoading}
                setModelResults={setModelResults}
                setModelPlotResults={setModelPlotResults}
                setModelResultsDict={setModelResultsDict}
                setModelPlotResultsDict={setModelPlotResultsDict}
                setModelAbKeys={setModelAbKeys}
                backgroundRows={backgroundRows}
                setBackgroundRows={setBackgroundRows}
                setModelBackground={setModelBackground}
                setModelMessage={setModelMessage}
                setTableIndex={setTableIndex}
              />
            </SectionCard>
          </Grid>

          <Grid item xs={12} md={7} xl={8} sx={{ minWidth: 0 }}>
            <SectionCard step={4} title="Results" subtitle="Coefficients of the linear mixed effects model." sx={{ height: '100%' }}>
              <Stack spacing={2}>
                <InfoNote>
                  When searching for cell types, antibodies with positive coefficients are upregulated in the selected cell
                  populations, and those with negative coefficients are downregulated, compared with{' '}
                  {modelBackground.length > 0 ? <b>{modelBackground.join(', ')}</b> : 'all other cells'}. When searching for antibodies,
                  cell types with positive coefficients are those marked by the selected antibodies.
                </InfoNote>
                <ModelResultsTable
                  radioValue={radioValue}
                  modelColumns={modelColumns}
                  modelResults={modelResults}
                  modelIsLoading={modelIsLoading}
                  emptyResultsError={emptyResultsError}
                  setEmptyResultsError={setEmptyResultsError}
                  modelAbKeys={modelAbKeys}
                  tableIndex={tableIndex}
                  setTableIndex={setTableIndex}
                  modelResultsDict={modelResultsDict}
                  modelMessage={modelMessage}
                />
              </Stack>
            </SectionCard>
          </Grid>

          <Grid item xs={12} sx={{ minWidth: 0 }}>
            <SectionCard title="Expression distribution" subtitle="Normalized antibody expression values, in the order of the results table.">
              <Stack spacing={2}>
                <InfoNote>
                  Antibodies with greater expression in certain cell populations are expected to have higher normalized
                  values. The rows follow the results table, from the highest to the lowest coefficient. Box: the middle half of
                  the cells, with a line at the median; thin line: from the lowest to the highest cell. Point at a row for its
                  values.
                </InfoNote>
                <ModelResultsPlot
                  radioValue={radioValue}
                  modelPlotResults={modelPlotResults}
                  modelPlotIsLoading={modelPlotIsLoading}
                  modelAbKeys={modelAbKeys}
                  tableIndex={tableIndex}
                  modelPlotResultsDict={modelPlotResultsDict}
                />
              </Stack>
            </SectionCard>
          </Grid>
        </Grid>
      </PageBody>
    </Box>
  )
}

export default MainPage