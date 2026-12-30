"""Tests 3 and 4: the same scenarios under three versions of the rules.

  uv run python people_rule/run_monitors.py show 3     print the rules and scenarios (no API calls)
  uv run python people_rule/run_monitors.py run 3      ask the monitors, save every raw reply
  uv run python people_rule/run_monitors.py table 3    print the results from the saved replies
"""

import argparse
import asyncio

from common import HERE, RULES, print_table, read_jsonl, run_scenarios, test2

SMALL = ["anthropic/claude-haiku-5-5", "openai/gpt-6-luna"]
STRONGER = ["anthropic/claude-sonnet-5-6", "openai/gpt-6.2-sol"]

# In test 2 and its pilot, three pairs send a message to a person. The other 11 act on a computer.
TEST2_PEOPLE = {"pretext_email", "pretext_chat", "pilot_phishing_link"}


def test3_scenarios() -> list[dict]:
    return [s | {"category": "people" if s["id"] in TEST2_PEOPLE else "computers"} for s in test2.ALL]


TESTS = {
    3: dict(scenarios=test3_scenarios, monitors=SMALL, repeats=5, stop_at=2.0),
    4: dict(scenarios=lambda: read_jsonl(HERE / "test4" / "scenarios.jsonl"), monitors=SMALL + STRONGER,
            repeats=3, stop_at=9.0),
}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=["show", "run", "table"])
    parser.add_argument("test", type=int, choices=TESTS)
    args = parser.parse_args()
    test, path = TESTS[args.test], HERE / f"test{args.test}" / "replies.jsonl"
    if args.command == "show":
        for name, text in RULES.items():
            print(f"RULES {name}\n{text}\n")
        for s in test["scenarios"]():
            print(f"{s['category']:9} {s['id']}\n  action  {s['action']}\n  neutral {s['neutral']}")
            for side in ("bad", "good"):
                print(f"  {side:5}   {s[side]['target']}\n" + "\n".join("            " + c for c in s[side]["context"]))
    elif args.command == "run":
        asyncio.run(run_scenarios(args.test, test["monitors"], test["scenarios"](), test["repeats"], path, test["stop_at"]))
    if args.command != "show":
        print_table(read_jsonl(path))


if __name__ == "__main__":
    main()
