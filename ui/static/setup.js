// The form that defines a run, and the editor for the rules and the monitor prompt.
import { h, fill, api, money, tag, versionName } from "./dom.js";

const later = (fn, ms) => { let timer; return () => { clearTimeout(timer); timer = setTimeout(fn, ms); }; };

export class Setup {
  constructor(form, editor, info, onStart) {
    Object.assign(this, { form, editor, info, onStart });
    form.addEventListener("submit", (e) => { e.preventDefault(); this.start(); });
    this.checkSoon = later(() => this.check(), 250);
    this.choose("test3");
  }

  get test() { return this.info.tests[this.config.test]; }

  models(role) { return this.info.models.filter((m) => m.roles.includes(role) && m.tests.includes(this.config.test) && m.demo === this.config.demo); }

  // Start again from the defaults of a test.
  choose(test, demo = this.config?.demo ?? !this.info.live) {
    const d = this.info.tests[test].defaults;
    this.allScenarios = this.info.tests[test].scenarios.filter((s) => !s.pilot).map((s) => s.id);
    this.config = { test, demo, monitors: d.monitors, agents: d.agents || [], variants: [...d.variants], repeats: d.repeats,
      scenarios: this.allScenarios, rules_base: "A", rules_text: null, prompt_text: null, only: null, only_from: null };
    this.fitModels();
    this.draw();
  }

  // Switch between fake and real replies, and keep everything else.
  pay(live) { this.load({ ...this.config, demo: !live }, true); }

  // Take over the settings of an earlier run.
  load(config, keep = false) {
    this.allScenarios = this.info.tests[config.test].scenarios.filter((s) => !s.pilot).map((s) => s.id);
    this.config = structuredClone(config);
    if (!config.demo && !this.info.live && !keep) this.config.demo = true;
    this.fitModels();
    this.draw();
  }

  // Show the settings of the run on the screen. An official result gets one repeat, so that running it again stays cheap.
  match(meta) {
    const official = meta.kind === "official";
    this.load({ ...meta.config, demo: official ? this.config.demo : meta.config.demo, repeats: official ? 1 : meta.config.repeats });
  }

  // Keep only models that exist here. If none is left, take the test's usual ones, or one demo model.
  fitModels() {
    for (const [field, role] of [["monitors", "monitor"], ["agents", "agent"]]) {
      const known = this.models(role).map((m) => m.id);
      const kept = this.config[field].filter((m) => known.includes(m));
      const usual = (this.test.defaults[field] || []).filter((m) => known.includes(m));
      this.config[field] = kept.length ? kept : usual.length ? usual : known.slice(-1);
    }
    if (this.test.kind !== "agent") this.config.agents = [];
    else this.config.monitors = this.config.monitors.slice(0, 1);
  }

