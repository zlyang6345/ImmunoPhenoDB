/*
Runs the package's cell annotation, immunopheno/cell_annotation.py, in the visitor's browser (python/pythonWorker.ts).
Used by annotationModel.ts.

  /api/panelcells     sampled cells with their antibody values = the reference. The server builds them from the database
                      as it is now (flask-api/app/panel_cells.py), so they are never outdated
*/

import { servePython } from '../python/pythonWorker'

// ValueError = a message for the visitor. Both functions read the visitor's file, which never leaves the browser
const BRIDGE = `
import json
import warnings
from immunopheno import cell_annotation, panel_model

warnings.filterwarnings("ignore")
cells = panel_model.load_panel_cells(cells_file.to_bytes())

def report(step, done, total):
    send_progress(json.dumps({"step": step, "done": done, "total": total}))

def call(name, args):
    options = {"report": report} if name == "annotate_cells" else {}
    try:
        answer = {"value": getattr(cell_annotation, name)(cells, visitor_file.to_bytes(), *json.loads(args), **options)}
    except ValueError as error:
        answer = {"message": str(error)}
    return json.dumps(answer, allow_nan=False)
`

servePython({
  packages: ['numpy', 'pandas', 'scipy', 'scikit-learn', 'statsmodels'],
  packageName: 'immunopheno',
  modules: ['cell_annotation.py', 'panel_model.py', 'data_processing.py', 'hpca_genes_data.py', 'irlb.py', 'models.py',
    'stvea_annotation.py', 'stvea_class.py', 'stvea_cluster.py', 'stvea_controller.py', 'stvea_data_processor.py', 'stvea_mapping.py'],
  files: { cells_file: '/api/panelcells' },
  bridge: BRIDGE,
})
