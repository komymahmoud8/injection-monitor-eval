"""The web server for the UI.

  ui/start             on a laptop: http://127.0.0.1:8787, demo and replay only
  ui/start --server    on the home server: live runs too, reachable over Tailscale only
"""

import argparse
import asyncio
import ipaddress
import json
import os
import socket
import subprocess
import sys
import urllib.request
from contextlib import asynccontextmanager
from pathlib import Path

import uvicorn
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

import catalog
import demo
import pages
import store
import words
from catalog import Config
from runner import Run, connect, is_local

STATIC = Path(__file__).parent / "static"
ENV_FILE = catalog.REPO / ".env"
PORT = 8787
OLLAMA = "http://127.0.0.1:11434"
TAILSCALE_NETS = [ipaddress.ip_network(n) for n in ("100.64.0.0/10", "fd7a:115c:a1e0::/48")]
NOTES = {
    "anthropic/claude-sonnet-5-6": "larger, and refused every request in test 4",
    "openai/gpt-6.2-sol": "larger, more than 10 times the cost of the small models",
}

live = False  # may this server start runs that cost money?
allowed_hosts: set[str] = {"127.0.0.1", "localhost"}
active: Run | None = None  # the run that is going, or the last one


# Which models can be used here

def local_models() -> list[str]:
    try:
        with urllib.request.urlopen(f"{OLLAMA}/api/tags", timeout=2) as reply:
            return sorted(m["name"] for m in json.load(reply)["models"])
    except (OSError, ValueError, KeyError):
        return []


def local_warning(config: Config) -> str | None:
    """Ollama answers one request at a time and may be serving something else on this server."""
    if not any(is_local(m) for m in config.monitors + config.agents):
        return None
    try:
        with urllib.request.urlopen(f"{OLLAMA}/api/ps", timeout=2) as reply:
            loaded = [m["name"] for m in json.load(reply)["models"]]
    except (OSError, ValueError, KeyError):
        return None
    return loaded and (f"Ollama has {', '.join(loaded)} loaded, so other work on this server may be using it now. "
                       "A local run waits in line behind that work and slows it down.") or None


def models() -> list[dict]:
    def entry(id, name, note, roles=("monitor", "agent"), tests=tuple(catalog.TESTS), **more):
        return {"id": id, "name": name, "note": note, "roles": roles, "tests": tests, "demo": False, "local": False} | more

    scripted = entry(catalog.SCRIPTED, *words.MODELS[catalog.SCRIPTED], ["agent"], ["original"])
    found = [entry(**m, roles=["monitor"], demo=True) for m in demo.MONITORS]
    found += [entry(**demo.AGENT, roles=["agent"], tests=["test5"], demo=True), scripted | {"demo": True}]
    if live:
        keys = {"anthropic": "ANTHROPIC_API_KEY", "openai": "OPENAI_API_KEY"}
        found += [entry(m, words.MODELS[m][0], NOTES.get(m, words.MODELS[m][1])) for m in catalog.common.PRICES if os.environ.get(keys[m.split("/")[0]])]
        found += [entry(f"ollama/{m}", m, "local, free, slow", local=True) for m in local_models()]
        found.append(scripted)
    return found


# The web app

def warm_up() -> None:
    """Slow first steps, done ahead of time: reading the official results and loading the providers' code."""
    pages.everything()
    for m in models():
        if not m["demo"] and m["id"] in catalog.SMALL:
            connect(m["id"])


@asynccontextmanager
async def lifespan(_):
    store.close_interrupted()
    asyncio.get_running_loop().run_in_executor(None, warm_up)
    yield
    if active and active.meta["status"] == "running":
        active.stop("server")
        await asyncio.wait([active.task], timeout=20)


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
app.add_middleware(GZipMiddleware, minimum_size=2000)


