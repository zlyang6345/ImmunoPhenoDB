"""The "Cell Ontology" web page (GET /ontologypage), always built from the database as it is now.

The page shows every database cell on the Cell Ontology (CL) tree, and on a UMAP. What it needs, and where it is:

    changes with the database    cells, cell types, experiments, tissues    read here, by three small queries
    does not                     html template, CL terms, lineage colours,  ontology_assets.json.gz, written by
                                 UMAP position of each cell                 utils/27_web_server_update/cl_tree.py

The page is built once per state of the database (~2 s) and kept in Redis under the fingerprint of the small tables.
The first visitor after a change waits for the new page; everybody else gets the finished copy. No timer and no
command is needed. The tree and the UMAP are drawn by the visitor's browser.

A cell added after the assets were written is counted in the tree, but has no UMAP position. The page itself lists
the number of such cells per experiment.
"""

from __future__ import annotations   # list[dict] hints on Python 3.8 (the flask image)

import base64
import gzip
import hashlib
import json
from collections import Counter
from pathlib import Path

import mysql.connector  # mysql-connector-python
import numpy as np
import redis

from .database_overview import CACHE_SECONDS, FINGERPRINT_QUERY, redis_client
from .engine import _config

ASSETS_FILE = Path(__file__).resolve().parent / "ontology_assets.json.gz"
ASSETS_CHECKSUM_FILE = ASSETS_FILE.with_name(ASSETS_FILE.name + ".sha256")     # "<SHA-256>  <file name>"
DATA_PLACEHOLDER = "__TREE_DATA__"           # replaced by the tree's json in the template
UMAP_PLACEHOLDER = "__UMAP_DATA__"           # replaced by the UMAP's json in the template

PAGE_CACHE_PREFIX = "ontology_page:v1:"      # a new version = new key: raise it when this file changes the page
BUILD_LOCK_SECONDS = 60                      # one visitor builds; others wait at most this long for the result
EXPERIMENT_NAME_LENGTH = 60                  # experiment names longer than this are cut ("…")
DRAWING_ORDER_SEED = 0                       # random drawing order of the cells, the same in every build
UINT16_MAX = 65_535                          # largest label row that fits the packed UMAP data

EXPERIMENTS_QUERY = """
    SELECT experiments.idExperiment, experiments.nameExp, COALESCE(tissues.tissueName, 'no tissue')
    FROM experiments LEFT JOIN tissues ON tissues.idBTO = experiments.idBTO
"""
CELL_TYPES_QUERY = "SELECT idCL, label FROM cell_types"
# A cell without a label of its own is shown under the name of its CL id
CELLS_QUERY = """
    SELECT cells.idExperiment, cells.idCellOriginal, cells.idCL, COALESCE(cells.cellLabel, cell_types.label)
    FROM cells LEFT JOIN cell_types ON cell_types.idCL = cells.idCL
    ORDER BY cells.idCell
"""


def read_assets(packed_assets: bytes) -> dict:
    """Check the assets against their SHA-256 file and unpack them (~0.3 s).

    Parameters
    ----------
    packed_assets : bytes, the content of ASSETS_FILE

    Returns
    -------
    dict
        "template"         : str, html with DATA_PLACEHOLDER and UMAP_PLACEHOLDER
        "release"          : str, CL release
        "terms"            : {CL id: [name, obsolete, [parent ids]]}, every term of the release
        "lineages"         : [[name, colour]], the UMAP's colour groups
        "lineage_of_term"  : {CL id: index in "lineages"}
        "match_exact", "match_finer" : str, the template's words for a label that is / is not its CL id's name
        "umap_model"       : str
        "umap_positions"   : {idExperiment (str): {"cells": [idCellOriginal], (n,), "xy": base64 uint16, (n * 2,)}}
    """
    expected = ASSETS_CHECKSUM_FILE.read_text().split()[0]
    if hashlib.sha256(packed_assets).hexdigest() != expected:
        raise ValueError(f"{ASSETS_FILE.name} does not match its SHA-256 file: write both again (notebook 27, Step 2.1)")
    return json.loads(gzip.decompress(packed_assets))


