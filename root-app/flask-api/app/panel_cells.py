"""Data of the Panel design page (GET /panelcells): a sample of single cells, always from the database as it is now.

The panel (a decision tree) is computed in the visitor's browser and needs single cells. The server only hands out this
sample:

    per cell type and experiment: 10 % of the cells, but at least 50 (or all, if there are fewer)

With every sampled cell come all antibodies measured on it. The number of all cells of each group is included too, so
that the panel can use the cell types in their real proportions. Read by the package's panel model,
immunopheno/panel_model.py (load_panel_cells).

Built once per state of the database and kept in Redis (cached_build.py). A change of cells, labels, experiments or
antibodies is seen at once; a change of expression values only, within an hour (EXPRESSION_FINGERPRINT_SECONDS).
"""

from __future__ import annotations   # list[tuple] hints on Python 3.8 (the flask image)

import base64
import gzip
import hashlib
import json
import math

import mysql.connector  # mysql-connector-python
import numpy as np

from .cached_build import cached_build
from .cell_type_search import read_cell_types
from .database_overview import database_fingerprint
from .engine import _config
from .ontology_page import ASSETS_FILE

SAMPLE_SHARE = 0.10          # of the cells of a group (cell type x experiment)
MIN_CELLS_PER_GROUP = 50     # but at least this many
SAMPLING_SEED = 0            # same database = same sample
VALUE_STEP = 0.1             # stored precision of normValue
MISSING = 255                # stored value of "not measured"; the highest value is 254 * VALUE_STEP = 25.4

CACHE_PREFIX = "panel_cells:v1:"             # a new version = new key: raise it when this file changes the data
KEEP_SECONDS = 30 * 24 * 60 * 60             # 30 days; ~1 MB
BUILD_LOCK_SECONDS = 180
ROWS_PER_FETCH = 100_000                     # expression values read at a time (keeps the memory small)

EXPERIMENTS_QUERY = "SELECT idExperiment, idBTO FROM experiments ORDER BY idExperiment"
CELL_TYPES_QUERY = "SELECT idCL, label FROM cell_types WHERE idCL IN (SELECT idCL FROM cells) ORDER BY idCL"
ANTIBODIES_QUERY = "SELECT idAntibody, abTarget, cloneID FROM antibodies ORDER BY idAntibody"
CELLS_QUERY = "SELECT idCell, idCL, idExperiment FROM cells WHERE idCL IS NOT NULL ORDER BY idCell"
# The ids are whole numbers from the database itself
VALUES_QUERY = """
    SELECT idAntibody, idCell, normValue FROM antigen_expression
    WHERE idExperiment = {id_experiment} AND idCell IN ({ids})
"""


def sample_cells(cells: np.ndarray) -> np.ndarray:
    """Choose the cells of the file.

    Parameters
    ----------
    cells : np.ndarray of int, (n_cells, 3): idCell, position of the cell type, position of the experiment

    Returns
    -------
    np.ndarray, (n_sampled, 3), the chosen rows of `cells`
    """
    generator = np.random.default_rng(SAMPLING_SEED)
    chosen = []
    for group in np.unique(cells[:, 1:], axis=0):                            # (n_groups, 2)
        rows = np.flatnonzero((cells[:, 1:] == group).all(axis=1))           # (n_cells_of_group,)
        n_sampled = min(len(rows), max(MIN_CELLS_PER_GROUP, math.ceil(len(rows) * SAMPLE_SHARE)))
        chosen.append(np.sort(generator.choice(rows, n_sampled, replace=False)))
    return cells[np.concatenate(chosen)]


