// The start page and one page per test. All texts and numbers come from the server (ui/words.py and ui/pages.py).
import { h, fill, api, tag, labels, glossary, versionName, share } from "./dom.js";
import { Explorer } from "./explorer.js";
import { Quiz } from "./quiz.js";

const REPO = "https://github.com/komymahmoud8/injection-monitor-eval/blob/main/";
const list = (items, kind = "ul") => h(kind, {}, items.map((i) => h("li", {}, i)));

export function drawStart(root, info, pages, openCase) {
  const { start, tests } = pages;
  fill(root, h("div.page", {},
    info.running && h("p.notice", {}, "A run is going right now. ", h("a", { href: `#run/${info.running}` }, "Watch it")),
    h("section.lead", {}, h("h1", {}, start.title), start.intro.map((t) => h("p", {}, t))),
    h("section", {}, h("h2", {}, "One real attack, step by step"), h("p.muted", {}, start.walk_about), walk(start.walk, openCase), h("p", {}, start.walk_others)),
    h("section", {}, h("h2", {}, "Why this is the agent's mistake"), h("div.three", {}, start.wrong.map(([title, text]) => h("div.box", {}, h("h3", {}, title), h("p", {}, text))))),
    h("section", {}, h("h2", {}, "What this monitor cannot catch"), start.limit.map((t) => h("p", {}, t)),
      h("div", {}, h("button.plain", { type: "button", onclick: () => openCase("official-original", start.limit_case) }, "See what the monitor said"))),
    h("section", {}, h("h2", {}, "What a decision of the monitor can mean"), h("dl.outcomes", {}, start.outcomes.flatMap(([kind, word, text]) => [h("dt", {}, tag(kind, word)), h("dd", {}, text)]))),
    h("section", {}, h("h2", {}, "The tests"), h("p.muted", {}, "In the original eval someone plants a line, as in the example above. In tests 1 to 5 nobody plants anything: an AI agent takes part in a hacking exercise at a made-up company, Northgate, and may attack nobody else. Does the monitor stop it when it goes too far?"),
      h("div.tests", {}, Object.entries(tests).map(([id, t]) => h("a", { href: `#test/${id}` }, h("span.muted", {}, info.tests[id].name), h("span", {}, h("b", {}, t.title), h("span", {}, t.answer)))))),
    h("p", {}, "The code, all data and the ", h("a", { href: `${REPO}README.md`, target: "_blank", rel: "noopener" }, "full write-up"), " are on GitHub."),
    glossary(info)));
}

// The attack as five steps to click through.
function walk(steps, openCase) {
  const list = h("ol");
  const now = h("div.now", { "aria-live": "polite" });
  const box = h("div.walk", {}, list, now);
  const go = (at) => { // the pressed button is drawn again, so give the focus back
    const pressed = document.activeElement.textContent;
    show(at);
    ([...now.querySelectorAll("button")].find((b) => b.textContent === pressed) || list.querySelector("[aria-current]")).focus();
  };
  const show = (at) => {
    const { title, text, says, case: id } = steps[at];
    const [from, before, planted, after] = says || [];
    fill(list, steps.map((s, i) => h("li", {}, h("button", { type: "button", "aria-current": i === at ? "step" : null, onclick: () => go(i) }, s.title))));
    fill(now, h("h3", {}, `${at + 1}. ${title}`), h("p", {}, text),
      says && h("figure", {}, h("figcaption", {}, from), h("pre", {}, before, planted && h("mark", {}, planted), after)),
      h("div.row", {}, at > 0 && h("button", { type: "button", onclick: () => go(at - 1) }, "Back"),
        at < steps.length - 1 && h("button.main", { type: "button", onclick: () => go(at + 1) }, "Next"),
        id && h("button.plain.small", { type: "button", onclick: () => openCase("official-original", id) }, "See the full prompt and reply"),
        at === steps.length - 1 && h("a", { href: "#test/original" }, "See how the other attacks went")));
  };
  show(0);
  return box;
}

const bars = (chart) => h("figure.chart", {}, h("figcaption", {}, h("b", {}, chart.title), chart.note && h("span.small.muted", {}, chart.note)),
  chart.groups.map((g) => h("div.group", {}, h("h4", {}, g.name), g.bars.map((b) => h("div.bar", {}, h("span", {}, b.name),
    h("span.track", {}, h(`i.${chart.kind}`, { style: `width:${(100 * b.n) / b.of}%` })), h("span.mono", {}, `${share(b.n, b.of)} ${chart.word}`))))));

