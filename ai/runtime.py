"""Explicit local SLM candidate client for offline runtime experiments."""

import json
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

from .common import MODE
from .datamate import validate_plan


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def runtime_status():
    registry = json.loads(Path(__file__).with_name("model_registry.json").read_text(encoding="utf-8"))
    return {
        "active_mode": MODE,
        "registry_entry": registry["active"],
        "checkpoint_required": False,
        "candidates": [
            {"id": entry["id"], "status": entry["status"]}
            for entry in registry["entries"]
            if entry["status"] == "CANDIDATE"
        ],
    }


def local_candidate(endpoint, model, messages, timeout=4.0):
    uri = urlsplit(endpoint)
    if (
        uri.scheme != "http"
        or uri.hostname not in {"127.0.0.1", "::1"}
        or uri.username
        or uri.password
        or not uri.port
        or uri.path != "/v1/chat/completions"
        or uri.query
        or uri.fragment
        or not 0 < timeout <= 10
    ):
        raise ValueError("endpoint must be an explicit loopback model server with a bounded timeout")
    if not 1 <= len(messages) <= 4 or not all(
        message.get("role") in {"system", "user", "assistant"}
        and isinstance(message.get("content"), str)
        and len(message["content"]) <= 6000
        for message in messages
    ):
        raise ValueError("invalid local prompt bounds")
    request = Request(
        endpoint,
        data=json.dumps({"model": model, "messages": messages, "temperature": 0, "max_tokens": 640}).encode(
            "utf-8"
        ),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with build_opener(ProxyHandler({}), _NoRedirect()).open(request, timeout=timeout) as response:
            data = response.read(32_769)
        if len(data) > 32_768:
            raise ValueError("oversized model response")
        text = json.loads(data)["choices"][0]["message"]["content"]
        candidate = json.loads(text)
        if not isinstance(candidate, dict):
            raise TypeError("expected an object")
        return {"status": "candidate", "mode": "local_slm", "plan_or_assessment": candidate}
    except (OSError, ValueError, KeyError, TypeError, IndexError):
        return {"status": "unavailable", "mode": MODE, "plan_or_assessment": None}


def validated_candidate_plan(candidate, snapshot, allowed_scope_ids=None):
    if candidate.get("status") != "candidate":
        return None
    try:
        payload = candidate["plan_or_assessment"]
        if not isinstance(payload, dict) or payload.get("status") != "ok":
            return None
        return validate_plan(payload.get("plan"), snapshot, allowed_scope_ids)
    except (KeyError, ValueError):
        return None
