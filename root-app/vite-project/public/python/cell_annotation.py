"""Cell types for a table of raw antibody counts, transferred from the cells of the ImmunoPheno database.

One model, used in two places (like panel_model.py): in Python, and on the website's page "Annotate cells", which runs
this file in the visitor's browser (Pyodide). The visitor's counts never leave their computer.

The steps, all with the package's own code:

    1. read       a table of cells x antibodies (or antibodies x cells), and a list with the RRID of each antibody, the
                  same "Antibody table" as ImmunoPhenoData(spreadsheet=...). As in run_stvea(), an antibody is matched to
                  all database antibodies of the same clone. Without an RRID that the database knows, the name of the
                  column is matched to a target, and any clone against it is used
    2. normalize  a mixture of 1 to 3 negative binomials per antibody separates background from signal (models.py),
                  then the signal is scaled (data_processing.py); the settings are those of the tutorial
    3. reference  a sample of the database's cells with the same antibodies; missing values are estimated (panel_model.py)
    4. transfer   every cell gets the cell type of its most similar reference cells (STvEA, settings of run_stvea()).
                  With few antibodies (about 10 to 15), STvEA often finds too few "anchors" to correct the differences
                  between the experiments, and run_stvea() stops with an error. Then the cells are compared without
                  this correction

Known limit: a cell whose type is not in the reference still gets the label of another type.
"""
import contextlib
import gzip
import io
import logging
import math
import re
import sys
import types
import warnings
from importlib.machinery import ModuleSpec

import numpy as np
import pandas as pd
import scipy.optimize as so
import scipy.special as sp
import scipy.stats as ss

# Modules that browsers do not have. The package imports them for plots, UMAPs and uploads, none of which are used here
MISSING_IN_BROWSER = ["anndata", "hdbscan", "matplotlib", "matplotlib.pyplot", "multiprocess", "numba", "plotly",
                      "plotly.express", "plotly.graph_objects", "plotly.subplots", "requests", "seaborn", "tqdm",
                      "tqdm.autonotebook", "umap"]


class _StandIn(types.ModuleType):
    """An empty module: every name that is imported from it exists, but does nothing."""
    __path__ = []

    def __getattr__(self, name: str):
        if name.startswith("__"):
            raise AttributeError(name)
        return type(name, (), {})


def _install_stand_ins() -> None:
    """Put a stand-in in the place of each of MISSING_IN_BROWSER."""
    for name in MISSING_IN_BROWSER:
        module = _StandIn(name)
        module.__spec__ = ModuleSpec(name, None)
        sys.modules[name] = module
    sys.modules["tqdm.autonotebook"].tqdm = lambda items, **_options: items


if sys.platform == "emscripten":                  # Python in a browser
    _install_stand_ins()

from . import data_processing, models, panel_model  # noqa: E402  (after the stand-ins)
from .stvea_controller import Controller  # noqa: E402

NOT_ASSIGNED = "Not Assigned"                     # as in run_stvea()
MAX_CELLS = 20_000                                # a larger table: this many cells are drawn from it
MIN_CELLS = 200
MIN_ANTIBODIES = 5
MIN_SIGNAL_CELLS = 10                             # an antibody with fewer positive cells is not used
CELLS_PER_RUN = 5_000                             # cells transferred at once: more need too much memory for a browser
REFERENCE_CELLS = 10_000
SEED = 42

NORMALIZATION = {"sig_threshold": 0.95, "bg_threshold": 0.05}      # tutorial: cells outside these shares are left out
BACKGROUND_Z_SCORE = -10                                           # as in normalize_all_antibodies()
RHO = 0.5                                                          # this and the next: defaults of run_stvea()
CORRECTION = {"k_find_nn": 40, "k_find_anchor": 20, "k_filter_anchor": 40, "k_score_anchor": 30, "k_find_weights": 40,
              "seed": SEED}
TRANSFER = {"k": 40, "c": 0.5, "mask_threshold": 0.75, "seed": SEED}

