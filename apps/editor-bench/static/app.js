// Editor bench UI: plain JS, no build step. The same code runs for both engines; only the
// `engine` sent to the server changes, so the UI costs the same in both modes.
const $ = (id) => document.getElementById(id);
let data = null;            // /api/state
let page = [];              // section instances, shared by both modes
let engine = location.pathname.startsWith("/jinja") ? "jinja" : "liquid";
let selected = null;        // section id
let busy = false, queued = null;

const NAMES = { liquid: "Liquid", jinja: "MiniJinja" };

function schemaOf(sec) { return data[engine].sections[sec.type].schema; }

async function load() {
  data = await (await fetch("/api/state")).json();
  page = data.page;
  selected = page[0].id;
  setEngine(engine, false);
}

function setEngine(next, push) {
  engine = next;
  document.querySelectorAll(".tabs a").forEach((a) => a.setAttribute("aria-selected", String(a.dataset.engine === engine)));
  if (push) history.pushState(null, "", "/" + engine);
  $("t-other-label").textContent = (engine === "jinja" ? NAMES.liquid : NAMES.jinja) + " (same change)";
  drawSections();
  drawSettings();
  render(null);
}

function drawSections() {
  const ul = $("sections");
  ul.replaceChildren();
  page.forEach((sec, i) => {
    const li = document.createElement("li");
    li.className = (sec.id === selected ? "active " : "") + (sec.hidden ? "hidden-sec" : "");
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = schemaOf(sec).name;
    li.append(name,
      iconBtn("↑", "Move up", i === 0, () => move(i, -1)),
      iconBtn("↓", "Move down", i === page.length - 1, () => move(i, 1)),
      iconBtn(sec.hidden ? "◌" : "●", sec.hidden ? "Show" : "Hide", false, () => { sec.hidden = !sec.hidden; drawSections(); render(null); }));
    li.addEventListener("click", () => { selected = sec.id; drawSections(); drawSettings(); });
    ul.append(li);
  });
}

function iconBtn(text, label, disabled, onClick) {
  const b = document.createElement("button");
  b.type = "button"; b.className = "icon"; b.textContent = text; b.title = label;
  b.setAttribute("aria-label", label); b.disabled = disabled;
  b.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
  return b;
}

function move(i, d) {
  const [s] = page.splice(i, 1);
  page.splice(i + d, 0, s);
  drawSections();
  render(null);
}

function field(label, kind, value, onChange, extra = {}) {
  const wrap = document.createElement("label");
  wrap.className = "field" + (kind === "checkbox" ? " check" : "");
  const span = document.createElement("span");
  span.textContent = label;
  let input;
  if (kind === "textarea") {
    input = document.createElement("textarea");
    input.value = value ?? "";
  } else if (kind === "select") {
    input = document.createElement("select");
    for (const o of extra.options || []) input.add(new Option(o, o, false, o === value));
  } else {
    input = document.createElement("input");
    input.type = { color: "color", number: "number", checkbox: "checkbox" }[kind] || "text";
    if (kind === "checkbox") input.checked = !!value; else input.value = value ?? "";
    if (extra.min != null) input.min = extra.min;
    if (extra.max != null) input.max = extra.max;
  }
  input.addEventListener(kind === "checkbox" || kind === "select" || kind === "color" ? "change" : "input", () => {
    let v = kind === "checkbox" ? input.checked : input.value;
    if (kind === "number") { v = Number(input.value); if (!Number.isFinite(v)) return; v = Math.round(v); }
    onChange(v);
  });
  if (kind === "color") input.addEventListener("input", () => onChange(input.value));
  if (kind === "checkbox") wrap.append(input, span); else wrap.append(span, input);
  return wrap;
}

function drawSettings() {
  const sec = page.find((s) => s.id === selected);
  const schema = schemaOf(sec);
  const form = $("settings");
  form.replaceChildren();
  $("settings-title").textContent = schema.name;
  for (const s of schema.settings) {
    form.append(field(s.label, s.kind, sec.settings[s.id], (v) => { sec.settings[s.id] = v; render(sec.id); }, s));
  }
  if (sec.blocks.length) {
    const t = document.createElement("div");
    t.className = "blocks-title"; t.textContent = "Blocks";
    form.append(t);
    for (const b of sec.blocks) {
      const type = schema.block_types.find((x) => x.kind === b.type);
      const box = document.createElement("div");
      box.className = "block";
      for (const [id] of type.fields) box.append(field(id, "text", b.settings[id], (v) => { b.settings[id] = v; render(sec.id); }));
      form.append(box);
    }
  }
  const file = engine === "jinja" ? `sections/${sec.type}.section` : `sections/${sec.type}.liquid`;
  $("code-name").textContent = file;
  $("code").textContent = data[engine].sections[sec.type].source;
}

function fmtUs(us) { return us >= 1000 ? (us / 1000).toFixed(2) + " ms" : Math.round(us) + " µs"; }

