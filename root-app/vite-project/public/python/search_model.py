"""The search model of ImmunoPheno: which antibodies mark a cell type, and which cell types an antibody marks.

THE ONLY COPY OF THE MODEL, used by
  - this package: ImmunoPhenoDB_Connect.find_antibodies() and find_celltypes(), on the user's computer
  - the website (immunopheno.org, page "Search"), in the visitor's browser (Python in the browser: Pyodide);
    a change here reaches the website at its next build

    Rules that keep it working in the browser:
      - import only numpy and the standard library
      - do not import other files of this package

Model, fitted once per antibody (linear mixed effects model, REML):
    normValue ~ group (target or background) + random intercept per experiment
It needs only the number of cells, the sum and the sum of squares per antibody, experiment and cell type, not the
single cells. All antibodies are fitted at once: arrays are (n_models, n_experiments).

    data = load_model_data(...)                    totals, from GET /api/searchmodel
    rows = find_antibodies(data, ["CL:0000787"], ["BTO:0001025"])
    rows = find_cell_types(data, "AB_2734256", ["BTO:0001025"])
    boxes = load_box_data(...)                     cells per value range, from GET /api/searchboxes (box plots)
"""

import gzip
import json
import math
from itertools import chain

import numpy as np

LOG_RATIO_GRID = np.arange(-25, 12.25, 0.5)      # searched values of log(variance between / within experiments)
GRID_STEP = 0.5
REFINE_STEPS = 50                                # golden-section steps around the best grid value
ROW_COLUMNS = ["antibody", "experiment", "cell_type", "n", "sum", "sum_sq", "n_background"]


# ================================================================ data files
def _read_json(content: bytes) -> dict:
    """Parse a .json.gz file; also one that the browser has unpacked already."""
    is_packed = content[:2] == b"\x1f\x8b"
    return json.loads(gzip.decompress(content) if is_packed else content)


def load_model_data(content: bytes) -> dict:
    """Read the server's totals (GET /api/searchmodel; ImmunoPhenoDB, flask-api/app/search_totals.py).

    Parameters
    ----------
    content : bytes, the server's answer (json, also gzip-compressed)

    Returns
    -------
    dict
        "database"     : str, fingerprint of the database that the totals come from
        "experiments"  : [[idExperiment, idBTO]], (n_experiments,)
        "cell_types"   : [[idCL, label]], (n_cell_types,)
        "antibodies"   : [[idAntibody, abTarget]], (n_antibodies,)
        "descendants"  : [[positions in "cell_types"]], (n_cell_types,)
        "parents"      : [[idCL, label, [positions in "cell_types"]]], (n_parents,), cell types without cells of their
                         own but with cells below them, e.g. "lymphocyte"
        "groups"       : {idCL: set of positions}, the same parents, for _family()
        ROW_COLUMNS    : np.ndarray, (n_groups,) each, one value per antibody x experiment x cell type;
                         "antibody", "experiment", "cell_type" are positions in the lists above
    """
    data = _read_json(content)
    for column in ROW_COLUMNS:
        data[column] = np.asarray(data[column])
    data["groups"] = {cl_id: set(positions) for cl_id, _label, positions in data.get("parents", [])}
    return data


