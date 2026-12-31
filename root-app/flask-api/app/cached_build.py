"""Results that are built from the live database once, kept in Redis, and built again after the database has changed.

Used by ontology_page.py and panel_cells.py. The cache key holds a fingerprint of the database: a changed database asks
for a key that does not exist yet, so the first visitor after a change gets (and waits for) a new result. No timer and
no command is needed.
"""

from __future__ import annotations   # bytes | None hints on Python 3.8 (the flask image)

from typing import Callable

import redis

from .database_overview import redis_client


def _saved(cache_key: str) -> bytes | None:
    """The finished result, or None (also when Redis does not answer)."""
    try:
        return redis_client.get(cache_key)
    except redis.RedisError:
        return None


def cached_build(cache_key: str, build: Callable[[], bytes], keep_seconds: int, lock_seconds: int) -> bytes:
    """The saved result of this key; without one, build it and save it.

    Parameters
    ----------
    cache_key : str, must hold a fingerprint of everything that the result depends on
    build : function without parameters, returns the result
    keep_seconds : int, how long Redis keeps the result
    lock_seconds : int, longer than a build takes: one visitor builds, the others wait at most this long for the result

    Returns
    -------
    bytes, the result; also without Redis (then every visitor builds it)
    """
    result = _saved(cache_key)
    if result is not None:
        return result

    # Several visitors may arrive right after a change: one builds, the others wait and take its result
    lock = redis_client.lock(f"{cache_key}:lock", timeout=lock_seconds, blocking_timeout=lock_seconds)
    try:
        is_locked = lock.acquire()
    except redis.RedisError:
        is_locked = False
    try:
        result = _saved(cache_key)
        if result is None:
            result = build()
            try:
                redis_client.set(cache_key, result, ex=keep_seconds)
            except redis.RedisError:
                pass                                             # the result is still correct without a cache
    finally:
        if is_locked:
            try:
                lock.release()
            except redis.RedisError:
                pass                                             # the lock ends by itself (lock_seconds)
    return result
