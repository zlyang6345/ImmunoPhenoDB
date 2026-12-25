import { useEffect, useRef, useState } from 'react'
import { Box, Link } from '@mui/material';

import { PageHeader } from './ui/PageParts';

/*
"Cell Ontology" page (/ontology): the database cells on the Cell Ontology tree.

  header  the website's page header (as on the home and search pages)
  tree    a standalone html file, /data/cl_tree.html (written by utils/27_web_server_update/cl_tree.py from the
          database, on notebook 25's template, in the website's colours). It is shown in an iframe that fills the
          rest of the window; it scrolls inside the frame (its search bar and side panel stay in view).
*/

const CL_TREE_PAGE = '/data/cl_tree.html'
const MIN_FRAME_HEIGHT = 560     // px; below this the page scrolls to the frame instead of squeezing it

/** Window height below the top of `element` (px), at least MIN_FRAME_HEIGHT. */
function heightBelow(element: HTMLElement): number {
  return Math.max(MIN_FRAME_HEIGHT, window.innerHeight - element.getBoundingClientRect().top - window.scrollY)
}

function CellOntology() {
  const frame = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState<number>(800)

  // the frame fills the window below the header, also after a resize
  useEffect(() => {
    const fit = () => { if (frame.current) setHeight(heightBelow(frame.current)) }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])

  return (
    <Box>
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
      <iframe
        ref={frame}
        src={CL_TREE_PAGE}
        title="Database cells on the Cell Ontology"
        style={{ display: 'block', width: '100%', height: height, border: 0 }}
      />
    </Box>
  )
}

export default CellOntology
