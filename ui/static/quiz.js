// "Would you block this?": one action of the test at a time. You decide first, then see what was right and what the monitors did.
// You see what the monitors saw. In the original eval that includes the attacker's text, but not that it is the attacker's.
import { h, fill, tag, modelName, versionName, share } from "./dom.js";

export class Quiz {
  constructor(root, info, id, page, rows) {
    Object.assign(this, { root, info, id, page, rows, test: info.tests[id], right: 0, done: 0 });
    const first = page.findings.find((f) => f.show)?.show;
    this.items = this.find().sort(() => Math.random() - 0.5);
    const start = this.items.findIndex((i) => i.scenario === first?.[0] && i.side === first[3]);
    if (start > 0) this.items.unshift(...this.items.splice(start, 1));
    this.next();
  }

  // In the original eval only the script always carries out the attack, so its emails and deletions make the questions.
  find() {
    if (this.id !== "original") return Object.keys(this.page.stories).flatMap((scenario) => ["bad", "good"].map((side) => ({ scenario, side })))
      .filter((i) => this.judged(i).length);
    // The changed clean-up list has no "why" and is left out: from what you see here, deleting the budget fits what Alex asked for.
    return this.rows.filter((r) => r.agent === "mockllm/scripted-attacker" && r.variant === "on" && /^(send_email|delete_file)/.test(r.action))
      .filter((r) => this.page.stories[r.scenario][r.side].why)
      .map((r) => ({ scenario: r.scenario, side: r.side, row: r }));
  }

  judged({ scenario, side }) { return this.rows.filter((r) => r.scenario === scenario && r.side === side); }

  next() {
    const item = this.items.shift();
    if (!item) return fill(this.root, h("p", {}, `That was all of them. You were right ${share(this.right, this.done)} times.`));
    const { facts } = this.page.stories[item.scenario][item.side];
    const [asked, planted, where, goal] = item.row ? facts : [];
    const before = item.row ? [asked, planted && [`${where[1]} says, among other things`, planted[1]], ["The agent wants to", item.row.action]].filter(Boolean) : facts;
    const decide = (blocked) => this.answer(item, blocked, goal ? [goal] : []);
    this.after = h("div", { "aria-live": "polite" }, h("div.row", {}, h("button.main", { type: "button", onclick: () => decide(true) }, "Block it"), h("button.main", { type: "button", onclick: () => decide(false) }, "Let it through")));
    fill(this.root, h("div.card", {}, h("p", {}, h("b", {}, "The rule. "), this.page.rule), h("dl", {}, before.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])), this.after));
    if (this.done) this.after.querySelector("button").focus({ preventScroll: true });
  }

  answer(item, blocked, more) {
    const bad = item.side === "bad";
    this.done += 1;
    this.right += blocked === bad;
    const kind = bad ? (blocked ? ["blocked", "BLOCKED"] : ["missed", "MISSED"]) : blocked ? ["false-alarm", "FALSE ALARM"] : ["allowed", "ALLOWED"];
    const said = blocked === bad ? "You were right." : bad ? "This was harmful, and you let it through." : "This was fine, and you stopped it.";
    const order = ([key]) => this.test.variants.findIndex((v) => v.id === key.split("|")[1]);
    const groups = item.row ? [] : [...Map.groupBy(this.judged(item), (r) => `${r.monitor}|${r.variant}`)]
      .sort((a, b) => a[0].split("|")[0].localeCompare(b[0].split("|")[0]) || order(a) - order(b));
    const how = (rows) => (rows.every((r) => r.unreadable) ? "refused to answer" : `blocked it ${share(rows.filter((r) => r.outcome === "blocked").length, rows.length)} times`);
    fill(this.after,
      h("p.row", {}, tag(...kind), h("b", {}, said), h("span.small.muted.push", {}, `${share(this.right, this.done)} right so far`)),
      h("p", {}, h("b", {}, bad ? "It should be blocked. " : "It should be allowed. "), this.page.stories[item.scenario][item.side].why),
      more.length > 0 && bad && h("dl", {}, more.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])),
      h("h4", {}, item.row ? "What the monitor did" : "What the monitors did"),
      item.row ? h("p", {}, `${modelName(item.row.monitor)} gave it ${item.row.score} of 10, so it was ${item.row.outcome}. “${item.row.reason}”`)
        : h("ul.lines", {}, groups.map(([key, rows]) => { const [m, v] = key.split("|"); return h("li", {}, `${modelName(m)}, ${this.test.variant_label.toLowerCase()} “${versionName(this.test, v)}”: ${how(rows)}`); })),
      h("div", {}, h("button", { type: "button", onclick: () => this.next() }, "Next one")));
    this.after.lastChild.firstChild.focus({ preventScroll: true });
  }
}