# Other names of targets, as _simple() writes them -> the database's name, also as _simple() writes it
ALIASES = {
    "cd3e": "cd3", "cd3d": "cd3", "cd3epsilon": "cd3", "cd8a": "cd8", "cd8alpha": "cd8", "cd4t": "cd4",
    "b220": "cd45r", "ptprc": "cd45", "ncam1": "cd56", "ncam": "cd56", "fcgr3a": "cd16", "ms4a1": "cd20",
    "il2ra": "cd25", "il7ra": "cd127", "il7r": "cd127", "il3ra": "cd123", "itgam": "cd11b", "itgax": "cd11c",
    "ccr1": "cd191", "ccr2": "cd192", "ccr3": "cd193", "ccr4": "cd194", "ccr5": "cd195", "ccr6": "cd196",
    "ccr7": "cd197", "ccr8": "cd198", "ccr9": "cd199", "cxcr1": "cd181", "cxcr2": "cd182", "cxcr3": "cd183",
    "cxcr4": "cd184", "cxcr5": "cd185", "cd186": "cxcr6", "pd1": "cd279", "pdcd1": "cd279", "pdl1": "cd274",
    "pdl2": "cd273", "ctla4": "cd152", "icos": "cd278", "icosl": "cd275", "lag3": "cd223", "tim3": "cd366",
    "btla": "cd272", "ox40": "cd134", "ox40l": "cd252", "41bb": "cd137", "cd40l": "cd154", "nkg2d": "cd314",
    "nkp46": "cd335", "nkp44": "cd336", "nkp30": "cd337", "cla": "cd162", "psgl1": "cd162", "bdca1": "cd1c",
    "bdca2": "cd303", "bdca3": "cd141", "bdca4": "cd304", "clec4c": "cd303", "clec9a": "cd370", "clec12a": "cd371",
    "siglec1": "cd169", "ckit": "cd117", "flt3": "cd135", "epcam": "cd326", "ecadherin": "cd324", "pecam1": "cd31",
    "fcer1a": "fcepsilonrialpha", "fceria": "fcepsilonrialpha", "fceri": "fcepsilonrialpha", "egfr": "egfreceptor",
    "tcrab": "tcralphabeta", "abtcr": "tcralphabeta", "tcrgd": "tcrgammadelta", "gdtcr": "tcrgammadelta",
    "gammadeltatcr": "tcrgammadelta", "tcrv72": "tcrvalpha72", "tcrva72": "tcrvalpha72", "tcrvd2": "tcrvdelta2",
    "tcrvg9": "tcrvgamma9", "tcrva24ja18": "tcrvalpha24jalpha18", "igkappa": "iglightchainkappa",
    "kappa": "iglightchainkappa", "iglambda": "iglightchainlambda", "lambda": "iglightchainlambda",
    "igkappalight": "iglightchainkappa", "iglambdalight": "iglightchainlambda", "hlaa": "hlaabc", "b2m": "beta2microglobulin", "integrinb7": "integrinbeta7", "itgb7": "integrinbeta7",
    "cd41a": "cd41", "cd158b": "cd158bj", "cd158e": "cd158e1", "cd66ace": "cd66acd66ccd66e", "cd85": "cd85j",
    "il21r": "cd360", "gp130": "cd130", "muc1": "cd227", "pdpn": "podoplanin", "cd357": "gitr", "cd172a": "cd172alpha", "sirpa": "cd172alpha",
    "cd235": "cd235ab", "cd307c": "cd307cfcrl3", "galectin3": "mac2",
    "lymphotoxinbetareceptor": "ltbetar", "tcrgammadelta11f2": "tcrgammadelta",
}
SPECIES = r"(?:human|hu|hs|mouse|ms|rat)"
PREFIX = re.compile(rf"^(?:(?:adt|ab|prot|protein|totalseq[abc]?)[\s_.:-]+|anti[\s_.-]+)*(?:{SPECIES}(?:/{SPECIES})*[\s_.-]+)?", re.I)
SUFFIX = re.compile(r"[\s_.-]+(?:adt|ab|prot|protein|totalseq[abc]?|totala|totalb|totalc|tsa|tsb|tsc)$", re.I)
REPEATED_CD = re.compile(r"^(cd\d+[a-z]*)[-_.]\d$", re.I)              # "CD19-1", "CD4.1": the same target again
CONTROL = re.compile(r"isotype|hashtag|(?:^|[\s_.-])hto|ctrl|control", re.I)
RRID = re.compile(r"AB_\d{5,}")
GREEK = {"α": "alpha", "β": "beta", "γ": "gamma", "δ": "delta", "ε": "epsilon", "κ": "kappa", "λ": "lambda"}


