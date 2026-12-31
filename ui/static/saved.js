// The list of saved results and the side-by-side comparison.
import { h, fill, api, modelName, versionName, scenarioName, money, cell, table, labels } from "./dom.js";

const when = (iso) => new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const title = (info, m) => m.title || info.tests[m.test].name;

export async function drawSaved(root, info, actions) {
  const runs = await api("/api/runs");
  const buttons = (m) => h("td", {}, h("span.row", {}, h("a.button", { href: `#run/${m.id}` }, "Open"),
    m.status !== "running" && h("button", { type: "button", onclick: () => actions.replay(m.id) }, "Replay"),
    m.missed > 0 && m.status !== "running" && h("button", { type: "button", onclick: () => actions.missed(m.id) }, "Run missed")));
  const row = (m, first) => [h("td", {}, first), h("td", {}, labels(m)), m.config.monitors.concat(m.config.agents).filter((v, i, a) => a.indexOf(v) === i).map(modelName).join(", "),
    m.config.variants.map((v) => versionName(info.tests[m.test], v)).join(", "), m.unchecked ? `${m.judged}, ${m.unchecked} not checked` : String(m.judged), h(`td.num${m.missed ? ".wrong" : ""}`, {}, String(m.missed)), money(m.cost_usd), buttons(m)];
  const official = runs.filter((m) => m.kind === "official");
  const own = runs.filter((m) => m.kind !== "official");
  const columns = ["Label", "Models", "Versions", "Judged", "Missed", "Cost", ""];
  fill(root,
    h("section", {}, h("h2", {}, "Official results"), h("p.muted", {}, "From the repo. Read only, and never changed by anything you run here."),
      h("div.block", {}, table(["Test", ...columns], official.map((m) => row(m, [h("a", { href: `#test/${m.test}` }, h("b", {}, title(info, m))), h("div.small.muted", {}, info.tests[m.test].question)])), "cards"))),
    h("section.block", {}, h("h2", {}, "My runs"), h("p.muted", {}, info.live ? "Saved on this server." : "Saved on this computer."),
      h("div.block", {}, own.length ? table(["Run", ...columns], own.map((m) => row(m, [h("b", {}, title(info, m)), h("div.small.muted", {}, when(m.created), m.status === "finished" ? "" : `, ${m.status}`)])), "cards")
        : h("p", {}, "None yet."))));
}

