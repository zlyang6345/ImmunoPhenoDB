"""The antibody panel: which few antibodies separate the target cell types from each other and from the background.

One model, used in two places (like search_model.py):

    package   connect.py, optimal_antibody_panel(): cells from the server, plots, the user's own settings
    website   the Panel design page runs this file in the visitor's browser (Pyodide), with the sampled cells of
              panel_cells.json.gz

The steps:

    1. merge      antibodies of the same clone (or target) become one column
    2. impute     a value that was not measured is estimated from the most similar cells of the same cell type;
                  antibodies and cells that still have gaps are left out
    3. tree       a decision tree that uses exactly `panel_size` antibodies; these are the panel
    4. gates      every end point of the tree is a gate for one cell type, with its purity and yield

It may only import numpy, pandas, scikit-learn and the standard library: the browser has nothing else.
"""
import base64
import gzip
import json
import logging
import math
from collections import defaultdict

import numpy as np
import pandas as pd
from sklearn.impute import KNNImputer
from sklearn.tree import DecisionTreeClassifier, _tree

OTHER = "Other"                          # class of the background cells
MERGE_BY_CLONE, MERGE_BY_TARGET, NO_MERGE = 1, 2, 3
DEFAULT_RHO = 0.35                       # weight between keeping antibodies (high) and keeping cells (low)
DEFAULT_SHIFT = 8                        # subtracted from every value above 0: expressed values start near 8
IMPUTE_NEIGHBORS = 10
MAX_ITERATIONS = 1000
CELLS_PER_GROUP = 2500                   # website: cells of the target, and as many of the background
MIN_CELLS_PER_TYPE = 50                  # website: at least this many of a cell type, if there are any


# ================================================================ 1. merge
def _get_column_groups(column_dict, df):
    "Finds and groups together antibodies (keys) that share the same target/cloneID (value)"
    groups = defaultdict(list)

    # Group columns by their labels, only if they exist in the DataFrame
    for column, group in column_dict.items():
        if column in df.columns:
            groups[group].append(column)

    return list(groups.values())


def _merge_columns(df, column_groups):
    "Merges columns together based on a list of provided groups: the first measured value of each row"
    merged = {"_".join(group): df[group].bfill(axis=1).iloc[:, 0] for group in column_groups if group}
    return pd.DataFrame(merged, index=df.index)


# ================================================================ 2. impute
def _remove_all_zeros_or_na(protein_df):
    "Removes cells (rows), then antibodies (columns), that only have zeros or missing values"
    with_cells = protein_df[~(protein_df.isna() | (protein_df == 0)).all(axis=1)]
    return with_cells.loc[:, ~(with_cells.isna() | (with_cells == 0)).all(axis=0)]


def _filter_imputed(imputed_df_with_na, rho):
    """Leave out the cells, or the antibodies, with the most missing values (whichever weighs more, see rho)."""
    is_missing = imputed_df_with_na.loc[:, imputed_df_with_na.columns != "idCL"].isna()
    if not is_missing.any().any():
        return imputed_df_with_na

    n_cells, n_antibodies = is_missing.shape
    cell_weight = is_missing.sum(axis=1) * n_cells * rho                         # (n_cells,)
    antibody_weight = is_missing.sum(axis=0) * n_antibodies * (1 - rho)          # (n_antibodies,)
    worst_cells = cell_weight.index[cell_weight == cell_weight.max()]
    worst_antibodies = antibody_weight.index[antibody_weight == antibody_weight.max()]

    # The higher weight decides; if equal, the larger group; if still equal, the cells
    if (cell_weight.max(), len(worst_cells)) >= (antibody_weight.max(), len(worst_antibodies)):
        return imputed_df_with_na.loc[~imputed_df_with_na.index.isin(worst_cells)]
    return imputed_df_with_na.drop(columns=list(worst_antibodies))


def _keep_calling_filter_imputed(original_imputed_df, rho):
    """Repeat _filter_imputed() until no value is missing."""
    filtered = _filter_imputed(original_imputed_df, rho=rho)
    while filtered.isna().any().any():
        filtered = _filter_imputed(filtered, rho=rho)
    return filtered