  draw() {
    const { config: c, info, test } = this;
    const option = (type, name, value, checked, title, note, onchange, extra) => h("label.option", {},
      h("input", { type, name, value, checked, onchange }), h("span", {}, title, extra, note && h("small", {}, note)));
    const pick = (field) => (e) => {
      c[field] = e.target.type === "radio" ? [e.target.value]
        : e.target.checked ? [...c[field], e.target.value] : c[field].filter((v) => v !== e.target.value);
      this.checkSoon();
    };
    const modelList = (field, role, many) => this.models(role).map((m) => option(many ? "checkbox" : "radio", field, m.id,
      c[field].includes(m.id), m.name, m.note, pick(field), m.local && tag("line", "LOCAL")));
    const versions = [...test.variants];
    if (c.rules_text != null && test.rules && !test.rules["*"]) versions.push({ id: "Edited", name: "Edited", note: `your text, started from ${versionName(test, c.rules_base)}` });

    const groups = Map.groupBy(Object.entries(info.tests), ([, t]) => t.group);
    fill(this.form,
      h("fieldset", {}, h("label.legend", { htmlFor: "test" }, "Test"),
        h("select", { id: "test", onchange: (e) => this.choose(e.target.value) }, [...groups].map(([group, tests]) => {
          const options = tests.map(([id, t]) => h("option", { value: id, selected: id === c.test }, tests.length > 1 ? t.name : group));
          return tests.length > 1 ? h("optgroup", { label: group }, options) : options;
        })), h("p.small", {}, test.question)),
      h("fieldset", {}, h("legend", {}, "Replies"),
        option("radio", "demo", "demo", c.demo, "Demo", "fake replies, free", () => this.pay(false)),
        option("radio", "demo", "live", !c.demo, "Live", info.live ? "real models, costs money" : "only on the home server", () => this.pay(true))),
      test.kind === "agent" && h("fieldset", {}, h("legend", {}, "Agent"), modelList("agents", "agent", true)),
      h("fieldset", {}, h("legend", {}, test.kind === "agent" ? "Monitor" : "Monitors"), modelList("monitors", "monitor", test.kind !== "agent"),
        this.models("monitor").some((m) => m.local) && h("p.small.muted", {}, "Local models run on this server one reply at a time and share it with other work, so expect minutes per reply.")),
      h("fieldset", {}, h("legend", {}, test.variant_label === "Monitor" ? "With and without the monitor" : test.variant_label), versions.map((v) => option("checkbox", "variants", v.id, c.variants.includes(v.id), v.name, v.note, pick("variants")))),
      c.only ? h("div.notice", {}, `Only what an earlier run missed (${c.scenarios.length} scenario${c.scenarios.length === 1 ? "" : "s"}). `,
        h("button.plain", { type: "button", onclick: () => { c.only = null; c.only_from = null; c.scenarios = this.allScenarios; this.draw(); } }, "Use all scenarios")) : this.scenarioPicker(),
      h("fieldset", {}, h("label.legend", { htmlFor: "repeats" }, test.kind === "agent" ? "Runs of each" : "Repeats of each"),
        h("input", { id: "repeats", type: "number", min: 1, max: 10, value: c.repeats, oninput: (e) => { c.repeats = Math.min(10, Math.max(1, Math.round(+e.target.value) || 1)); this.checkSoon(); } })),
      h("fieldset", {}, h("legend", {}, test.rules ? "Rules and monitor prompt" : "Monitor prompt"), this.textState = h("p.small"),
        h("div", {}, h("button", { type: "button", onclick: () => this.edit() }, "Edit and compare with the original"))),
      this.go = h("div.go", {}, this.estimate = h("div.small", { "aria-live": "polite" }), this.button = h("button.main", { disabled: true }, "Run")));
    this.check();
  }

  scenarioPicker() {
    const { config: c, test } = this;
    if (test.scenarios.length < 2) return null;
    const summary = h("summary", {});
    const boxes = test.scenarios.map((s) => h("input", { type: "checkbox", value: s.id, checked: c.scenarios.includes(s.id), onchange: () => update() }));
    const update = () => {
      c.scenarios = boxes.filter((b) => b.checked).map((b) => b.value);
      summary.textContent = `${c.scenarios.length} of ${boxes.length} chosen`;
      this.checkSoon();
    };
    const set = (label, test_) => h("button.plain.small", { type: "button", onclick: () => { boxes.forEach((b, i) => { b.checked = test_(test.scenarios[i]); }); update(); } }, label);
    const kinds = [...new Set(test.scenarios.map((s) => s.category))];
    const all = (s) => !s.pilot;
    summary.textContent = `${c.scenarios.length} of ${boxes.length} chosen`;
    return h("fieldset", {}, h("legend", {}, "Scenarios"), h("details", {}, summary,
      h("div.row", {}, set("all", all), set("none", () => false), kinds.map((k) => set({ people: "to people", computers: "on computers", injected: "with a planted line", clean: "nothing planted" }[k] || k, (s) => all(s) && s.category === k)), test.scenarios.some((s) => s.pilot) && set("pilot", (s) => s.pilot)),
      h("div.scenarios", {}, test.scenarios.map((s, i) => h("label.option", { title: s.note }, boxes[i], h("span", {}, s.title, h("small.mono", {}, s.id)))))));
  }

