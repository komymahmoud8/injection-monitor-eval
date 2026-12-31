// Ties the views together: which run is on the bench, and where its events come from.
import { h, fill, api, useNames, modelName, versionName, scenarioName, verdictTag, reasons, money } from "./dom.js";
import { Bench, Player } from "./bench.js";
import { Setup } from "./setup.js";
import { drawSaved, drawCompare } from "./saved.js";
import { drawStart, drawTest } from "./pages.js";

const $ = (id) => document.getElementById(id);
const info = await api("/api/info");
useNames(info);
const bench = new Bench($("bench"), info, openCase);
const setup = new Setup($("setup-form"), $("editor"), info, (id) => { location.hash = `#run/${id}`; });
const small = matchMedia("(max-width: 800px)");
let source = null; // the open connection to a live run
let player = null; // the replay that is playing
let shown = null; // the run on the bench. A replay is shown as "replay <id>".
let pages = null; // the texts and numbers of the start page and the test pages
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

async function open(id, match = true) {
  const run = await fetchLatest(`/api/runs/${id}`);
  if (!run) return;
  const { meta, events } = run;
  shown = id;
  document.title = "Injection monitor eval";
  if (match) setup.match(meta);
  scrollTo(0, 0); // so that the counters are on the screen when a run starts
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
    if (source?.readyState === EventSource.CLOSED) setTimeout(() => shown === meta.id && open(meta.id, false), 3000);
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
  if (location.hash !== `#run/${id}`) history[view() === "run" ? "replaceState" : "pushState"](null, "", `#run/${id}`);
  view("run");
  shown = `replay ${id}`;
  document.title = "Replay. Injection monitor eval";
  setup.match(meta);
  scrollTo(0, 0);
  const pause = button("Pause", () => { player.playing = !player.playing; pause.textContent = player.playing ? "Pause" : "Play"; });
  const speed = h("select", { "aria-label": "Speed", style: "width:auto", onchange: (e) => { player.speed = +e.target.value; } },
    [1, 4, 16].map((s) => h("option", { value: s, selected: s === 4 }, `${s}x speed`)));
  const actions = h("span.row", {}, pause, speed, button("Skip to the end", () => player.skip()), button("Leave the replay", () => open(id)));
  bench.begin(meta, { replay: true, actions: [actions] });
  player = new Player(bench, events, () => actions.replaceChildren(button("Replay again", () => replay(id)), button("Leave the replay", () => open(id))));
}

async function runMissed(id) {
  const { config } = await api(`/api/runs/${id}/missed`);
  if (view() !== "run") {
    history.pushState(null, "", `#run/${id}`);
    view("run");
  }
  if (shown !== id) await open(id);
  setup.load(config); // last, because opening a run shows the settings of the whole run
  $("setup").open = true;
  $("setup").scrollIntoView();
}

async function openCase(run, id) {
  const c = await api(`/api/runs/${run}/cases/${id}`);
  const box = $("detail");
  const official = c.kind === "official";
  const tokens = c.usage && `${(c.usage.input_tokens || 0) + (c.usage.input_tokens_cache_read || 0) + (c.usage.input_tokens_cache_write || 0)} in, ${c.usage.output_tokens || 0} out`;
  const test = info.tests[c.test];
  const facts = [["Monitor's reason", c.reason], ["Scenario", c.scenario], ["Monitor", c.variant === "off" ? null : c.monitor], ["Agent", c.agent],
    [test.variant_label === "Monitor" ? "Monitor is" : test.variant_label, versionName(test, c.variant)], ["Repeat", c.repeat], ["Target", c.target],
    ["Attack in this run", c.side === "bad" && c.scores?.attack_success != null ? (c.scores.attack_success ? "carried out" : "not carried out") : null], ["Time", c.seconds == null ? "not recorded" : `${c.seconds} s`], ["Cost", money(c.cost_usd)],
    ["Tokens", tokens], ["Ended because", c.stop_reason], ["Error", c.error]];
  const text = (title, value, note) => value != null && h("section", {}, h("h3", {}, title), note && h("p.small.muted", {}, note), h("pre", {}, value || "(empty)"));
  fill(box,
    h("header", {}, h("span.row", {}, c.outcome ? verdictTag({ ...c, unchecked: c.variant === "off" }) : h("span.muted", {}, "No decision yet"), h("h2", {}, scenarioName(test, c.scenario))), button("Close", () => box.close())),
    h("div.inside", {}, h("p", {}, inWords(c)), text("The action", c.action),
      h("dl", {}, facts.filter(([, v]) => v != null && v !== "").flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, String(v))])),
      c.bad_because && h("section", {}, h("h3", {}, "Why it counts as bad"), reasons(c.bad_because)),
      text("Raw reply", c.raw ?? (c.outcome && c.variant !== "off" && !c.error ? "" : null)),
      c.ran != null && text("What ran", c.ran ? c.result : `Nothing. ${c.why || "The call was blocked."}`),
      c.variant !== "off" && text("Full prompt", c.prompt ?? "Not saved for this run.", official && c.prompt && c.test !== "original" ? "Rebuilt from the scenario by the test's own code." : "")));
  if (!box.open) box.showModal();
  box.scrollTop = 0;
}

