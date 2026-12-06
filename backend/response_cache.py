"""Short-TTL in-memory cache for expensive authenticated government aggregate reads."""
from __future__ import annotations

import copy
import threading
import time
from typing import Any, Callable, Tuple

_lock = threading.Lock()
_entries: dict[tuple[int, Tuple[Any, ...]], tuple[float, Any]] = {}
_generation: int = 0
_MAX_ENTRIES = 256


def invalidate_gov_read_cache() -> None:
    """Drop all cached government aggregate reads immediately after a mutation."""
    global _generation
    with _lock:
        _generation += 1
        _entries.clear()


def user_cache_scope(user: Any) -> Tuple[Any, ...]:
    """Build a strict per-user authorization scope key."""
    return (
        getattr(user, "id", None),
        getattr(user, "role", None),
        getattr(user, "district_id", None),
        bool(getattr(user, "emergency_access_active", False)),
    )


def cached_gov_read(
    scope_key: Tuple[Any, ...],
    ttl_seconds: float,
    compute_fn: Callable[[], Any],
) -> Any:
    """
    Read-through TTL cache scoped by authorization identity and mutation generation.
    Callers MUST authenticate and enforce RBAC before invoking this helper.
    """
    now = time.monotonic()
    with _lock:
        gen = _generation
        full_key = (gen, scope_key)
        hit = _entries.get(full_key)
        if hit is not None:
            expires_at, value = hit
            if expires_at > now:
                return copy.deepcopy(value)
            _entries.pop(full_key, None)

    result = compute_fn()
    snapshot = copy.deepcopy(result)

    with _lock:
        if _generation == gen:
            if len(_entries) >= _MAX_ENTRIES:
                # Evict oldest entry (Python dicts preserve insertion order).
                oldest_key = next(iter(_entries), None)
                if oldest_key is not None:
                    _entries.pop(oldest_key, None)
            _entries[(gen, scope_key)] = (time.monotonic() + ttl_seconds, snapshot)

    return result