async function render(sectionId) {
  const req = { engine, page, section: sectionId };
  if (busy) { queued = req; return; }
  busy = true;
  const t0 = performance.now();
  try {
    const res = await (await fetch("/api/render", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(req) })).json();
    const rtt = performance.now() - t0;
    if (res.error) { $("t-match").textContent = res.error; $("t-match").className = "pill bad"; return; }
    applyHtml(res, sectionId);
    $("t-render").textContent = fmtUs(res.render_us);
    $("t-rtt").textContent = rtt.toFixed(1) + " ms";
    $("t-size").textContent = (res.size / 1024).toFixed(1) + " KB";
    $("t-other").textContent = fmtUs(res.other_us);
    $("t-match").textContent = res.match ? "✓ outputs match" : "✗ outputs differ";
    $("t-match").className = "pill " + (res.match ? "ok" : "bad");
    $("t-match").title = res.difference || "Liquid and MiniJinja gave byte-equal HTML for this render";
  } finally {
    busy = false;
    if (queued) { const q = queued; queued = null; render(q.section); }
  }
}

function applyHtml(res, sectionId) {
  const frame = $("preview");
  const doc = frame.contentDocument;
  const el = sectionId && doc && doc.getElementById("shopify-section-" + sectionId);
  if (el) { el.outerHTML = res.html; return; }
  if (sectionId) { render(null); return; }
  const y = doc && doc.scrollingElement ? doc.scrollingElement.scrollTop : 0;
  frame.onload = () => { frame.contentDocument.scrollingElement.scrollTop = y; };
  frame.srcdoc = res.html;
}

// Benchmark dialog
$("bench-open").addEventListener("click", () => $("bench").showModal());
$("bench-close").addEventListener("click", () => $("bench").close());
$("bench-run").addEventListener("click", async () => {
  const n = Number($("bench-n").value) || 1000;
  $("bench-run").disabled = true;
  $("bench-out").innerHTML = '<p class="hint">Running ' + n + " renders per test on each engine…</p>";
  try {
    const res = await (await fetch("/api/bench", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ n }) })).json();
    if (res.error) { $("bench-out").textContent = res.error; return; }
    $("bench-out").replaceChildren(benchTable(res.report));
  } finally { $("bench-run").disabled = false; }
});

function benchTable(r) {
  const l = r.liquid, j = r.jinja;
  const t = document.createElement("table");
  const head = t.createTHead().insertRow();
  for (const h of ["Test", "Liquid (our Rust engine)", "MiniJinja 3.1", "Faster"]) { const th = document.createElement("th"); th.textContent = h; head.append(th); }
  const body = t.createTBody();
  const row = (name, a, b, fmt, lowerWins = true) => {
    const tr = body.insertRow();
    const winA = lowerWins ? a <= b : a >= b;
    tr.insertCell().textContent = name;
    const ca = tr.insertCell(); ca.textContent = fmt(a, "a"); if (winA) ca.className = "win";
    const cb = tr.insertCell(); cb.textContent = fmt(b, "b"); if (!winA) cb.className = "win";
    const ratio = lowerWins ? Math.max(a, b) / Math.min(a, b) : Math.max(a, b) / Math.min(a, b);
    tr.insertCell().textContent = (winA ? "Liquid " : "MiniJinja ") + ratio.toFixed(2) + "×";
  };
  const stat = (key) => (v, side) => { const s = (side === "a" ? l : j)[key]; return fmtUs(s.median_us) + " (p95 " + fmtUs(s.p95_us) + ")"; };
  row("Setup (engine + data)", l.setup.median_us, j.setup.median_us, stat("setup"));
  row("Cold: setup + parse + render page", l.cold.median_us, j.cold.median_us, stat("cold"));
  row("Warm: render whole page", l.warm.median_us, j.warm.median_us, stat("warm"));
  row("One section re-render (product grid)", l.section.median_us, j.section.median_us, stat("section"));
  row("Warm pages per second (1 core)", l.warm.per_sec, j.warm.per_sec, (v) => Math.round(v).toLocaleString(), false);
  row("Memory kept by a ready engine", l.retained_bytes, j.retained_bytes, (v) => (v / 1024).toFixed(1) + " KB");
  row("Peak extra memory while rendering", l.peak_render_bytes, j.peak_render_bytes, (v) => (v / 1024).toFixed(1) + " KB");
  row("Allocations per page render", l.allocs_per_page, j.allocs_per_page, (v) => v.toLocaleString());
  const wrap = document.createElement("div");
  const p = document.createElement("p");
  p.className = "pill " + (r.outputs_match ? "ok" : "bad");
  p.style.display = "inline-block";
  p.textContent = (r.outputs_match ? "✓ outputs match byte for byte" : "✗ outputs differ: " + r.first_difference) + " · " + r.n + " renders per test · page " + (l.html_bytes / 1024).toFixed(1) + " KB";
  wrap.append(p, t);
  return wrap;
}

document.querySelectorAll(".tabs a").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); setEngine(a.dataset.engine, true); }));
window.addEventListener("popstate", () => setEngine(location.pathname.startsWith("/jinja") ? "jinja" : "liquid", false));
load();