def tree_data(assets: dict, experiments: list[tuple], database_name: dict, groups: list[tuple],
              cells_per_group: Counter) -> dict:
    """What the page's tree needs.

    Parameters
    ----------
    assets : dict, from read_assets()
    experiments : list, (n_experiments,) of (idExperiment, name, tissue)
    database_name : dict, CL id -> its name in the database
    groups : list, (n_groups,) of (CL id, cell label, idExperiment)
    cells_per_group : Counter, group -> number of cells

    Returns
    -------
    dict
        "release"        : str
        "datasets"       : [[experiment name, tissue, 0]], (n_experiments,), by tissue, then experiment id
        "groups"         : ["ImmunoPheno database"], one dataset group (the template needs it)
        "status_text"    : {tissue: tissue}, the filter groups
        "terms"          : assets["terms"]
        "lineages"       : assets["lineages"]
        "lineage_of_row" : [index in "lineages"], (n_groups,)
        "finer"          : {node: [cell label, CL id, ""]}, cell labels that are not the name of their CL id
        "labels"         : [[node, experiment index, "", cell label, "", cells, match, ""]], (n_groups,)
    """
    experiments = sorted(experiments, key=lambda experiment: (experiment[2], experiment[0]))
    experiment_index = {id_experiment: i for i, (id_experiment, _, _) in enumerate(experiments)}

    datasets = []
    for id_experiment, name, tissue in experiments:
        if len(name) > EXPERIMENT_NAME_LENGTH:
            name = name[:EXPERIMENT_NAME_LENGTH - 1] + "…"
        datasets.append([f"E{id_experiment} · {name}", tissue, 0])

    unknown = sorted({str(cl_id) for cl_id, _, _ in groups if cl_id not in assets["terms"]})
    if unknown:
        raise ValueError(f"cell types of the database not in CL release {assets['release']}: {unknown}")

    finer, labels = {}, []
    for group in groups:
        cl_id, label, id_experiment = group
        if label == database_name[cl_id]:
            node, match = cl_id, assets["match_exact"]
        else:
            node, match = f"label:{label}|{cl_id}", assets["match_finer"]
            finer[node] = [label, cl_id, ""]
        labels.append([node, experiment_index[id_experiment], "", label, "", cells_per_group[group], match, ""])

    return {
        "release": assets["release"],
        "datasets": datasets,
        "groups": ["ImmunoPheno database"],
        "status_text": {tissue: tissue for _, _, tissue in experiments},
        "terms": assets["terms"],
        "lineages": assets["lineages"],
        "lineage_of_row": [assets["lineage_of_term"][cl_id] for cl_id, _, _ in groups],
        "finer": finer,
        "labels": labels,
    }


def umap_data(assets: dict, cells: list[tuple], groups: list[tuple]) -> dict:
    """What the page's UMAP needs: position and label row of every cell that has a position.

    Parameters
    ----------
    assets : dict, from read_assets()
    cells : list, (n_cells,) of (idExperiment, idCellOriginal, CL id, cell label)
    groups : list, (n_groups,) of (CL id, cell label, idExperiment), the rows of tree_data()["labels"]

    Returns
    -------
    dict
        "model"           : str
        "cells"           : base64 little-endian uint16, (n_in_umap * 3,): x, y, label row; in a random order
        "reference"       : "", "reference_total" : 0 (cells that are not in the database: none)
        "n_cells", "n_in_umap" : int (for checks; not used by the page)
    """
    if len(groups) > UINT16_MAX:
        raise ValueError("too many label rows for 16-bit packing")
    row_of_group = {group: row for row, group in enumerate(groups)}

    position = {}                                                # (idExperiment, idCellOriginal) -> [x, y]
    for id_experiment, saved in assets["umap_positions"].items():
        xy = np.frombuffer(base64.b64decode(saved["xy"]), dtype="<u2").reshape(-1, 2)              # (n, 2)
        position.update(zip(((int(id_experiment), name) for name in saved["cells"]), xy.tolist()))

    points = []                                                  # (n_in_umap,) of [x, y, label row]
    for id_experiment, name, cl_id, label in cells:
        xy = position.get((id_experiment, name))
        if xy is not None:
            points.append([*xy, row_of_group[(cl_id, label, id_experiment)]])

    packed = np.array(points, dtype="<u2").reshape(-1, 3)        # (n_in_umap, 3)
    # random drawing order, so that no experiment is always drawn on top
    packed = packed[np.random.default_rng(DRAWING_ORDER_SEED).permutation(len(packed))]
    return {
        "model": assets["umap_model"],
        "cells": base64.b64encode(packed.tobytes()).decode("ascii"),
        "reference": "",
        "reference_total": 0,
        "n_cells": len(cells),
        "n_in_umap": len(points),
    }