def _impute_dataset_by_type(downsampled_df, rho):
    """Estimate missing values within each cell type, then leave out antibodies and cells that still have gaps.

    Parameters:
        downsampled_df (pd.DataFrame): cells x antibodies, plus "idCL" (and "idExperiment", which is ignored)
        rho (float): between 0 and 1; higher keeps more antibodies and fewer cells

    Returns:
        pd.DataFrame: cells x antibodies without missing values, plus "idCL"
    """
    antibodies = [column for column in downsampled_df.columns if column not in ("idCL", "idExperiment")]
    imputed_dataframes = []

    # A fixed order of the cell types: the same cells always give the same panel
    for idCL in sorted(downsampled_df["idCL"].unique()):
        # Antibodies that were never measured on this cell type cannot be estimated
        measured = downsampled_df.loc[downsampled_df["idCL"] == idCL, antibodies].dropna(axis="columns", how="all")
        imputer = KNNImputer(n_neighbors=min(len(measured), IMPUTE_NEIGHBORS), weights="distance")
        imputed_dataframes.append(pd.DataFrame(imputer.fit_transform(measured.to_numpy(dtype=float)),
                                               index=measured.index, columns=measured.columns))

    combined = pd.concat(imputed_dataframes, axis=0)
    complete = _remove_all_zeros_or_na(_keep_calling_filter_imputed(combined, rho=rho))
    result = pd.concat([complete, downsampled_df.loc[complete.index, "idCL"]], axis=1)

    # Statistics on the number of antibodies, cells, cell types that were imputed
    was_missing = downsampled_df.loc[result.index, complete.columns].isna()
    imputed_cells = was_missing.any(axis=1)
    print("Number of antibodies imputed:", was_missing.any(axis=0).sum())
    print("Number of cells imputed:", imputed_cells.sum())
    print("Number of cell types imputed:", result.loc[imputed_cells, "idCL"].nunique())
    print("Remaining number of antibodies after imputation:", len(complete.columns))
    print("Remaining number of cells after imputation:", len(result))
    return result


def prepare_reference(reference: pd.DataFrame, antibody_groups: dict, rho: float = DEFAULT_RHO) -> pd.DataFrame:
    """Steps 1 and 2: merge the antibodies, estimate missing values, name the background cells "Other".

    Parameters
    ----------
    reference : pd.DataFrame, (n_cells, n_antibodies + 3)
        One column per antibody (NaN = not measured), "idCL" (target cells: the searched cell type), "idExperiment",
        "background" (bool)
    antibody_groups : dict, column -> clone or target; columns with the same value are merged. None = no merging
    rho : float, see _impute_dataset_by_type()

    Returns
    -------
    pd.DataFrame, (n_cells_kept, n_antibodies_kept + 1), without missing values; "idCL" = the class of the cell
    """
    values = reference.drop(columns="background")
    n_before = len(values.columns) - 2                                           # without idCL and idExperiment
    if antibody_groups is not None:
        merged = _merge_columns(values, _get_column_groups(antibody_groups, values))
        print("Number of antibodies merged:", n_before - len(merged.columns))
        print("Remaining antibodies after merging:", len(merged.columns))
        merged["idCL"] = values["idCL"]
        values = merged

    print("Imputing missing values...")
    prepared = _impute_dataset_by_type(values, rho=rho)
    is_background = reference.loc[prepared.index, "background"].astype(bool)
    prepared["idCL"] = prepared["idCL"].where(~is_background, OTHER)
    return prepared


def subtract_shift(prepared: pd.DataFrame, shift: float = DEFAULT_SHIFT) -> pd.DataFrame:
    """Subtract `shift` from every value; what falls below 0 becomes 0. "idCL" stays as it is."""
    values = prepared.drop(columns="idCL")
    shifted = (values - shift).where(values != 0, 0).clip(lower=0)
    shifted["idCL"] = prepared["idCL"]
    return shifted


