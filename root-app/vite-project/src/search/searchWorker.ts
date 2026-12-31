/*
Runs the package's search model, immunopheno/search_model.py, in the visitor's browser (python/pythonWorker.ts).
Used by searchModel.ts.

  /api/searchmodel    totals per antibody x experiment x cell type
  /api/searchboxes    cell counts per value range, for the box plots
The server builds both from the database as it is now (flask-api/app/search_totals.py), so they are never outdated.
*/

import { servePython } from '../python/pythonWorker'

// Called for every request. The box functions also need the box data. ValueError = a message for the visitor.
const BRIDGE = `
import json
import search_model

model_data = search_model.load_model_data(model_file.to_bytes())
box_data = search_model.load_box_data(box_file.to_bytes())
if model_data["database"] != box_data["database"]:
    raise RuntimeError("the database changed during the download")      # the next search downloads both again

def call(name, args):
    data = (model_data, box_data) if name.endswith("_boxes") else (model_data,)
    try:
        answer = {"value": getattr(search_model, name)(*data, *json.loads(args))}
    except ValueError as error:
        answer = {"message": str(error)}
    return json.dumps(answer, allow_nan=False)
`

servePython({
  packages: ['numpy'],
  modules: ['search_model.py'],
  files: { model_file: '/api/searchmodel', box_file: '/api/searchboxes' },
  bridge: BRIDGE,
})
