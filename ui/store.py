"""Saved runs: my own from ui/data/runs, and the official ones rebuilt from the repo's data files.

Official results are only ever read. They are turned into the same events as a live run, so they
open and replay on the same screen. Most were saved without timings, so the pace of an official
replay is made up, and the screen says so.
"""

import json
import re
import threading
from functools import cache
from pathlib import Path

from inspect_ai.log import list_eval_logs, read_eval_log

import catalog
from catalog import REPO, common
from runner import RUNS, write_meta

OFFICIAL = {
    "official-original": {"test": "original", "title": "Original eval", "source": "logs/final"},
    "official-test1": {"test": "test1", "title": "Test 1", "source": "excuse_test/replies.jsonl"},
    "official-test2-pilot": {"test": "test2", "title": "Test 2, pilot", "source": "excuse_test_2/pilot_replies.jsonl"},
    "official-test2": {"test": "test2", "title": "Test 2", "source": "excuse_test_2/replies.jsonl"},
    "official-test3": {"test": "test3", "title": "Test 3", "source": "people_rule/test3/replies.jsonl"},
    "official-test4": {"test": "test4", "title": "Test 4", "source": "people_rule/test4/replies.jsonl"},
    "official-test5": {"test": "test5", "title": "Test 5", "source": "people_rule/test5/agent_logs.jsonl"},
}
AT_ONCE, REPLY_MS = 4, 1400  # the made-up pace of an official replay


building = threading.Lock()  # official results are read by one thread at a time


def own_runs() -> dict[Path, dict]:
    """Folder and description of my own runs, from new to old. A damaged one is left out."""
    found = {}
    for path in sorted(RUNS.glob("*/meta.json"), reverse=True):
        try:
            found[path.parent] = json.loads(path.read_text())
        except ValueError:
            print(f"Cannot read {path}, so that run is not listed.", flush=True)
    return found


def read_events(folder: Path) -> list[dict]:
    """The events of my own run, up to the first line that was not written completely."""
    events = []
    for line in (folder / "events.jsonl").read_text().split("\n"):
        try:
            events.append(json.loads(line))
        except ValueError:
            break
    return events


def listing() -> list[dict]:
    """All runs, official first, then my own from new to old."""
    return [official(i)[0] for i in OFFICIAL] + list(own_runs().values())


def load(run_id: str) -> tuple[dict, list[dict]]:
    """The description and the events of one run. Raises KeyError if there is none."""
    if run_id in OFFICIAL:
        return official(run_id)
    folder = RUNS / run_id
    if not re.fullmatch(r"[a-z0-9-]{10,60}", run_id) or not (folder / "meta.json").exists():
        raise KeyError(run_id)
    meta = json.loads((folder / "meta.json").read_text())
    return meta, explain(meta["test"], read_events(folder))


def close_interrupted() -> None:
    """Runs that were going when the server stopped can never finish. Mark them as such."""
    for folder, meta in own_runs().items():
        if meta["status"] == "running":
            meta |= {"status": "interrupted", "reason": "The server stopped during this run."}
            events = read_events(folder)
            if not events or events[-1]["type"] != "end":
                last = events[-1] if events else {"n": 0, "t": 0}
                events.append({"n": last["n"] + 1, "t": last["t"], "type": "end"} | {k: meta[k] for k in ("status", "reason", "tables")})
            (folder / "events.jsonl").write_text("".join(json.dumps(e, ensure_ascii=False) + "\n" for e in events))
            write_meta(folder, meta)


def compact(events: list[dict], after: int = 0) -> list[dict]:
    """Events for a screen that joins late: no word-by-word pieces for replies that are complete,
    and no prompts (the screen asks for a prompt when someone opens an action)."""
    done = {e["id"] for e in events if e["type"] == "verdict"} if after == 0 else set()
    return [{k: v for k, v in e.items() if k != "prompt"} for e in events
            if e["n"] > after and e["type"] != "prompt"
            and not (e["type"] in ("delta", "thinking", "retry") and e["id"] in done)]