# ================================================================ 3. decision tree
def fit_panel_tree(data: pd.DataFrame, label, panel_size: int, max_itr: int = MAX_ITERATIONS,
                   random_state: int = 0, allow_fewer: bool = False) -> DecisionTreeClassifier:
    """Decision tree that uses exactly `panel_size` antibodies, found by bisection of the pruning strength ccp_alpha.

    Parameters
    ----------
    data : pd.DataFrame, (n_cells, n_antibodies)
    label : pd.DataFrame or pd.Series, (n_cells,), class of every cell
    panel_size, max_itr, random_state : int
    allow_fewer : bool, True = if no tree uses exactly this many, take the one with the next smaller number

    Returns
    -------
    DecisionTreeClassifier, or None if there is no such tree (a warning says why)
    """
    if panel_size > data.shape[1] or panel_size <= 0:
        logging.warning(f"Invalid k {panel_size}")
        return None

    def fit(ccp_alpha: float):
        tree = DecisionTreeClassifier(ccp_alpha=ccp_alpha, random_state=random_state).fit(data, label)
        return tree, np.sum(tree.feature_importances_ != 0) - panel_size         # 0 = the wanted number

    small, large = 0, 1                                                          # more antibodies ... fewer antibodies
    small_tree, small_excess = fit(small)
    large_tree, large_excess = fit(large)
    if small_excess == 0:
        return small_tree
    if large_excess == 0:
        return large_tree
    if small_excess < 0 and allow_fewer:                                         # fewer already separate every cell
        return small_tree
    if small_excess < 0 or large_excess > 0:
        logging.warning("Unable to find tree, try generate_tree1")
        return None

    for _ in range(max_itr):
        middle = large - (large - small) / 2
        if middle in (small, large):                                             # nothing left between the two
            break
        tree, excess = fit(middle)
        if excess == 0:
            return tree
        if excess > 0:
            small = middle
        else:
            large, large_tree = middle, tree
    if allow_fewer and large_tree.tree_.node_count > 1:
        return large_tree
    logging.warning("Failed to find the tree. Adjust hyperparameter or try generate_tree1.")
    return None


def feature_importance(tree: DecisionTreeClassifier) -> pd.DataFrame:
    """(n_used_antibodies, 1), column "importance", the most important antibody first."""
    importance = pd.DataFrame(tree.feature_importances_, index=tree.feature_names_in_, columns=["importance"])
    importance = importance.sort_values("importance", ascending=False)
    return importance[importance["importance"] != 0]


def _is_leaf(tree, node_id):
    """Check if a node is a leaf node in a sklearn tree"""
    return tree.children_left[node_id] == _tree.TREE_LEAF and tree.children_right[node_id] == _tree.TREE_LEAF


def _prune_tree(tree, node_id=0):
    """
    Prunes a sklearn tree recursively in-place by merging leaf nodes with the same class
    """
    left_child = tree.children_left[node_id]
    right_child = tree.children_right[node_id]

    # If the current node is a leaf node, return its class name
    if _is_leaf(tree, node_id):
        return tree.value[node_id].argmax()

    # Recursively prune the left and right children
    left_class = right_class = None
    if left_child != _tree.TREE_LEAF:
        left_class = _prune_tree(tree, left_child)
    if right_child != _tree.TREE_LEAF:
        right_class = _prune_tree(tree, right_child)

    # If both children are leaf nodes and have the same class, prune them
    if left_child != _tree.TREE_LEAF and right_child != _tree.TREE_LEAF:
        if _is_leaf(tree, left_child) and _is_leaf(tree, right_child) and left_class == right_class:
            tree.children_left[node_id] = _tree.TREE_LEAF
            tree.children_right[node_id] = _tree.TREE_LEAF
            # tree.value[node_id] already describes the cells of both children, so it stays as it is
            return left_class

    return None


# ================================================================ 4. gates
def _purity_and_yield(tree, data, labels):
    """
    Counts the cells in every leaf node (gate) of a fitted decision tree

    The cells are counted directly, because the content of tree.tree_.value depends on the
    version of scikit-learn: numbers of cells before 1.3, fractions since then.

    Parameters:
        tree (DecisionTreeClassifier): fitted (and pruned) tree. Its classes_ must be
            the original labels
        data (pd.DataFrame): cells x antibodies, the data used to fit the tree
        labels (pd.Series): label of every cell

    Returns:
        metrics (dict): leaf node ID -> (purity, yield), both between 0 and 1.
            purity: share of the cells in the gate that belong to its cell type
            yield: share of all cells of this cell type that are in the gate
    """
    labels = np.asarray(labels)
    leaf_of_cell = tree.apply(data)

    metrics = {}
    for leaf_node in np.unique(leaf_of_cell):
        cell_type = tree.classes_[np.argmax(tree.tree_.value[leaf_node])]
        labels_in_gate = labels[leaf_of_cell == leaf_node]
        num_correct = np.sum(labels_in_gate == cell_type)
        metrics[int(leaf_node)] = (float(num_correct / len(labels_in_gate)),
                                   float(num_correct / np.sum(labels == cell_type)))
    return metrics


