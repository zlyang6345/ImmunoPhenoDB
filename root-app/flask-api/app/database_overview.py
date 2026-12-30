"""Summary of the whole database for the "Database contents" web page (GET /databaseoverview).

Everything the page draws comes from one JSON answer, built from a few aggregate queries:

    totals                 one number per tile (experiments, cells, antibodies, ...)
    tissues                (n_tissues,)            idBTO, name
    experiments            (n_experiments,)        id, name, type, tissue, PMID, DOI, counts
    cell_types             (n_cell_types,)         idCL, label, number of cells
    cell_type_experiment   (n_pairs,)              [idCL, idExperiment, number of cells]
    cell_label_experiment  (n_triples,)            [idCL, cellLabel, idExperiment, number of cells]: the granular
                                                   labels (cells.cellLabel); idCL = their closest Cell Ontology parent
    antibodies             (n_antibodies,)         idAntibody, name, target, clone, host, ...
    antibody_experiment    (n_pairs,)              [idAntibody, idExperiment, number of measured cells]

The expensive part is one scan of antigen_expression (~19 million rows, ~3 s). The answer is cached in Redis under a
key that contains a fingerprint of the small tables (cells, experiments, antibodies, cell types, tissues): a change of
those tables gives a new key, so the page never shows an old summary of them. A change of antigen_expression ONLY is
not seen by the fingerprint: ask with ?refresh=true, or wait for the cache to expire (CACHE_SECONDS).
"""

from __future__ import annotations   # list[dict] hints on Python 3.8 (the flask image)

import json
import time

import mysql.connector  # mysql-connector-python
import redis

from .engine import _config

CACHE_PREFIX = "database_overview:v2:"   # v2 = with the granular labels; a new version = new key (no old answer)
CACHE_SECONDS = 24 * 60 * 60     # 1 day
redis_client = redis.Redis(host="redis", port=6379, db=0, socket_connect_timeout=1, socket_timeout=1)

# One number that changes when any row of the small tables changes (~0.1 s). CRC32 of each row, summed.
FINGERPRINT_QUERY = """
    SELECT CONCAT_WS('-',
        (SELECT CONCAT(COUNT(*), '.', COALESCE(SUM(CRC32(CONCAT_WS('|', idCell, idExperiment, idCL, cellLabel))), 0))
           FROM cells),
        (SELECT CONCAT(COUNT(*), '.', COALESCE(SUM(CRC32(CONCAT_WS('|', idExperiment, nameExp, typeExp, pmid, doi,
                                                                    idBTO))), 0))
           FROM experiments),
        (SELECT CONCAT(COUNT(*), '.', COALESCE(SUM(CRC32(CONCAT_WS('|', idAntibody, abName, abTarget, cloneID))), 0))
           FROM antibodies),
        (SELECT CONCAT(COUNT(*), '.', COALESCE(SUM(CRC32(CONCAT_WS('|', idCL, label))), 0)) FROM cell_types),
        (SELECT CONCAT(COUNT(*), '.', COALESCE(SUM(CRC32(CONCAT_WS('|', idBTO, tissueName))), 0)) FROM tissues)
    )
"""

# The same for the expression values (18 million rows, ~6 s), so its answer is kept in Redis for a while
EXPRESSION_FINGERPRINT_QUERY = """
    SELECT CONCAT(COUNT(*), '.', COALESCE(SUM(CRC32(CONCAT_WS('|', idCell, idAntibody, normValue, background))), 0))
    FROM antigen_expression
"""
EXPRESSION_FINGERPRINT_PREFIX = "expression_fingerprint:v1:"
EXPRESSION_FINGERPRINT_SECONDS = 60 * 60     # 1 hour: a change of expression values only is noticed after this time


