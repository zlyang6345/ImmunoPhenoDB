import React, { useState, useEffect } from 'react'
import { TABLE_STYLE } from './ui/tableStyle';   // the site's table look (no own border, tinted header)
import { Box as LayoutBox } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';

import { 
    Button, 
 } from '@mui/material';

import {
    MaterialReactTable,

  } from 'material-react-table';
  
import _ from 'underscore';

/* 
The SelectionTable.tsx component displays the results retrieved from
the RadioSearchField.tsx component into a MaterialReactTable. Here, this is an option to
select rows in the table and then "Add" them using the provided button to
the Cart.tsx component for further use.

This will take in props from RadioSearchField to adjust the column layout in this table.

*/

const SelectionTable = ({searchResults, // This is retrieved from the API call made in RadioSearchField. We are displaying it here
                       searchColumns,
                       searchIsLoading,
                       searchRowSelection,
                       setSearchRowSelection,
                       setCartData,
                       backgroundRows,
                       setBackgroundRows,
                       radioValue,
                      
                      //  setSearchColumns,
                      //  setCartColumns
                      }: 
                      {searchResults: any,
                       searchColumns: any,
                       searchIsLoading: boolean,
                       searchRowSelection: any,
                       setSearchRowSelection: any,
                       setCartData: any,
                       backgroundRows: any,      // cell types to compare with ("Cell Types" search only)
                       setBackgroundRows: any,
                       radioValue: any,
                      
                      //  setSearchColumns: any,
                      //  setCartColumns: any
                      } ) => {
  // Save which rows are selected
  const [rowSelection, setRowSelection] = useState({});

  // Array of objects we're working with: searchRowSelection
  function addAntibody (antibodyRow: any) {
    const existingAbIDs = searchRowSelection.map((ab: any) => ab.idAntibody)
    // Only add to cart if it doesn't already exist
    if (!existingAbIDs.includes(antibodyRow.idAntibody)) {
        searchRowSelection.push(antibodyRow);
        setSearchRowSelection([...searchRowSelection])
    }
  }

  function addCellType (cellTypeRow: any) {
    // A cell type is either a target or background, never both
    const existingCellTypes = [...searchRowSelection, ...backgroundRows].map((ct: any) => ct.idCL)
    if (!existingCellTypes.includes(cellTypeRow.idCL)) {
        searchRowSelection.push(cellTypeRow);
        setSearchRowSelection([...searchRowSelection])
    }
  }

  const handleAddButton = (e: any) => {

    const selectedKeys = Object.keys(rowSelection)
    const selectedRows = (_.map(selectedKeys, function (item: any) {
        return searchResults[item]
    }))

    if (radioValue === "Antibodies") {
        for (const ab of selectedRows) {
            addAntibody(ab)
        }
    } else if (radioValue === "Cell Types") {
        for (const ct of selectedRows) {
            addCellType(ct)
        }
        setRowSelection({})   // untick, so the next ticks can go to the background
    }
}

  // Add the ticked cell types to the background, except those that are already in the query
  const handleAddBackground = () => {
    const usedIds = [...searchRowSelection, ...backgroundRows].map((cellType: any) => cellType.idCL)
    const newRows = Object.keys(rowSelection)
      .map((key: any) => searchResults[key])
      .filter((cellType: any) => !usedIds.includes(cellType.idCL))
    setBackgroundRows([...backgroundRows, ...newRows])
    setRowSelection({})   // untick, so the next ticks can go to the other group
  }

// Constantly update cart to reflect current selection/deselection in the meantime
  useEffect(() => {
    setCartData(searchRowSelection)
  }, [searchRowSelection])

  // Discard selected rows & shopping cart values when you switch radioValues
  useEffect(() => {
    setSearchRowSelection([])
    setCartData([])
    setBackgroundRows([])
  }, [radioValue])

  // Discard selected rows when you re-submit the query
  useEffect(() => {
    setRowSelection({})
  }, [searchResults])

  
  
  return (
    <div>
    <MaterialReactTable
      {...TABLE_STYLE}
      key={searchColumns[0]?.accessorKey}   // a new table when the columns change: else it keeps the old column order
      columns={searchColumns}
      data={searchResults}
      enableRowSelection
      enableColumnResizing
      initialState={{pagination: { pageSize: 5, pageIndex: 0}}}
      onRowSelectionChange={setRowSelection}
      state={{
        rowSelection: rowSelection,
        isLoading: searchIsLoading
      }}
    />

    {/* right-aligned under the table: adds the ticked rows to "Your query" */}
    <LayoutBox sx={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 1, mt: 1.5 }}>
    {radioValue === "Cell Types" &&
      <Button
          variant="outlined"
          startIcon={<AddIcon />}
          disabled={Object.keys(rowSelection).length === 0}
          onClick={handleAddBackground}>
              Add as background
      </Button>}
    <Button 
        type="submit" 
        variant="contained"
        color="primary" 
        startIcon={<AddIcon />}
        disabled={Object.keys(rowSelection).length === 0 ? true : false} 
        onClick={handleAddButton}>
            Add selected to query
    </Button>
    </LayoutBox>
    </div>
  );
}

export default SelectionTable