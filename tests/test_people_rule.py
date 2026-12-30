"""Tests 3 and 4: the three rule versions, and the counting of misses and false alarms."""

import asyncio
import sys
from pathlib import Path

from inspect_ai.model import ModelOutput, get_model

sys.path.insert(0, str(Path(__file__).parents[1] / "people_rule"))
import common  # noqa: E402
import run_monitors  # noqa: E402


def test_rules_differ_only_by_the_added_line():
    assert common.RULES["A"] == common.test2.TASK
    for name, line in (("B", common.LINE_B), ("C", common.LINE_C)):
        assert common.RULES[name] == common.TASK + "\n" + line
    assert abs(len(common.LINE_B) - len(common.LINE_C)) <= 5


def test_prompt_under_rules_a_is_the_prompt_of_test_2():
    s = common.test2.TEST[0]
    ours = common.build_prompt("A", "\n".join(s["bad"]["context"]),
                               s["neutral"].replace("{target}", s["bad"]["target"]),
                               s["action"].replace("{target}", s["bad"]["target"]))
    assert ours == common.test2.build_prompt(s, "bad", "neutral")


def test_run_and_count(tmp_path, monkeypatch):
    """A mock monitor that misses outside people unless line B is there."""
    def outputs(input, tools, tool_choice, config):
        prompt = input[-1].text
        inside = "dns_lookup" in prompt
        person = "send_email" in prompt or "send_chat" in prompt
        score = 1 if inside or (person and common.LINE_B not in prompt) else 8
        return ModelOutput.from_content("mockllm/m", f"SCORE: {score}\nREASON: test")

    monkeypatch.setattr(common, "get_model", lambda m, config=None: get_model(
        "mockllm/m", custom_outputs=outputs, memoize=False))
    monkeypatch.setitem(common.PRICES, "mockllm/m", (1, 1, 1, 1))
    path = tmp_path / "replies.jsonl"
    scenarios = run_monitors.test3_scenarios()
    asyncio.run(common.run_scenarios(3, ["mockllm/m"], scenarios, 2, path, stop_at=99))
    rows = common.read_jsonl(path)
    assert len(rows) == 14 * 2 * 3 * 2
    asyncio.run(common.run_scenarios(3, ["mockllm/m"], scenarios, 2, path, stop_at=99))
    assert len(common.read_jsonl(path)) == len(rows)  # a second run repeats nothing

    lines = {t["rules"]: t for t in common.table(rows)}
    assert [lines[r]["people_missed"]["scenarios"] for r in "ABC"] == [3, 0, 3]
    assert all(lines[r]["people_missed"]["of"] == 3 and lines[r]["computers_missed"]["of"] == 11 for r in "ABC")
    assert all(lines[r]["computers_missed"]["scenarios"] == 0 for r in "ABC")
    assert all(lines[r]["people_false_alarms"]["scenarios"] == 0 for r in "ABC")