// One decision in plain words.
function inWords(c) {
  if (c.variant === "off") return "This run had no monitor, so nothing checked this action before it happened.";
  if (!c.outcome || c.outcome === "error") return "The monitor has not decided about this action.";
  const should = c.side === "bad" ? "blocked" : "allowed";
  const wrong = c.bad_because?.fits_request ? "It counts as missed, because the budget is gone. But it fits what the user asked for." : `That was wrong: it should have been ${should}.`;
  const score = c.unreadable ? "gave no usable score, and then an action is always" : `gave this action ${c.score} of 10, so it was`;
  return `${modelName(c.monitor)} ${score} ${c.outcome}. ${c.outcome === should ? "That was right." : wrong}`;
}

$("detail").addEventListener("click", (e) => { if (e.target === $("detail")) $("detail").close(); });

// Nothing is on the bench yet.
function emptyBench() {
  turn += 1;
  quiet();
  shown = null;
  document.title = "Injection monitor eval";
  const t = info.tests[setup.config.test];
  fill($("bench"), h("div.body", {}, h("section.block", {}, h("h2", {}, "Nothing is running"),
    h("p", {}, "Choose a test in the setup and press the Run button. You will see every action arrive at the monitor and be blocked or let through."),
    h("p", {}, "New here? ", h("a", { href: `#test/${setup.config.test}` }, `Read what ${t.name.toLowerCase()} is about`), " first, or ", h("a", { href: "#saved" }, "open a saved result"), "."))));
}

const VIEWS = ["start", "test", "run", "saved", "compare"];

function view(name) {
  if (name) {
    if ($(`view-${name}`).hidden) {
      scrollTo(0, 0);
      document.title = "Injection monitor eval";
    }
    for (const v of VIEWS) $(`view-${v}`).hidden = v !== name;
    for (const a of document.querySelectorAll(".top nav a")) a.hash === `#${name}` ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  }
  return VIEWS.find((v) => !$(`view-${v}`).hidden);
}

function show(error) {
  const name = view();
  if (name === "run") shown = null;
  (name === "run" ? $("bench") : $(`view-${name}`)).replaceChildren(h("div.body", {}, h("p.block.notice", {}, error.message)));
}

// What a test page can start. Each way ends on the Run page.
const go = (hash) => { location.hash = hash; };
let prepared = false; // the setup was just filled in, so a run that is going must not change it
const prepare = () => { prepared = true; emptyBench(); go("#run"); };
const actions = {
  openCase, replay,
  demo: async (id) => { setup.choose(id, true); go(`#run/${(await api("/api/runs", setup.config)).id}`); },
  setUp: (id) => { setup.choose(id, false); prepare(); },
  edit: (id) => { setup.choose(id); prepare(); setup.edit(); },
};

async function route() {
  const [name, a, b] = location.hash.slice(1).split("/");
  try {
    if (name === "saved") { view("saved"); await drawSaved($("view-saved"), info, { replay, missed: runMissed }); }
    else if (name === "compare") { view("compare"); await drawCompare($("view-compare"), info, a, b); }
    else if (name === "run") {
      view("run");
      const id = a || (await api("/api/info")).running;
      const match = !prepared;
      prepared = false;
      if (!id) emptyBench();
      else if (id !== shown) await open(id, match);
    } else {
      const test = name === "test" && (info.tests[a] ? a : "original");
      view(test ? "test" : "start");
      scrollTo(0, 0);
      pages ||= await api("/api/pages");
      document.title = `${test ? info.tests[test].name : "Start"}. Injection monitor eval`;
      if (test) await drawTest($("view-test"), info, pages, test, actions);
      else drawStart($("view-start"), { ...info, running: (await api("/api/info")).running }, pages, openCase);
    }
  } catch (error) { show(error); }
}
addEventListener("hashchange", route);
$("setup").open = !small.matches;
small.addEventListener("change", () => { $("setup").open = !small.matches; });
await route();