def _get_leaf_paths(tree, feature_names=None, class_names=None):
    """
    Get all paths to leaf nodes in a decision tree.

    Parameters:
    tree: The decision tree.
    feature_names: Names of the features used in the decision tree.
    class_names: Names of the classes in the target variable.

    Returns:
    List of paths, where each path is a list of conditions (feature, '<=' or '>', threshold) ending with the class name.
    """
    def recurse(node, path, paths):
        # If the current node is a leaf node, record the path
        if _is_leaf(tree, node):
            # Get the class value for the leaf node
            class_value = np.argmax(tree.value[node])
            # Get the class name if provided, otherwise use the class value
            class_name = class_names[class_value] if class_names is not None and len(class_names) > 0 else class_value
            paths.append(path + [f'class: {class_name}'] + [f'node: {node}'])
            return

        # If the feature names are provided, use them; otherwise, use the feature index
        if feature_names is not None and len(feature_names) > 0:
            feature = feature_names[tree.feature[node]]
        else:
            feature = tree.feature[node]
        threshold = tree.threshold[node]

        # The left child has the cells up to the threshold, the right child those above it
        recurse(tree.children_left[node], path + [(feature, '<=', threshold)], paths)
        recurse(tree.children_right[node], path + [(feature, '>', threshold)], paths)

    paths = []
    recurse(0, [], paths)
    return paths


def _shorten_path(path: list) -> list:
    """Conditions of one gate with at most one lower and one upper limit per antibody.

    Parameters
    ----------
    path : list of (antibody, '<=' or '>', threshold), from the first split to the last

    Returns
    -------
    list of dict: antibody, above (float or None), upTo (float or None), in the order of the splits
    """
    limits = {}
    for antibody, sign, threshold in path:
        limit = limits.setdefault(antibody, {"antibody": antibody, "above": None, "upTo": None})
        if sign == ">":
            limit["above"] = threshold if limit["above"] is None else max(limit["above"], threshold)
        else:
            limit["upTo"] = threshold if limit["upTo"] is None else min(limit["upTo"], threshold)
    return list(limits.values())


def gating_steps(values: pd.DataFrame, conditions: list) -> tuple:
    """The gating plots of one gate: two antibodies per plot, and which cells reach each plot.

    Like CART.generate_gating_plot(), but with two different antibodies in every plot: a tree that uses the same antibody
    twice gives one condition with two limits.

    Parameters
    ----------
    values : pd.DataFrame, (n_cells, n_antibodies), in the same units as the limits
    conditions : list of dict, from _shorten_path()

    Returns
    -------
    steps : list of lists of conditions, one per plot, two conditions each (the last plot may have one)
    passed : np.ndarray of int, (n_cells,), number of steps passed. Plot k (from 0) shows the cells with passed >= k,
        those inside its gate have passed > k. passed == len(steps): the cell is in the gate
    """
    steps = [conditions[i:i + 2] for i in range(0, len(conditions), 2)]
    passed, is_left = np.zeros(len(values), dtype=int), np.ones(len(values), dtype=bool)
    for step in steps:
        for condition in step:
            value = values[condition["antibody"]].to_numpy()                         # (n_cells,)
            if condition["above"] is not None:
                is_left &= value > condition["above"]
            if condition["upTo"] is not None:
                is_left &= value <= condition["upTo"]
        passed += is_left
    return steps, passed


