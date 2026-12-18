"""A record of every model request: what it was for, which model answered, whether it did, and the tokens it used.

One JSON line per request that went to a model, appended to usage.jsonl in the data folder (store.DATA, with the papers
and out/; TEXTFOLD_USAGE_LOG names the file instead, for tests). A reply kept in the cache is not a request
and writes no line; a request that failed writes one with ok false (and no tokens). summary() reads the file back for
the usage page: totals, by task, by paper, and the newest calls.
"""
import datetime
import json
import os
import threading
from collections import OrderedDict
from pathlib import Path

_LOCK = threading.Lock()
_LOCAL = threading.local()
_CACHE = OrderedDict()   # (file state, args) -> summary; a changed log (size or mtime) misses
_CACHE_LOCK = threading.Lock()
_CACHE_MAX = 8

FIELDS = ("input", "output", "cache_read", "cache_write", "reasoning", "total", "cost")
SUM_FIELDS = ("input", "output", "cache_read", "cache_write", "reasoning", "total", "cost", "seconds")


def log_path():
    """The usage log: TEXTFOLD_USAGE_LOG when set (tests), else usage.jsonl in the data folder (store.DATA)."""
    env = os.environ.get("TEXTFOLD_USAGE_LOG")
    if env:
        return Path(env)
    from . import store
    return store.DATA / "usage.jsonl"


def now():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def set(u):
    """What a backend found for the usage of the call under way on this thread, read by llm.call as it returns."""
    _LOCAL.usage = u


def take():
    """The usage llm.call's last request on this thread set, cleared so the next request starts empty."""
    u = getattr(_LOCAL, "usage", None)
    _LOCAL.usage = None
    return u


def _int(v):
    return v if isinstance(v, int) and not isinstance(v, bool) else None


def _num(v):
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def normalized(**kw):
    return {k: kw.get(k) for k in FIELDS}


def openai_usage(d):
    """The usage of an OpenAI-compatible reply as TextFold records it; {} when the reply carries none."""
    u = d.get("usage") if isinstance(d, dict) else None
    if not isinstance(u, dict):
        return {}
    det = u.get("prompt_tokens_details") if isinstance(u.get("prompt_tokens_details"), dict) else {}
    cdet = u.get("completion_tokens_details") if isinstance(u.get("completion_tokens_details"), dict) else {}
    cache = det.get("cached_tokens")
    if cache is None:
        cache = u.get("prompt_cache_hit_tokens")   # DeepSeek's name for the same count
    return normalized(input=_int(u.get("prompt_tokens")), output=_int(u.get("completion_tokens")),
                      cache_read=_int(cache), reasoning=_int(cdet.get("reasoning_tokens")),
                      total=_int(u.get("total_tokens")), cost=_num(u.get("cost")))


def anthropic_usage(u, cost=None):
    """The usage of an Anthropic reply (the API's message or Claude Code's result) as TextFold records it.
    Accepts a dict (Claude Code) or the SDK's usage object."""
    if u is None:
        return normalized(cost=_num(cost)) if cost is not None else {}
    get = u.get if isinstance(u, dict) else (lambda k: getattr(u, k, None))
    i, o = _int(get("input_tokens")), _int(get("output_tokens"))
    cr, cw = _int(get("cache_read_input_tokens")), _int(get("cache_creation_input_tokens"))
    total = None if i is None or o is None else i + o + (cr or 0) + (cw or 0)
    return normalized(input=i, output=o, cache_read=cr, cache_write=cw, total=total, cost=_num(cost))


def pi_usage(u, cost=None):
    """The usage of Pi's last assistant message as TextFold records it."""
    if not isinstance(u, dict):
        return normalized(cost=_num(cost)) if cost is not None else {}
    c = u.get("cost") if isinstance(u.get("cost"), dict) else {}
    if c.get("total") is not None:
        cost = c.get("total")
    return normalized(input=_int(u.get("input")), output=_int(u.get("output")), cache_read=_int(u.get("cacheRead")),
                      cache_write=_int(u.get("cacheWrite")), total=_int(u.get("totalTokens")), cost=_num(cost))


def append(rec):
    """One record as a line; a failure to write it never stops the call that was made."""
    try:
        f = log_path()
        f.parent.mkdir(parents=True, exist_ok=True)
        line = json.dumps(rec, ensure_ascii=False, separators=(",", ":")) + "\n"
        with _LOCK, open(f, "a", encoding="utf-8") as fp:
            fp.write(line)
    except OSError:
        pass


def _blank():
    return {"calls": 0, "ok": 0, "failed": 0, **{k: 0 for k in SUM_FIELDS}}


def _add(b, r):
    b["calls"] += 1
    if r.get("ok"):
        b["ok"] += 1
    else:
        b["failed"] += 1
    for k in SUM_FIELDS:
        v = r.get(k)
        if isinstance(v, (int, float)) and not isinstance(v, bool):
            b[k] += v


def records():
    try:
        lines = log_path().read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    out = []
    for line in lines:
        try:
            r = json.loads(line)
        except ValueError:
            continue   # (half a line from a process that died writing it)
        if isinstance(r, dict):
            out.append(r)
    return out


def _log_state(path):
    try:
        st = os.stat(path)
        return (str(path), st.st_size, st.st_mtime_ns)
    except OSError:
        return (str(path), None, None)


def summary(recent=50, task=None, paper=None, since=None):
    """All records added up (only those of one task, one paper, or at or after since: an ISO date or UTC time), as
    totals, by task, by paper (where one is named), and the newest calls first. Summaries are cached by the log file's
    state (path, size, mtime): the same request on an unchanged log is returned at once, and entries for a path are
    dropped when its file changes."""
    state = _log_state(log_path())
    key = (state, recent, task, paper, since)
    with _CACHE_LOCK:
        hit = _CACHE.get(key)
        if hit is not None:
            _CACHE.move_to_end(key)
            return hit
    recs = records()
    if task:
        recs = [r for r in recs if (r.get("task") or "unknown") == task]
    if paper:
        recs = [r for r in recs if str(r.get("paper") or "") == paper]
    if since:
        recs = [r for r in recs if (r.get("at") or "") >= since]
    totals, by_task, by_paper = _blank(), {}, {}
    for r in recs:
        _add(totals, r)
        _add(by_task.setdefault(r.get("task") or "unknown", _blank()), r)
        paper = r.get("paper")
        if paper:
            _add(by_paper.setdefault(str(paper), _blank()), r)
    for b in [totals, *by_task.values(), *by_paper.values()]:
        b["cost"] = round(b["cost"], 6)
        b["seconds"] = round(b["seconds"], 2)
    out = {"totals": totals, "by_task": by_task, "by_paper": by_paper, "recent": list(reversed(recs[-recent:]))}
    with _CACHE_LOCK:
        for k in [k for k in _CACHE if k[0][0] == state[0] and k[0] != state]:
            del _CACHE[k]
        _CACHE[key] = out
        _CACHE.move_to_end(key)
        while len(_CACHE) > _CACHE_MAX:
            _CACHE.popitem(last=False)
    return out