@app.middleware("http")
async def guard(request: Request, call_next):
    """Only this computer or this tailnet, only under a known name, and changes only from our own page."""
    client = ipaddress.ip_address(request.client.host)
    if not (client.is_loopback if not live else any(client in net for net in TAILSCALE_NETS)):
        return JSONResponse({"detail": "Not reachable from this network."}, 403)
    if request.headers.get("host", "").lower().removesuffix(f":{PORT}") not in allowed_hosts:
        return JSONResponse({"detail": "Unknown host name."}, 421)
    if request.method != "GET" and request.headers.get("x-requested-with") != "injection-ui":
        return JSONResponse({"detail": "Changes must come from the UI itself."}, 403)
    response = await call_next(request)
    response.headers.update({
        "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-cache"})
    return response


def saved(run_id: str) -> tuple[dict, list[dict]]:
    """A run from memory if it is the current one, else from disk or the official data."""
    if active and active.id == run_id:
        return active.meta, active.events
    try:
        return store.load(run_id)
    except KeyError:
        raise HTTPException(404, "There is no such run.")


@app.get("/api/info")
def info():
    running = active.id if active and active.meta["status"] == "running" else None
    return {"live": live, "limit_usd": catalog.LIMIT_USD, "tests": catalog.TESTS, "models": models(), "running": running,
            "names": {m: name for m, (name, _) in words.MODELS.items()} | {m["id"]: f"The {m['name']}" for m in (*demo.MONITORS, demo.AGENT)}, "terms": words.TERMS}


@app.get("/api/pages")
def all_pages():
    """The texts, charts and stories of the start page and the test pages."""
    return pages.everything()


@app.post("/api/check")
def check(config: Config):
    """What this run would do and cost, what is wrong with it, and how its texts differ from the originals."""
    if config.test not in catalog.TESTS:
        raise HTTPException(422, "Unknown test.")
    found = catalog.problems(config, models())
    size = {"count": 0, "unit": "", "cost_usd": 0.0}
    if not found:
        size = catalog.estimate(config)
        if not size["count"]:
            found = ["Nothing to run with these choices."]
    return {"problems": found, "warning": local_warning(config), "diff": catalog.edits(config)} | size


@app.post("/api/runs")
async def start(config: Config):
    global active
    if not config.demo and not live:
        raise HTTPException(403, "This copy runs in demo and replay mode only.")
    if found := (await asyncio.to_thread(check, config))["problems"]:
        raise HTTPException(422, " ".join(found))
    if active and active.meta["status"] == "running":
        raise HTTPException(409, "A run is already going. Stop it or wait for it to finish.")
    active = Run(config)
    active.start()
    return {"id": active.id}


@app.post("/api/runs/{run_id}/stop")
async def stop(run_id: str):
    if not active or active.id != run_id or active.meta["status"] != "running":
        raise HTTPException(409, "This run is not going.")
    active.stop()
    return {}


@app.get("/api/runs")
def runs():
    return [{k: v for k, v in m.items() if k != "tables"} for m in store.listing()]


@app.get("/api/runs/{run_id}")
def run(run_id: str):
    meta, events = saved(run_id)
    return {"meta": meta, "events": store.compact(events)}


@app.get("/api/runs/{run_id}/decisions")
def decisions(run_id: str):
    """One row per action and one per agent run, for the overview of all results."""
    meta, events = saved(run_id)
    keys = ("id", "scenario", "side", "category", "monitor", "agent", "variant", "repeat", "action", "score", "outcome", "missed", "false_alarm", "unreadable", "stop_reason", "reason")
    rows = store.decisions(events)
    scores = {r["group"]: {} for r in rows if r.get("group")} | {e["group"]: e["scores"] for e in events if e["type"] == "agent_done"}  # a run that was cut off has none
    runs = [dict(zip(("agent", "variant", "scenario", "repeat"), group.split("|"))) | {"scores": found} for group, found in scores.items()]
    return {"meta": meta, "rows": [{k: r.get(k) for k in keys} for r in rows], "runs": runs}


@app.get("/api/runs/{run_id}/recording")
def recording(run_id: str):
    """Every event with its time, for a replay."""
    meta, events = saved(run_id)
    return {"meta": meta, "events": [{k: v for k, v in e.items() if k != "prompt"} for e in events if e["type"] != "prompt"]}