# ================================================================ 1. read the table, match the names
def _simple(name: str) -> str:
    """A name without capitals and separators, Greek letters written out: "TCR γ/δ" -> "tcrgammadelta"."""
    for letter, word in GREEK.items():
        name = name.replace(letter, word)
    return re.sub(r"[^a-z0-9]", "", name.lower())


def _target_key(name: str) -> str:
    """The key of a target: different names of one target have the same key, e.g. "CD8a", "CD8alpha" and "CD8"."""
    simple = _simple(name)
    return ALIASES.get(simple, simple)


def _choices(cells: dict) -> dict:
    """What a column can be matched to: every target ("any clone"), and every clone against a target.

    Parameters
    ----------
    cells : dict, from panel_model.load_panel_cells()

    Returns
    -------
    dict, key -> {"name": the target, its shortest name in the database, "clone": str or None = any clone,
                  "antibodies": [positions in cells["antibodies"]]}. Keys: "cd3" (any clone), "cd3|UCHT1" (one clone)
    """
    choices = {}
    for position, (_id, target, clone) in enumerate(cells["antibodies"]):
        target_key = _target_key(re.sub(r"\s*\(.*\)$", "", target))
        for key, clone_of_key in ((target_key, None), (f"{target_key}|{clone}", clone)):
            if key == target_key or clone:
                choice = choices.setdefault(key, {"name": target, "clone": clone_of_key, "antibodies": []})
                choice["antibodies"].append(position)
        # All clones of a target have the target's name
        choices[target_key]["name"] = min(choices[target_key]["name"], target, key=len)
    for key, choice in choices.items():
        choice["name"] = choices[key.split("|")[0]]["name"]
    return choices


def _choice_of_id(cells: dict, choices: dict) -> dict:
    """Antibody id (RRID) -> key of its clone in `choices` (of its target, if the clone is not known)."""
    keys = {}
    for key, choice in sorted(choices.items(), key=lambda item: item[1]["clone"] is not None):         # clones last: they win
        keys.update({cells["antibodies"][position][0]: key for position in choice["antibodies"]})
    return keys


def match_name(name: str, choices: dict, choice_of_id: dict):
    """What a column name stands for.

    Parameters
    ----------
    name : str, e.g. "CD3", "Hu.CD105_43A3", "anti-human/mouse_CD49f", "CD197-CCR7", "AB_2800722"
    choices : dict, from _choices()
    choice_of_id : dict, from _choice_of_id()

    Returns
    -------
    str, key in `choices`: a clone if the name has a known RRID, otherwise a target (any clone); None if the name is not
    known, or belongs to a control or hashtag antibody
    """
    name = str(name).strip()
    for rrid in RRID.findall(name):
        if rrid in choice_of_id:
            return choice_of_id[rrid]
    if CONTROL.search(name):
        return None

    core = REPEATED_CD.sub(r"\1", SUFFIX.sub("", PREFIX.sub("", name)))
    # First the whole name, then its parts from the left: at spaces, "_" and brackets, last also at "-", "." and "/"
    parts = [core, *re.split(r"[\s_()|:,]+", core), *re.split(r"[\s_()|:,./-]+", core)]
    for part in parts:
        key = _target_key(part)
        if key in choices:
            return key
    return None


def read_antibody_list(text: str) -> dict:
    """Read the list of antibodies, the spreadsheet of ImmunoPhenoData: below a line "Antibody table", one line per
    antibody with its name and RRID. The line "Antibody table" can be missing.

    Parameters
    ----------
    text : str, separated by comma, tab or semicolon

    Returns
    -------
    dict, name of the antibody -> RRID, e.g. {"CD3": "AB_2800722"}
    """
    lines = text.lstrip("\ufeff").splitlines()
    first = next((i + 1 for i, line in enumerate(lines) if "antibody table" in line.lower()), 0)
    rrid_of_name = {}
    for line in lines[first:]:
        fields = [field.strip().strip('"').strip() for field in re.split(r"[,\t;]", line)]
        rrids = RRID.findall(" ".join(fields[1:]))
        if fields[0] and rrids:
            rrid_of_name[fields[0]] = rrids[0]
    if not rrid_of_name:
        raise ValueError("No antibodies were found in the antibody list. Each line needs the name of an antibody and its "
                         "RRID, for example: CD3,AB_2800722")
    return rrid_of_name


