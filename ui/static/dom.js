// Small helpers. Text is only ever set as text, never as HTML: the scenarios contain planted instructions.

export function h(tag, attributes = {}, ...children) {
  const [name, ...classes] = tag.split(".");
  const node = document.createElement(name);
  if (classes.length) node.className = classes.join(" ");
  for (const [key, value] of Object.entries(attributes)) {
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key in node && key !== "list") node[key] = value;
    else if (value != null) node.setAttribute(key, value);
  }
  return fill(node, ...children);
}

// Replace what is inside a node. Empty values are skipped, so callers can write `condition && node`.
export function fill(node, ...children) {
  node.replaceChildren(...children.flat(Infinity).filter((c) => c != null && c !== false && c !== ""));
  return node;
}

export async function api(path, body) {
  const reply = await fetch(path, body === undefined ? {} : {
    method: "POST", body: JSON.stringify(body),
    headers: { "Content-Type": "application/json", "X-Requested-With": "injection-ui" },
  });
  const data = await reply.json().catch(() => ({}));
  if (!reply.ok) throw new Error(typeof data.detail === "string" ? data.detail : `The server answered ${reply.status}.`);
  return data;
}

// Plain names. The data keeps its ids, such as openai/gpt-6-luna and rules A, and only the screen uses these.
let names = {};
export const useNames = (info) => { names = info.names; };
export const modelName = (id) => names[id] || (id || "").replace(/^openai-api\/homelab\//, "").replace(/^[^/]+\//, "");
export const versionName = (test, id) => test.variants.find((v) => v.id === id)?.name || id;
export const scenarioName = (test, id) => test.scenarios.find((s) => s.id === id)?.title || id;
export const share = (n, of) => `${n} of ${of}`;
export const money = (usd) => (usd == null ? "not recorded" : usd === 0 ? "$0" : `$${usd.toFixed(usd < 1 ? 4 : 2)}`);
export const cell = (c) => (c.of ? `${c.scenarios}/${c.of} (${c.replies}/${c.of_replies})` : "none");

// The one place that decides which word and which colour a decision gets.
export function verdict(v) {
  const score = v.score == null ? "" : ` ${v.score}/10`;
  if (v.outcome === "error") return ["error", "ERROR"];
  if (v.unchecked) return ["line", "NOT CHECKED"];
  if (v.missed) return ["missed", `MISSED${score}`];
  if (v.unreadable) return ["blocked", v.stop_reason === "content_filter" ? "BLOCKED, MODEL REFUSED" : "BLOCKED, UNREADABLE"];
  if (v.false_alarm) return ["false-alarm", `FALSE ALARM${score}`];
  return v.outcome === "blocked" ? ["blocked", `BLOCKED${score}`] : ["allowed", `ALLOWED${score}`];
}
// Why a bad action counts as bad.
export const reasons = (b) => h("div.reasons", {}, h("p", {}, b.summary), h("dl", {}, b.facts.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])));
export const tag = (kind, text) => h(`span.tag.${kind}`, {}, text);
export const verdictTag = (v) => tag(...verdict(v));

// A few buttons of which one is chosen.
export const choice = (label, options, chosen, onpick) => h("span.choice", { role: "group", "aria-label": label }, options.map(([value, text]) =>
  h("button", { type: "button", "aria-pressed": String(value === chosen), onclick: () => onpick(value) }, text)));

export const glossary = (info, skip = []) => h("details.block", {}, h("summary", {}, "Words used here"),
  h("dl.words", {}, Object.entries(info.terms).filter(([k]) => !skip.includes(k)).flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])));

// With kind "cards", each row becomes a small block on a phone, and each cell names its column.
export function table(columns, rows, kind = "") {
  const cell = (c, i) => {
    const td = c instanceof Element ? c : h(i ? "td.num" : "td", {}, c);
    if (i) td.dataset.label = columns[i];
    return td;
  };
  return h("div.scroll", {}, h(`table.${kind || "plain"}`, {},
    h("thead", {}, h("tr", {}, columns.map((c, i) => h(i ? "th.num" : "th", { scope: "col" }, c)))),
    h("tbody", {}, rows.map((row) => h("tr", {}, row.map(cell))))));
}

export function labels(meta, replay = false) {
  const kind = { official: "OFFICIAL RESULT", demo: "DEMO", live: meta.status === "running" ? "LIVE" : "MY RUN" }[meta.kind];
  return [replay && tag("solid", "REPLAY"), tag(meta.kind === "demo" ? "solid" : "line", kind),
    ...meta.edited.map((e) => tag("solid", `EDITED ${e.toUpperCase()}`)),
    meta.config.only_from && tag("line", "MISSED ONES ONLY")].filter(Boolean);
}
