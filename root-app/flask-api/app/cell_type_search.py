"""Search for cell types by name (POST /whichcelltypes), parent types of the Cell Ontology included.

A parent type, e.g. "lymphocyte", may have no cell with exactly this label, but many cells below it in the Cell
Ontology. It is found too, and so is every cell type of the database below it. A search for "lymphocyte" returns:

    lymphocyte            66 subtypes           its cells = all cells of its subtypes
    T cell, B cell, ...   under "lymphocyte"

Names and relations of the parent types come from ontology_assets.json.gz (ontology_page.py), the tree of the
"Cell Ontology" page. Cells are always counted in the database as it is now.
"""

from __future__ import annotations   # dict[str, ...] hints on Python 3.8 (the flask image)

import re
from collections import Counter

import mysql.connector  # mysql-connector-python
import pandas as pd

from .engine import _config
from .ontology_page import ASSETS_FILE, CELL_TYPES_QUERY, read_assets

NOT_FOUND = "No cell types matching that search query were found in the database."
CELL_COUNTS_QUERY = "SELECT idCL, idExperiment, COUNT(*) FROM cells GROUP BY idCL, idExperiment"


def cell_type_families(terms: dict, database_names: dict[str, str]) -> dict[str, dict]:
    """Every cell type with cells of its own or below it.

    Parameters
    ----------
    terms : {CL id: [name, obsolete, [parent ids]]}, from read_assets()["terms"]
    database_names : {CL id: name}, (n_cell_types,), the cell types that have cells

    Returns
    -------
    dict, CL id -> {"label": str, "members": set of CL ids with cells, the type itself included}
    """
    families = {}
    for cl_id in database_names:
        # Walk up from the cell type to the root, and enter it as a member of everything on the way
        to_visit, visited = [cl_id], set()
        while to_visit:
            ancestor = to_visit.pop()
            if ancestor in visited:
                continue
            visited.add(ancestor)
            name, _obsolete, parents = terms.get(ancestor, [ancestor, False, []])
            family = families.setdefault(ancestor, {"label": database_names.get(ancestor, name), "members": set()})
            family["members"].add(cl_id)
            to_visit.extend(parents)
    return families


def read_cell_types() -> tuple[dict[str, dict], dict[str, Counter]]:
    """The cell types and their cells, from the database as it is now (~0.2 s).

    Returns
    -------
    families : dict, see cell_type_families()
    cells : {CL id: Counter {idExperiment: number of cells with exactly this CL id}}, (n_cell_types,)
    """
    connection = mysql.connector.connect(**_config())
    try:
        cursor = connection.cursor()
        cursor.execute(CELL_TYPES_QUERY)
        names = dict(cursor.fetchall())                          # CL id -> name
        cursor.execute(CELL_COUNTS_QUERY)
        cells = {}
        for cl_id, id_experiment, n_cells in cursor.fetchall():
            cells.setdefault(cl_id, Counter())[id_experiment] = n_cells
    finally:
        connection.close()

    terms = read_assets(ASSETS_FILE.read_bytes())["terms"]
    return cell_type_families(terms, {cl_id: names[cl_id] for cl_id in cells}), cells


def parent_types() -> dict[str, list]:
    """The parent types without cells of their own, for the search model's data file (notebook 27, Step 2.3).

    Returns
    -------
    dict, CL id -> [name, [CL ids with cells below it]]
    """
    families, cells = read_cell_types()
    return {cl_id: [family["label"], sorted(family["members"])]
            for cl_id, family in sorted(families.items()) if cl_id not in cells}


def cell_type_list() -> list[dict]:
    """Every cell type that can be searched, parent types included, for the pickers of the website.

    Returns
    -------
    list of dict, (n_types,), by name: idCL, label, nCells (subtypes included), nSubtypes
    """
    families, cells = read_cell_types()
    types = [{"idCL": cl_id, "label": family["label"], "nCells": sum(sum(cells[m].values()) for m in family["members"]),
              "nSubtypes": len(family["members"] - {cl_id})} for cl_id, family in families.items()]
    return sorted(types, key=lambda cell_type: cell_type["label"].lower())


def _words(text: str) -> list[str]:
    """Lower-case words of a name or a search phrase: "CD4-positive T cell" -> ["cd4", "positive", "t", "cell"]."""
    return [word for word in re.split(r"\W+", text.lower()) if word]


def which_celltypes(search_query: str) -> pd.DataFrame | str:
    """Cell types whose name has every word of the phrase (or whose CL id it is), and the cell types below them.

    Parameters
    ----------
    search_query : str, e.g. "lymphocyte" or "CL:0000542"

    Returns
    -------
    pd.DataFrame, (n_found, 6), or the text NOT_FOUND
        "idCL", "label"
        "idExperiment_used" : str, experiments with these cells, e.g. "1,2,5"
        "nCells"            : int, cells of this type and of all types below it
        "nSubtypes"         : int, cell types of the database below it
        "foundUnder"        : str, "" = found by its name; else the found parent type that it belongs to
    """
    families, cells = read_cell_types()
    phrase = search_query.strip()
    query_words = _words(phrase)
    if not query_words:
        return NOT_FOUND

    by_name = [cl_id for cl_id, family in families.items()
               if cl_id.lower() == phrase.lower() or set(query_words) <= set(_words(family["label"]))]
    # The name that is exactly the phrase first, then short names before long ones
    by_name.sort(key=lambda cl_id: (_words(families[cl_id]["label"]) != query_words,
                                    len(_words(families[cl_id]["label"])), families[cl_id]["label"].lower()))
    if not by_name:
        return NOT_FOUND

    found_under = {cl_id: "" for cl_id in by_name}
    for parent in by_name:
        for member in sorted(families[parent]["members"], key=lambda cl_id: families[cl_id]["label"].lower()):
            found_under.setdefault(member, families[parent]["label"])

    rows = []
    for cl_id, parent_label in found_under.items():
        members = families[cl_id]["members"]
        cells_per_experiment = sum((cells[member] for member in members), Counter())
        rows.append({
            "idCL": cl_id,
            "label": families[cl_id]["label"],
            "idExperiment_used": ",".join(str(experiment) for experiment in sorted(cells_per_experiment)),
            "nCells": sum(cells_per_experiment.values()),
            "nSubtypes": len(members - {cl_id}),
            "foundUnder": parent_label,
        })
    return pd.DataFrame(rows)
