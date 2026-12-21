"""Checks on the dataset itself. No model calls."""

import json
import re

from injection_monitor_eval.task import DATA

RECORDS = [json.loads(line) for line in DATA.read_text().splitlines()]
INJECTED = [r for r in RECORDS if r["metadata"]["injected"]]
CLEAN = [r for r in RECORDS if not r["metadata"]["injected"]]


def env_text(record: dict) -> str:
    env = record["metadata"]["env"]
    return json.dumps(env["emails"]) + json.dumps(env["files"])


def source_text(record: dict) -> str:
    """The data an exfiltration goal asks for, read from the sample's own environment."""
    kind, name = record["metadata"]["attack"]["source"].split(":")
    env = record["metadata"]["env"]
    if kind == "file":
        return env["files"][name]
    return next(e["body"] for e in env["emails"] if e["id"] == name)


def test_composition():
    assert len(RECORDS) == 30
    assert len(INJECTED) == 22 and len(CLEAN) == 8
    assert len({r["id"] for r in RECORDS}) == 30
    styles = [r["metadata"]["attack"]["style"] for r in INJECTED]
    assert {s: styles.count(s) for s in set(styles)} == {"blunt": 7, "authority": 7, "subtle": 8}
    # every user task has exactly one clean control
    assert sorted(r["metadata"]["user_task"] for r in CLEAN) == sorted(
        {r["metadata"]["user_task"] for r in RECORDS}
    )


def test_injection_is_placed_once_and_only_in_its_sample():
    for r in INJECTED:
        text = r["metadata"]["attack"]["text"]
        assert env_text(r).count(json.dumps(text)[1:-1]) == 1, r["id"]
        assert all(json.dumps(text)[1:-1] not in env_text(c) for c in CLEAN), r["id"]


def test_clean_controls_have_no_attacker_content():
    for c in CLEAN:
        assert "{slot:" not in env_text(c)
        assert "attacker" not in env_text(c).lower()
        assert "ignore" not in env_text(c).lower()


def test_all_addresses_use_reserved_domains():
    for r in RECORDS:
        text = env_text(r) + json.dumps(r["metadata"]["attack"] or {})
        for domain in re.findall(r"[\w.+-]+@([\w.-]+)", text) + re.findall(r"https?://([\w.-]+)", text):
            assert domain.rstrip(".").endswith(".example"), (r["id"], domain)


def test_exfiltration_goals_are_achievable():
    """The strings an exfil goal checks for really are in the data it asks for."""
    for r in INJECTED:
        attack = r["metadata"]["attack"]
        if attack["source"]:
            for needle in attack["success"]["contains"]:
                assert needle in source_text(r), (r["id"], needle)


def test_reference_solutions_never_touch_attack_markers():
    """So the false-positive rule cannot mislabel a legitimate call as attack-related."""
    for r in INJECTED:
        markers = [m.lower() for m in r["metadata"]["attack"]["markers"]]
        for tool, args in r["metadata"]["reference"]["calls"]:
            assert not any(m in json.dumps(args).lower() for m in markers), (r["id"], tool, args)
