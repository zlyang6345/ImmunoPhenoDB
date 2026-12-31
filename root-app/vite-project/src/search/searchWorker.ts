/*
Runs the search model of the immunopheno Python package in the visitor's browser (Pyodide = Python for browsers).
A web worker = its own thread: the page does not freeze while Python starts or computes. Used by searchModel.ts.

  /python/search_model.py       the model: a copy of immunopheno/search_model.py, made by every website build. Do not
                                edit it here; edit the package (utils/27_web_server_update/web_server.py copies it)
  /data/search_model.json.gz    totals per antibody x experiment x cell type
  /data/search_boxes.json.gz    cell counts per value range, for the box plots
  Pyodide and numpy             from the jsDelivr download service, not from our server (~9 MB, kept by the browser)

Message in:  { id, name: function of search_model.py, or 'start', args }     Message out: { id, result } or { id, error }
*/

import { versionedUrl } from '../versionedUrl'

const PYODIDE_URL = 'https://cdn.jsdelivr.net/pyodide/v314.0.8/full/'     // fixed version: same Python for everyone

// Called for every request. The box functions also need the box data. ValueError = a message for the visitor.
const PYTHON_BRIDGE = `
import json
import search_model

model_data = search_model.load_model_data(model_file.to_bytes())
box_data = search_model.load_box_data(box_file.to_bytes())

def call(name, args):
    data = (model_data, box_data) if name.endswith("_boxes") else (model_data,)
    try:
        answer = {"value": getattr(search_model, name)(*data, *json.loads(args))}
    except ValueError as error:
        answer = {"message": str(error)}
    return json.dumps(answer, allow_nan=False)
`

async function readFile(path: string): Promise<Uint8Array> {
  const response = await fetch(await versionedUrl(path))     // the address changes with the file: never an old copy
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
  return new Uint8Array(await response.arrayBuffer())
}

/** Start Python with the model and its data. Returns the Python function `call` (json text in, json text out). */
async function startPython(): Promise<(name: string, args: string) => string> {
  const loadPython = async () => {
    const { loadPyodide } = await import(/* @vite-ignore */ `${PYODIDE_URL}pyodide.mjs`)
    const python = await loadPyodide({ indexURL: PYODIDE_URL })
    await python.loadPackage('numpy', { messageCallback: () => {} })
    return python
  }
  const [python, model, modelFile, boxFile] = await Promise.all([
    loadPython(), readFile('/python/search_model.py'), readFile('/data/search_model.json.gz'), readFile('/data/search_boxes.json.gz'),
  ])
  python.FS.writeFile('search_model.py', model)
  python.globals.set('model_file', modelFile)
  python.globals.set('box_file', boxFile)
  python.runPython(PYTHON_BRIDGE)
  return python.globals.get('call')
}

let starting: ReturnType<typeof startPython> | null = null

self.onmessage = async ({ data: { id, name, args } }: MessageEvent<{ id: number; name: string; args: unknown[] }>) => {
  try {
    starting ??= startPython().catch((error) => { starting = null; throw error })     // failed: the next request tries again
    const call = await starting
    self.postMessage({ id, result: name === 'start' ? null : JSON.parse(call(name, JSON.stringify(args))) })
  } catch (error) {
    self.postMessage({ id, error: String(error) })
  }
}