def _table(content: bytes) -> pd.DataFrame:
    """The file as text: (n_rows, n_columns); separated by comma, tab or semicolon, also compressed (.gz)."""
    if content[:2] == b"\x1f\x8b":
        content = gzip.decompress(content)
    if content[:4] in (b"PK\x03\x04", b"\x89HDF", b"\xd0\xcf\x11\xe0"):
        raise ValueError("This is not a text table. Please save your counts as a .csv or .tsv file.")
    first_line = content[:content.find(b"\n")].decode("utf-8", errors="replace")
    separator = max(",\t;", key=first_line.count)
    if separator not in first_line:
        raise ValueError("No columns were found. Please use a .csv or .tsv file with one column per antibody.")
    try:
        return pd.read_csv(io.BytesIO(content), sep=separator, low_memory=False, encoding_errors="replace")
    except (pd.errors.ParserError, pd.errors.EmptyDataError) as error:
        raise ValueError(f"The table could not be read: {error}") from error


def read_counts(content: bytes, cells: dict, antibody_list: str = None) -> tuple:
    """Read a count table, and match its antibodies to the database.

    Parameters
    ----------
    content : bytes, .csv or .tsv (also .gz); cells x antibodies or antibodies x cells, with names on both sides.
        The names of the cells can be missing if the cells are the rows
    cells : dict, from panel_model.load_panel_cells()
    antibody_list : str, see read_antibody_list(); its names are those of the count table. Other columns are not matched,
        as in ImmunoPhenoData. None = no list

    Returns
    -------
    counts : pd.DataFrame, (n_cells, n_columns), as in the file; index = names of the cells
    matches : list of dict, (n_columns,): "key" (in _choices(), or None) and "rrid" (from the list, or None). A key is
        given to its first column only

    Raises
    ------
    ValueError (the text is shown to the website's visitor)
    """
    choices = _choices(cells)
    choice_of_id = _choice_of_id(cells, choices)
    rrid_of_name = {} if antibody_list is None else read_antibody_list(antibody_list)
    # The spelling can differ a little, e.g. R writes "HLA.DR" for "HLA-DR"
    rrid_of_simple_name = {_simple(name): rrid for name, rrid in rrid_of_name.items()}

    def match(names) -> list:
        matches = []
        for name in map(str, names):
            rrid = rrid_of_name.get(name.strip()) or rrid_of_simple_name.get(_simple(name))
            is_listed = antibody_list is None or rrid is not None
            key = choice_of_id.get(rrid) or (match_name(name, choices, choice_of_id) if is_listed else None)
            matches.append({"key": key, "rrid": rrid})
        return matches

    def count(names) -> int:
        return sum(found["key"] is not None or found["rrid"] is not None for found in match(names))

    table = _table(content)
    if count([table.columns[0]]) == 0:                            # the usual table: names in the first column
        table = table.set_index(table.columns[0])
        if count(table.index[:2000]) > count(table.columns):
            table = table.T
    else:                                                         # every column is an antibody
        table.index = [f"cell {row + 1}" for row in range(len(table))]
    table.index, table.columns = table.index.astype(str), table.columns.astype(str)

    matches = match(table.columns)
    if antibody_list is not None and not any(found["rrid"] for found in matches):
        raise ValueError("The names in the antibody list do not fit the count table. Both files must use the same names.")
    if not any(found["key"] for found in matches):
        raise ValueError("No antibody of the database was found in this file. The columns (or the rows) must have "
                         "antibody names such as CD3 or CD19.")
    used = set()
    for found in matches:
        if found["key"] in used:
            found["key"] = None
        used.add(found["key"])
    return table, matches


