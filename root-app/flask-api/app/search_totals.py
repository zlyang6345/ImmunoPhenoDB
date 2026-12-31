"""Data of the Marker search page and of the package's find_antibodies() / find_celltypes(), always from the database as
it is now:

    GET /searchmodel    totals per antibody x experiment x cell type    coefficients and p-values
    GET /searchboxes    cells per value range                           box plots

The search fits one linear mixed effects model per antibody:

    normValue ~ cellType (target or background) + random intercept per experiment

It does not need the single cells. The totals of each group (antibody x experiment x cell type) give the same likelihood,
and therefore the same coefficients, standard errors and p-values. All cells are used, none are left out:

    n           number of cells
    sum         sum of normValue
    sum_sq      sum of normValue squared

The box plots need quartiles, which totals cannot give. They use counts of cells per small value range (BIN_WIDTH), so
a quartile is at most one bin width off; the minimum, maximum and mean are exact.

Both are read by the package's model, immunopheno/search_model.py, on the user's computer. They are built once per state
of the database and kept in Redis (cached_build.py). A change of cells, labels, experiments or antibodies is seen at once;
a change of expression values only, within an hour (EXPRESSION_FINGERPRINT_SECONDS).
"""

from __future__ import annotations   # list[tuple] hints on Python 3.8 (the flask image)

import gzip
import hashlib
import json
from typing import Callable

import mysql.connector  # mysql-connector-python

from .cached_build import cached_build
from .cell_type_search import read_cell_types
from .database_overview import database_fingerprint
from .engine import _config
from .ontology_page import ASSETS_FILE

BIN_WIDTH = 0.1              # width of one value range of the box plots (normValue goes from 0 to about 30)
N_DECIMALS = 4               # of the sums

CACHE_PREFIX = "search_totals:v1:"           # a new version = new key: raise it when this file changes the data
KEEP_SECONDS = 30 * 24 * 60 * 60             # 30 days; ~1.6 MB for both
BUILD_LOCK_SECONDS = 300
# Memory for the grouped rows of one query. With MySQL's default (16 MB) they go to the disk: ~70 s instead of ~8 s
TEMPORARY_TABLE_BYTES = 128 * 1024 * 1024

EXPERIMENTS_QUERY = "SELECT idExperiment, idBTO FROM experiments ORDER BY idExperiment"
CELL_TYPES_QUERY = "SELECT idCL, label FROM cell_types WHERE idCL IN (SELECT idCL FROM cells) ORDER BY idCL"
ANTIBODIES_QUERY = """
    SELECT idAntibody, abTarget FROM antibodies
    WHERE idAntibody IN (SELECT idAntibody FROM antigen_expression) ORDER BY idAntibody
"""
TOTALS_QUERY = """
    SELECT a.idAntibody, c.idExperiment, c.idCL,
           COUNT(*), SUM(a.normValue), SUM(a.normValue * a.normValue), SUM(a.background = 1)
    FROM antigen_expression a JOIN cells c ON c.idCell = a.idCell
    GROUP BY 1, 2, 3 ORDER BY 1, 2, 3
"""
# Bin 0 = the value 0 exactly (not detected); bin b = values in [(b - 1) * BIN_WIDTH, b * BIN_WIDTH)
BINS_QUERY = f"""
    SELECT a.idAntibody, c.idCL, IF(a.normValue = 0, 0, FLOOR(a.normValue / {BIN_WIDTH}) + 1) AS bin,
           COUNT(*), MIN(a.normValue), MAX(a.normValue)
    FROM antigen_expression a JOIN cells c ON c.idCell = a.idCell
    GROUP BY 1, 2, 3 ORDER BY 1, 2, 3
"""


def _read_lists(cursor) -> tuple[list, list, list]:
    """Experiments [idExperiment, idBTO], cell types [idCL, label] and measured antibodies [idAntibody, abTarget].

    The data names each of them by its position in these lists. Both files use the same lists.
    """
    lists = []
    for query in (EXPERIMENTS_QUERY, CELL_TYPES_QUERY, ANTIBODIES_QUERY):
        cursor.execute(query)
        lists.append(cursor.fetchall())
    return tuple(lists)


def _positions(rows: list[tuple]) -> dict:
    """Id (first column) -> position in the list."""
    return {row[0]: i for i, row in enumerate(rows)}


