"""Devin automation Preflight script: poll Fo for new call activity and start a review per new item.

Runs on a schedule (every 5 min, Dec 8 2026 9:00-13:00 CT). Emits one item per new Fo voice call
conversation, plus one item whenever the availability chat gets new turns. Needs WAJO_API_KEY.
"""
import json
import os
import urllib.request
from datetime import datetime, timezone

FO = "https://mcp.api.wajo.ai/fo"
WINDOW_START = "2026-12-08T14:45:00Z"
WINDOW_END = "2026-12-08T22:00:00Z"
CHAT_TITLE_HINT = "availability"


def rpc_session():
    headers = {
        "X-API-Key": os.environ["WAJO_API_KEY"].strip(),
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
    }
    counter = {"id": 0}

    def post(method, params=None, notify=False):
        body = {"jsonrpc": "2.0", "method": method}
        if params is not None:
            body["params"] = params
        if not notify:
            counter["id"] += 1
            body["id"] = counter["id"]
        req = urllib.request.Request(FO, data=json.dumps(body).encode(), headers=headers, method="POST")
        with urllib.request.urlopen(req, timeout=45) as resp:
            if resp.headers.get("Mcp-Session-Id"):
                headers["Mcp-Session-Id"] = resp.headers["Mcp-Session-Id"]
            text = resp.read().decode()
        if notify:
            return None
        msgs = []
        if "text/event-stream" in (resp.headers.get("Content-Type") or "") or text.lstrip().startswith(("data:", "event:")):
            for event in text.split("\n\n"):
                data = "\n".join(l[5:].lstrip() for l in event.splitlines() if l.startswith("data:"))
                if data:
                    try:
                        msgs.append(json.loads(data))
                    except ValueError:
                        pass
        else:
            msgs = [json.loads(text)]
        msg = next((m for m in msgs if m.get("id") == body["id"]), msgs[-1] if msgs else {})
        if "error" in msg:
            raise RuntimeError(f"{method}: {msg['error']}")
        return msg.get("result", {})

    post("initialize", {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "care-swipe-preflight", "version": "1"}})
    post("notifications/initialized", notify=True)

    def call(name, args):
        result = post("tools/call", {"name": name, "arguments": args})
        if result.get("structuredContent") is not None:
            return result["structuredContent"]
        return json.loads("".join(p.get("text", "") for p in result.get("content", [])) or "{}")

    return call


def main():
    with open(os.environ["EVENT_FILE"]) as f:
        event = json.load(f)
    received = event.get("received_at") or ""
    if isinstance(received, (int, float)):
        received = datetime.fromtimestamp(received / 1000 if received > 1e12 else received, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    elif received:
        received = datetime.fromisoformat(str(received).replace("Z", "+00:00")).astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    payload = event.get("payload") or {}
    is_webhook = "webhook" in str(event.get("event_type", "")) or "webhook" in str(event.get("source", ""))
    with open(os.environ["STATE_FILE"]) as f:
        state = json.load(f)
    out = {"items": []}
    if is_webhook and payload.get("type") == "webhook.test":
        out = {"run": True, "reason": "Wajo webhook test"}
    elif not is_webhook and received and not (WINDOW_START <= received <= WINDOW_END):
        out = {"run": False, "reason": f"outside call window ({received})"}
    else:
        call = rpc_session()
        convs = call("list_fo_conversations", {}).get("conversations", [])
        seen = set(state.get("seen_voice", []))
        for c in convs:
            if c.get("channel") == "voice" and c.get("startedAt", "") >= WINDOW_START and c["conversationId"] not in seen:
                out["items"].append({"id": f"voice-{c['conversationId']}", "title": f"Review call: {c.get('title', '')}", "conversationId": c["conversationId"]})
                seen.add(c["conversationId"])
        chat = next((c for c in convs if c.get("channel") == "chat" and CHAT_TITLE_HINT in c.get("title", "").lower()), None)
        if chat:
            turns = call("get_fo_conversation", {"conversationId": chat["conversationId"]}).get("turns", [])
            if len(turns) > state.get("chat_turns", 0):
                out["items"].append({"id": f"chat-{chat['conversationId']}-{len(turns)}", "title": "Fo posted an update in the availability chat", "conversationId": chat["conversationId"]})
                state["chat_turns"] = len(turns)
        hook_conv = (payload.get("reply") or payload.get("message") or {}).get("conversationId")
        if is_webhook and hook_conv and not any(i.get("conversationId") == hook_conv for i in out["items"]):
            run_id = (payload.get("reply") or {}).get("runId", payload.get("id", ""))
            out["items"].append({"id": f"hook-{hook_conv}-{run_id}", "title": "Review conversation from Wajo webhook", "conversationId": hook_conv})
        out["items"] = out["items"][:10]
        state["seen_voice"] = sorted(seen)[-200:]
    with open(os.environ["OUTPUT_FILE"], "w") as f:
        json.dump(out, f)
    with open(os.environ["STATE_FILE"], "w") as f:
        json.dump(state, f)


if __name__ == "__main__":
    main()