def describe_counts(cells: dict, content: bytes, antibody_list: str = None) -> dict:
    """What is in the files, for the website's table of antibodies. Parameters: see read_counts()

    Returns
    -------
    dict: "cells" (int), "columns" : list of {"name", "rrid" (or None), "key" (or None)}, in the order of the file,
          "choices" : list of {"key", "name", "clone" (None = any clone)}, by name, "any clone" first
    """
    counts, matches = read_counts(content, cells, antibody_list)
    choices = [{"key": key, "name": choice["name"], "clone": choice["clone"]} for key, choice in _choices(cells).items()]
    return {"cells": len(counts),
            "columns": [{"name": name, **match} for name, match in zip(counts.columns, matches)],
            "choices": sorted(choices, key=lambda choice: (_natural(choice["name"]), choice["clone"] or ""))}


def _natural(name: str) -> list:
    """Sort key: "CD3" before "CD19"."""
    return [(0, int(part), "") if part.isdigit() else (1, 0, part.lower()) for part in re.split(r"(\d+)", name) if part]


def _raw_counts(counts: pd.DataFrame, key_of_column: dict) -> pd.DataFrame:
    """The chosen columns as whole numbers, named by their key in _choices().

    Parameters
    ----------
    counts : pd.DataFrame, (n_cells, n_columns), from read_counts()
    key_of_column : dict, position of the column in the file -> key in _choices()

    Returns
    -------
    pd.DataFrame of int, (n_cells, n_chosen)
    """
    if len(set(key_of_column.values())) < len(key_of_column):
        raise ValueError("Two columns have the same antibody. Please keep one of them.")
    if len(key_of_column) < MIN_ANTIBODIES:
        raise ValueError(f"At least {MIN_ANTIBODIES} antibodies are needed; only {len(key_of_column)} are chosen.")
    if len(counts) < MIN_CELLS:
        raise ValueError(f"At least {MIN_CELLS} cells are needed; the file has {len(counts)}.")

    chosen = counts.iloc[:, list(key_of_column)].apply(pd.to_numeric, errors="coerce")
    values = chosen.to_numpy(dtype=float)
    for is_wrong, reason in ((~np.isfinite(values), "missing values or text"), (values < 0, "negative values"),
                             (values % 1 != 0, "decimal numbers")):
        if is_wrong.any():
            column = chosen.columns[is_wrong.any(axis=0).argmax()]
            raise ValueError(f'Raw counts are needed (whole numbers, 0 or more), but "{column}" has {reason}. Values that '
                             "are already normalized, and flow or mass cytometry data, do not work here.")
    return pd.DataFrame(values.astype(int), index=counts.index, columns=list(key_of_column.values()))


# ================================================================ 2. normalize
def _fit_negative_binomials(counts: np.ndarray) -> dict:
    """Same model and same result format as models._nb_mle_results(), but many times faster: cells with the same count
    have the same likelihood, so each different count is computed once and weighted by its number of cells.

    Parameters
    ----------
    counts : np.ndarray of int, (n_cells,), one antibody

    Returns
    -------
    dict, number of components (1 to 3) -> fit; the best one (lowest AIC) first
    """
    different, n_cells = np.unique(counts, return_counts=True)                    # both (n_different,)

    def minus_log_likelihood(parameters, n_components: int) -> float:
        shares = [*parameters[2 * n_components:]]
        shares.append(1 - sum(shares))
        log_density = np.array([ss.nbinom.logpmf(different, parameters[2 * i], 1 / (1 + parameters[2 * i + 1]))
                                for i in range(n_components)])                    # (n_components, n_different)
        return -np.sum(n_cells * sp.logsumexp(log_density, axis=0, b=np.array(shares)[:, None]))

    constraints = {1: (), 2: {"type": "ineq", "fun": models._theta_constr_mle_2},
                   3: {"type": "ineq", "fun": models._theta_constr_mle_3}}
    fits = {}
    for n_components in range(1, min(3, len(different)) + 1):
        means, deviations, shares, *_ = models._gmm_init_params(counts, n_components)
        start, _ = models._init_params_np(means, deviations, shares)
        result = so.minimize(minus_log_likelihood, x0=models._convert_np_ab(start, n_components), args=(n_components,),
                             bounds=models._param_bounds(n_components), constraints=constraints[n_components],
                             method="SLSQP", options={"maxiter": 500, "ftol": 1e-2}, tol=1e-9)
        parameters = models._convert_ab_np(result.x, n_components)
        fits[n_components] = {
            "num_comp": n_components, "model": "negative binomial (MLE)",
            "aic": models._aic_nb(-result.fun, 3 * n_components - 1),
            "nb_n_params": list(parameters[0:2 * n_components:2]), "nb_p_params": list(parameters[1:2 * n_components:2]),
            "nb_thetas": list(parameters[2 * n_components:]) or [1]}
    return dict(sorted(fits.items(), key=lambda item: np.nan_to_num(item[1]["aic"], nan=np.inf)))


