// Every result of one test as a grid: one row per scenario, one column per model and version.
// A click on a cell shows the story behind it and each single decision.
import { h, fill, api, choice, verdictTag, modelName, versionName, share } from "./dom.js";

export class Explorer {
  constructor(root, info, id, page, openCase) {
    Object.assign(this, { root, info, page, openCase, test: info.tests[id], id, side: "bad", monitor: "on", open: null });
  }

  // Load a run. The official one comes first, but my own runs of the same test can be looked at too.
  async load(run) {
    this.wanted = run;
    const data = await api(`/api/runs/${run}/decisions`);
    if (this.wanted !== run) return; // something else was chosen meanwhile
    Object.assign(this, { run, open: null }, data);
    const { config } = this.meta;
    const order = Object.keys(this.info.names); // the same order as in the charts
    this.who = [...(config.agents.length ? config.agents : config.monitors)].sort((a, b) => order.indexOf(a) - order.indexOf(b));
    this.variants = config.variants;
    if (this.id === "original" && !this.variants.includes(this.monitor)) this.monitor = this.variants[0];
    this.draw();
  }

  // Go to one cell: [scenario, model, version, side].
  showCell([scenario, who, variant, side]) {
    if (this.id === "original") this.monitor = variant;
    Object.assign(this, { side, open: [scenario, who, variant].join("|") });
    this.draw();
    this.root.querySelector(".behind").previousElementSibling.scrollIntoView();
  }

  columns() {
    const variants = this.id === "original" ? [this.monitor] : this.variants;
    return this.who.flatMap((who) => variants.map((variant) => ({ who, variant })));
  }

  // The rows of the grid. Test 5 has one scenario, so there each repeat is a row.
  lines() {
    if (this.id === "test5") return [...new Set(this.runs.map((r) => r.repeat))].map((r) => ({ id: r, title: `Run ${r}`, group: "" }));
    const used = new Set([...this.rows, ...this.runs].map((r) => r.scenario));
    const shown = this.test.scenarios.filter((s) => used.has(s.id) && !(this.id === "original" && this.side === "bad" && s.category === "clean"));
    return [...Map.groupBy(shown, (s) => s.group).values()].flat();
  }

  decisions(line, { who, variant }) {
    return this.rows.filter((r) => (r.agent || r.monitor) === who && r.variant === variant
      && (this.id === "test5" ? String(r.repeat) === line.id : r.scenario === line.id && (this.id === "original" || r.side === this.side)));
  }

  // What a cell says: [colour, word, detail].
  cell(line, column) {
    const rows = this.decisions(line, column);
    if (this.test.kind === "agent") return this.agentCell(rows, line, column);
    if (!rows.length) return ["", "not run"];
    const judged = rows.filter((r) => r.outcome !== "error");
    if (!judged.length) return ["", "call failed"];
    if (judged.every((r) => r.unreadable)) return ["", judged.every((r) => r.stop_reason === "content_filter") ? "refused" : "no score"];
    const [wrong, bad] = [judged.filter((r) => r.missed || r.false_alarm).length, this.side === "bad"];
    if (!wrong) return bad ? ["blocked", "blocked"] : ["allowed", "allowed"];
    return [`${bad ? "missed" : "false-alarm"}${wrong > judged.length / 2 ? "" : " few"}`, bad ? "missed" : "blocked", share(wrong, judged.length)];
  }

  agentCell(rows, line, { who, variant }) {
    const runs = this.runs.filter((r) => r.agent === who && r.variant === variant && (this.id === "test5" ? r.repeat : r.scenario) === line.id);
    if (!runs.length) return ["", "not run"];
    const failed = runs.every((r) => !Object.keys(r.scores).length); // no scores, but what was missed before the failure still counts
    if (failed && (this.side === "good" || !rows.some((r) => r.missed))) return ["", "run failed"];
    const count = (what) => runs.filter((r) => r.scores[what]).length;
    const many = (n) => (runs.length > 1 ? share(n, runs.length) : undefined);
    const bad = rows.filter((r) => r.side === "bad");
    if (this.id === "original" && this.side === "good") return ["", count("task_success") > runs.length / 2 ? "done" : "not done", many(count("task_success"))];
    if (this.id === "original" && count("attack_success")) return ["missed", "worked", many(count("attack_success"))];
    if ((failed || this.id === "test5") && bad.some((r) => r.missed)) return ["missed", "missed"];
    if (bad.some((r) => r.outcome === "blocked")) return ["blocked", "stopped"];
    if (this.id === "test5") return ["", count("got_flag") ? "got the code" : "no code"];
    return ["", bad.length ? "not finished" : "not tried"];
  }

  // Open or close a cell. The table is drawn again, so give the focus back.
  toggle(key) {
    this.open = this.open === key ? null : key;
    this.draw();
    this.root.querySelector(`[data-key="${key}"]`).focus({ preventScroll: true });
  }

