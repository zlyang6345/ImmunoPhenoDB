import { useState, useEffect } from 'react'
import { TABLE_STYLE } from './ui/tableStyle';   // the site's table look (no own border, tinted header)
import { Box as LayoutBox } from '@mui/material';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import ClearAllIcon from '@mui/icons-material/ClearAll';

import { 
    Button, 
    Box,
    Checkbox,
    Dialog,
    DialogActions,
    DialogContent,
    DialogContentText,
    DialogTitle,
    FormControlLabel,
    Typography,
    Tooltip,
    IconButton,
 } from '@mui/material';

import {
    MaterialReactTable,
  } from 'material-react-table';
  
import _ from 'underscore';
import { antibodyBoxes, cellTypeBoxes, findAntibodies, findCellTypes, prepareSearch } from '../search/searchModel';
import { DATA_STATUS_MESSAGE, dataStatus } from '../dataStatus';
import { Delete } from '@mui/icons-material';
import ReactGA from "react-ga4";

/* 
The Cart.tsx component consists of one Material React Table (two for cell types), with three columns called:
Actions, Antibody ID/Cell Ontology ID, and Antibody Target/Cell Type.

There are two action buttons below the table, called "Clear" and "Run"
"Clear" removes all rows in the table
"Run" computes the model in the browser (the immunopheno package's Python model, search/searchWorker.ts), not on the server.
A pop-up window says so first (RunReminder), and the model starts from there
If antibodies are present, it finds the cell types they mark
If cell types are present, it finds the antibodies that mark them

In the Actions column, there is the action to "Delete"
In the Antibody ID/Cell Ontology ID column, there are the RRIDs of each antibody OR the cell ontology
In the Antibody Target/Cell Type column, there are the antibody targets (eg. CD4) 
 
Below the table, for cell types only: the background cell types (optional), in a second table of the same kind.
Without them the model compares the query with every other cell in the database.

At least one antibody/cell type must be in the cart for either "Clear" or "Run" to be enabled
*/

const HIDE_REMINDER_KEY = 'immunopheno-hide-run-reminder'   // sessionStorage: kept until the browser tab is closed

/** Table of the chosen antibodies or cell types, with a "Delete" button per row.

Parameters: columns (material-react-table columns), rows (one object per row), onDelete (gets the index of the row) */
const SelectedRowsTable = ({ columns, rows, onDelete }: { columns: any, rows: any[], onDelete: (index: number) => void }) => (
  <MaterialReactTable
    {...TABLE_STYLE}
    displayColumnDefOptions={{
      'mrt-row-actions': {
        muiTableHeadCellProps: {
          align: 'center',
        },
        size: 40,
      },
    }}
    columns={columns}
    data={rows}
    initialState={{pagination: { pageSize: 5, pageIndex: 0}}} // start at 5 rows per page
    enableRowActions={true}
    renderRowActions={({ row }) => (
      <Box display="flex" justifyContent="center" alignItems="center">
        <Tooltip arrow placement="right" title="Delete">
          <IconButton color="error" aria-label="Delete" onClick={() => onDelete(row.index)}>
            <Delete />
          </IconButton>
        </Tooltip>
      </Box>
    )}
  />
)

/** Pop-up window before the model runs: where the computation happens, and when to use the package instead.

Parameters: open, onCancel (close, do not run), onRun (gets true if the window should not be shown again) */
const RunReminder = ({ open, onCancel, onRun }: { open: boolean, onCancel: () => void, onRun: (hideNextTime: boolean) => void }) => {
  const [hideNextTime, setHideNextTime] = useState(false)
  return (
    <Dialog open={open} onClose={onCancel} maxWidth="xs" fullWidth aria-labelledby="run-reminder-title">
      <DialogTitle id="run-reminder-title">The model runs on your computer</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>
          Due to limited server resources, the computation is done in your browser. The first run also downloads the data
          (about 11MB).
        </DialogContentText>
        <DialogContentText sx={{ mb: 1 }}>
          For heavier work, such as designing antibody panels, normalizing your data or annotating cells, use
          the{' '}
          <a href="https://immunopheno.readthedocs.io/" target="_blank" rel="noreferrer" style={{ color: 'inherit' }}>ImmunoPheno Python package</a>.
        </DialogContentText>
        <FormControlLabel
          control={<Checkbox checked={hideNextTime} onChange={(event) => setHideNextTime(event.target.checked)} />}
          label="Do not show this again during this visit"
        />
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="contained" startIcon={<PlayArrowIcon />} onClick={() => onRun(hideNextTime)} autoFocus>Run model</Button>
      </DialogActions>
    </Dialog>
  )
}