def experiment_block(cursor, id_experiment: int, sampled: np.ndarray, antibody_index: dict) -> dict:
    """Values of the sampled cells of one experiment.

    Parameters
    ----------
    cursor : mysql.connector cursor
    id_experiment : int
    sampled : np.ndarray, (n_sampled_of_experiment, 3), rows of sample_cells()
    antibody_index : dict, idAntibody -> position in the file's list of antibodies

    Returns
    -------
    dict
        "cell_type"  : [position in "cell_types"], (n_cells,)
        "antibody"   : [position in "antibodies"], (n_antibodies_of_experiment,)
        "values"     : base64 of uint8, (n_antibodies_of_experiment, n_cells), normValue / VALUE_STEP, or MISSING
    """
    column_of_cell = {int(id_cell): i for i, id_cell in enumerate(sampled[:, 0])}
    rows = {}                                                    # idAntibody -> np.ndarray of uint8, (n_cells,)
    if column_of_cell:
        cursor.execute(VALUES_QUERY.format(id_experiment=int(id_experiment), ids=",".join(map(str, column_of_cell))))
        while True:
            values = cursor.fetchmany(ROWS_PER_FETCH)            # list of (idAntibody, idCell, normValue)
            if not values:
                break
            for id_antibody, id_cell, value in values:
                if id_antibody not in rows:
                    rows[id_antibody] = np.full(len(sampled), MISSING, dtype=np.uint8)
                # A small value above 0 must not become 0, which means "not detected"
                stored = max(1, round(float(value) / VALUE_STEP)) if value > 0 else 0
                rows[id_antibody][column_of_cell[id_cell]] = min(stored, MISSING - 1)

    antibodies = sorted(rows)
    packed = b"".join(rows[id_antibody].tobytes() for id_antibody in antibodies)
    return {"cell_type": sampled[:, 1].tolist(),
            "antibody": [antibody_index[id_antibody] for id_antibody in antibodies],
            "values": base64.b64encode(packed).decode("ascii")}


def _build() -> bytes:
    """Read the sample from the database.

    Returns
    -------
    bytes, json, gzip-compressed
        "value_step", "missing"  : VALUE_STEP, MISSING
        "experiments"            : [[idExperiment, idBTO]], (n_experiments, 2)
        "cell_types"             : [[idCL, label]], (n_cell_types, 2)
        "antibodies"             : [[idAntibody, abTarget, cloneID]], (n_antibodies, 3)
        "families"               : {CL id: [name, [positions in "cell_types"]]}, parent types included
        "group_sizes"            : [[cell type, experiment, cells]], (n_groups, 3): all cells, not the sample
        "blocks"                 : list, one per experiment, see experiment_block()
    """
    families, _cells_per_type = read_cell_types()                # as in the website's cell type search
    connection = mysql.connector.connect(**_config())
    try:
        cursor = connection.cursor()

        def read(query: str) -> list[tuple]:
            cursor.execute(query)
            return cursor.fetchall()

        experiments, cell_types, antibodies = read(EXPERIMENTS_QUERY), read(CELL_TYPES_QUERY), read(ANTIBODIES_QUERY)
        experiment_index = {row[0]: i for i, row in enumerate(experiments)}
        cell_type_index = {row[0]: i for i, row in enumerate(cell_types)}
        antibody_index = {row[0]: i for i, row in enumerate(antibodies)}

        cells = np.array([[id_cell, cell_type_index[cl_id], experiment_index[id_experiment]]
                          for id_cell, cl_id, id_experiment in read(CELLS_QUERY)])                   # (n_cells, 3)
        sampled = sample_cells(cells)                                                                # (n_sampled, 3)
        groups, group_sizes = np.unique(cells[:, 1:], axis=0, return_counts=True)
        blocks = [experiment_block(cursor, id_experiment, sampled[sampled[:, 2] == i], antibody_index)
                  for i, (id_experiment, _tissue) in enumerate(experiments)]
    finally:
        connection.close()

    content = {
        "value_step": VALUE_STEP,
        "missing": MISSING,
        "experiments": [[str(id_experiment), tissue] for id_experiment, tissue in experiments],
        "cell_types": cell_types,
        "antibodies": antibodies,
        "families": {cl_id: [family["label"], sorted(cell_type_index[m] for m in family["members"] if m in cell_type_index)]
                     for cl_id, family in families.items()},
        "group_sizes": [[*map(int, group), int(n)] for group, n in zip(groups, group_sizes)],
        "blocks": blocks,
    }
    return gzip.compress(json.dumps(content, separators=(",", ":")).encode("utf-8"), mtime=0)   # same data, same bytes


def panel_cells() -> bytes:
    """The sample of the database as it is now: the finished copy, or built anew after a change.

    Returns
    -------
    bytes, json, gzip-compressed (send it with "Content-Encoding: gzip"); see _build()
    """
    # The parent cell types come from the ontology assets, so these are part of the key
    assets_version = hashlib.sha256(ASSETS_FILE.read_bytes()).hexdigest()[:12]
    cache_key = f"{CACHE_PREFIX}{assets_version}:{database_fingerprint()}"
    return cached_build(cache_key, _build, KEEP_SECONDS, BUILD_LOCK_SECONDS)
