import { useState } from 'react'
import reactLogo from './assets/react.svg'
import viteLogo from '/vite.svg'
import './App.css'
import { CssBaseline, ThemeProvider } from '@mui/material'
import theme from './theme'
import PlotlyLoad from './components/PlotlyLoad'
import MainPage from './components/MainPage'
import NavBar from './components/NavBar'
import DatabaseOverview from './components/DatabaseOverview'
import CellOntology from './components/CellOntology'

// Pages by address (NGINX sends every unknown path to index.html, so every path reaches this app):
//   /search   the search tool (antibodies <-> cell types, linear mixed model); was the home page before 2026-12
//   /ontology the database cells on the Cell Ontology tree
//   anything else, e.g. / and the old /explore: the database overview (home page)
const SEARCH_PATH = '/search'
const CELL_ONTOLOGY_PATH = '/ontology'

/** The page of the current address. */
function pageOfPath(path: string) {
  if (path.startsWith(SEARCH_PATH)) return <MainPage />
  if (path.startsWith(CELL_ONTOLOGY_PATH)) return <CellOntology />
  return <DatabaseOverview />
}

function App() {

  return (
    // one theme for every page (theme.ts: colours of the logo, fonts, buttons, cards)
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <NavBar />
      <main>
        {pageOfPath(window.location.pathname)}
      </main>
    </ThemeProvider>
  )
}

export default App