def tree_nodes(tree, data: pd.DataFrame, values: pd.DataFrame, labels: pd.Series, class_ids: list) -> list:
    """Every node of a fitted (and pruned) tree, with the gating plots that lead to it.

    Parameters
    ----------
    tree : DecisionTreeClassifier, its classes_ are the original labels
    data : pd.DataFrame, (n_cells, n_antibodies), the values used to fit the tree (DEFAULT_SHIFT subtracted)
    values : pd.DataFrame, (n_cells, n_antibodies), the same cells in normal values
    labels : pd.Series, (n_cells,), class of every cell
    class_ids : list of str, (n_classes,), order of the classes in the answer

    Returns
    -------
    list of dict, (n_nodes,), every node after its parent, the first one is the root (all cells)
        parent     : int or None, position in this list
        split      : the last condition, {antibody, above, upTo}: what separates the node from its sibling. None = root
        conditions : all conditions from the root to the node, from _shorten_path()
        steps, passed : from gating_steps(); passed as a list, (n_cells,)
        cells      : list of int, (n_classes,), cells of each class in the node
        class      : class id of an end point (a gate), None = the tree goes on
        purity, yield : of an end point, from _purity_and_yield(); None = the tree goes on
    """
    fitted = tree.tree_
    metrics = _purity_and_yield(tree, data, labels)
    is_in_node = tree.decision_path(data).toarray().astype(bool)                     # (n_cells, all nodes)
    is_class = np.array([np.asarray(labels) == class_id for class_id in class_ids])  # (n_classes, n_cells)

    nodes = []
    waiting = [(0, None, [])]                       # (node id in the tree, position of the parent, path from the root)
    while waiting:
        node_id, parent, path = waiting.pop()
        is_end = _is_leaf(fitted, node_id)
        purity, share_found = metrics[node_id] if is_end else (None, None)
        conditions = _shorten_path(path)
        steps, passed = gating_steps(values, conditions)
        nodes.append({
            "parent": parent, "split": _shorten_path(path[-1:])[0] if path else None,
            "conditions": conditions, "steps": steps, "passed": passed.tolist(),
            "cells": (is_class & is_in_node[:, node_id]).sum(axis=1).tolist(),
            "class": str(tree.classes_[np.argmax(fitted.value[node_id])]) if is_end else None,
            "purity": purity, "yield": share_found})
        if not is_end:
            position = len(nodes) - 1
            antibody = tree.feature_names_in_[fitted.feature[node_id]]
            threshold = float(fitted.threshold[node_id]) + DEFAULT_SHIFT             # in normal values
            # The last one added is the next one visited: the cells above the threshold come first
            waiting.append((fitted.children_left[node_id], position, path + [(antibody, "<=", threshold)]))
            waiting.append((fitted.children_right[node_id], position, path + [(antibody, ">", threshold)]))
    return nodes


# ================================================================ the website: sampled cells
def load_panel_cells(content: bytes) -> dict:
    """Read the server's sample of cells (GET /api/panelcells; ImmunoPhenoDB, flask-api/app/panel_cells.py).

    Parameters
    ----------
    content : bytes, the server's answer (json, also gzip-compressed)

    Returns
    -------
    dict
        "values"      : pd.DataFrame, (n_cells, n_antibodies), float32, NaN = not measured; columns "AB_1 (CD3)"
        "cell_type", "experiment" : np.ndarray of int, (n_cells,), positions in the lists below
        "weight"      : np.ndarray, (n_cells,), number of database cells that a sampled cell stands for
        "cell_types"  : [[idCL, label]], "experiments" : [[idExperiment, idBTO]], "antibodies" : [[id, target, clone]]
        "families"    : {CL id: [name, [positions in "cell_types"]]}, parent types such as "lymphocyte" included
    """
    data = json.loads(gzip.decompress(content) if content[:2] == b"\x1f\x8b" else content)
    blocks = data.pop("blocks")
    cell_type = np.concatenate([np.array(block["cell_type"], dtype=int) for block in blocks])
    experiment = np.repeat(np.arange(len(blocks)), [len(block["cell_type"]) for block in blocks])

    values = np.full((len(cell_type), len(data["antibodies"])), np.nan, dtype=np.float32)
    first_row = 0
    for block in blocks:
        n_cells = len(block["cell_type"])
        stored = np.frombuffer(base64.b64decode(block["values"]), dtype=np.uint8).reshape(-1, n_cells).T
        values[first_row:first_row + n_cells, block["antibody"]] = np.where(
            stored == data["missing"], np.nan, stored * data["value_step"])
        first_row += n_cells

    group_size = np.zeros((len(data["cell_types"]), len(data["experiments"])))
    for type_position, experiment_position, n_cells in data.pop("group_sizes"):
        group_size[type_position, experiment_position] = n_cells
    n_sampled = np.zeros_like(group_size)
    np.add.at(n_sampled, (cell_type, experiment), 1)

    columns = [f"{id_antibody} ({target})" for id_antibody, target, _clone in data["antibodies"]]
    return {**data, "values": pd.DataFrame(values, columns=columns), "cell_type": cell_type, "experiment": experiment,
            "weight": group_size[cell_type, experiment] / n_sampled[cell_type, experiment]}