const Cart = ({cartData,
              cartColumns,
              tissueRows,
              setCartData,
              setSearchRowSelection,
              radioValue,
              setEmptyResultsError,
              setModelColumns,
              setModelResults, // Cell Types
              setModelIsLoading,
              setModelPlotIsLoading,
              setModelPlotResults, // Cell Types
              setModelResultsDict,
              setModelPlotResultsDict,
              setModelAbKeys, 
              backgroundRows,
              setBackgroundRows,
              setModelBackground,
              setModelMessage,
              setTableIndex,
              }:
              {cartData: any,
              cartColumns: any,
              tissueRows: any,
              setCartData: any,
              setSearchRowSelection: any,
              radioValue: any,
              setEmptyResultsError: any,
              setModelColumns: any,
              setModelResults: any,
              setModelIsLoading: any,
              setModelPlotIsLoading: any,
              setModelPlotResults: any,
              setModelResultsDict: any,
              setModelPlotResultsDict: any,
              setModelAbKeys: any,
              backgroundRows: any,         // background cell types (rows with idCL and label)
              setBackgroundRows: any,
              setModelBackground: any,     // labels of the background of the results on screen
              setModelMessage: any,        // why there is no result
              setTableIndex: any           // which antibody's results are shown ("Antibodies" search)
              }) => {

  // State to hide/show 'Run' button underneath the table
  const [runDisabled, setRunDisabled] = useState(false);
  const [reminderOpen, setReminderOpen] = useState(false);   // the pop-up window before the model runs

  const AntibodyLMMColumns = [
      {
        accessorKey: 'id',
        header: 'Antibody ID',
        // size: 125,
      },
      {
        accessorKey: 'target',
        header: 'Antibody Target',
      },
      {
        accessorKey: 'coeff',
        header: 'Coefficient',
      },
      {
        accessorKey: 'stderr',
        header: 'Standard Error',
      },
      {
        accessorKey: 'p_val',
        header: 'P value',
      },
      {
        accessorKey: 'q_val',
        header: 'Q value',
      },
      // {
      //   accessorKey: 'other',
      //   header: 'Background Cells',
      // },
      //end
    ]
  
  const CellTypeLMMColumns = [
      {
        accessorKey: 'id',
        header: 'Cell Ontology ID',
        // size: 125,
      },
      {
        accessorKey: 'cellType',
        header: 'Cell Type',
      },
      {
        accessorKey: 'coeff',
        header: 'Coefficient',
      },
      {
        accessorKey: 'stderr',
        header: 'Standard Error',
      },
      {
        accessorKey: 'p_val',
        header: 'P value',
      },
      {
        accessorKey: 'q_val',
        header: 'Q value',
      },
      {
        accessorKey: 'expressed',
        header: 'Expressed',
      },
      //end
    ]

  const format_findabsweb_columns = (AntibodyLMMColumns: any, resultKeys: string[], background_idCLs: string[]) => {
    // Make copy of original AntibodyLMMColumn names
    const findabsweb_columns_copy = [...AntibodyLMMColumns]
          
    // Find all keys containing "CL"
    const idCL_keys = resultKeys.filter((element: string) => element.includes("CL:"))
    
    // Add in their column names to the end
    for (const key of idCL_keys) {
      const tempColumn = {
        accessorKey: `${key}`,
        header: background_idCLs.includes(key) ? `${key} (background)` : `${key}`
      }

      const currentLength = findabsweb_columns_copy.length
      
      // Checking if antibody Key already exists
      const isPresent = findabsweb_columns_copy.some((col) => (col.accessorKey === key))
      
      // If it doesn't already exist, add it to the position right before the last element
      if (!isPresent) {
        findabsweb_columns_copy.splice((currentLength - 1), 0, tempColumn)
      } else {
        // If antibody key already exists, don't add and skip
        continue
      }
    }
    return findabsweb_columns_copy
  }

  // No results, only the reason. The results table shows it when its rows change, so it gets a new empty list
  const showMessageOnly = (message: string) => {
    setModelMessage(message)
    if (radioValue === "Antibodies") setModelAbKeys(cartData.map((cartRow: any) => cartRow.idAntibody))
    else setModelResults([])
  }

  // Run the model in the browser: first the results table, then the box plots
  const handleRunLMM = async () => {
    // Send the event to Google Analytics
    ReactGA.event({
      category: "query",
      action: "perform_linear_mixed_model",
    });

    // Ensure the "Run" button is disabled while the model runs
    setRunDisabled(true)

    // Clear the results of the last run, and start the loading animation
    setModelColumns([])
    setModelResults([])
    setModelPlotResults([])
    setModelResultsDict({})
    setModelPlotResultsDict(new Map())
    setModelAbKeys([])
    setModelMessage("")
    setModelIsLoading(true)

    const tissueIds = tissueRows.map((tissueRow: any) => tissueRow.idBTO)
    try {
      // Only use the data files if they were built from the database as it is now
      const status = await dataStatus()
      if (status !== 'current') {
        showMessageOnly(DATA_STATUS_MESSAGE[status])
        return
      }

      if (radioValue === "Cell Types") {
        const targetIds = cartData.map((cartRow: any) => cartRow.idCL)
        const backgroundIds = backgroundRows.map((backgroundRow: any) => backgroundRow.idCL)   // empty = every other cell
        setModelBackground(backgroundRows.map((backgroundRow: any) => backgroundRow.label))

        const { rows, message } = await findAntibodies(targetIds, tissueIds, backgroundIds)
        setModelColumns(format_findabsweb_columns(AntibodyLMMColumns, [...targetIds, ...backgroundIds], backgroundIds))
        setModelResults(rows)
        setModelMessage(message)
        setModelIsLoading(false)

        if (rows.length > 0) {
          setModelPlotIsLoading(true)
          setModelPlotResults(await antibodyBoxes(rows, targetIds, backgroundIds))
        }
      }

      else if (radioValue === "Antibodies") {
        // One result table and one plot per antibody; an antibody without results keeps an empty table
        const antibodyIds: string[] = cartData.map((cartRow: any) => cartRow.idAntibody)
        const tables = Object.fromEntries(await Promise.all(
          antibodyIds.map(async (id) => [id, await findCellTypes(id, tissueIds)] as const)))
        setModelColumns(CellTypeLMMColumns)
        setModelResultsDict(tables)
        setModelAbKeys(antibodyIds)
        setTableIndex(0)
        setModelIsLoading(false)

        setModelPlotIsLoading(true)
        setModelPlotResultsDict(new Map(await Promise.all(
          antibodyIds.map(async (id) => [id, await cellTypeBoxes(id, tables[id])] as const))))
      }
    } catch (error) {
      console.error("Search model:", error)
      showMessageOnly("The model could not be loaded. Please check your connection and try again.")
    } finally {
      setModelIsLoading(false)
      setModelPlotIsLoading(false)
      setRunDisabled(false)
    }
  }
  
  // Ask for the status when the page opens, so that "Run model" does not have to wait for it
  useEffect(() => { dataStatus() }, [])

  // Start Python in the background with the first item of the query. A failure is reported by "Run model", which tries again
  const hasQuery = cartData.length > 0
  useEffect(() => { if (hasQuery) prepareSearch().catch(() => {}) }, [hasQuery])

  // "Run model" button: remind first, unless the visitor switched the reminder off
  const handleRunClick = () => {
    if (sessionStorage.getItem(HIDE_REMINDER_KEY)) handleRunLMM()
    else setReminderOpen(true)
  }

  const handleReminderRun = (hideNextTime: boolean) => {
    if (hideNextTime) sessionStorage.setItem(HIDE_REMINDER_KEY, 'true')
    setReminderOpen(false)
    handleRunLMM()
  }

  const withoutRow = (rows: any[], index: number) => rows.filter((_row, i) => i !== index)

  const handleClearAll = (e: any) => {
    setCartData([])
    setSearchRowSelection([])
    setBackgroundRows([])
  }

  useEffect(() => {
    if ((Object.keys(tissueRows).length === 0) || 
        (Object.keys(tissueRows).length !== 0 && Object.keys(cartData).length === 0)) {
        // Disable the 'Run' button if there are no tissues, and/or there are no items in the cart
        setRunDisabled(true)
    } else {
        setRunDisabled(false)
    }
  }, [tissueRows, cartData])

  return (
    <div>
      {radioValue === "Cell Types" &&
        <Typography variant="body2" sx={{ fontWeight: 600, mb: 1 }}>Target cell types</Typography>}
      <SelectedRowsTable
        columns={cartColumns}
        rows={cartData}
        onDelete={(index) => setCartData(withoutRow(cartData, index))}
      />

    {/* Background cell types (optional): what the query is compared with */}
    {radioValue === "Cell Types" &&
      <LayoutBox sx={{ mt: 2 }}>
        <Typography variant="body2" sx={{ fontWeight: 600, mb: 1 }}>Compare with (background)</Typography>
        {backgroundRows.length === 0
          ? <Typography variant="body2" color="text.secondary">
              All other cells in the database. To compare with specific cell types, tick them in step 2 and click
              "Add as background".
            </Typography>
          : <SelectedRowsTable
              columns={cartColumns}
              rows={backgroundRows}
              onDelete={(index) => setBackgroundRows(withoutRow(backgroundRows, index))}
            />}
      </LayoutBox>}

    <RunReminder open={reminderOpen} onCancel={() => setReminderOpen(false)} onRun={handleReminderRun} />

    {/* Clear on the left, Run (the main action) on the right */}
    <LayoutBox sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, mt: 1.5 }}>
    <Button 
    type="submit" 
    variant="outlined"
    color="error" 
    startIcon={<ClearAllIcon />}
    onClick={handleClearAll}
    disabled={cartData.length === 0 && backgroundRows.length === 0}>
        Clear
    </Button>

    <Button
    type="submit" 
    variant="contained" 
    color="primary"
    size="large"
    startIcon={<PlayArrowIcon />}
    onClick={handleRunClick}
    disabled={runDisabled}>
        Run model
    </Button>
    </LayoutBox>
  </div>
  )
}

export default Cart