def _model_content(cursor) -> dict:
    """Totals per antibody x experiment x cell type.

    Returns
    -------
    dict
        "experiments", "cell_types", "antibodies" : see _read_lists()
        "descendants" : [[positions in "cell_types"]], (n_cell_types,), the cell types below each one
        "parents"     : [[idCL, label, [positions in "cell_types"]]], (n_parents,), types without cells of their own,
                        e.g. "lymphocyte"
        "antibody", "experiment", "cell_type" : positions in the lists, (n_groups,) each
        "n", "sum", "sum_sq", "n_background"  : totals, (n_groups,) each
    """
    experiments, cell_types, antibodies = _read_lists(cursor)
    experiment_index, cell_type_index, antibody_index = map(_positions, (experiments, cell_types, antibodies))
    families, _cells_per_type = read_cell_types()                # as in the website's cell type search
    members = {cl_id: sorted(cell_type_index[member] for member in family["members"])
               for cl_id, family in families.items()}

    cursor.execute(TOTALS_QUERY)
    groups = cursor.fetchall()                                   # (n_groups, 7)
    return {
        "experiments": [[str(id_experiment), tissue] for id_experiment, tissue in experiments],
        "cell_types": cell_types,
        "antibodies": antibodies,
        "descendants": [[position for position in members[cl_id] if position != own_position]
                        for cl_id, own_position in cell_type_index.items()],
        "parents": [[cl_id, families[cl_id]["label"], members[cl_id]]
                    for cl_id in sorted(families) if cl_id not in cell_type_index],
        "antibody": [antibody_index[row[0]] for row in groups],
        "experiment": [experiment_index[row[1]] for row in groups],
        "cell_type": [cell_type_index[row[2]] for row in groups],
        "n": [int(row[3]) for row in groups],
        "sum": [round(float(row[4]), N_DECIMALS) for row in groups],
        "sum_sq": [round(float(row[5]), N_DECIMALS) for row in groups],
        "n_background": [int(row[6]) for row in groups],
    }


def _boxes_content(cursor) -> dict:
    """Cells per value range.

    Returns
    -------
    dict
        "bin_width" : BIN_WIDTH
        "boxes"     : {"antibody,cell type" (positions): [minimum, maximum, bin, cells, bin, cells, ...]}
    """
    _experiments, cell_types, antibodies = _read_lists(cursor)
    cell_type_index, antibody_index = _positions(cell_types), _positions(antibodies)

    cursor.execute(BINS_QUERY)
    boxes = {}
    for id_antibody, cl_id, value_bin, n_cells, minimum, maximum in cursor.fetchall():               # (n_bins, 6)
        box = boxes.setdefault(f"{antibody_index[id_antibody]},{cell_type_index[cl_id]}", [float(minimum), 0.0])
        box[1] = float(maximum)                                  # bins in ascending order: the last one has the maximum
        box.extend([int(value_bin), int(n_cells)])
    return {"bin_width": BIN_WIDTH, "boxes": boxes}


def _current(name: str, content_of: Callable) -> bytes:
    """The data `name` of the database as it is now: the finished copy, or built anew after a change.

    Parameters
    ----------
    name : str, part of the cache key
    content_of : function (cursor) -> dict

    Returns
    -------
    bytes, json, gzip-compressed (send it with "Content-Encoding: gzip"): the dict and "database", the fingerprint of the
    database it was built from (GET /databasefingerprint)
    """
    fingerprint = database_fingerprint()
    # The parent cell types come from the ontology assets, so these are part of the key
    assets_version = hashlib.sha256(ASSETS_FILE.read_bytes()).hexdigest()[:12]

    def build() -> bytes:
        connection = mysql.connector.connect(**_config())
        try:
            cursor = connection.cursor()
            cursor.execute(f"SET SESSION tmp_table_size = {TEMPORARY_TABLE_BYTES}, "
                           f"SESSION max_heap_table_size = {TEMPORARY_TABLE_BYTES}")
            content = {"database": fingerprint, **content_of(cursor)}
        finally:
            connection.close()
        return gzip.compress(json.dumps(content, separators=(",", ":")).encode("utf-8"), mtime=0)

    return cached_build(f"{CACHE_PREFIX}{name}:{assets_version}:{fingerprint}", build, KEEP_SECONDS, BUILD_LOCK_SECONDS)


def search_model_data() -> bytes:
    """Totals for the search model, see _model_content() and _current()."""
    return _current("model", _model_content)


def search_box_data() -> bytes:
    """Cells per value range for the box plots, see _boxes_content() and _current()."""
    return _current("boxes", _boxes_content)
