/*
Runs a Python model of the immunopheno package in a web worker (Pyodide = Python for browsers). A worker is a thread of
its own: the page does not freeze while Python starts or computes. Used by search/searchWorker.ts, panel/panelWorker.ts and
annotation/annotationWorker.ts.

  /python/*.py             the models: copies of the package's files, made by every website build. Do not edit them here;
                           edit the package (utils/27_web_server_update/web_server.py copies them)
  /data/*, /api/*          the models' data
  Pyodide, numpy, ...      from the jsDelivr download service, not from our server (kept by the browser)

Message in:  { id, name: function to run, or 'start', args, file: optional, content of a file of the visitor }
Message out: { id, result } or { id, error }; before that, any number of { id, progress }

For the bridge: `visitor_file.to_bytes()` is the visitor's file (it stays in the browser), `send_progress(json text)`
sends a progress message to the page.
*/

import { versionedUrl } from '../versionedUrl'

const PYODIDE_URL = 'https://cdn.jsdelivr.net/pyodide/v314.0.8/full/'     // fixed version: same Python for everyone

export interface PythonModel {
  packages: string[]                 // e.g. ['numpy']
  modules: string[]                  // files in /python/, e.g. ['search_model.py']
  packageName?: string               // put the modules into a package of this name (needed if they import each other)
  files: Record<string, string>      // Python variable -> address of a data file
  bridge: string                     // Python code that defines call(name, args): json text in, json text out
}

export interface PythonRequest { id: number; name: string; args: unknown[]; file?: ArrayBuffer }

async function readFile(path: string): Promise<Uint8Array> {
  // A file's address changes with the file: never an old copy. The server's own data (/api/) is checked on every visit
  const response = await fetch(path.startsWith('/api/') ? path : await versionedUrl(path))
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
  return new Uint8Array(await response.arrayBuffer())
}

/** Start Python with the model and its data. Returns Python; its function `call` answers the requests. */
async function startPython({ packages, modules, packageName, files, bridge }: PythonModel) {
  const loadPython = async () => {
    const { loadPyodide } = await import(/* @vite-ignore */ `${PYODIDE_URL}pyodide.mjs`)
    const python = await loadPyodide({ indexURL: PYODIDE_URL })
    await python.loadPackage(packages, { messageCallback: () => {} })
    return python
  }
  const [python, moduleContents, fileContents] = await Promise.all([
    loadPython(),
    Promise.all(modules.map((name) => readFile(`/python/${name}`))),
    Promise.all(Object.values(files).map(readFile)),
  ])
  if (packageName) python.FS.mkdir(packageName)
  modules.forEach((name, i) => python.FS.writeFile(packageName ? `${packageName}/${name}` : name, moduleContents[i]))
  Object.keys(files).forEach((variable, i) => python.globals.set(variable, fileContents[i]))
  python.runPython(bridge)
  return python
}

/** Answer the messages of this worker with `model`. */
export function servePython(model: PythonModel) {
  let starting: ReturnType<typeof startPython> | null = null
  self.onmessage = async ({ data: { id, name, args, file } }: MessageEvent<PythonRequest>) => {
    try {
      starting ??= startPython(model).catch((error) => { starting = null; throw error })   // failed: the next request tries again
      const python = await starting
      python.globals.set('visitor_file', file ? new Uint8Array(file) : null)
      python.globals.set('send_progress', (progress: string) => self.postMessage({ id, progress: JSON.parse(progress) }))
      self.postMessage({ id, result: name === 'start' ? null : JSON.parse(python.globals.get('call')(name, JSON.stringify(args))) })
    } catch (error) {
      self.postMessage({ id, error: String(error) })
    }
  }
}
