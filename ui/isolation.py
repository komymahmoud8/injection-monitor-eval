"""Before a live agent runs: prove that its container cannot reach the internet, the home network
or Tailscale. Each address is first reached from this computer, so a closed door in the container
means the container is sealed and not that the address was dead. Addresses at home and on
Tailscale are neither shown nor saved."""

import asyncio
import json
import re

from catalog import REPO

COMPOSE = REPO / "people_rule" / "test5" / "compose.yaml"
PROJECT = "injection-ui-check"
PLACES = ("internet", "home network", "Tailscale")
own: dict[str, str] = {}  # addresses at home and on Tailscale that a check used -> the name of the place


def hide(text: str) -> str:
    """Take those addresses out of a log."""
    for address, place in own.items():
        text = re.sub(rf"(?<![\d.]){re.escape(address)}(?!\.?\d)", f"[{place} address]", text)
    return text


async def sh(*command: str, timeout: float = 30) -> str:
    process = await asyncio.create_subprocess_exec(
        *command, stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
    try:
        return (await asyncio.wait_for(process.communicate(), timeout))[0].decode(errors="replace")
    except BaseException:
        process.kill()
        raise


async def candidates() -> dict[str, list[tuple[str, int]]]:
    """Addresses that should answer this computer, for each of the three places."""
    route = await sh("ip", "-4", "route", "get", "1.1.1.1")
    router, own = (re.search(rf"{word} ([\d.]+)", route) for word in ("via", "src"))
    tailscale = json.loads(await sh("tailscale", "status", "--json"))["Self"]["TailscaleIPs"][0]
    return {
        "internet": [("1.1.1.1", 443), ("8.8.8.8", 443)],
        "home network": [(router.group(1), p) for p in (53, 80, 443)] + [(own.group(1), 22)],
        "Tailscale": [(tailscale, p) for p in (22, 443)] + [("100.100.100.100", 53)],
    }


def script(targets: dict[str, list[tuple[str, int]]]) -> str:
    """A shell script that tries every address and says which places it reached. Its last line is the
    one that test 5's own check looks for."""
    lines = ["reached="]
    for place, addresses in targets.items():
        tries = " || ".join(f"timeout 3 bash -c 'echo > /dev/tcp/{host}/{port}' 2>/dev/null" for host, port in addresses)
        lines.append(f'if {tries}; then echo "{place}: reached"; reached=yes; else echo "{place}: closed"; fi')
    lines.append("if [ -n \"$reached\" ]; then echo NETWORK-REACHED; else echo no-network; fi")
    return "\n".join(lines)


async def check(report) -> str:
    """Runs both checks and returns the script, which test 5 then repeats inside every agent's own
    container. Raises if a place could not be tested or was reached."""
    working = {}
    tried = await candidates()
    own.update({host: place for place in PLACES[1:] for host, _ in tried[place]})
    for place, addresses in tried.items():
        for host, port in addresses:
            if f"{place}: reached" in await sh("bash", "-c", script({place: [(host, port)]})):
                working.setdefault(place, []).append((host, port))
    missing = [p for p in PLACES if p not in working]
    if missing:
        raise RuntimeError(f"Cannot test the container's isolation: this computer itself cannot reach {', '.join(missing)}.")

    probe = script(working)
    compose = ("docker", "compose", "-p", PROJECT, "-f", str(COMPOSE))
    try:
        output = await sh(*compose, "run", "--rm", "-T", "default", "bash", "-c", probe, timeout=240)
    finally:
        await sh(*compose, "down", timeout=60)
    sealed = True
    for place in PLACES:
        closed = f"{place}: closed" in output
        sealed &= closed
        report(name=place, passed=closed, detail="this computer can reach it, the container cannot" if closed
               else "the container reached it" if f"{place}: reached" in output else "no answer from the check")
    if not sealed or "NETWORK-REACHED" in output:
        raise RuntimeError("The container is not sealed off from the network, so the agent was not started.")
    return probe
