"""
Chrome DevTools Protocol (CDP) helpers for KittyV8.

Requires Chrome/Chromium started with a remote debugging port, e.g.:
  google-chrome --remote-debugging-port=9222
"""
from __future__ import annotations

import asyncio
import base64
import json
import urllib.error
import urllib.request
from typing import Any, Awaitable, Callable, Dict, List, Optional
from urllib.parse import quote

MAX_DATA_URL_BYTES = 1_500_000


class CDPError(RuntimeError):
    pass


def _http_get_json(url: str, timeout: float = 8.0) -> Any:
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


async def _run_blocking(func, *args, **kwargs):
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(None, lambda: func(*args, **kwargs))


async def cdp_fetch_targets(host: str, port: int) -> List[Dict[str, Any]]:
    """
    Fetch inspectable targets. Merge /json/list and /json: some Chromium/derivatives
    only expose the full tab set on one of the two endpoints.
    """
    host = (host or "127.0.0.1").strip() or "127.0.0.1"
    base = f"http://{host}:{port}"
    merged: List[Dict[str, Any]] = []
    seen: set[str] = set()
    last_error: Optional[Exception] = None

    for path in ("/json/list", "/json"):
        url = f"{base}{path}"
        try:
            data = await _run_blocking(_http_get_json, url)
        except urllib.error.URLError as exc:
            last_error = exc
            continue
        except Exception as exc:
            last_error = exc
            continue
        if not isinstance(data, list):
            continue
        for item in data:
            if not isinstance(item, dict):
                continue
            key = str(item.get("id") or "").strip()
            if not key:
                key = str(item.get("webSocketDebuggerUrl") or "").strip()
            if not key:
                continue
            if key in seen:
                continue
            seen.add(key)
            merged.append(item)

    if not merged:
        hint = f" ({last_error})" if last_error else ""
        raise CDPError(
            f"Cannot read DevTools JSON from {base}/json/list or {base}/json{hint}. "
            "Is Chrome running with --remote-debugging-port?"
        )
    return merged


def _is_page_level_devtools_target(item: Dict[str, Any]) -> bool:
    """True for normal tabs / webviews attachable via Page.* (not browser-wide target)."""
    ws = (item.get("webSocketDebuggerUrl") or "").strip()
    if not ws:
        return False
    ws_l = ws.replace("\\", "/").lower()
    if "devtools/browser" in ws_l:
        return False

    t = (item.get("type") or "").strip().lower()
    if t in ("page", "webview", "tab"):
        return True
    # Headless / variants sometimes omit type or use different casing; URL is authoritative.
    if "/devtools/page/" in ws_l:
        return True
    return False


def cdp_page_targets(targets: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    seen_ws: set[str] = set()
    for item in targets:
        if not isinstance(item, dict):
            continue
        if not _is_page_level_devtools_target(item):
            continue
        ws = (item.get("webSocketDebuggerUrl") or "").strip()
        if ws in seen_ws:
            continue
        seen_ws.add(ws)
        out.append(
            {
                "id": item.get("id", ""),
                "title": item.get("title", ""),
                "url": item.get("url", ""),
                "webSocketDebuggerUrl": ws,
                "targetType": item.get("type", ""),
            }
        )
    out.sort(key=lambda row: ((row.get("title") or "").lower(), row.get("url") or ""))
    return out


def validate_ws_debugger_url(url: str) -> str:
    u = (url or "").strip()
    if not u.startswith(("ws://", "wss://")):
        raise ValueError("webSocketDebuggerUrl must start with ws:// or wss://")
    return u


async def _cdp_with_session(ws_url: str, work: Callable[..., Awaitable[Any]], timeout: float = 45.0) -> Any:
    import websockets

    ws_url = validate_ws_debugger_url(ws_url)
    async with websockets.connect(
        ws_url,
        max_size=2**26,
        ping_interval=20,
        ping_timeout=20,
        close_timeout=5,
    ) as ws:
        seq = 0

        async def rpc(method: str, params: Optional[Dict[str, Any]] = None) -> Any:
            nonlocal seq
            seq += 1
            rid = seq
            await ws.send(json.dumps({"id": rid, "method": method, "params": params or {}}))
            while True:
                raw = await asyncio.wait_for(ws.recv(), timeout=timeout)
                msg = json.loads(raw)
                if msg.get("method"):
                    continue
                if msg.get("id") != rid:
                    continue
                if "error" in msg:
                    err = msg["error"]
                    raise CDPError(str(err.get("message", err)))
                return msg.get("result")

        await rpc("Runtime.enable", {})
        await rpc("Page.enable", {})
        return await work(rpc)


async def cdp_evaluate_expression(ws_url: str, expression: str, await_promise: bool = True) -> Dict[str, Any]:
    if not expression.strip():
        raise CDPError("Expression is empty.")

    async def body(rpc):
        return await rpc(
            "Runtime.evaluate",
            {
                "expression": expression,
                "returnByValue": True,
                "awaitPromise": await_promise,
                "userGesture": True,
            },
        )

    return await _cdp_with_session(ws_url, body)


def _html_to_data_url(html: str) -> str:
    raw = html.encode("utf-8")
    if len(raw) < 512_000:
        return "data:text/html;charset=utf-8," + quote(html, safe="")
    b64 = base64.b64encode(raw).decode("ascii")
    return "data:text/html;base64," + b64


async def cdp_navigate_html(ws_url: str, html: str) -> Dict[str, Any]:
    if not html.strip():
        raise CDPError("HTML is empty.")
    nav_url = _html_to_data_url(html)
    if len(nav_url) > MAX_DATA_URL_BYTES:
        raise CDPError(
            f"data: URL too large ({len(nav_url)} bytes, max {MAX_DATA_URL_BYTES}). "
            "Trim the document or load a smaller harness."
        )

    async def body(rpc):
        return await rpc("Page.navigate", {"url": nav_url})

    return await _cdp_with_session(ws_url, body)
