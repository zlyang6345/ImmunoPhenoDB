import { useEffect, useRef, useState } from 'react'
import { Alert, Box, Link, Typography } from '@mui/material';

import { PageHeader } from './ui/PageParts';

/*
"Cell Ontology" page (/ontology): the database cells on the Cell Ontology tree, with their UMAP.

  intro   the website's page header (as on the home and search pages); it scrolls away
  tree    a complete html page from the server, /api/ontologypage, in an iframe as high as the window below the top
          bar. Scrolled down, it fills the window; its tree and side panel scroll on their own.

The server builds the tree from the database as it is now (flask-api/app/ontology_page.py): once after each change,
which takes a few seconds for the first visitor, then everyone gets the finished page.

Scrolling down with the pointer over the frame moves the page first (the intro away), then the tree or the panel.
Scrolling up: the tree or panel first, then the page (the browser does this by itself).
*/

const TREE_PAGE = '/api/ontologypage'
const TREE_ELEMENT_ID = 'tree'      // an element of the tree page; missing = the server sent an error instead
const MIN_FRAME_HEIGHT = 420     // px; the frame is never lower than this
const WHEEL_LINE_HEIGHT = 16     // px per line, for a mouse wheel that reports lines instead of px

/** Wheel over the frame: scroll the page down until its end; only then let the tree or the panel scroll. */
function scrollPageFirst(event: WheelEvent) {
  const pageLeft = document.documentElement.scrollHeight - window.innerHeight - window.scrollY   // px still below
  const isZoom = event.ctrlKey
  if (isZoom || event.deltaY <= 0 || pageLeft < 1 || !event.cancelable) return
  event.preventDefault()
  window.scrollBy(0, event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * WHEEL_LINE_HEIGHT : event.deltaY)
}

function CellOntology() {
  const intro = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState<number>(800)
  const [tree, setTree] = useState<'loading' | 'shown' | 'failed'>('loading')

  // frame height = the window below the top bar (the intro starts right below the bar), also after a resize
  useEffect(() => {
    const fit = () => {
      if (!intro.current) return
      const topBarHeight = intro.current.getBoundingClientRect().top + window.scrollY
      setHeight(Math.max(MIN_FRAME_HEIGHT, window.innerHeight - topBarHeight))
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])

  const onFrameLoad = () => {
    const hasTree = Boolean(frame.current?.contentDocument?.getElementById(TREE_ELEMENT_ID))
    setTree(hasTree ? 'shown' : 'failed')
    // passive: false, or the browser would ignore preventDefault() on a wheel event
    frame.current?.contentWindow?.addEventListener('wheel', scrollPageFirst, { passive: false })
  }

  return (
    <Box>
      <Box ref={intro}>
        <PageHeader
          compact
          eyebrow="Cell Ontology"
          title="Every cell type, on the Cell Ontology tree"
          description={<>
            Each cell type of the database sits on its <Link href="https://obofoundry.org/ontology/cl.html" target="_blank" rel="noreferrer">Cell Ontology</Link> (CL)
            term; cell types finer than any CL term are drawn under their closest term. Search a cell type, or click a
            term to see where its cells lie on the UMAP, its cells per experiment, the cell types on it and every route
            to it from "cell".
          </>}
        />
      </Box>
      {tree === 'loading' && (
        <Typography role="status" color="text.secondary" sx={{ px: { xs: 2, md: 4 }, pb: 3 }}>
          Loading the tree. After a change of the database this takes a few seconds.
        </Typography>
      )}
      {tree === 'failed' && (
        <Alert severity="error" sx={{ mx: { xs: 2, md: 4 }, mb: 3 }}>
          The server could not build this page. Please reload it; if that does not help, please contact us.
        </Alert>
      )}
      {tree !== 'failed' && <iframe
        ref={frame}
        src={TREE_PAGE}
        onLoad={onFrameLoad}
        title="Database cells on the Cell Ontology"
        style={{ display: 'block', width: '100%', height: height, border: 0 }}
      />}
    </Box>
  )
}

export default CellOntology