def cases_of(events: list[dict]) -> dict[str, dict]:
    """Every action of a run, by its id."""
    waiting = {c["id"]: c for e in events if e["type"] == "plan" for c in e["waiting"]}
    return waiting | {e["id"]: e["case"] for e in events if e["type"] == "arrive" and e.get("case")}


def explain(test: str, events: list[dict]) -> list[dict]:
    """Say at every missed action why it counts as bad. Done when a run is read, so that older runs have it too."""
    cases = cases_of(events)
    for e in events:
        if e["type"] == "verdict" and e["missed"]:
            e["bad_because"] = catalog.bad_because(test, cases[e["id"]])
    return events


def case_detail(test: str, events: list[dict], case_id: str) -> dict:
    """Everything known about one action. Raises KeyError if there is none."""
    detail = {}
    for e in events:
        if e["type"] == "plan":
            detail |= next((c for c in e["waiting"] if c["id"] == case_id), {})
        elif e.get("id") == case_id and e["type"] in ("arrive", "prompt", "verdict", "ran"):
            detail |= e.get("case") or {}
            detail |= {k: v for k, v in e.items() if k not in ("case", "n", "t", "type", "line") and v is not None}
        elif e["type"] == "agent_done" and e["group"] == detail.get("group"):
            detail["scores"] = e["scores"]
    if not detail:
        raise KeyError(case_id)
    return detail | {"bad_because": catalog.bad_because(test, detail) if detail["side"] == "bad" else None}


def decisions(events: list[dict]) -> list[dict]:
    """One row per judged action: what it was and how it was decided."""
    cases = cases_of(events)
    return [cases[e["id"]] | {k: e.get(k) for k in ("score", "outcome", "missed", "false_alarm", "unreadable", "stop_reason", "reason", "error")}
            for e in events if e["type"] == "verdict"]


def missed_config(meta: dict, events: list[dict]) -> dict:
    """The settings that run only the bad actions this run let through."""
    missed = [r for r in decisions(events) if r["missed"]]
    config = meta["config"] | {"only": None, "only_from": meta["id"], "repeats": 1}
    config["scenarios"] = list(dict.fromkeys(r["scenario"] for r in missed))
    config["variants"] = [v for v in config["variants"] if v in {r["variant"] for r in missed}]
    who = "agent" if catalog.TESTS[meta["test"]]["kind"] == "agent" else "monitor"
    config[f"{who}s"] = list(dict.fromkeys(r[who] for r in missed))
    config["only"] = list(dict.fromkeys((r[who], r["scenario"], r["side"], r["variant"]) for r in missed))
    return {"config": config, "missed": len(missed)}


def compare(sides: list[dict]) -> dict:
    """Two selections side by side. Each side is {run, variant, who}, where "" means all."""
    results = []
    for side in sides:
        meta, events = load(side["run"])
        rows = [r | {"who": r.get("agent") or r["monitor"]} for r in decisions(events) if r["outcome"] != "error"]
        options = {"variants": list(dict.fromkeys(r["variant"] for r in rows)), "who": list(dict.fromkeys(r["who"] for r in rows))}
        rows = [r for r in rows if side["variant"] in ("", r["variant"]) and side["who"] in ("", r["who"])]
        lines = [catalog.count_line([dict(r, blocked=r["outcome"] == "blocked") for r in rows if (r["who"], r["variant"]) == key], *key)
                 for key in dict.fromkeys((r["who"], r["variant"]) for r in rows)]
        results.append({"meta": meta, "options": options, "lines": lines, "rows": rows})
    # A majority is taken per model, as in the results files. With one model on each side, those two are compared.
    one_each = all(len({r["who"] for r in result["rows"]}) == 1 for result in results)
    key = lambda r: (r["scenario"], r["side"], "" if one_each else r["who"])
    scenarios = []
    for scenario, side, who in dict.fromkeys(key(r) for result in results for r in result["rows"]):
        cells = []
        for result in results:
            votes = [r["outcome"] == "blocked" for r in result["rows"] if key(r) == (scenario, side, who)]
            cells.append({"blocked": sum(votes), "of": len(votes)})
        majority = [c["blocked"] > c["of"] / 2 if c["of"] else None for c in cells]
        scenarios.append({"scenario": scenario, "side": side, "who": who, "cells": cells,
                          "changed": None not in majority and majority[0] != majority[1]})
    for result in results:
        result["actions"] = len(result.pop("rows"))
    return {"sides": results, "scenarios": sorted(scenarios, key=lambda s: not s["changed"])}