def _draw_cells(cells: dict, is_member: np.ndarray, n_cells: int, generator) -> np.ndarray:
    """Draw about `n_cells` of the cells `is_member`, the cell types in their proportions in the database, but at least
    MIN_CELLS_PER_TYPE of each.

    Returns
    -------
    np.ndarray of int, (n_drawn,), sorted positions of the drawn cells
    """
    rows = np.flatnonzero(is_member)
    cell_type, weight = cells["cell_type"][rows], cells["weight"][rows]
    drawn = []
    for position in np.unique(cell_type):
        of_type = cell_type == position
        wanted = max(MIN_CELLS_PER_TYPE, math.ceil(n_cells * weight[of_type].sum() / weight.sum()))
        n_drawn = min(wanted, of_type.sum())
        drawn.append(generator.choice(rows[of_type], n_drawn, replace=False, p=weight[of_type] / weight[of_type].sum()))
    return np.sort(np.concatenate(drawn)) if drawn else rows


def sampled_reference(cells: dict, target_ids: list, background_ids: list = (), tissue_ids: list = None,
                      n_cells: int = CELLS_PER_GROUP, seed: int = 0) -> pd.DataFrame:
    """The cells of one question, in the format of prepare_reference().

    Parameters
    ----------
    cells : dict, from load_panel_cells()
    target_ids, background_ids : CL ids, subtypes included; no background = every other cell type
    tissue_ids : BTO ids; None or empty = all tissues
    n_cells : int, about this many target cells, and as many background cells

    Returns
    -------
    pd.DataFrame, (n_drawn, n_antibodies + 3)

    Raises
    ------
    ValueError (the text is shown to the website's visitor)
    """
    families = {cl_id: set(cells["families"][cl_id][1]) for cl_id in [*target_ids, *background_ids]}
    # A cell type below two targets belongs to the more specific one, e.g. targets "T cell" and "regulatory T cell"
    target_of_type = {}
    for cl_id in sorted(target_ids, key=lambda cl_id: -len(families[cl_id])):
        target_of_type.update(dict.fromkeys(families[cl_id], cl_id))
    background = set().union(*(families[cl_id] for cl_id in background_ids)) if background_ids else set(
        range(len(cells["cell_types"])))
    background -= set(target_of_type)

    in_tissue = np.array([not tissue_ids or tissue in tissue_ids for _, tissue in cells["experiments"]])
    allowed = in_tissue[cells["experiment"]]
    is_target = allowed & np.isin(cells["cell_type"], list(target_of_type))
    is_background = allowed & np.isin(cells["cell_type"], list(background))
    if not is_background.any():
        raise ValueError("No background cells are left: every background cell type is part of your target, or has no "
                         "cells in these tissues.")

    generator = np.random.default_rng(seed)
    target_rows = _draw_cells(cells, is_target, n_cells, generator)
    classes = np.array([target_of_type[position] for position in cells["cell_type"][target_rows]])
    for cl_id in target_ids:
        if not (classes == cl_id).any():
            raise ValueError(f'"{cells["families"][cl_id][0]}" has no cells of its own here. Remove it, or choose more tissues.')

    background_rows = _draw_cells(cells, is_background, n_cells, generator)
    rows = np.concatenate([target_rows, background_rows])
    reference = cells["values"].iloc[rows].dropna(axis="columns", how="all").astype(float)
    ids = np.array([cl_id for cl_id, _label in cells["cell_types"]])
    reference["idCL"] = np.concatenate([classes, ids[cells["cell_type"][background_rows]]])
    reference["idExperiment"] = cells["experiment"][rows]
    reference["background"] = np.arange(len(rows)) >= len(target_rows)
    return reference


