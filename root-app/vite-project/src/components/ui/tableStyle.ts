import { BRAND } from '../../theme';

/*
Look of every data table (material-react-table), spread into its props: {...TABLE_STYLE}.
Minimal: no border or shadow of its own (it sits in a SectionCard), white header with muted text, hairline rows.
*/
export const TABLE_STYLE = {
  // ticked rows: a quiet grey (MRT's default is the primary colour, now black, which made them dark grey)
  mrtTheme: { selectedRowBackgroundColor: '#f4f4f4', baseBackgroundColor: '#ffffff' },
  muiTablePaperProps: { elevation: 0, sx: { border: 'none', borderRadius: 0, backgroundColor: 'transparent' } },
  muiTopToolbarProps: { sx: { backgroundColor: 'transparent', px: 0 } },
  muiBottomToolbarProps: { sx: { backgroundColor: 'transparent', boxShadow: 'none' } },
  muiTableHeadCellProps: {
    sx: {
      backgroundColor: '#ffffff', color: BRAND.muted, fontWeight: 500, fontSize: 13.5,
      borderBottom: `1px solid ${BRAND.line}`,
    },
  },
  muiTableBodyCellProps: { sx: { borderBottom: `1px solid ${BRAND.line}`, fontSize: 14 } },
  muiTableContainerProps: { sx: { border: `1px solid ${BRAND.line}`, borderRadius: '14px' } },
};