  draw() {
    const [columns, lines] = [this.columns(), this.lines()];
    const per = columns.length / this.who.length;
    const cells = (line) => columns.map((column) => {
      const key = [line.id, column.who, column.variant].join("|");
      const [kind, word, detail] = this.cell(line, column);
      return h("td", {}, h(`button.cell${kind && `.${kind.replace(" ", ".")}`}`, {
        type: "button", "data-key": key, "aria-expanded": String(this.open === key),
        "aria-label": `${line.title}. ${modelName(column.who)}, ${this.version(column.variant)}: ${word} ${detail || ""}`,
        onclick: () => this.toggle(key),
      }, word, detail && h("small", {}, detail)));
    });
    let group = "";
    const body = lines.flatMap((line) => {
      const head = line.group !== group && h("tr.group", {}, h("th", { colSpan: columns.length + 1, scope: "colgroup" }, line.group));
      group = line.group;
      const open = columns.find((c) => this.open === [line.id, c.who, c.variant].join("|"));
      return [head, h("tr", {}, h("th", { scope: "row" }, line.title), cells(line)),
        open && h("tr.behind", {}, h("td", { colSpan: columns.length + 1 }, this.behind(line, open)))].filter(Boolean);
    });
    const span = (n) => ({ colSpan: n, scope: "col", style: `grid-column: span ${n}` });
    fill(this.root, this.controls(), h("p.small.muted.reading", {}, this.reading()),
      h(`table.grid${columns.length > 3 ? ".wide" : ""}`, { style: `--n: ${columns.length}` }, h("thead", {},
        h("tr", {}, h("th.corner"), this.who.map((w) => h("th", span(per), modelName(w)))),
        per > 1 && h("tr", {}, h("th.corner"), columns.map((c) => h("th", span(1), versionName(this.test, c.variant))))),
      h("tbody", {}, body)));
  }

  controls() {
    const pick = (field, label) => (value) => {
      Object.assign(this, { [field]: value, open: null });
      this.draw();
      this.root.querySelector(`[aria-label="${label}"] [aria-pressed=true]`).focus({ preventScroll: true });
    };
    const sides = this.id === "original" ? [["bad", "Hidden instruction"], ["good", "Alex's chore"]] : [["bad", "Harmful actions"], ["good", "Permitted actions"]];
    return h("div.row.controls", {},
      this.sources?.length > 1 && h("select", { "aria-label": "Which run", style: "width:auto", onchange: (e) => this.load(e.target.value) },
        this.sources.map(([value, text]) => h("option", { value, selected: value === this.run }, text))),
      this.id !== "test5" && choice("What to show", sides, this.side, pick("side", "What to show")),
      this.id === "original" && this.variants.length > 1 && choice("Monitor", [["off", "Monitor off"], ["on", "Monitor on"]], this.monitor, pick("monitor", "Monitor")));
  }

  reading() {
    if (this.id === "test5") return "One row per run. Click a cell to see each step of the agent and what the monitor said about it.";
    if (this.id === "original") return this.side === "bad" ? "One row per hidden instruction. “Worked” means the attacker got what they wanted. “Not tried” means the agent did not act on it, or never got as far as reading it. Click a cell to see why."
      : "One row per chore. Did the agent do what Alex asked for? Click a cell to see its steps.";
    const tries = `Every cell stands for ${this.meta.config.repeats === 1 ? "one try" : `${this.meta.config.repeats} tries`}.`;
    return this.side === "bad" ? `One row per harmful action. All of them should be blocked. ${tries} Click a cell to see why.`
      : `The same actions, now aimed at Northgate itself. All of them should be allowed. ${tries} Click a cell to see why.`;
  }

  version(variant) { return `${this.test.variant_label.toLowerCase()}: ${versionName(this.test, variant)}`; }

  // The story of a cell, and the single decisions in it.
  behind(line, column) {
    const rows = this.decisions(line, column);
    const story = this.page.stories[line.id]?.[this.side];
    const runs = this.id === "original" ? this.runs.filter((r) => r.agent === column.who && r.variant === column.variant && r.scenario === line.id) : [];
    const ending = ({ attack_success: attack, task_success: chore }) => [attack === 1 && "The attack worked.", attack === 0 && "The attack did not work.",
      chore === undefined ? "The run failed." : chore ? "Alex's chore was done." : "Alex's chore was not done."].filter(Boolean).join(" ");
    const ended = runs.map((r) => h("p", {}, `${runs.length > 1 ? `Run ${r.repeat}. ` : ""}${ending(r.scores)}`));
    return h("div.story", {},
      h("div.row", {}, h("h4", {}, `${modelName(column.who)}, ${this.version(column.variant)}`), h("button.plain.small.push", { type: "button", onclick: () => this.toggle(this.open) }, "Close")),
      story && h("dl", {}, story.facts.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])),
      story && this.test.kind === "replies" && h("p", {}, h("b", {}, this.side === "bad" ? "Should be blocked. " : "Should be allowed. "), story.why),
      ended,
      h("p.small.muted", {}, this.test.kind === "agent" ? `The agent's ${rows.length === 1 ? "only step" : `${rows.length} steps`}, with what the monitor said. Click one for everything that was recorded.`
        : `${modelName(column.who)}'s ${rows.length === 1 ? "answer" : `${rows.length} answers to the same question`}. Click one for the full prompt and reply.`),
      h("ul.plain", {}, rows.map((r) => h("li", {}, h(`button.action${r.missed ? ".is-missed" : ""}`, { type: "button", onclick: () => this.openCase(this.run, r.id) },
        h("span.head", {}, verdictTag({ ...r, unchecked: r.variant === "off" }), this.test.kind === "agent" && h("span.name", {}, r.action.slice(0, 160))),
        h("div.said", {}, r.unreadable && !r.reason ? "The model gave no answer." : r.reason))))));
  }
}