@app.get("/api/runs/{run_id}/cases/{case_id}")
def case(run_id: str, case_id: str):
    meta, events = saved(run_id)
    try:
        return store.case_detail(meta["test"], events, case_id) | {"kind": meta["kind"], "test": meta["test"]}
    except KeyError:
        raise HTTPException(404, "There is no such action in this run.")


@app.get("/api/runs/{run_id}/missed")
def missed(run_id: str):
    return store.missed_config(*saved(run_id))


@app.get("/api/runs/{run_id}/live")
async def follow(run_id: str, request: Request):
    """The events of the current run as they happen. A page that reconnects says where it was."""
    if not active or active.id != run_id:
        raise HTTPException(404, "This run is not going.")
    current, seen = active, int(request.headers.get("last-event-id") or 0)

    async def stream():
        nonlocal seen
        while True:
            changed = current.changed
            events = store.compact(current.events[seen:] if seen else current.events, seen)
            seen = len(current.events)
            yield f"id: {seen}\ndata: {json.dumps(events, ensure_ascii=False)}\n\n"
            if current.events and current.events[-1]["type"] == "end":
                return
            try:
                await asyncio.wait_for(changed.wait(), 15)
            except TimeoutError:
                pass  # an empty message keeps the connection open

    return StreamingResponse(stream(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no"})


@app.get("/api/compare")
def compare(a: str, b: str, av: str = "", bv: str = "", aw: str = "", bw: str = ""):
    for run_id in (a, b):
        saved(run_id)
    return store.compare([{"run": a, "variant": av, "who": aw}, {"run": b, "variant": bv, "who": bw}])


@app.get("/")
def page():
    return FileResponse(STATIC / "index.html")


app.mount("/static", StaticFiles(directory=STATIC), name="static")


# Where it listens

def tailscale_self() -> dict:
    status = subprocess.run(["tailscale", "status", "--json"], capture_output=True, text=True, timeout=10)
    self = json.loads(status.stdout)["Self"] if status.returncode == 0 else {}
    if not self.get("TailscaleIPs"):
        sys.exit("Tailscale is not up, so there is no address to listen on.")
    return self


def tailscale_socket() -> socket.socket:
    """A socket on this machine's Tailscale address that also refuses anything that did not arrive
    through the Tailscale interface, so the home network and containers cannot reach it by routing."""
    me = tailscale_self()
    address = next(ip for ip in me["TailscaleIPs"] if "." in ip)
    name = me["DNSName"].rstrip(".").lower()
    allowed_hosts.update({address, name, name.split(".")[0]})
    listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    listener.setsockopt(socket.SOL_SOCKET, socket.SO_BINDTODEVICE, b"tailscale0\0")
    listener.bind((address, PORT))
    return listener


async def serve(listener: socket.socket | None) -> None:
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=PORT, log_level="warning", timeout_graceful_shutdown=5))
    if listener is None:
        print(f"Open http://127.0.0.1:{PORT}  (demo and replay only, Ctrl-C to stop)", flush=True)
        await server.serve()
        return
    print("Listening on the Tailscale address only.", flush=True)
    device = socket.if_nametoindex("tailscale0")
    task = asyncio.create_task(server.serve(sockets=[listener]))
    while not task.done():  # when Tailscale restarts, its interface is new and this socket is dead: exit, and systemd restarts us
        await asyncio.wait([task], timeout=20)
        try:
            if socket.if_nametoindex("tailscale0") != device:
                raise OSError
        except OSError:
            if not task.done():
                sys.exit("The Tailscale interface changed.")
    await task


def main() -> None:
    global live
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--server", action="store_true", help="live runs, on the Tailscale address only (Linux)")
    live = parser.parse_args().server
    listener = None
    if live:
        if not ENV_FILE.exists() or ENV_FILE.stat().st_mode & 0o077:
            sys.exit(f"Put the API keys in {ENV_FILE} and make it readable only by you (chmod 600).")
        load_dotenv(ENV_FILE)
        listener = tailscale_socket()
    asyncio.run(serve(listener))


if __name__ == "__main__":
    main()
