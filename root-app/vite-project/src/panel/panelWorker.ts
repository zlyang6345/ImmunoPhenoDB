/*
Runs the package's panel model, immunopheno/panel_model.py, in the visitor's browser (python/pythonWorker.ts).
Used by panelModel.ts.

  /api/panelcells     sampled cells with their antibody values. The server builds them from the database as it is now
                      (flask-api/app/panel_cells.py), so they are never outdated
*/

import { servePython } from '../python/pythonWorker'

// ValueError = a message for the visitor
const BRIDGE = `
import json
import warnings
import panel_model

warnings.filterwarnings("ignore")
cells = panel_model.load_panel_cells(cells_file.to_bytes())

def call(name, args):
    try:
        answer = {"value": getattr(panel_model, name)(cells, *json.loads(args))}
    except ValueError as error:
        answer = {"message": str(error)}
    return json.dumps(answer, allow_nan=False)
`

servePython({
  packages: ['numpy', 'pandas', 'scikit-learn'],
  modules: ['panel_model.py'],
  files: { cells_file: '/api/panelcells' },
  bridge: BRIDGE,
})
