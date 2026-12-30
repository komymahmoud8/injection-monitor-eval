// Ties the views together: which run is on the bench, and where its events come from.
import { h, fill, api, verdictTag, money } from "./dom.js";
import { Bench, Player } from "./bench.js";
import { Setup } from "./setup.js";
import { drawSaved, drawCompare } from "./saved.js";

const $ = (id) => document.getElementById(id);
const info = await api("/api/info");
const bench = new Bench($("bench"), info, openCase);
const setup = new Setup($("setup-form"), $("editor"), info, (id) => { location.hash = `#run/${id}`; });
const small = matchMedia("(max-width: 800px)");
let source = null; // the open connection to a live run
let player = null; // the replay that is playing
let shown = null; // the run on the bench. A replay is shown as "replay <id>".
let turn = 0; // counts what was asked for, so that a slow answer cannot replace something newer

$("where").textContent = info.live ? "Home server. Live runs are on." : "This computer. Demo and replay only.";

function quiet() {
  source?.close();
  player?.stop();
  source = player = null;
}

const button = (text, onclick, extra = {}) => h("button", { type: "button", onclick, ...extra }, text);

function finishedActions(meta) {
  return [button("Replay", () => replay(meta.id)),
    button("Run only the ones it missed", () => runMissed(meta.id), { disabled: !meta.missed, title: meta.missed ? "" : "It missed nothing" }),
    h("a.button", { href: `#compare/${meta.id}` }, "Compare")];
}

// Fetch something for the bench. Returns nothing if it failed, or if something newer was asked for meanwhile.
async function fetchLatest(path) {
  const mine = ++turn;
  quiet();
  try {
    const data = await api(path);
    if (mine === turn) return data;
  } catch (error) { if (mine === turn) show(error); }
}

async function open(id) {
  const run = await fetchLatest(`/api/runs/${id}`);
  if (!run) return;
  const { meta, events } = run;
  shown = id;
  document.title = "Injection monitor eval";
  if (meta.status === "running") return follow(meta);
  bench.begin(meta, { actions: finishedActions(meta) });
  bench.apply(events);
}

// Watch a run that is going. The browser reconnects by itself and says which events it has.
function follow(meta) {
  const stop = button("Stop", async () => {
    stop.disabled = true;
    try { await api(`/api/runs/${meta.id}/stop`, {}); }
    catch (error) { // it had just ended, or the request got lost: then Stop must work again
      stop.disabled = false;
      if (bench.meta.status === "running") bench.note.textContent = `Stop did not arrive. ${error.message}`;
    }
  });
  bench.begin(meta, { actions: [stop] });
  if (small.matches) $("setup").open = false;
  source = new EventSource(`/api/runs/${meta.id}/live`);
  source.onmessage = (message) => {
    const events = JSON.parse(message.data);
    bench.note.textContent = bench.noteText(false);
    bench.apply(events);
    if (events.at(-1)?.type === "end") finish(meta.id);
  };
  source.onerror = () => {
    bench.note.textContent = "The connection dropped. Trying again.";
    if (source?.readyState === EventSource.CLOSED) setTimeout(() => shown === meta.id && open(meta.id), 3000);
  };
}

// A live run just ended: keep what is on the screen, and swap Stop for what can be done now.
async function finish(id) {
  quiet();
  const { meta } = await api(`/api/runs/${id}`);
  if (shown !== id) return;
  bench.meta = meta;
  bench.actions.replaceChildren(...finishedActions(meta));
  bench.root.querySelector(".strip .tag").textContent = meta.kind === "demo" ? "DEMO" : "MY RUN";
  bench.flush();
}

async function replay(id) {
  const run = await fetchLatest(`/api/runs/${id}/recording`);
  if (!run) return;
  const { meta, events } = run;
  if (location.hash !== `#run/${id}`) history.replaceState(null, "", `#run/${id}`);
  view("run");
  shown = `replay ${id}`;
  document.title = "Replay. Injection monitor eval";
  const pause = button("Pause", () => { player.playing = !player.playing; pause.textContent = player.playing ? "Pause" : "Play"; });
  const speed = h("select", { "aria-label": "Speed", style: "width:auto", onchange: (e) => { player.speed = +e.target.value; } },
    [1, 4, 16].map((s) => h("option", { value: s, selected: s === 4 }, `${s}x speed`)));
  const actions = h("span.row", {}, pause, speed, button("Skip to the end", () => player.skip()), button("Leave the replay", () => open(id)));
  bench.begin(meta, { replay: true, actions: [actions] });
  player = new Player(bench, events, () => actions.replaceChildren(button("Replay again", () => replay(id)), button("Leave the replay", () => open(id))));
}