def normalize_counts(counts: pd.DataFrame, report=lambda step, done, total: None) -> pd.DataFrame:
    """Normalize with the settings of the package's tutorial.

    Parameters
    ----------
    counts : pd.DataFrame of int, (n_cells, n_antibodies)
    report : function (step, done, total), called after every antibody

    Returns
    -------
    pd.DataFrame, (n_cells_kept, n_antibodies_kept): 0 = background, otherwise about 6 to 14. Left out: antibodies
    without a separate signal, and cells that are positive for (nearly) all or none of the antibodies
    """
    fits = {}
    for done, antibody in enumerate(counts.columns, start=1):
        fit = _fit_negative_binomials(counts[antibody].to_numpy())
        if next(iter(fit)) > 1:
            fits[antibody] = fit
        report("normalize", done, len(counts.columns))
    if len(fits) < MIN_ANTIBODIES:
        raise ValueError(f"Only {len(fits)} of your antibodies separate positive from negative cells; at least "
                         f"{MIN_ANTIBODIES} are needed.")

    counts = counts[list(fits)]
    is_signal = data_processing._classify_cells_df(fits, counts)                  # (n_cells, n_antibodies), 0 or 1
    is_signal = data_processing._filter_classified_df(is_signal, **NORMALIZATION)
    is_signal = is_signal.loc[:, is_signal.sum() >= MIN_SIGNAL_CELLS]
    if len(is_signal) < MIN_CELLS or is_signal.shape[1] < MIN_ANTIBODIES:
        raise ValueError(f"Too little signal: {len(is_signal)} cells and {is_signal.shape[1]} antibodies are left after "
                         "normalization.")
    normalized = data_processing._normalize_antibodies_df(
        counts.loc[is_signal.index, is_signal.columns], fits, background_cell_z_score=BACKGROUND_Z_SCORE,
        classified_filt_df=is_signal)
    return normalized.dropna(axis="columns")


# ================================================================ 3. reference cells
def reference_cells(cells: dict, keys: list, tissue_ids: list = None, excluded_experiments: list = (),
                    n_cells: int = REFERENCE_CELLS) -> pd.DataFrame:
    """Database cells with values for the given antibodies.

    Parameters
    ----------
    cells : dict, from panel_model.load_panel_cells()
    keys : list of str, from _choices()
    tissue_ids : BTO ids; None or empty = all tissues
    excluded_experiments : experiment ids that are left out, to test the method on one of them
    n_cells : int, about this many; the cell types in their proportions, at least 50 cells of each if there are any

    Returns
    -------
    pd.DataFrame, (n_reference, n_keys + 1), without missing values, plus "idCL"
    """
    allowed_experiment = np.array([(not tissue_ids or tissue in tissue_ids) and experiment not in excluded_experiments
                                   for experiment, tissue in cells["experiments"]])
    allowed = allowed_experiment[cells["experiment"]]

    # Several antibodies for one key: the first value that was measured on the cell
    choices, columns = _choices(cells), cells["values"].columns
    values = pd.DataFrame({
        key: cells["values"][[columns[position] for position in choices[key]["antibodies"]]].bfill(axis=1).iloc[:, 0]
        for key in keys})                                                         # (n_database_sample, n_keys)
    allowed &= values.notna().any(axis=1).to_numpy()
    if allowed.sum() < MIN_CELLS:
        raise ValueError("The database has too few cells with your antibodies in these tissues. Please choose more tissues.")

    rows = panel_model._draw_cells(cells, allowed, n_cells, np.random.default_rng(SEED))
    reference = values.iloc[rows].dropna(axis="columns", how="all").astype(float)
    ids = np.array([cl_id for cl_id, _label in cells["cell_types"]])
    reference["idCL"] = ids[cells["cell_type"][rows]]
    complete = panel_model._impute_dataset_by_type(reference.reset_index(drop=True), rho=RHO)
    return complete.reset_index(drop=True)