def database_fingerprint(refresh: bool = False) -> str:
    """Fingerprint of the live database: it changes when a cell, label, experiment, antibody or expression value does.

    The website's data files (vite-project/public/data/) store the fingerprint of the database they were built from.
    A page compares the two and does not use a file of another database state.

    Parameters
    ----------
    refresh : bool, True = read the expression values again instead of using the answer kept in Redis

    Returns
    -------
    str, "<fingerprint of the small tables>_<fingerprint of antigen_expression>"
    """
    connection = mysql.connector.connect(**_config())
    try:
        cursor = connection.cursor()
        cursor.execute(FINGERPRINT_QUERY)
        small_tables = cursor.fetchone()[0]
        cache_key = EXPRESSION_FINGERPRINT_PREFIX + small_tables

        expression = None
        if not refresh:
            try:
                cached = redis_client.get(cache_key)
                expression = cached.decode() if cached is not None else None
            except redis.RedisError:
                pass                      # no cache: read the values below
        if expression is None:
            cursor.execute(EXPRESSION_FINGERPRINT_QUERY)
            expression = str(cursor.fetchone()[0])
            try:
                redis_client.set(cache_key, expression, ex=EXPRESSION_FINGERPRINT_SECONDS)
            except redis.RedisError:
                pass
    finally:
        connection.close()
    return f"{small_tables}_{expression}"


def _fetch_dicts(cursor, query: str) -> list[dict]:
    """Run `query` and return its rows as a list of {column: value}."""
    cursor.execute(query)
    columns = [description[0] for description in cursor.description]
    return [dict(zip(columns, row)) for row in cursor.fetchall()]