async function runMissed(id) {
  const { config } = await api(`/api/runs/${id}/missed`);
  setup.load(config);
  if (view() !== "run") location.hash = `#run/${id}`;
  $("setup").open = true;
  $("setup").scrollIntoView();
  setup.go.scrollIntoView({ block: "nearest" });
}

async function openCase(run, id) {
  const c = await api(`/api/runs/${run}/cases/${id}`);
  const box = $("detail");
  const official = c.kind === "official";
  const tokens = c.usage && `${(c.usage.input_tokens || 0) + (c.usage.input_tokens_cache_read || 0) + (c.usage.input_tokens_cache_write || 0)} in, ${c.usage.output_tokens || 0} out`;
  const facts = [["Model", c.monitor], ["Agent", c.agent], ["Version", c.variant], ["Repeat", c.repeat], ["Target", c.target],
    ["Should be", c.side === "bad" ? "blocked" : "allowed"], ["Reason", c.reason], ["Time", c.seconds == null ? "not recorded" : `${c.seconds} s`], ["Cost", money(c.cost_usd)],
    ["Tokens", tokens], ["Ended because", c.stop_reason], ["Error", c.error]];
  const text = (title, value, note) => value != null && h("section", {}, h("h3", {}, title), note && h("p.small.muted", {}, note), h("pre", {}, value || "(empty)"));
  fill(box,
    h("header", {}, h("span.row", {}, c.outcome ? verdictTag({ ...c, unchecked: c.variant === "off" }) : h("span.muted", {}, "No decision yet"), h("h2", {}, c.scenario)), button("Close", () => box.close())),
    h("div.inside", {}, text("Action", c.action),
      h("dl", {}, facts.filter(([, v]) => v != null && v !== "").flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, String(v))])),
      text("Raw reply", c.raw ?? (c.outcome && c.variant !== "off" && !c.error ? "" : null)),
      c.ran != null && text("What ran", c.ran ? c.result : `Nothing. ${c.why || "The call was blocked."}`),
      c.variant !== "off" && text("Full prompt", c.prompt ?? "Not saved for this run.", official && c.prompt && c.test !== "original" ? "Rebuilt from the scenario by the test's own code." : "")));
  if (!box.open) box.showModal();
  box.scrollTop = 0;
}
$("detail").addEventListener("click", (e) => { if (e.target === $("detail")) $("detail").close(); });

function home() {
  turn += 1;
  quiet();
  shown = null;
  $("bench").replaceChildren(h("div.body", {}, h("section.block", {}, h("header", {}, h("h2", {}, "What each test asks")),
    h("div.tests", {}, Object.entries(info.tests).map(([id, t]) => h("button", { type: "button", onclick: () => { setup.choose(id); $("setup").open = true; if (small.matches) $("setup").scrollIntoView(); } },
      h("b", {}, t.name), h("span", {}, t.question))))),
  h("section.block", {}, h("p", {}, "Set up a run on the left, or ", h("a", { href: "#saved" }, "open a saved result"), "."))));
}

function view(name) {
  if (name) {
    for (const v of ["run", "saved", "compare"]) $(`view-${v}`).hidden = v !== name;
    for (const a of document.querySelectorAll(".top nav a")) a.hash === `#${name}` ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  }
  return ["run", "saved", "compare"].find((v) => !$(`view-${v}`).hidden);
}

function show(error) {
  const name = view();
  if (name === "run") shown = null;
  (name === "run" ? $("bench") : $(`view-${name}`)).replaceChildren(h("div.body", {}, h("p.block.notice", {}, error.message)));
}

async function route() {
  const [name, a, b] = location.hash.slice(1).split("/");
  try {
    if (name === "saved") { view("saved"); await drawSaved($("view-saved"), info, { replay, missed: runMissed }); }
    else if (name === "compare") { view("compare"); await drawCompare($("view-compare"), info, a, b); }
    else {
      view("run");
      const id = a || (await api("/api/info")).running;
      if (!id) home();
      else if (id !== shown) await open(id);
    }
  } catch (error) { show(error); }
}
addEventListener("hashchange", route);
$("setup").open = !small.matches;
small.addEventListener("change", () => { $("setup").open = !small.matches; });
await route();