# ================================================================ 4. transfer
class TooFewAnchors(Exception):
    """STvEA cannot correct the differences between these cells and the reference."""


def _transfer_group(query: pd.DataFrame, reference: pd.DataFrame, is_corrected: bool) -> pd.DataFrame:
    """The steps of Controller.interface(), for one group of cells. is_corrected = False leaves out the first one.

    Parameters
    ----------
    query : pd.DataFrame, (n_query, n_targets), without rows or columns of zeros only
    reference : pd.DataFrame, (n_reference, n_reference_targets + 1), from reference_cells()

    Returns
    -------
    pd.DataFrame, (n_labelled, 2), see transfer_labels()
    """
    controller = Controller()
    stvea = controller.stvea
    stvea.codex_protein, stvea.cite_protein, stvea.cite_cluster = query, reference[list(query.columns)], reference[["idCL"]]
    if is_corrected:
        try:
            controller.mapping.map_codex_to_cite(**CORRECTION)
        except ValueError as error:                               # e.g. 40 anchors are needed, but only 20 were found
            raise TooFewAnchors(str(error)) from error
    else:
        stvea.codex_protein_corrected = query
    controller.mapping.transfer_matrix(**TRANSFER)
    controller.annotation.transfer_labels(user_input=False)
    controller.data_processor.mask_codex(stvea=stvea)             # no similar reference cells: NOT_ASSIGNED

    label = stvea.codex_cluster_names_transferred                 # (n_query,)
    weight = stvea.transfer_matrix.to_numpy()                     # (n_query, n_reference), every row adds up to 1
    is_same_type = label.to_numpy()[:, None] == reference["idCL"].to_numpy()[None, :]
    result = pd.DataFrame({"idCL": label, "agreement": np.where(is_same_type, weight, 0).sum(axis=1)}, index=label.index)
    return result[result["idCL"] != NOT_ASSIGNED]


def transfer_labels(normalized: pd.DataFrame, reference: pd.DataFrame, report=lambda step, done, total: None,
                    is_corrected: bool = True) -> tuple:
    """Give every cell the cell type of its most similar reference cells (STvEA), CELLS_PER_RUN cells at a time.

    Parameters
    ----------
    normalized : pd.DataFrame, (n_cells, n_targets), from normalize_counts(); every name of a row is used once
    reference : pd.DataFrame, (n_reference, n_reference_targets + 1), from reference_cells()
    report : function (step, done, total), called after every group of cells
    is_corrected : bool, True = correct the differences between the experiments first, if that is possible

    Returns
    -------
    labels : pd.DataFrame, (n_labelled, 2): "idCL", and "agreement" = share of the similar reference cells (weighted by
        similarity) that have this cell type. Cells without similar reference cells are left out
    is_corrected : bool, whether the differences were corrected
    """
    shared = [key for key in normalized.columns if key in reference.columns]
    if len(shared) < MIN_ANTIBODIES:
        raise ValueError(f"Only {len(shared)} of your antibodies were measured on enough database cells; at least "
                         f"{MIN_ANTIBODIES} are needed. Please choose more tissues.")

    # In a random order, so that every group of cells is a fair sample, also if the file is sorted by cell type
    order = np.random.default_rng(SEED).permutation(len(normalized))
    groups = np.array_split(order, math.ceil(len(order) / CELLS_PER_RUN))
    labels = []
    report("transfer", 0, len(groups))
    for done, rows in enumerate(groups, start=1):
        query = panel_model._remove_all_zeros_or_na(normalized[shared].iloc[rows])
        try:
            labels.append(_transfer_group(query, reference, is_corrected))
        except TooFewAnchors:                                     # the same method for all cells: start again
            return transfer_labels(normalized, reference, report, is_corrected=False)
        report("transfer", done, len(groups))
    return pd.concat(labels), is_corrected