def load_box_data(content: bytes) -> dict:
    """Read the server's counts of cells per value range (GET /api/searchboxes).

    Parameters
    ----------
    content : bytes, the server's answer: "boxes" = {"antibody,cell type": [min, max, bin, cells, bin, cells, ...]}

    Returns
    -------
    dict
        "database"  : str, fingerprint of the database that the counts come from
        "bin_width" : float; bin 0 = the value 0, bin b = values in ((b - 1) * bin_width, b * bin_width]
        "antibody", "cell_type", "min", "max" : np.ndarray, (n_boxes,)
        "box", "bin", "cells" : np.ndarray, (n_bins_in_all_boxes,); "box" = position in the arrays above
    """
    data = _read_json(content)
    keys = np.array([key.split(",") for key in data["boxes"]], dtype=int).reshape(-1, 2)           # (n_boxes, 2)
    boxes = list(data["boxes"].values())
    lengths = np.array([(len(box) - 2) // 2 for box in boxes], dtype=int)
    pairs = np.array(list(chain.from_iterable(box[2:] for box in boxes)), dtype=int).reshape(-1, 2)
    return {"database": data.get("database"), "bin_width": data["bin_width"], "antibody": keys[:, 0], "cell_type": keys[:, 1],
            "min": np.array([box[0] for box in boxes]), "max": np.array([box[1] for box in boxes]),
            "box": np.repeat(np.arange(len(boxes)), lengths), "bin": pairs[:, 0], "cells": pairs[:, 1]}


# ================================================================ statistics
def q_values(p_values: np.ndarray) -> np.ndarray:
    """Benjamini-Hochberg q-values, (n,), in the order of `p_values`."""
    n = len(p_values)
    order = np.argsort(-p_values, kind="stable")                             # largest p first
    scaled = p_values[order] * n / (n - np.arange(n))
    result = np.empty(n)
    result[order] = np.minimum(1, np.minimum.accumulate(scaled)) if n else scaled
    return result


def _solve(totals: dict, ratio: np.ndarray) -> dict:
    """Weighted least squares of every model at its `ratio`.

    Parameters
    ----------
    totals : dict of (n_models, n_experiments): n, sum, sum_sq (all cells), n_bg, sum_bg (background cells)
    ratio : np.ndarray, (n_models,), variance between experiments / variance within them

    Returns
    -------
    dict of (n_models,): intercept, slope, residual, log_likelihood (-inf: no solution)
    """
    n, total, n_bg, sum_bg = totals["n"], totals["sum"], totals["n_bg"], totals["sum_bg"]
    weight = ratio[:, None] / (1 + n * ratio[:, None])                       # (n_models, n_experiments)
    # x = 1 for a background cell, 0 for a target cell
    s11 = (n - weight * n * n).sum(axis=1)
    s1x = (n_bg - weight * n * n_bg).sum(axis=1)
    sxx = (n_bg - weight * n_bg * n_bg).sum(axis=1)
    s1y = (total - weight * n * total).sum(axis=1)
    sxy = (sum_bg - weight * n_bg * total).sum(axis=1)
    syy = (totals["sum_sq"] - weight * total * total).sum(axis=1)
    determinant = s11 * sxx - s1x * s1x
    intercept = (sxx * s1y - s1x * sxy) / determinant
    slope = (s11 * sxy - s1x * s1y) / determinant
    residual = syy - intercept * s1y - slope * sxy
    log_likelihood = -0.5 * ((n.sum(axis=1) - 2) * np.log(residual)
                             + np.log1p(n * ratio[:, None]).sum(axis=1) + np.log(determinant))
    has_solution = (determinant > 0) & (residual > 1e-9 * totals["sum_sq"].sum(axis=1))
    return {"intercept": intercept, "slope": slope, "residual": residual,
            "log_likelihood": np.where(has_solution, log_likelihood, -np.inf)}


def _standard_error(totals: dict, ratio: np.ndarray, fit: dict) -> np.ndarray:
    """Standard error of the slope, (n_models,), from the second derivatives of the log-likelihood in
    (intercept, slope, ratio), as statsmodels does; the ordinary one where no ratio was estimated."""
    n, total, n_bg = totals["n"], totals["sum"], totals["n_bg"]
    scale = 1 + n * ratio[:, None]
    # [value, first, second derivative by the ratio] of the weight of each experiment
    weights = [ratio[:, None] / scale, 1 / scale ** 2, -2 * n / scale ** 3]

    def derivatives(a: np.ndarray, b: np.ndarray, start) -> list:
        """Derivatives 0, 1, 2 of start - sum(weight * a * b), each (n_models,)."""
        sums = [-(weight * a * b).sum(axis=1) for weight in weights]
        sums[0] = sums[0] + start
        return sums

    s11, s1x = derivatives(n, n, n.sum(axis=1)), derivatives(n, n_bg, n_bg.sum(axis=1))
    sxx = derivatives(n_bg, n_bg, n_bg.sum(axis=1))
    s1y, sxy, syy = derivatives(n, total, 0), derivatives(n_bg, total, 0), derivatives(total, total, 0)

    degrees = n.sum(axis=1) - 2
    intercept, slope, residual = fit["intercept"], fit["slope"], fit["residual"]
    det = s11[0] * sxx[0] - s1x[0] ** 2
    ordinary = np.sqrt(residual / degrees * s11[0] / det)

    det1 = s11[1] * sxx[0] + s11[0] * sxx[1] - 2 * s1x[0] * s1x[1]
    det2 = s11[2] * sxx[0] + 2 * s11[1] * sxx[1] + s11[0] * sxx[2] - 2 * s1x[1] ** 2 - 2 * s1x[0] * s1x[2]
    log_det2 = -((n / scale) ** 2).sum(axis=1) + det2 / det - (det1 / det) ** 2

    def residual_derivative(order: int) -> np.ndarray:
        """Derivative of the residual sum of squares by the ratio, coefficients fixed, (n_models,)."""
        return (syy[order] - 2 * (intercept * s1y[order] + slope * sxy[order]) + intercept ** 2 * s11[order]
                + 2 * intercept * slope * s1x[order] + slope ** 2 * sxx[order])

    info_ratio = 0.5 * (degrees * (residual_derivative(2) / residual
                                   - (residual_derivative(1) / residual) ** 2) + log_det2)
    precision = degrees / residual
    mixed_1 = precision * (intercept * s11[1] + slope * s1x[1] - s1y[1])
    mixed_x = precision * (intercept * s1x[1] + slope * sxx[1] - sxy[1])
    info_11 = precision * s11[0] - mixed_1 ** 2 / info_ratio
    info_1x = precision * s1x[0] - mixed_1 * mixed_x / info_ratio
    info_xx = precision * sxx[0] - mixed_x ** 2 / info_ratio
    full = np.sqrt(info_11 / (info_11 * info_xx - info_1x ** 2))

    no_ratio = ((n > 0).sum(axis=1) == 1) | (ratio == 0) | ~(info_ratio > 0)
    return np.where(no_ratio, ordinary, full)


def fit_models(totals: dict) -> dict:
    """Fit every model.

    Parameters
    ----------
    totals : dict of (n_models, n_experiments), see _solve()

    Returns
    -------
    dict of (n_models,): coefficient (target minus background), standard_error, p_value; NaN = no result
    """
    n_models = len(totals["n"])
    with np.errstate(all="ignore"):                                          # models without a solution give NaN
        def at(log_ratio: np.ndarray) -> np.ndarray:
            return _solve(totals, np.exp(log_ratio))["log_likelihood"]

        grid = np.array([at(np.full(n_models, value)) for value in LOG_RATIO_GRID])   # (n_grid, n_models)
        best = LOG_RATIO_GRID[grid.argmax(axis=0)]
        low, high = best - GRID_STEP, best + GRID_STEP
        golden = (math.sqrt(5) - 1) / 2
        for _ in range(REFINE_STEPS):
            left, right = high - golden * (high - low), low + golden * (high - low)
            is_left = at(left) > at(right)
            low, high = np.where(is_left, low, left), np.where(is_left, right, high)

        ratio = np.exp((low + high) / 2)
        refined, without = _solve(totals, ratio), _solve(totals, np.zeros(n_models))
        use_zero = without["log_likelihood"] >= refined["log_likelihood"]     # no difference between experiments
        fit = {key: np.where(use_zero, without[key], refined[key]) for key in refined}
        error = _standard_error(totals, np.where(use_zero, 0, ratio), fit)

        is_valid = np.isfinite(fit["log_likelihood"]) & np.isfinite(error) & (error > 0) & (totals["n"].sum(axis=1) > 2)
        z = np.where(is_valid, fit["slope"] / error, np.nan)
    return {"coefficient": np.where(is_valid, -fit["slope"], np.nan),
            "standard_error": np.where(is_valid, error, np.nan),
            "p_value": np.array([math.erfc(abs(value) / math.sqrt(2)) for value in z])}


# ================================================================ groups of cells
def add_cell_type_group(data: dict, cl_id: str, member_ids: list) -> None:
    """Make a CL id searchable that has no cells of its own, e.g. "lymphocyte": its members are searched together.

    Parameters
    ----------
    data : dict, from load_model_data(); the group is added to it
    cl_id : str, the CL id of the group
    member_ids : list of CL ids below it; those without cells in the database are ignored
    """
    members = set(member_ids)
    positions = {position for position, (other, _) in enumerate(data["cell_types"]) if other in members}
    data.setdefault("groups", {})[cl_id] = positions


def _family(data: dict, cl_id: str) -> set:
    """Positions of the cell type `cl_id` and its descendants in data["cell_types"]."""
    if cl_id in data.get("groups", {}):
        return data["groups"][cl_id]
    for position, (other, _) in enumerate(data["cell_types"]):
        if other == cl_id:
            return {position, *data["descendants"][position]}
    return set()


def _mask(data: dict, positions: set) -> np.ndarray:
    """(n_cell_types,) bool, True at `positions`."""
    mask = np.zeros(len(data["cell_types"]), dtype=bool)
    mask[list(positions)] = True
    return mask


def _result_rows(names: list, fits: dict, extra: list) -> list:
    """One dict per model with a result, with q-values, from the highest to the lowest coefficient."""
    keep = np.flatnonzero(np.isfinite(fits["coefficient"]))
    q = q_values(fits["p_value"][keep])

    def round3(value: float) -> float:
        return math.floor(value * 1000 + 0.5) / 1000

    rows = [{**names[i], "coeff": round3(fits["coefficient"][i]), "stderr": round3(fits["standard_error"][i]),
             "p_val": float(fits["p_value"][i]), "q_val": float(q_i), **extra[i]} for i, q_i in zip(keep, q)]
    return sorted(rows, key=lambda row: -row["coeff"])


def _share_expressing(data: dict, rows: np.ndarray, model: np.ndarray, n_models: int) -> np.ndarray:
    """(n_models,) share of the cells of `rows` whose signal is above background; NaN = no cells."""
    cells = np.bincount(model[rows], data["n"][rows], n_models)
    background = np.bincount(model[rows], data["n_background"][rows], n_models)
    with np.errstate(all="ignore"):
        return 1 - background / cells


def _chosen_experiments(data: dict, tissue_ids: list, experiment_ids: list) -> np.ndarray:
    """(n_experiments,) bool, True for the experiments of these tissues and with these ids; None = no restriction."""
    experiments = {str(experiment) for experiment in experiment_ids} if experiment_ids is not None else None
    return np.array([(tissue_ids is None or tissue in tissue_ids) and (experiments is None or str(experiment) in experiments)
                     for experiment, tissue in data["experiments"]])


def _target_and_background(data: dict, target_ids: list, background_ids: list) -> tuple[dict, dict]:
    """Cell types of each target and background id, descendants included. Target cells are taken out of the
    background, so that no cell is in both groups.

    Returns
    -------
    (targets, backgrounds), each {CL id: set of positions in data["cell_types"]}
    """
    targets = {cl_id: _family(data, cl_id) for cl_id in target_ids}
    all_targets = set().union(*targets.values())
    return targets, {cl_id: _family(data, cl_id) - all_targets for cl_id in background_ids}


# ================================================================ the two searches
def find_antibodies(data: dict, target_ids: list, tissue_ids: list = None, background_ids: list = (),
                    experiment_ids: list = None) -> list:
    """Antibodies that mark the target cell types.

    Parameters
    ----------
    data : dict, from load_model_data()
    target_ids, background_ids : CL ids, descendants included; no background = all other cells
    tissue_ids : BTO ids; only antibodies measured on target cells of these tissues are tested. None = all
    experiment_ids : the same for experiments of the database. None = all
        Both choose the antibodies only: the model of a chosen antibody uses its cells from every experiment.

    Returns
    -------
    list of dict, one per antibody, highest coefficient first:
        id, target, coeff (target minus background), stderr, p_val, q_val,
        and per CL id the share of cells that express it (None: not measured on them)

    Raises
    ------
    ValueError, if a background cell type is part of the target (the text is shown to the website's visitor)
    """
    families, backgrounds = _target_and_background(data, target_ids, background_ids)
    target = set().union(*families.values())
    labels = {**dict(data["cell_types"]), **{cl_id: label for cl_id, label, _positions in data.get("parents", [])}}
    inside_target = [labels.get(cl_id, cl_id) for cl_id, positions in backgrounds.items() if not positions]
    if inside_target:
        names = '", "'.join(inside_target)
        raise ValueError(f'The background "{names}" is part of your target. '
                         "Remove it from the background, or choose a narrower target.")
    background = set().union(*backgrounds.values()) if background_ids else set(range(len(data["cell_types"]))) - target

    n_models, n_experiments = len(data["antibodies"]), len(data["experiments"])
    in_target = _mask(data, target)[data["cell_type"]]                       # (n_groups,) bool
    in_background = _mask(data, background)[data["cell_type"]]
    cell = data["antibody"] * n_experiments + data["experiment"]             # position in the (models, experiments) table

    def table(column: str, rows: np.ndarray) -> np.ndarray:
        return np.bincount(cell[rows], data[column][rows], n_models * n_experiments).reshape(n_models, n_experiments)

    used = in_target | in_background
    totals = {"n": table("n", used), "sum": table("sum", used), "sum_sq": table("sum_sq", used),
              "n_bg": table("n", in_background), "sum_bg": table("sum", in_background)}
    is_chosen = _chosen_experiments(data, tissue_ids, experiment_ids)[data["experiment"]]         # (n_groups,) bool
    is_tested = np.bincount(data["antibody"][in_target & is_chosen], minlength=n_models) > 0
    is_tested &= totals["n_bg"].sum(axis=1) > 0
    tested = np.flatnonzero(is_tested)
    fits = fit_models({key: value[tested] for key, value in totals.items()})

    shares = {cl_id: _share_expressing(data, _mask(data, positions)[data["cell_type"]], data["antibody"], n_models)
              for cl_id, positions in {**families, **backgrounds}.items()}
    names = [dict(zip(("id", "target"), data["antibodies"][a])) for a in tested]
    extra = [{cl_id: None if np.isnan(share[a]) else float(share[a]) for cl_id, share in shares.items()} for a in tested]
    return _result_rows(names, fits, extra)


def background_share_of_other_cells(data: dict, target_ids: list) -> dict:
    """Per antibody: share of the cells outside the target whose signal is background.

    Returns
    -------
    dict, idAntibody -> share (NaN: not measured on other cells)
    """
    target = set().union(*(_family(data, cl_id) for cl_id in target_ids))
    share = 1 - _share_expressing(data, ~_mask(data, target)[data["cell_type"]], data["antibody"], len(data["antibodies"]))
    return {antibody_id: float(value) for (antibody_id, _), value in zip(data["antibodies"], share)}


def find_cell_types(data: dict, antibody_id: str, tissue_ids: list = None, experiment_ids: list = None) -> list:
    """Cell types marked by one antibody: each cell type of the tissues against all other cells.

    Parameters
    ----------
    data : dict, from load_model_data()
    antibody_id : str, e.g. "AB_2734256"
    tissue_ids, experiment_ids : only cell types with cells in these tissues and experiments are tested. None = all

    Returns
    -------
    list of dict, one per cell type, highest coefficient first:
        id, cellType, coeff, stderr, p_val, q_val, expressed (share of its cells that express the antibody)
    """
    antibody = [i for i, (other, _) in enumerate(data["antibodies"]) if other == antibody_id]
    if not antibody:
        return []
    rows = np.flatnonzero(data["antibody"] == antibody[0])
    n_types, n_experiments = len(data["cell_types"]), len(data["experiments"])
    cell = data["cell_type"][rows] * n_experiments + data["experiment"][rows]

    def table(column: str) -> np.ndarray:                                    # (n_types, n_experiments)
        return np.bincount(cell, data[column][rows], n_types * n_experiments).reshape(n_types, n_experiments)

    n, total = table("n"), table("sum")
    is_chosen = _chosen_experiments(data, tissue_ids, experiment_ids)                             # (n_experiments,) bool
    tested = np.flatnonzero((n[:, is_chosen].sum(axis=1) > 0) & (n.sum(axis=1) < n.sum()))

    def everything(values: np.ndarray) -> np.ndarray:
        """All cell types together, repeated for every model, (n_tested, n_experiments)."""
        return np.repeat(values.sum(axis=0)[None], len(tested), axis=0)

    # target = the cell type, background = every other cell
    fits = fit_models({"n": everything(n), "sum": everything(total), "sum_sq": everything(table("sum_sq")),
                       "n_bg": everything(n) - n[tested], "sum_bg": everything(total) - total[tested]})
    share = _share_expressing(data, rows, data["cell_type"], n_types)
    names = [dict(zip(("id", "cellType"), data["cell_types"][t])) for t in tested]
    return _result_rows(names, fits, [{"expressed": float(share[t])} for t in tested])


# ================================================================ box plots
def _boxes(data: dict, box_data: dict, model_of_group: np.ndarray, model_of_box: np.ndarray, n_models: int) -> list:
    """Mean, quartiles and range of several groups of cells.

    Parameters
    ----------
    model_of_group : np.ndarray, (n_groups,), the box that each row of `data` belongs to; -1 = none
    model_of_box : np.ndarray, (n_boxes,), the same for each box of `box_data`

    Returns
    -------
    list, (n_models,) of {"mean", "q1", "median", "q3", "min", "max"}, or None without cells
    """
    model_of_bin = model_of_box[box_data["box"]]
    used = model_of_bin >= 0
    n_bins = int(box_data["bin"].max()) + 1
    cells = np.bincount(model_of_bin[used] * n_bins + box_data["bin"][used], box_data["cells"][used],
                        n_models * n_bins).reshape(n_models, n_bins)                      # (n_models, n_bins)
    up_to = cells.cumsum(axis=1)                                                         # cells in this bin and below
    n_cells = up_to[:, -1]

    low, high = np.full(n_models, np.inf), np.full(n_models, -np.inf)
    in_box = model_of_box >= 0
    np.minimum.at(low, model_of_box[in_box], box_data["min"][in_box])
    np.maximum.at(high, model_of_box[in_box], box_data["max"][in_box])
    in_group = model_of_group >= 0
    total = np.bincount(model_of_group[in_group], data["sum"][in_group], n_models)

    models = np.arange(n_models)

    def value_at(rank: np.ndarray) -> np.ndarray:
        """Value of the cell at `rank` (0 = lowest); the cells of a value range are spread evenly over it."""
        position = np.minimum((up_to <= rank[:, None]).sum(axis=1), n_bins - 1)
        count = cells[models, position]
        before = up_to[models, position] - count
        value = (position - 1 + (rank - before + 0.5) / count) * box_data["bin_width"]
        return np.where(position == 0, 0, np.clip(value, low, high))

    def quantile(share: float) -> np.ndarray:
        """Between two cells: interpolated, as pandas."""
        rank = np.maximum(n_cells - 1, 0) * share
        lower, upper = value_at(np.floor(rank)), value_at(np.ceil(rank))
        return lower + (upper - lower) * (rank - np.floor(rank))

    with np.errstate(all="ignore"):                                                      # models without cells
        columns = {"mean": total / n_cells, "q1": quantile(0.25), "median": quantile(0.5), "q3": quantile(0.75),
                   "min": low, "max": high}
    return [{name: float(values[m]) for name, values in columns.items()} if n_cells[m] else None for m in models]


def antibody_boxes(data: dict, box_data: dict, rows: list, target_ids: list, background_ids: list = ()) -> list:
    """Boxes of the antibodies of a find_antibodies() result: the target's, then the background's (if any).

    Returns
    -------
    list of dict: id, idAntibody ("<id> (<target>)"), group ("Target" or "Background"), mean, q1, median, q3, min, max
    """
    model_of_antibody = np.full(len(data["antibodies"]), -1)                             # position in `rows`
    position = {antibody_id: a for a, (antibody_id, _) in enumerate(data["antibodies"])}
    model_of_antibody[[position[row["id"]] for row in rows]] = np.arange(len(rows))

    result = []
    targets, backgrounds = _target_and_background(data, target_ids, background_ids)
    for group, families in (("Target", targets), ("Background", backgrounds)):
        is_member = _mask(data, set().union(*families.values()))                         # (n_cell_types,) bool
        boxes = _boxes(data, box_data,
                       np.where(is_member[data["cell_type"]], model_of_antibody[data["antibody"]], -1),
                       np.where(is_member[box_data["cell_type"]], model_of_antibody[box_data["antibody"]], -1), len(rows))
        result += [{"id": row["id"], "idAntibody": f"{row['id']} ({row['target']})", "group": group, **box}
                   for row, box in zip(rows, boxes) if box]
    return result


def cell_type_boxes(data: dict, box_data: dict, antibody_id: str, rows: list) -> list:
    """Boxes of the cell types of a find_cell_types() result, in its order.

    Returns
    -------
    list of dict: id, idCL ("<label> (<CL id>)"), mean, q1, median, q3, min, max
    """
    if not rows:
        return []
    antibody = [other for other, _ in data["antibodies"]].index(antibody_id)
    model_of_type = np.full(len(data["cell_types"]), -1)                                 # position in `rows`
    position = {cl_id: t for t, (cl_id, _) in enumerate(data["cell_types"])}
    model_of_type[[position[row["id"]] for row in rows]] = np.arange(len(rows))
    boxes = _boxes(data, box_data,
                   np.where(data["antibody"] == antibody, model_of_type[data["cell_type"]], -1),
                   np.where(box_data["antibody"] == antibody, model_of_type[box_data["cell_type"]], -1), len(rows))
    return [{"id": row["id"], "idCL": f"{row['cellType']} ({row['id']})", **box} for row, box in zip(rows, boxes) if box]
