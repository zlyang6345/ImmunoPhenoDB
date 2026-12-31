import { useEffect, useMemo, useState } from 'react'
import { Autocomplete, Box, TextField, Typography } from '@mui/material'

import { type CellTypeOption, antibodyList, cellTypeOptions, tissueList } from '../../databaseLists'
import type { Tissue } from '../overview/overviewData'

/*
Fields to pick cell types, antibodies and tissues by typing ("Design an antibody panel" and "Find experiments" pages).
*/

interface PickerText { label: string; helperText?: string; placeholder?: string }

/** Load a list for a picker. Returns [list, true if the server did not answer]. */
function useList<T>(load: () => Promise<T[]>): [T[], boolean] {
  const [list, setList] = useState<T[]>([])
  const [failed, setFailed] = useState(false)
  useEffect(() => { load().then(setList).catch(() => setFailed(true)) }, [load])
  return [list, failed]
}

const LOAD_ERROR = 'The list could not be loaded. Please reload the page.'

/** One option on two lines: name, and a grey note below. */
const TwoLines = ({ name, note }: { name: string; note: string }) => (
  <Box>
    <Typography variant="body2">{name}</Typography>
    <Typography variant="caption" color="text.secondary">{note}</Typography>
  </Box>
)

/** Cell types, parent types included. Parameters: value and onChange, CL ids; excluded, CL ids that cannot be picked. */
export const CellTypePicker = ({ value, onChange, excluded = [], ...text }: PickerText & {
  value: string[]; onChange: (ids: string[]) => void; excluded?: string[];
}) => {
  const [options, failed] = useList<CellTypeOption>(cellTypeOptions)
  const chosen = value.map((id) => options.find((option) => option.idCL === id)).filter(Boolean) as CellTypeOption[]
  return (
    <Autocomplete
      multiple
      options={options}
      value={chosen}
      loading={options.length === 0 && !failed}
      onChange={(_event, picked) => onChange(picked.map((option) => option.idCL))}
      getOptionLabel={(option) => option.label}
      getOptionDisabled={(option) => excluded.includes(option.idCL)}
      isOptionEqualToValue={(option, other) => option.idCL === other.idCL}
      filterOptions={(all, { inputValue }) => {
        const words = inputValue.toLowerCase().split(/\s+/).filter(Boolean)
        return all.filter((option) => words.every((word) => `${option.label} ${option.idCL}`.toLowerCase().includes(word)))
      }}
      renderOption={(props, option) => (
        <li {...props} key={option.idCL}>
          <TwoLines name={option.label} note={[option.idCL, `${option.nCells.toLocaleString('en-US')} cells`,
            option.nSubtypes > 0 && `includes ${option.nSubtypes} subtype${option.nSubtypes > 1 ? 's' : ''}`].filter(Boolean).join(' · ')} />
        </li>
      )}
      renderInput={(params) => (
        <TextField {...params} label={text.label} placeholder={chosen.length ? '' : text.placeholder}
          helperText={failed ? LOAD_ERROR : text.helperText} error={failed} />)}
    />
  )
}

export interface AntibodyChoice {
  key: string                  // "target:CD25" or the antibody's id
  ids: string[]                // the antibodies, of which one is enough
  name: string
  note: string
  group: string
}

/** Antibody targets (= any antibody against it) and single antibodies. Parameters: value and onChange, the picked keys;
onChoices, gets the picked choices with their antibody ids. */
export const AntibodyPicker = ({ value, onChange, ...text }: PickerText & {
  value: string[]; onChange: (keys: string[], choices: AntibodyChoice[]) => void;
}) => {
  const [antibodies, failed] = useList(antibodyList)
  const options = useMemo<AntibodyChoice[]>(() => {
    const idsOfTarget = new Map<string, string[]>()
    antibodies.forEach((antibody) => idsOfTarget.set(antibody.abTarget, [...(idsOfTarget.get(antibody.abTarget) ?? []), antibody.idAntibody]))
    const targets = [...idsOfTarget].sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })).map(([target, ids]) => ({
      key: `target:${target}`, ids, name: target, note: `any of ${ids.length} antibod${ids.length > 1 ? 'ies' : 'y'}`, group: 'Targets' }))
    const single = [...antibodies].sort((a, b) => a.abTarget.localeCompare(b.abTarget, 'en', { numeric: true })).map((antibody) => ({
      key: antibody.idAntibody, ids: [antibody.idAntibody], name: `${antibody.abTarget} · ${antibody.idAntibody}`,
      note: [antibody.cloneID && `clone ${antibody.cloneID}`, antibody.vendor].filter(Boolean).join(' · '), group: 'Single antibodies' }))
    return [...targets, ...single]
  }, [antibodies])
  const chosen = value.map((key) => options.find((option) => option.key === key)).filter(Boolean) as AntibodyChoice[]

  // Keys from the page's address: hand their antibody ids over as soon as the list is there
  useEffect(() => { if (options.length > 0 && value.length > 0) onChange(value, chosen) }, [options])

  return (
    <Autocomplete
      multiple
      options={options}
      value={chosen}
      loading={options.length === 0 && !failed}
      onChange={(_event, picked) => onChange(picked.map((option) => option.key), picked)}
      groupBy={(option) => option.group}
      getOptionLabel={(option) => option.name}
      isOptionEqualToValue={(option, other) => option.key === other.key}
      filterOptions={(all, { inputValue }) => {
        const words = inputValue.toLowerCase().split(/\s+/).filter(Boolean)
        return all.filter((option) => words.every((word) => `${option.name} ${option.note}`.toLowerCase().includes(word)))
          .slice(0, 200)       // a longer list is slow to draw, and nobody reads it
      }}
      renderOption={(props, option) => <li {...props} key={option.key}><TwoLines name={option.name} note={option.note} /></li>}
      renderInput={(params) => (
        <TextField {...params} label={text.label} placeholder={chosen.length ? '' : text.placeholder}
          helperText={failed ? LOAD_ERROR : text.helperText} error={failed} />)}
    />
  )
}

/** Tissues; none = all. Parameters: value and onChange, BTO ids. */
export const TissuePicker = ({ value, onChange, ...text }: PickerText & { value: string[]; onChange: (ids: string[]) => void }) => {
  const [tissues, failed] = useList<Tissue>(tissueList)
  return (
    <Autocomplete
      multiple
      options={tissues}
      value={tissues.filter((tissue) => value.includes(tissue.idBTO))}
      onChange={(_event, picked) => onChange(picked.map((tissue) => tissue.idBTO))}
      getOptionLabel={(tissue) => tissue.name}
      isOptionEqualToValue={(tissue, other) => tissue.idBTO === other.idBTO}
      renderInput={(params) => (
        <TextField {...params} label={text.label} placeholder={value.length ? '' : text.placeholder}
          helperText={failed ? LOAD_ERROR : text.helperText} error={failed} />)}
    />
  )
}
