import { createTheme } from '@mui/material/styles';

/*
The website's look, shared by every page (MUI theme, set once in App.tsx). Minimal style:
  white page, near-black text, large headings with generous space, hairline borders, no gradients or shadows,
  black pill buttons. The charts follow it (overview/PlotlyChart.tsx: near-black bars, grey heatmap scale); the only
  colour left is the logo in the top bar.
*/

export const BRAND = {
  ink: '#0d0d0d',             // main text, buttons
  muted: '#6b6b6b',           // secondary text
  faint: '#9a9a9a',           // hints, eyebrows
  line: '#ebebeb',            // hairline borders, dividers
  soft: '#f6f6f6',            // quiet surfaces (notes, hover, selected)
  page: '#ffffff',
  surface: '#ffffff',
  blue: '#257de0',            // theme 'secondary'; highlighted cells of the gating plot
};

export const FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

const theme = createTheme({
  palette: {
    mode: 'light',
    primary: { main: BRAND.ink, dark: '#000000', contrastText: '#ffffff' },
    secondary: { main: BRAND.blue, contrastText: '#ffffff' },
    error: { main: '#c62828' },
    info: { main: '#6b6b6b' },   // grey, not blue: e.g. the tables' "n row(s) selected" banner
    text: { primary: BRAND.ink, secondary: BRAND.muted },
    background: { default: BRAND.page, paper: BRAND.surface },
    divider: BRAND.line,
    action: { selected: BRAND.soft, hover: BRAND.soft },
  },
  shape: { borderRadius: 12 },
  typography: {
    fontFamily: FONT_FAMILY,
    h1: { fontWeight: 600, letterSpacing: '-0.035em' },
    h2: { fontWeight: 600, letterSpacing: '-0.025em' },
    h4: { fontWeight: 600, letterSpacing: '-0.02em' },
    h6: { fontWeight: 600, letterSpacing: '-0.01em' },
    button: { textTransform: 'none', fontWeight: 500, letterSpacing: 0 },   // "Run model", not "RUN MODEL"
    overline: { fontWeight: 500, letterSpacing: '0.02em', textTransform: 'none' },
  },
  components: {
    MuiCssBaseline: { styleOverrides: { body: { backgroundColor: BRAND.page } } },
    MuiButton: {
      defaultProps: { disableElevation: true, disableRipple: true },
      styleOverrides: {
        root: { borderRadius: 999, paddingLeft: 18, paddingRight: 18 },   // pill buttons
        outlined: { borderColor: BRAND.line, '&:hover': { borderColor: BRAND.ink, backgroundColor: 'transparent' } },
        containedPrimary: { '&:hover': { backgroundColor: '#2b2b2b' } },
      },
    },
    MuiPaper: { styleOverrides: { outlined: { borderColor: BRAND.line } } },
    MuiToggleButtonGroup: {
      styleOverrides: { root: { backgroundColor: BRAND.soft, borderRadius: 999, padding: 3, gap: 2 } },
    },
    MuiToggleButton: {
      defaultProps: { disableRipple: true },
      styleOverrides: {
        root: {
          textTransform: 'none', fontWeight: 500, border: 'none !important', borderRadius: '999px !important',
          color: BRAND.muted, paddingLeft: 14, paddingRight: 14,
          '&.Mui-selected': { backgroundColor: '#ffffff', color: BRAND.ink, boxShadow: '0 0 0 1px #e2e2e2' },
          '&.Mui-selected:hover': { backgroundColor: '#ffffff' },
        },
      },
    },
    MuiTab: { styleOverrides: { root: { textTransform: 'none', fontWeight: 500, minHeight: 44, color: BRAND.muted } } },
    MuiTabs: { styleOverrides: { indicator: { backgroundColor: BRAND.ink, height: 2 } } },
    MuiOutlinedInput: {
      styleOverrides: {
        root: { '& .MuiOutlinedInput-notchedOutline': { borderColor: BRAND.line },
                '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: '#c9c9c9' } },
      },
    },
    MuiLink: {
      defaultProps: { underline: 'hover' },
      styleOverrides: { root: { fontWeight: 500, color: BRAND.ink, textDecorationColor: BRAND.faint } },
    },
  },
});

export default theme;