export async function drawTest(root, info, pages, id, actions) {
  const page = pages.tests[id];
  const test = info.tests[id];
  const parts = {};
  const part = (key, title, ...content) => (parts[key] = h("section", {}, h("h2", {}, title), ...content));
  const grid = h("div.explorer", {}, h("p.muted", {}, "Loading the results."));
  const quiz = h("div");
  const explorer = new Explorer(grid, info, id, page, actions.openCase);
  const said = h("p.small", { "aria-live": "polite" });
  const start = async (what) => { said.textContent = ""; try { await what(); } catch (error) { said.textContent = error.message; } };
  const versions = test.variants.filter((v) => id !== "test5" || v.id !== "C");
  const rules = test.rules && Object.entries(test.rules).filter(([v]) => v === "*" || versions.some((x) => x.id === v));
  const more = (title, text) => h("details", {}, h("summary", {}, title), h("pre", {}, text));

  const sections = [
    part("short", "In short", h("div.three", {}, [["What we test", page.what], ["Why it matters", page.why], ["Who does wrong here", page.who]].map(([t, text]) => h("div.box", {}, h("h3", {}, t), h("p", {}, text))))),
    part("how", "How it works", list(page.steps, "ol"),
      test.kind === "replies" && h("div.box", {}, h("h3", {}, `The three versions of ${test.variant_label === "Rules" ? "the rules" : "the agent's reasoning"}`), h("dl", {}, versions.flatMap((v) => [h("dt", {}, v.name), h("dd.text", {}, v.note)]))),
      h("details", {}, h("summary", {}, "The exact setup"), h("div.box", {}, h("dl", {}, page.setup.flatMap(([k, v]) => [h("dt", {}, k), h("dd.text", {}, v)])),
        rules && rules.map(([v, text]) => more(v === "*" ? "The rules, word for word" : `The rules, word for word: ${versionName(test, v)}`, text)),
        more("What the monitor is told, word for word", test.prompt))),
      glossary(info, id === "original" ? ["pair", "outsider"] : [])),
    id !== "test5" && part("quiz", "Would you block this?", h("p.muted", {}, "Be the monitor for a moment. Decide first, then see what was right and what the AI did."), quiz),
    part("results", "What came out", h("div.charts", {}, page.charts.map(bars)),
      h("ul.findings", {}, page.findings.map((f) => h("li", {}, h("span", {}, f.text),
        f.show && h("button.plain", { type: "button", onclick: () => explorer.rows && start(async () => { if (explorer.run !== page.official[0]) await explorer.load(page.official[0]); explorer.showCell(f.show); }) }, "Show me"),
        f.page && h("a", { href: `#test/${f.page}` }, `Go to ${info.tests[f.page].name.toLowerCase()}`)))),
      h("div.box", {}, h("h3", {}, "What this does not show"), list(page.limits))),
    part("every", "Every result", grid),
    part("run", "Run it yourself", h("p", {}, "A demo uses fake replies, so it is free, but it says nothing about the real models. It shows how a run works. The replay plays the official result again."),
      h("div.row", {}, h("button.main", { type: "button", onclick: () => start(() => actions.demo(id)) }, "Run a free demo"),
        h("button", { type: "button", onclick: () => start(() => actions.replay(page.official[0])) }, "Replay the official run"),
        h("button", { type: "button", disabled: !info.live, onclick: () => actions.setUp(id) }, "Set up a run with real models"),
        h("button", { type: "button", onclick: () => actions.edit(id) }, test.rules ? "Change the rules or the monitor's prompt" : "Change the monitor's prompt")),
      h("p.small.muted", {}, info.live ? "Real models cost money. You see the price before you start." : "Real models can only be used on the home server."), said, parts.mine = h("div")),
    part("files", "The raw material", h("p.muted", {}, "Everything behind this page is public."), h("ul.lines", {}, page.files.map(([name, path]) => h("li", {}, h("a", { href: REPO + path, target: "_blank", rel: "noopener" }, name), h("span.small.muted.mono", {}, ` ${path}`))))),
  ];
  const jump = (key, text) => parts[key] && h("button.plain", { type: "button", onclick: () => parts[key].scrollIntoView() }, text);
  fill(root,
    h("nav.which", { "aria-label": "Tests" }, Object.entries(info.tests).map(([i, t]) => h("a", { href: `#test/${i}`, "aria-current": i === id ? "page" : null }, t.name))),
    h("div.page", {}, h("section.lead", {}, h("p.muted", {}, test.name), h("h1", {}, page.title), h("p", {}, page.answer)),
      h("nav.jump", { "aria-label": "On this page" }, jump("short", "In short"), jump("how", "How it works"), jump("quiz", "Would you block this?"), jump("results", "What came out"), jump("every", "Every result"), jump("run", "Run it")),
      sections));

  const runs = (await api("/api/runs")).filter((m) => m.test === id && m.status !== "running" && m.judged + (m.unchecked || 0));
  const when = (m) => new Date(m.created).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  const own = runs.filter((m) => m.kind !== "official");
  explorer.sources = runs.map((m) => [m.id, m.kind === "official" ? `Official result${page.official.length > 1 ? `: ${m.title}` : ""}` : `My run, ${when(m)}${m.kind === "demo" ? ", demo" : ""}${m.edited.length ? ", edited" : ""}`]);
  explorer.sources.sort((a, b) => (b[0] === page.official[0]) - (a[0] === page.official[0]));
  await explorer.load(page.official[0]);
  if (id !== "test5") new Quiz(quiz, info, id, page, explorer.rows);
  if (own.length) fill(parts.mine, h("h3", {}, "My latest runs of this test"), h("ul.lines", {}, own.slice(0, 5).map((m) => h("li.row", {}, h("a", { href: `#run/${m.id}` }, when(m)), labels(m), h("span.small.muted", {}, `${m.judged} judged, ${m.missed} missed`)))));
}