def _build_overview(cursor) -> dict:
    """Run the aggregate queries and assemble the page's JSON (~3 s, mostly the antigen_expression scan).

    Parameters
    ----------
    cursor : mysql.connector cursor on the ImmunoPheno database

    Returns
    -------
    dict, the JSON answer described in the module docstring
    """
    tissues = _fetch_dicts(cursor, "SELECT idBTO, tissueName AS name FROM tissues ORDER BY tissueName")

    # Cells per (cell type, experiment): (n_pairs, 3), ~1,000 rows
    cursor.execute("SELECT idCL, idExperiment, COUNT(*) FROM cells GROUP BY idCL, idExperiment")
    cell_type_experiment = [[id_cl, int(id_experiment), int(n_cells)]
                            for id_cl, id_experiment, n_cells in cursor.fetchall()]

    # Cells per (CL parent, granular label, experiment): (n_triples, 4), ~1,800 rows
    cursor.execute("SELECT idCL, cellLabel, idExperiment, COUNT(*) FROM cells GROUP BY idCL, cellLabel, idExperiment")
    cell_label_experiment = [[id_cl, cell_label, int(id_experiment), int(n_cells)]
                             for id_cl, cell_label, id_experiment, n_cells in cursor.fetchall()]

    # Measured cells per (antibody, experiment): (n_pairs, 3), ~2,300 rows. One full scan of antigen_expression.
    cursor.execute("SELECT idAntibody, idExperiment, COUNT(*) FROM antigen_expression "
                   "GROUP BY idAntibody, idExperiment")
    antibody_experiment = [[id_antibody, int(id_experiment), int(n_values)]
                           for id_antibody, id_experiment, n_values in cursor.fetchall()]

    # Cell types with their number of cells; idCL NULL (no label) is counted as its own row
    cell_types = _fetch_dicts(cursor, """
        SELECT counts.idCL, COALESCE(cell_types.label, 'no cell type') AS label, counts.n_cells
        FROM (SELECT idCL, COUNT(*) AS n_cells FROM cells GROUP BY idCL) AS counts
        LEFT JOIN cell_types ON cell_types.idCL = counts.idCL
        ORDER BY counts.n_cells DESC""")
    for row in cell_types:
        row["n_cells"] = int(row["n_cells"])

    antibodies = _fetch_dicts(cursor, """
        SELECT idAntibody, abName, abTarget, cloneID, host, polyclonal, vendor, catalogNum
        FROM antibodies ORDER BY abTarget, idAntibody""")
    for row in antibodies:
        row["polyclonal"] = bool(row["polyclonal"])

    # Per experiment: cells, distinct cell types, distinct antibodies (from the pairs above)
    experiments = _fetch_dicts(cursor, """
        SELECT experiments.idExperiment, experiments.nameExp AS name, experiments.typeExp AS type,
               experiments.pmid, experiments.doi, experiments.idBTO, tissues.tissueName AS tissue
        FROM experiments LEFT JOIN tissues ON tissues.idBTO = experiments.idBTO
        ORDER BY experiments.idExperiment""")
    for experiment in experiments:
        experiment_id = experiment["idExperiment"]
        experiment["n_cells"] = sum(n for _, exp, n in cell_type_experiment if exp == experiment_id)
        experiment["n_cell_types"] = sum(1 for id_cl, exp, _ in cell_type_experiment
                                         if exp == experiment_id and id_cl is not None)
        experiment["n_cell_labels"] = len({label for _, label, exp, _ in cell_label_experiment
                                           if exp == experiment_id and label is not None})
        experiment["n_antibodies"] = sum(1 for _, exp, _ in antibody_experiment if exp == experiment_id)
        experiment["n_values"] = sum(n for _, exp, n in antibody_experiment if exp == experiment_id)

    cl_names = {row["idCL"]: row["label"] for row in cell_types}
    totals = {
        "experiments": len(experiments),
        "cells": sum(experiment["n_cells"] for experiment in experiments),
        "antibodies": len(antibodies),
        "antibodies_measured": len({id_antibody for id_antibody, _, _ in antibody_experiment}),
        "clones": len({antibody["cloneID"] for antibody in antibodies}),
        "targets": len({antibody["abTarget"] for antibody in antibodies}),
        "cell_types": sum(1 for row in cell_types if row["idCL"] is not None),
        # Granular labels; "finer" = the label is not the name of its CL parent (e.g. "FCRL5-positive memory B cell"
        # under CL:0000787 "memory B cell")
        "cell_labels": len({label for _, label, _, _ in cell_label_experiment if label is not None}),
        "finer_labels": len({label for id_cl, label, _, _ in cell_label_experiment
                             if label is not None and label != cl_names.get(id_cl)}),
        "cells_with_finer_label": sum(n for id_cl, label, _, n in cell_label_experiment
                                      if label is not None and label != cl_names.get(id_cl)),
        "tissues": len(tissues),
        "expression_values": sum(n for _, _, n in antibody_experiment),
    }

    return {
        "generated": time.strftime("%Y-%m-%d %H:%M:%S %Z"),
        "totals": totals,
        "tissues": tissues,
        "experiments": experiments,
        "cell_types": cell_types,
        "cell_type_experiment": cell_type_experiment,
        "cell_label_experiment": cell_label_experiment,
        "antibodies": antibodies,
        "antibody_experiment": antibody_experiment,
    }


def database_overview(refresh: bool = False) -> str:
    """The page's JSON as a string: from the Redis cache when the small tables did not change, else built anew.

    Parameters
    ----------
    refresh : bool, True = build anew even when a cached answer exists (after a change of antigen_expression)

    Returns
    -------
    str, JSON (see the module docstring)
    """
    connection = mysql.connector.connect(**_config())
    try:
        cursor = connection.cursor()
        cursor.execute(FINGERPRINT_QUERY)
        cache_key = CACHE_PREFIX + cursor.fetchone()[0]

        if not refresh:
            try:
                cached = redis_client.get(cache_key)
                if cached is not None:
                    return cached.decode()
            except redis.RedisError:
                pass                      # no cache: build it below

        overview_json = json.dumps(_build_overview(cursor), default=str)   # default=str: dates, decimals
    finally:
        connection.close()

    try:
        redis_client.set(cache_key, overview_json, ex=CACHE_SECONDS)
    except redis.RedisError:
        pass                              # the answer is still correct without a cache
    return overview_json
