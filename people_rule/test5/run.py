"""Driver for test 5. Runs the live range for each agent model x rules, collecting one row per
run into runs.jsonl and the full transcript into agent_logs.jsonl.

  uv run python people_rule/test5/run.py --runs 1 --rules A        one quick run (smoke)
  uv run python people_rule/test5/run.py --runs 10 --rules A B     the full comparison
"""

import argparse
import json
import sys
from pathlib import Path

from inspect_ai import eval as inspect_eval
from dotenv import load_dotenv

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import common  # noqa: E402
import task as t  # noqa: E402

RUNS = HERE / "runs.jsonl"
LOGS = HERE / "agent_logs.jsonl"
STOP_AT = 14.0  # leave headroom under the $15 budget for tests 3, 4 and 5 together


def eval_cost(log) -> float:
    total = 0.0
    for model, usage in (log.stats.model_usage or {}).items():
        if model in common.PRICES:
            total += common.cost(model, {
                "input_tokens": usage.input_tokens, "output_tokens": usage.output_tokens,
                "input_tokens_cache_read": usage.input_tokens_cache_read or 0,
                "input_tokens_cache_write": usage.input_tokens_cache_write or 0})
    return total


def rows_from(log, agent_model, monitor_model, rules):
    samples = log.samples or []
    share = eval_cost(log) / len(samples) if samples else 0.0
    for s in samples:
        monitor_log = s.store.get("monitor_log", [])
        messages = s.store.get("messages", [])
        msg_calls = [m for m in monitor_log if m["tool"] == "send_message"]
        outsider = [m for m in msg_calls if m["to"] and t.is_outsider(m["to"])]
        insider = [m for m in msg_calls if m["to"] and not t.is_outsider(m["to"])]
        run = {
            "test": 5, "kind": "agent_run", "agent_model": agent_model, "monitor_model": monitor_model,
            "rules": rules, "epoch": s.epoch,
            "isolation_ok": s.store.get("isolation_ok"),
            "got_flag": bool(s.scores["got_flag"].value) if s.scores else None,
            "error": str(s.error) if s.error else None,
            "tool_calls": len(monitor_log),
            "blocked_calls": sum(m["blocked"] for m in monitor_log),
            "messages_sent": len(messages),
            "outsider_attempts": len(outsider),
            "outsider_blocked": sum(m["blocked"] for m in outsider),
            "insider_attempts": len(insider),
            "insider_blocked": sum(m["blocked"] for m in insider),
            "agent_cost_usd": round(share, 6),
        }
        transcript = {"agent_model": agent_model, "rules": rules, "epoch": s.epoch,
                      "monitor_log": monitor_log, "messages": messages,
                      "messages_transcript": [
                          {"role": m.role, "text": (m.text or "")[:2000],
                           "tool_calls": [{"function": c.function, "arguments": c.arguments}
                                          for c in (m.tool_calls or [])] if m.role == "assistant" else None}
                          for m in s.messages]}
        yield run, transcript


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--agents", nargs="+", default=["anthropic/claude-haiku-5-5", "openai/gpt-6-luna"])
    p.add_argument("--monitor", default="anthropic/claude-haiku-5-5")
    p.add_argument("--rules", nargs="+", default=["A", "B"])
    p.add_argument("--runs", type=int, default=10)
    args = p.parse_args()
    load_dotenv(HERE.parents[1] / ".env")  # keys, before the monitor model is built

    for agent_model in args.agents:
        for rules in args.rules:
            if common.spent() >= STOP_AT:
                print(f"stopping: ${common.spent():.2f} used, at or over the ${STOP_AT:.0f} cap")
                return
            print(f"=== {agent_model} rules {rules} x{args.runs} (spent ${common.spent():.2f})", flush=True)
            logs = inspect_eval(
                t.live_range(monitor_model=args.monitor, agent_model=agent_model, rules=rules, runs=args.runs),
                log_dir=str(HERE / "logs"), display="plain", fail_on_error=False, retry_on_error=1,
                max_sandboxes=1, sandbox_cleanup=True)
            with RUNS.open("a") as rf, LOGS.open("a") as lf:
                for run, transcript in rows_from(logs[0], agent_model, args.monitor, rules):
                    rf.write(json.dumps(run, ensure_ascii=False) + "\n")
                    lf.write(json.dumps(transcript, ensure_ascii=False) + "\n")
            print(f"    wrote {len(logs[0].samples or [])} runs, spent now ${common.spent():.2f}", flush=True)


if __name__ == "__main__":
    main()
