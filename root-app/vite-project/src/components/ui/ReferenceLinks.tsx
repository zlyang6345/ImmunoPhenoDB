import { Link, Stack } from '@mui/material'

const DOI_ADDRESS = /^https?:\/\/(dx\.)?doi\.org\//       // some DOIs are stored as a full address

/** Links to the paper of an experiment. pmid 0 / empty doi = none (a ternary, not &&: `0 && ...` would print the 0). */
export const ReferenceLinks = ({ pmid, doi }: { pmid: number | null; doi: string | null }) => (
  <Stack direction="row" spacing={1}>
    {pmid ? <Link href={`https://pubmed.ncbi.nlm.nih.gov/${pmid}`} target="_blank" rel="noreferrer">PubMed</Link> : null}
    {doi ? <Link href={`https://doi.org/${doi.replace(DOI_ADDRESS, '')}`} target="_blank" rel="noreferrer">DOI</Link> : null}
  </Stack>
)