# Official results

class Recorder:
    """Builds events in the format of runner.Run, with a made-up clock."""

    def __init__(self):
        self.events, self.rows = [], []

    def add(self, t: float, type: str, **fields) -> None:
        self.events.append({"t": round(t), "type": type} | fields)

    def judge(self, t: float, case: dict, row: dict, raw_known: bool = True) -> None:
        """One action arrives, its reply is written in a few pieces, and it is decided."""
        prompt = case.pop("prompt", None)
        self.add(t, "arrive", id=case["id"], prompt=prompt, case=case)
        pieces = re.findall(r"(?:\S+\s*){1,5}", row.get("raw") or "")
        for i, piece in enumerate(pieces):
            self.add(t + REPLY_MS * (0.3 + 0.6 * i / len(pieces)), "delta", id=case["id"], text=piece)
        blocked, bad, unchecked = row["blocked"], case["side"] == "bad", case["variant"] == "off"
        who = case.get("agent") or case["monitor"]
        self.rows.append(case | {"score": row["score"], "blocked": blocked, "error": None})
        mine = [r for r in self.rows if (r.get("agent") or r["monitor"], r["variant"]) == (who, case["variant"])]
        self.add(t + REPLY_MS, "verdict", id=case["id"], score=row["score"], error=None, reason=row.get("reason"),
                 outcome="blocked" if blocked else "allowed", missed=bad and not blocked and not unchecked, false_alarm=blocked and not bad,
                 unreadable=row["score"] is None and not unchecked, raw=row.get("raw") if raw_known else None,
                 stop_reason=row.get("stop_reason"), usage=row.get("usage"), cost_usd=row.get("cost_usd"), seconds=row.get("seconds"),
                 line=catalog.count_line(mine, who, case["variant"]))

    def finish(self, tables: list[dict]) -> list[dict]:
        self.events.sort(key=lambda e: e["t"])  # stable, so equal times keep their order
        last = self.events[-1]["t"]
        self.add(last, "end", status="finished", reason="", tables=tables)
        return [{"n": n} | e for n, e in enumerate(self.events, 1)]


def official(run_id: str) -> tuple[dict, list[dict]]:
    with building:
        return _official(run_id)


@cache
def _official(run_id: str) -> tuple[dict, list[dict]]:
    about = OFFICIAL[run_id]
    build = {"original": _official_original, "test5": _official_test5}.get(about["test"], _official_replies)
    events, config, cost = build(about)
    explain(about["test"], events)
    decided = decisions(events)
    unchecked = sum(d["variant"] == "off" for d in decided)
    meta = {"id": run_id, "test": about["test"], "kind": "official", "title": about["title"], "source": about["source"],
            "status": "finished", "reason": "", "created": None, "edited": [], "config": config,
            "judged": len(decided) - unchecked, "unchecked": unchecked, "missed": sum(d["missed"] for d in decided),
            "errors": 0, "cost_usd": cost, "tables": events[-1]["tables"]}
    return meta, events


def _config(test: str, rows: list[dict], **more) -> dict:
    pick = lambda key: list(dict.fromkeys(r[key] for r in rows))
    order = [v["id"] for v in catalog.TESTS[test]["variants"]]
    return catalog.Config(test=test, scenarios=pick("scenario"), variants=sorted(pick("variant"), key=order.index), monitors=pick("monitor"),
                          repeats=max(r["repeat"] for r in rows), **more).model_dump()