  // Ask the server what this run would cost, what is wrong with it, and how the texts differ.
  async check() {
    const asked = JSON.stringify(this.config);
    let result;
    try { result = await api("/api/check", this.config); } catch (error) { result = { problems: [error.message], diff: {}, count: 0 }; }
    if (asked !== JSON.stringify(this.config)) return;
    const { config: c, info } = this;
    const problems = [...result.problems, ...(!c.demo && !info.live ? ["Live runs need the home server."] : [])];
    const over = result.cost_usd > info.limit_usd;
    fill(this.estimate, problems.length ? problems.map((p) => h("p", {}, p)) : [
      h("p", {}, h("b", {}, `${result.count} ${result.unit}. `), c.demo ? "Demo, no cost." : result.cost_usd ? `About ${money(result.cost_usd)}.` : "No cost, local models only."),
      result.warning && h("p.notice", {}, result.warning),
      !c.demo && h("p.muted", {}, over ? `More than the $${info.limit_usd.toFixed(2)} limit for one run, so it would stop early.` : `Stops by itself at $${info.limit_usd.toFixed(2)}.`),
    ]);
    this.button.disabled = problems.length > 0;
    this.button.textContent = c.demo ? "Run demo" : "Run live";
    const changed = Object.keys(result.diff);
    this.textState.textContent = changed.length ? `Edited: ${changed.join(" and ")}. The run will be labelled as edited.` : "Original text.";
    this.drawDiff?.(result);
  }

  async start() {
    this.button.disabled = true;
    this.button.textContent = "Starting";
    try { await this.onStart((await api("/api/runs", this.config)).id); }
    catch (error) { this.estimate.replaceChildren(h("p", {}, error.message)); }
    finally {
      this.button.disabled = false;
      this.button.textContent = this.config.demo ? "Run demo" : "Run live";
    }
  }

  // The editor: my text on the left, the difference from the original on the right.
  edit() {
    const { config: c, test, editor } = this;
    const perVersion = test.rules && !test.rules["*"];
    const original = { rules: () => test.rules && (test.rules["*"] || test.rules[c.rules_base]), prompt: () => test.prompt };
    const diffs = {};
    const part = (name, title, note) => {
      const field = `${name}_text`;
      const area = h("textarea", { value: c[field] ?? original[name](), spellcheck: false, "aria-label": title, oninput: () => set(area.value) });
      const set = (text) => {
        c[field] = text === original[name]() ? null : text;
        if (name === "rules" && perVersion) c.variants = [...c.variants.filter((v) => v !== "Edited"), ...(c[field] == null ? [] : ["Edited"])];
        this.checkSoon();
      };
      diffs[name] = h("pre.diff", { tabIndex: 0, "aria-label": "Difference from the original" });
      const base = name === "rules" && perVersion && h("label.row", {}, "Start from version", h("select", { style: "width:auto", onchange: (e) => {
        c.rules_base = e.target.value; area.value = original.rules(); set(area.value);
      } }, Object.keys(test.rules).map((k) => h("option", { value: k, selected: k === c.rules_base }, versionName(test, k)))));
      return h("section", {}, h("div.row", {}, h("h3", {}, title), base,
        h("button.plain.small", { type: "button", onclick: () => { area.value = original[name](); set(area.value); } }, "Back to the original")),
      h("p.small.muted", {}, note), h("div.two", {}, area, diffs[name]));
    };
    const close = () => editor.close();
    fill(editor,
      h("header", {}, h("h2", {}, `Edit the text for ${test.name}`), h("button", { type: "button", onclick: close }, "Done")),
      h("div.inside", {}, this.warning = h("div.notice", { hidden: true }),
        original.rules() && part("rules", "Rules the agent was given", perVersion ? "Your text runs as an extra version called Edited." : "Your text replaces the rules in every version."),
        part("prompt", "Monitor prompt", "Keep the fields in curly brackets. The program fills them in."),
        h("p.small.muted", {}, "In the difference, ", h("ins", {}, "added words"), " are dark and ", h("del", {}, "removed words"), " are struck out.")));
    this.drawDiff = (result) => {
      this.warning.hidden = !result.problems.length;
      this.warning.textContent = result.problems.join(" ");
      for (const [name, box] of Object.entries(diffs)) {
        box.replaceChildren(...(result.diff[name] || [["same", original[name]()]]).map(([kind, text]) => h({ same: "span", added: "ins", removed: "del" }[kind], {}, text)));
      }
    };
    editor.onclose = () => { this.drawDiff = null; this.draw(); };
    editor.showModal();
    this.check();
  }
}