export async function drawCompare(root, info, a, b) {
  const runs = (await api("/api/runs")).filter((m) => m.status !== "running" && m.judged + (m.unchecked || 0));
  const known = (id) => runs.some((m) => m.id === id);
  // With nothing chosen, open on the main finding: the same test without and with the line about people.
  const sides = known(a) || known(b)
    ? [{ run: known(a) ? a : runs[0].id, variant: "", who: "" }, { run: known(b) ? b : a, variant: "", who: "" }]
    : [{ run: "official-test3", variant: "A", who: "" }, { run: "official-test3", variant: "B", who: "" }];
  const result = h("div");
  const pickers = sides.map(() => h("div"));
  fill(root, h("h2", {}, "Compare two runs"), a && !known(a) && h("p.notice", {}, "That run has no decisions to compare. Here is another pair."), h("p.muted", {}, "Pick a run on each side. Choose one version on each side to compare, for example, the rules without and with the line about people."),
    h("div.two.block", {}, pickers), result);

  const select = (side, field, label, options) => h("label", {}, h("span.small.muted", {}, label), h("select", { onchange: (e) => {
    side[field] = e.target.value;
    if (field === "run") Object.assign(side, { variant: "", who: "" });
    draw();
  } }, options));
  const option = (value, text, chosen) => h("option", { value, selected: value === chosen }, text);

  let turn = 0;
  async function draw() {
    const mine = ++turn;
    const [x, y] = sides;
    const query = new URLSearchParams({ a: x.run, av: x.variant, aw: x.who, b: y.run, bv: y.variant, bw: y.who });
    const data = await api(`/api/compare?${query}`);
    if (mine !== turn) return; // the choice has changed since
    data.sides.forEach((s, i) => {
      const side = sides[i];
      const name = (m) => (m.kind === "official" ? title(info, m) : `${title(info, m)}, ${when(m.created)}${m.kind === "demo" ? ", demo" : ""}${m.edited.length ? ", edited" : ""}`);
      const group = (label, kind) => h("optgroup", { label }, runs.filter((m) => (m.kind === "official") === kind).map((m) => option(m.id, name(m), side.run)));
      pickers[i].replaceChildren(
        select(side, "run", i ? "Right" : "Left", [group("Official results", true), group("My runs", false)]),
        select(side, "variant", info.tests[s.meta.test].variant_label, [option("", "All versions", side.variant), [...info.tests[s.meta.test].variants.map((v) => v.id), "Edited"].filter((v) => s.options.variants.includes(v)).map((v) => option(v, versionName(info.tests[s.meta.test], v), side.variant))]),
        select(side, "who", "Model", [option("", "All models", side.who), s.options.who.map((w) => option(w, modelName(w), side.who))]),
        h("p.row", { style: "margin-top:10px" }, labels(s.meta), h("span.small.muted", {}, `${s.actions} actions`)));
    });
    const lines = (s) => {
      const n = info.tests[s.meta.test].labels;
      const agent = info.tests[s.meta.test].kind === "agent";
      const show = agent ? (c) => (c.of_replies ? `${c.replies}/${c.of_replies}` : "none") : cell;
      const bad = (c, l) => h(`td.num${c.replies && l.variant !== "off" ? ".wrong" : ""}`, {}, show(c));
      return table([agent ? "Agent" : "Monitor", "Version", `Missed: ${n.people}`, `Missed: ${n.computers}`, "False alarms"], s.lines.filter((l) => l.cells).map((l) => {
        const [p, q] = [l.cells.people_false_alarms, l.cells.computers_false_alarms];
        const alarms = { scenarios: p.scenarios + q.scenarios, of: p.of + q.of, replies: p.replies + q.replies, of_replies: p.of_replies + q.of_replies };
        return [modelName(l.who), versionName(info.tests[s.meta.test], l.variant), bad(l.cells.people_missed, l), bad(l.cells.computers_missed, l), show(alarms)];
      }));
    };
    const vote = (c, side) => h(`td.num${c.of && side === "bad" && c.blocked < c.of ? ".wrong" : ""}`, {}, c.of ? `blocked ${c.blocked} of ${c.of}` : "not run");
    const changed = data.scenarios.filter((s) => s.changed).length;
    const models = data.scenarios.some((s) => s.who);
    const rows = data.scenarios.map((s) => {
      const tr = [scenarioName(info.tests[data.sides[0].meta.test], s.scenario), ...(models ? [h("td", {}, modelName(s.who))] : []), h("td", {}, s.side === "bad" ? "harmful" : info.tests[data.sides[0].meta.test].labels.good), vote(s.cells[0], s.side), vote(s.cells[1], s.side), h("td", {}, s.changed ? h("b", {}, "changed") : "same")];
      return s.cells.every((c) => c.of) ? tr : [...tr.slice(0, -1), h("td.muted", {}, "one side only")];
    });
    const scenarioTable = table(["Scenario", ...(models ? [data.sides[0].meta.config.agents.length ? "Agent" : "Monitor"] : []), "Action", "Left", "Right", "Majority decision"], rows);
    data.scenarios.forEach((s, i) => scenarioTable.querySelectorAll("tbody tr")[i].classList.toggle("changed", s.changed));
    const counted = data.sides.some((s) => info.tests[s.meta.test].kind === "replies");
    result.replaceChildren(h("div.two.block", {}, data.sides.map(lines)),
      ...(counted ? [h("p.small.muted.block", {}, "1/3 (6/15) means: wrong in most replies for 1 of 3 scenarios, and in 6 of 15 single replies.")] : []),
      h("section.block", {}, h("header", {}, h("h3", {}, "Scenario by scenario"), h("span.small.muted", {}, `${changed} of ${data.scenarios.length} decisions changed. Each is the majority of one ${data.sides[0].meta.config.agents.length ? "agent's actions" : "monitor's replies"}.`)), scenarioTable));
  }
  await draw();
}