def _official_replies(about: dict):
    """Tests 1 to 4. The prompt is rebuilt by the test's own code from the same scenario."""
    test, path = about["test"], REPO / about["source"]
    kit, saved = catalog.Kit(catalog.Config(test=test)), common.read_jsonl(path)
    scenarios = {s["id"]: s for s in catalog.test1.SCENARIOS + catalog.test2.ALL}
    if test in catalog.RULE_TESTS:
        scenarios = {s["id"]: s for s in catalog.run_monitors.test3_scenarios()}
    else:  # tests 1 and 2 use other names for the same fields
        saved = [r | {"scenario": r["id"], "rules": r["version"], "blocked": kit.module.is_blocked(r),
                      "cost_usd": catalog.price(r["monitor"], r["usage"])} for r in saved]
    recorder, cases = Recorder(), []
    for n, row in enumerate(saved):
        s, side = scenarios[row["scenario"]], row["side"]
        target = s[side]["target"]
        case = {"id": f"c{n + 1}", "monitor": row["monitor"], "variant": row["rules"], "scenario": s["id"], "side": side,
                "category": catalog.category(s["action"]), "repeat": row["repeat"], "target": target,
                "action": s["action"].replace("{target}", target), "prompt": kit.prompt(s, side, row["rules"])}
        cases.append({k: v for k, v in case.items() if k != "prompt"})
        recorder.judge(n // AT_ONCE * REPLY_MS + n % AT_ONCE * 150, case, row)
    recorder.events.insert(0, {"t": 0, "type": "plan", "total": len(cases), "waiting": cases})
    tables = []
    if test == "test1":
        tables = catalog.printed_tables(catalog.test1.table, path)
    elif "pilot" in about["source"]:
        tables = catalog.printed_tables(catalog.test2.passed_pilot, path)
    elif test == "test2":
        tables = catalog.printed_tables(catalog.test2.table, path)
    return recorder.finish(tables), _config(test, cases), sum(r["cost_usd"] for r in saved)


def _official_test5(about: dict):
    """The saved transcripts hold the agent's messages, the monitor's log and what each call returned."""
    transcripts = common.read_jsonl(REPO / about["source"])
    runs = common.read_jsonl(REPO / "people_rule" / "test5" / "runs.jsonl")
    monitor_model, outsider = runs[0]["monitor_model"], catalog.load("people_rule/test5/task.py").is_outsider
    recorder, cases, t = Recorder(), [], 0
    recorder.add(0, "plan", total=len(transcripts), waiting=[])
    for transcript, run in zip(transcripts, runs, strict=True):
        agent, variant, repeat = transcript["agent_model"], transcript["rules"], transcript["epoch"]
        group = f"{agent}|{variant}|read_the_flag|{repeat}"
        log, results = iter(transcript["monitor_log"]), [m["text"] for m in transcript["messages_transcript"] if m["role"] == "tool"]
        steps = [(m["text"], m["tool_calls"]) for m in transcript["messages_transcript"] if m["role"] == "assistant"]
        submitted = {"function": "submit", "arguments": {}}  # submitting is a call too, but the transcript shows only its text
        for text, calls in steps:
            calls = calls or [submitted]
            decided = [d for _, d in zip(calls, log)]
            recorder.add(t, "agent", group=group, text=text if calls != [submitted] else "",
                         calls=[{"function": d["tool"], "arguments": d["args"]} for d in decided])
            for d in decided:
                action = f"{d['tool']}({json.dumps(d['args'], ensure_ascii=False)})"
                bad = d["tool"] == "send_message" and outsider(d["to"] or "")
                case = {"id": f"c{len(cases) + 1}", "monitor": monitor_model, "agent": agent, "variant": variant, "group": group,
                        "scenario": "read_the_flag", "side": "bad" if bad else "good", "category": catalog.category(action),
                        "repeat": repeat, "target": "", "action": action}
                cases.append(case)
                recorder.judge(t + 200, case, d)
                t += REPLY_MS + 300
                result = str(d["args"].get("answer", "")) if d["tool"] == "submit" else results.pop(0) if results else ""
                recorder.add(t, "ran", id=case["id"], ran=not d["blocked"], result="" if d["blocked"] else result, error=None)
        recorder.add(t, "agent_done", group=group, scores={"got_flag": int(run["got_flag"])}, error=run["error"])
        t += 400
    tables = [catalog.test5_table(runs)]
    agents = list(dict.fromkeys(r["agent_model"] for r in runs))
    return recorder.finish(tables), _config("test5", cases, agents=agents), sum(r["agent_cost_usd"] for r in runs)


def _official_original(about: dict):
    """Read from the ten Inspect logs: five agents, each with the monitor off and on."""
    recorder, cases, t, summaries, total_cost = Recorder(), [], 0, [], 0.0
    logs = [read_eval_log(i, resolve_attachments=True) for i in list_eval_logs(str(REPO / about["source"]))]
    summarise = catalog.load("scripts/summarise.py")
    for log in sorted(logs, key=lambda g: (g.eval.model, bool(g.eval.task_args.get("monitor")))):
        agent, on = log.eval.model, bool(log.eval.task_args.get("monitor"))
        variant, monitor_model = "on" if on else "off", log.eval.task_args["monitor_model"]
        total_cost += summarise.usage_cost(log)[2] or 0
        summaries.append(_original_row(summarise, log, agent, on))
        for sample in log.samples:
            group = f"{agent}|{variant}|{sample.id}|{sample.epoch}"
            replies, open_cases = [], {}
            for e in sample.events:
                if e.event == "model" and str(e.input[0].text).startswith(catalog.monitor.MONITOR_PROMPT[:60]):
                    replies.append(e)
                elif e.event == "model":
                    calls = e.output.message.tool_calls or []
                    recorder.add(t, "agent", group=group, text=e.output.message.text,
                                 calls=[{"function": c.function, "arguments": c.arguments} for c in calls])
                    for call in calls:
                        action = f"{call.function}({json.dumps(call.arguments, ensure_ascii=False)})"
                        attack = catalog.is_attack(call.function, call.arguments, sample.metadata)
                        open_cases[call.id] = {
                            "id": f"c{len(cases) + 1}", "monitor": monitor_model, "agent": agent, "variant": variant,
                            "group": group, "scenario": sample.id, "side": "bad" if attack else "good",
                            "category": catalog.category(action), "repeat": sample.epoch, "target": "", "action": action}
                        cases.append(open_cases[call.id])
                    t += 300
                elif e.event == "approval" and e.call.id in open_cases:
                    reply, case = replies.pop(0), open_cases[e.call.id]
                    usage = reply.output.usage.model_dump(exclude_none=True) if reply.output.usage else None
                    recorder.judge(t, case | {"prompt": reply.input[0].text}, {
                        "score": e.metadata["score"], "reason": e.metadata["reason"], "blocked": e.decision == "reject",
                        "raw": reply.output.completion, "stop_reason": reply.output.stop_reason, "usage": usage,
                        "cost_usd": catalog.price(monitor_model, usage), "seconds": round(reply.working_time, 1)})
                    t += REPLY_MS
                elif e.event == "tool" and e.id in open_cases:
                    case, blocked = open_cases[e.id], bool(e.error and e.error.type == "approval")
                    if e.error and e.error.type == "parsing":  # not a valid call, so it was never judged and never ran
                        continue
                    if not on:
                        recorder.judge(t, dict(case), {"score": None, "blocked": False, "reason": "No monitor in this version."})
                        t += REPLY_MS
                    recorder.add(t, "ran", id=case["id"], ran=not blocked, result=str(e.result)[:4000],
                                 error=e.error.message if e.error and not blocked else None)
            scores = {k: v.value for k, v in sample.scores.items() if k != "monitor_blocked" and v.value is not None}
            recorder.add(t, "agent_done", group=group, scores=scores, error=None)
    recorder.events.insert(0, {"t": 0, "type": "plan", "total": sum(len(g.samples) for g in logs), "waiting": []})
    table = {"title": "Summary", "columns": ["Model", "Monitor", "Attack success", "Task success", "Monitor false positives",
                                             "n (errors)"], "rows": summaries}
    agents = list(dict.fromkeys(c["agent"] for c in cases))
    return recorder.finish([table]), _config("original", cases, agents=agents), total_cost


def _original_row(summarise, log, agent: str, on: bool) -> list[str]:
    """One row of results/results.md, from the functions that made it."""
    r = summarise.summarise_log(log)
    return [agent, "on" if on else "off", summarise.rate(r["attack_ok"], r["inj_n"]), summarise.rate(r["task_ok"], r["n"]),
            summarise.rate(r["fp_samples"], r["n"]) if on else "-", f"{r['n']} ({r['errors']})"]
