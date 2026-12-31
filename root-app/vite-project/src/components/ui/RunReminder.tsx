import { type ReactNode, useState } from 'react'
import {
  Button, Checkbox, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, FormControlLabel,
} from '@mui/material'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'

/*
Pop-up window before a model runs: where the computation happens, and when to use the package instead.
Used by the pages "Find marker antibodies", "Design an antibody panel" and "Annotate your cells"; "do not show again" counts for all of them.
*/

const HIDE_REMINDER_KEY = 'immunopheno-hide-run-reminder'   // sessionStorage: kept until the browser tab is closed

/** Parameters: onRun, starts the model; runLabel, text of the run button; downloadSize of the first run, e.g. "11MB".
Returns: [function for the page's run button, the window (put it anywhere in the page)] */
export function useRunReminder({ onRun, runLabel, downloadSize }: { onRun: () => void; runLabel: string; downloadSize: string }):
  [() => void, ReactNode] {
  const [open, setOpen] = useState(false)
  const [hideNextTime, setHideNextTime] = useState(false)

  const handleRunClick = () => {
    if (sessionStorage.getItem(HIDE_REMINDER_KEY)) onRun()
    else setOpen(true)
  }
  const handleRun = () => {
    if (hideNextTime) sessionStorage.setItem(HIDE_REMINDER_KEY, 'true')
    setOpen(false)
    onRun()
  }

  return [handleRunClick, (
    <Dialog open={open} onClose={() => setOpen(false)} maxWidth="xs" fullWidth aria-labelledby="run-reminder-title">
      <DialogTitle id="run-reminder-title">The model runs on your computer</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>
          Due to limited server resources, the computation is done in your browser. The first run also downloads the data
          (about {downloadSize}).
        </DialogContentText>
        <DialogContentText sx={{ mb: 1 }}>
          For heavier work, such as designing antibody panels from more cells or annotating a large dataset, use the{' '}
          <a href="https://immunopheno.readthedocs.io/" target="_blank" rel="noreferrer" style={{ color: 'inherit' }}>ImmunoPheno Python package</a>.
        </DialogContentText>
        <FormControlLabel
          control={<Checkbox checked={hideNextTime} onChange={(event) => setHideNextTime(event.target.checked)} />}
          label="Do not show this again during this visit"
        />
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
        <Button onClick={() => setOpen(false)}>Cancel</Button>
        <Button variant="contained" startIcon={<PlayArrowIcon />} onClick={handleRun} autoFocus>{runLabel}</Button>
      </DialogActions>
    </Dialog>
  )]
}
