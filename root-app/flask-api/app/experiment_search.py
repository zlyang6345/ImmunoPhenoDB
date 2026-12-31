"""Find experiments by antibody, cell type and tissue (POST /findexperiments), for the website and for the package's
find_experiments().

    antibody    an id, or a list of ids of which one is enough (the website sends all antibodies of a target, e.g. CD25)
    cell type   a CL id; its subtypes count too, so parent types such as "lymphocyte" work
    match       "any": at least one of the antibodies, on at least one of the cell types
                "all": every antibody, on every one of the cell types

"An antibody on a cell type" = the experiment has a cell of this type on which this antibody was measured.
"""

from __future__ import annotations   # list[str | list[str]] hints on Python 3.8 (the flask image)

from collections import Counter

import mysql.connector  # mysql-connector-python
import pandas as pd

from .cell_type_search import read_cell_types
from .engine import _config

NOT_FOUND = "No experiments matching that search query were found in the database."
EXPERIMENTS_QUERY = """
    SELECT experiments.*, tissues.tissueName AS tissue
    FROM experiments LEFT JOIN tissues ON tissues.idBTO = experiments.idBTO
    ORDER BY experiments.idExperiment
"""
MEASURED_QUERY = """
    SELECT antigen_expression.idAntibody, cells.idCL, cells.idExperiment, COUNT(*)
    FROM antigen_expression JOIN cells ON cells.idCell = antigen_expression.idCell
    WHERE antigen_expression.idAntibody IN ({placeholders})
    GROUP BY antigen_expression.idAntibody, cells.idCL, cells.idExperiment
"""


def find_experiments(antibodies: list[str | list[str]] | None, cell_types: list[str] | None, tissues: list[str] | None,
                     match: str = "any") -> pd.DataFrame | str:
    """Experiments that fit every given condition; None or an empty list = no condition.

    Parameters
    ----------
    antibodies : antibody ids; an item may be a list of ids of which one is enough
    cell_types : CL ids, subtypes included
    tissues : BTO ids, the experiment has one of them
    match : str, "any" or "all" of the antibodies and cell types

    Returns
    -------
    pd.DataFrame, (n_found, 8), or the text NOT_FOUND
        the columns of the experiments table (idExperiment, nameExp, typeExp, pmid, doi, idBTO), "tissue",
        "nCells" : int, cells of the chosen cell types (without cell types: all cells of the experiment)
    """
    families, cells = read_cell_types()                          # cells: {CL id: Counter {idExperiment: cells}}
    antibody_groups = [[item] if isinstance(item, str) else list(item) for item in antibodies or []]
    type_groups = [families[cl_id]["members"] if cl_id in families else {cl_id} for cl_id in cell_types or []]

    connection = mysql.connector.connect(**_config())
    try:
        experiments = pd.read_sql(EXPERIMENTS_QUERY, connection)                     # (n_experiments, 7)
        measured = {}                                            # (idAntibody, CL id) -> {idExperiment}
        ids = sorted({id_antibody for group in antibody_groups for id_antibody in group})
        if ids:
            cursor = connection.cursor()
            cursor.execute(MEASURED_QUERY.format(placeholders=",".join(["%s"] * len(ids))), ids)
            for id_antibody, cl_id, id_experiment, _n_values in cursor.fetchall():
                measured.setdefault((id_antibody, cl_id), set()).add(id_experiment)
    finally:
        connection.close()

    # One set of experiments per condition: per antibody x cell type, or per antibody or cell type if only one is given
    if antibody_groups:
        conditions = [set().union(*(found for (id_antibody, cl_id), found in measured.items()
                                    if id_antibody in antibody_group and (type_group is None or cl_id in type_group)))
                      for antibody_group in antibody_groups for type_group in type_groups or [None]]
    else:
        conditions = [set().union(*(cells.get(cl_id, {}) for cl_id in type_group)) for type_group in type_groups]
    if conditions:
        fitting = set.intersection(*conditions) if match == "all" else set.union(*conditions)
        experiments = experiments[experiments["idExperiment"].isin(fitting)]
    if tissues:
        experiments = experiments[experiments["idBTO"].isin(tissues)]
    if experiments.empty:
        return NOT_FOUND

    counted_types = set().union(*type_groups) if type_groups else set(cells)
    n_cells = sum((cells[cl_id] for cl_id in counted_types if cl_id in cells), Counter())
    return experiments.assign(nCells=[int(n_cells[id_experiment]) for id_experiment in experiments["idExperiment"]]
                              ).reset_index(drop=True)