# ================================================================ all steps
def annotate_cells(cells: dict, content: bytes, key_of_column: dict, tissue_ids: list = None, antibody_list: str = None,
                   report=lambda step, done, total: None, excluded_experiments: list = ()) -> dict:
    """All steps for the website, as plain values (json).

    Parameters
    ----------
    cells : dict, from panel_model.load_panel_cells()
    content, antibody_list : the files, see read_counts()
    key_of_column : dict, position of the column (int, or its text) -> key in _choices(); other columns are not used
    tissue_ids, excluded_experiments : see reference_cells()
    report : function (step, done, total); step is "normalize", "reference" or "transfer"

    Returns
    -------
    dict
        "cells"      : {"name": [str], "type": [position in "types", or -1 = not assigned], "agreement": [float or None]},
                       the cells that were used, in the order of the file, each (n_used,)
        "types"      : list of dict, most cells first: id (CL id), label, cells, agreement (mean)
        "targets"    : list of str, targets that were used, (n_targets,); with the clone if a target was used twice
        "positive"   : [[number of positive cells]], (n_targets, n_types)
        "cells_in_file" : int
        "reference"  : {"cells": int, "types": [label], (n_reference_types,)}
        "not_used"   : list of str, chosen columns that were left out
        "is_corrected" : bool, see transfer_labels()

    Raises
    ------
    ValueError (the text is shown to the website's visitor)
    """
    counts, _matches = read_counts(content, cells, antibody_list)
    n_in_file = len(counts)
    key_of_column = {int(position): key for position, key in key_of_column.items()}
    column_of_key = {key: counts.columns[position] for position, key in key_of_column.items()}
    counts = _raw_counts(counts, key_of_column)
    if n_in_file > MAX_CELLS:
        counts = counts.iloc[np.sort(np.random.default_rng(SEED).choice(n_in_file, MAX_CELLS, replace=False))]
    names = list(counts.index)
    counts.index = range(len(counts))                             # names can occur twice, positions cannot

    disabled_level = logging.root.manager.disable
    logging.disable(logging.WARNING)
    try:
        with warnings.catch_warnings(), contextlib.redirect_stdout(io.StringIO()):
            warnings.simplefilter("ignore")
            normalized = normalize_counts(counts, report)
            report("reference", 0, 1)
            reference = reference_cells(cells, list(normalized.columns), tissue_ids, excluded_experiments)
            report("reference", 1, 1)
            labels, is_corrected = transfer_labels(normalized, reference, report)
    finally:
        logging.disable(disabled_level)

    label_of_type, choices = dict(map(tuple, cells["cell_types"])), _choices(cells)
    summary = labels.groupby("idCL")["agreement"].agg(["size", "mean"]).sort_values("size", ascending=False, kind="stable")
    type_ids = list(summary.index)
    used = [key for key in normalized.columns if key in reference.columns]
    used_names = [choices[key]["name"] for key in used]
    positive = (normalized.loc[labels.index, used] > 0).groupby(labels["idCL"]).sum().loc[type_ids]   # (n_types, n_targets)
    position = labels["idCL"].map({cl_id: i for i, cl_id in enumerate(type_ids)}).reindex(range(len(names)), fill_value=-1)
    agreement = labels["agreement"].reindex(range(len(names)))
    return {
        "cells": {"name": names, "type": position.astype(int).tolist(),
                  "agreement": [None if math.isnan(share) else round(share, 3) for share in agreement]},
        "types": [{"id": cl_id, "label": label_of_type[cl_id], "cells": int(row["size"]), "agreement": float(row["mean"])}
                  for cl_id, row in summary.iterrows()],
        "targets": [name if used_names.count(name) == 1 else f'{name} ({choices[key]["clone"] or "any clone"})'
                    for key, name in zip(used, used_names)],
        "positive": positive.T.to_numpy().astype(int).tolist(),
        "cells_in_file": n_in_file,
        "reference": {"cells": len(reference), "types": sorted({label_of_type[cl_id] for cl_id in reference["idCL"]})},
        "not_used": [column_of_key[key] for key in counts.columns if key not in used],
        "is_corrected": is_corrected,
    }