def _embedded_json(value: dict) -> str:
    """`value` as json that is safe inside a <script> element (no "<", so no "</script>")."""
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")


def _build_page(cursor, assets: dict) -> bytes:
    """Read the database and fill the template (~2 s).

    Parameters
    ----------
    cursor : mysql.connector cursor; the queries see one state of the database (one transaction)
    assets : dict, from read_assets()

    Returns
    -------
    bytes, the html page, gzip-compressed
    """
    cursor.execute(EXPERIMENTS_QUERY)
    experiments = cursor.fetchall()                              # (n_experiments,) of (idExperiment, name, tissue)
    cursor.execute(CELL_TYPES_QUERY)
    database_name = dict(cursor.fetchall())                      # CL id -> name
    cursor.execute(CELLS_QUERY)
    cells = cursor.fetchall()                                    # (n_cells,) of (idExperiment, idCellOriginal, CL id, label)

    cells_per_group = Counter((cl_id, label, id_experiment) for id_experiment, _, cl_id, label in cells)
    groups = sorted(cells_per_group, key=str)                    # (n_groups,), a fixed order: same data, same page

    tree = tree_data(assets, experiments, database_name, groups, cells_per_group)
    umap = umap_data(assets, cells, groups)
    page = (assets["template"].replace(DATA_PLACEHOLDER, _embedded_json(tree))
            .replace(UMAP_PLACEHOLDER, _embedded_json(umap)))
    return gzip.compress(page.encode("utf-8"), mtime=0)          # mtime=0: same page, same bytes


def _saved_page(cache_key: str) -> bytes | None:
    """The finished page of this database state, or None (also when Redis does not answer)."""
    try:
        return redis_client.get(cache_key)
    except redis.RedisError:
        return None


def ontology_page() -> bytes:
    """The Cell Ontology page of the database as it is now: the finished copy, or built anew after a change.

    Returns
    -------
    bytes, html, gzip-compressed (send it with "Content-Encoding: gzip")
    """
    packed_assets = ASSETS_FILE.read_bytes()
    assets_version = hashlib.sha256(packed_assets).hexdigest()[:12]

    connection = mysql.connector.connect(**_config())
    try:
        cursor = connection.cursor()
        cursor.execute(FINGERPRINT_QUERY)                        # ~0.1 s
        cache_key = f"{PAGE_CACHE_PREFIX}{assets_version}:{cursor.fetchone()[0]}"
        page = _saved_page(cache_key)
        if page is not None:
            return page

        # Several visitors may arrive right after a change: one builds, the others wait and take its page
        lock = redis_client.lock(f"{cache_key}:lock", timeout=BUILD_LOCK_SECONDS, blocking_timeout=BUILD_LOCK_SECONDS)
        try:
            is_locked = lock.acquire()
        except redis.RedisError:
            is_locked = False                                    # no Redis: every visitor builds
        try:
            page = _saved_page(cache_key)
            if page is None:
                page = _build_page(cursor, read_assets(packed_assets))
                try:
                    redis_client.set(cache_key, page, ex=CACHE_SECONDS)
                except redis.RedisError:
                    pass                                         # the page is still correct without a cache
        finally:
            if is_locked:
                try:
                    lock.release()
                except redis.RedisError:
                    pass                                         # the lock ends by itself (BUILD_LOCK_SECONDS)
        return page
    finally:
        connection.close()
