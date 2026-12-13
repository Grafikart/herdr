"""Read local Codex rollouts and return only the metadata or patches used by the panel."""

import json
import os
import re
import sys
from pathlib import Path

SESSION_ID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
ROOT = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")


def records(stream):
    for line in stream:
        try:
            yield json.loads(line)
        except ValueError:
            continue  # Codex may still be writing the final line.


def conversations(cwd):
    root = Path(cwd).resolve()
    candidates = []
    for path in (ROOT / "sessions").glob("*/*/*/rollout-*.jsonl"):
        try:
            candidates.append((path.stat().st_mtime, path))
        except OSError:
            continue

    result = []
    seen = set()
    for _, path in sorted(candidates, reverse=True):
        try:
            with path.open(encoding="utf-8", errors="replace") as stream:
                metadata = next(records(stream), {}).get("payload", {})
                session = metadata.get("id", "")
                folder = metadata.get("cwd")
                if not SESSION_ID.fullmatch(session) or session in seen or not folder:
                    continue
                folder = Path(folder).resolve()
                if folder != root and folder not in root.parents:
                    continue
                if isinstance(metadata.get("source"), dict) and "subagent" in metadata["source"]:
                    continue
        except OSError:
            continue

        seen.add(session)
        result.append({"id": session, "timestamp": metadata.get("timestamp", "")})
        if len(result) == 30:
            break

    titles = {}
    try:
        with (ROOT / "session_index.jsonl").open(encoding="utf-8") as stream:
            for entry in records(stream):
                if entry.get("id") in seen and isinstance(entry.get("thread_name"), str):
                    titles[entry["id"]] = entry["thread_name"].splitlines()[:1]
    except OSError:
        pass
    for session in result:
        title = titles.get(session["id"])
        session["title"] = title[0][:140] if title else ""
    return result


def changes(session):
    if not SESSION_ID.fullmatch(session):
        return {"error": "Invalid Codex conversation ID."}
    path = next((ROOT / "sessions").glob(f"*/*/*/rollout-*-{session}.jsonl"), None)
    if path is None:
        return {"error": "This conversation has no local Codex transcript."}
    files = []
    turns = []
    with path.open(encoding="utf-8", errors="replace") as stream:
        for record in records(stream):
            event = record.get("payload", {})
            if record.get("type") != "event_msg":
                continue
            if event.get("type") == "task_started" and event.get("turn_id") not in turns:
                turns.append(event.get("turn_id"))
            if event.get("type") == "thread_rolled_back":
                # A rollback removes turns from the visible conversation.
                count = event.get("num_turns", 0)
                if isinstance(count, int) and count > 0:
                    removed = set(turns[-count:])
                    del turns[-count:]
                    files = [change for change in files if change["turn"] not in removed]
                continue
            item = event.get("item", {})
            patches = item.get("changes", {})
            if event.get("type") != "item_completed" or item.get("type") != "FileChange":
                continue
            if item.get("status") != "completed" or not isinstance(patches, dict):
                continue
            if event.get("turn_id") not in turns:
                turns.append(event.get("turn_id"))
            for index, (name, patch) in enumerate(patches.items()):
                kind = patch.get("type")
                move = patch.get("move_path")
                if kind == "update":
                    diff = patch.get("unified_diff", "")
                elif kind in ("add", "delete"):
                    sign = "+" if kind == "add" else "-"
                    diff = "\n".join(sign + line for line in patch.get("content", "").splitlines())
                else:
                    continue
                files.append({
                    "id": f"{item['id']}-{index}",
                    "turn": event.get("turn_id"),
                    "path": f"{name} → {move}" if move else name,
                    "kind": "move" if move else kind,
                    "preview": diff[:12000],
                    "truncated": len(diff) > 12000,
                })
    return {"changes": files[-150:][::-1], "limited": len(files) > 150}


if __name__ == "__main__":
    action, argument = sys.argv[1:]
    print(json.dumps(conversations(argument) if action == "list" else changes(argument), ensure_ascii=False))