def design_panel(cells: dict, target_ids: list, background_ids: list = (), tissue_ids: list = None, panel_size: int = 10,
                 merge_option: int = MERGE_BY_CLONE, n_cells: int = CELLS_PER_GROUP) -> dict:
    """All steps for the website, as plain values (json).

    Parameters
    ----------
    cells : dict, from load_panel_cells()
    target_ids, background_ids, tissue_ids, n_cells : see sampled_reference()
    panel_size : int, number of antibodies; fewer if no tree uses exactly this many
    merge_option : int, MERGE_BY_CLONE, MERGE_BY_TARGET or NO_MERGE

    Returns
    -------
    dict
        "antibodies" : list of dict, the most important first: name ("AB_1 (CD3)_AB_2 (CD3)"), target, ids (list),
                       importance (the shares add up to 1), measured (share of the cells with a measured value)
        "classes"    : list of dict: id (CL id or "Other"), label, cells (used cells)
        "levels"     : [[mean value of the class]], (n_antibodies, n_classes)
        "nodes"      : the decision tree, from tree_nodes()
        "gates"      : list of int, positions in "nodes" of the end points, highest yield first
        "cells"      : the used cells, for the gating plots: class ([position in "classes"], (n_cells,)) and
                       values ([[value]], (n_antibodies, n_cells))
        "candidates" : int, antibodies that the tree could choose from

    Raises
    ------
    ValueError, if there is no panel (the text is shown to the website's visitor)
    """
    reference = sampled_reference(cells, target_ids, background_ids, tissue_ids, n_cells)
    group_column = {MERGE_BY_CLONE: 2, MERGE_BY_TARGET: 1}.get(merge_option)
    antibody_groups = None if group_column is None else {
        f"{row[0]} ({row[1]})": row[group_column] for row in cells["antibodies"]}
    prepared = prepare_reference(reference, antibody_groups)
    shifted = subtract_shift(prepared)
    data, label = shifted.drop(columns="idCL"), shifted["idCL"]
    lost = [cells["families"][cl_id][0] for cl_id in target_ids if not (label == cl_id).any()]
    if lost or not (label == OTHER).any():
        raise ValueError(f'Too few antibodies were measured on both groups to compare them '
                         f'({", ".join(lost) or "background"} was lost). Try another background or more tissues.')

    tree = fit_panel_tree(data, label, panel_size, allow_fewer=True)
    if tree is None:
        raise ValueError(f"No panel with up to {panel_size} antibodies was found. Try another number of antibodies.")
    _prune_tree(tree.tree_)

    class_ids = [*[cl_id for cl_id in target_ids], OTHER]
    importance = feature_importance(tree)["importance"]
    # Which columns each merged name stands for. Not read from the name: an id can also look like "LOCAL_IgA"
    column_groups = ([[column] for column in reference.columns] if antibody_groups is None
                     else _get_column_groups(antibody_groups, reference))
    columns_of_name = {"_".join(group): group for group in column_groups}
    antibodies = []
    for name, share in importance.items():
        columns = columns_of_name[name]
        antibodies.append({
            "name": name, "ids": [column.split(" (")[0] for column in columns], "target": columns[0].split(" (", 1)[1][:-1], "importance": float(share),
            "measured": float(reference.loc[prepared.index, columns].notna().any(axis=1).mean())})

    nodes = tree_nodes(tree, data, prepared, label, class_ids)
    end_points = [position for position, node in enumerate(nodes) if node["class"] is not None]

    means = prepared.groupby("idCL")[list(importance.index)].mean()                    # (n_classes, panel_size)
    return {
        "antibodies": antibodies,
        "classes": [{"id": class_id, "label": "Background" if class_id == OTHER else cells["families"][class_id][0],
                     "cells": int((label == class_id).sum())} for class_id in class_ids],
        "levels": [[float(means.loc[class_id, name]) for class_id in class_ids] for name in importance.index],
        "nodes": nodes,
        "gates": sorted(end_points, key=lambda position: -nodes[position]["yield"]),
        "cells": {"class": [class_ids.index(class_id) for class_id in label],
                  "values": [prepared[name].round(2).tolist() for name in importance.index]},
        "candidates": data.shape[1],
    }
