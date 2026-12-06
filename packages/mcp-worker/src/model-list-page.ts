import { priceDetails } from "./siraya-prices.js";
import { siteSidebar, siteStyles } from "./site-shell.js";
import { headers, referenceNotes, type modelListRows } from "./model-list.js";

type Row = Awaited<ReturnType<typeof modelListRows>>[number];

function html(value: unknown): string {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function modelListPage(rows: Row[], generatedAt: string, live: boolean, admin: boolean): Response {
  const mode = admin ? "?manage=1" : "";
  const title = admin ? "Catalog specifications" : "Model catalog & pricing";
  const body = rows.map(({ cells, category, infron, openRouter, manual, automatic, officialPrice }) => {
    const benchmark = [infron, openRouter].filter(Boolean).map(metric =>
      metric ? metric.source + " · TTFT " + (metric.ttft?.toFixed(2) ?? "—") + " s · " +
      (metric.tps?.toFixed(1) ?? "—") + " tok/s · " + metric.observed_at.slice(0, 10) : "").join("\n");
    const values = cells.map((value, index) => {
      const name = ({ 4: "discount", 11: "rpm", 12: "tpm", 13: "ttft", 14: "tps" } as const)[index as 4 | 11 | 12 | 13 | 14];
      if (name && name !== "discount" && admin) {
        const metric = name === "ttft" || name === "tps";
        const inputValue = metric ? manual[name] : value;
        const placeholder = metric ? ` placeholder="${html(automatic[name] ?? "—")}"` : "";
        const sources = name === "tps" && benchmark ? `<details><summary>Sources</summary><small>${html(benchmark)}</small></details>` : "";
        return `<td><input type="number" min="0" step="${name === "rpm" || name === "tpm" ? "1" : "any"}"
          ${placeholder}
          aria-label="${name} for ${html(cells[3])}" name="${name}" value="${html(inputValue)}">${sources}</td>`;
      }
      const formatted = typeof value === "number" && name === "ttft" ? value.toFixed(2)
        : typeof value === "number" && name === "tps" ? value.toFixed(1)
        : typeof value === "number" && index >= 8 && index <= 12 ? value.toLocaleString("en-US") : value;
      if (name === "tps" && benchmark) return `<td><details><summary>${html(formatted ?? "—")}</summary><small>${html(benchmark)}</small></details></td>`;
      return `<td${index === 2 || index === 3 ? " data-no-translate" : ""}>${html(formatted ?? "—")}</td>`;
    });
    const price = priceDetails(officialPrice,html);
    return `<tr data-factor="${html(cells[4])}" data-id="${html(cells[3])}" data-category="${html(category)}" data-family="${html(cells[1])}">${values.slice(1,4).join("")}<td>${price}</td>${values[4]}<td class="net">${priceDetails(officialPrice,html,true)}</td>${values.slice(5).join("")}${admin ? '<td><button type="button" data-save>Save</button></td>' : ""}</tr>`;
  }).join("");
  const categories = [...new Set(rows.map(row => row.category))].sort();
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
  <title>${html(title)} | SIRAYA Model Router</title><style>
  *{box-sizing:border-box}body{margin:0;background:var(--wash);color:var(--ink);font:14px/1.5 system-ui,sans-serif}
  a{color:var(--blue);text-decoration:none}a:hover{text-decoration:underline}header{background:var(--panel);border-bottom:1px solid var(--line)}
  nav,main{padding:18px clamp(16px,4vw,64px)}nav{display:flex;gap:24px;align-items:center;flex-wrap:wrap}
  nav strong{color:var(--ink)}h1{font-size:clamp(30px,4vw,46px);margin:12px 0 0;letter-spacing:-.035em}
  p{margin:6px 0;color:var(--muted)}.toolbar{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:20px 0 10px}
  input,select,button,.button{font:inherit;color:inherit;background:var(--panel);border:1px solid var(--field-line);border-radius: var(--radius-sm);padding:7px 10px}
  button,.button{cursor:pointer}.primary{color:var(--on-accent);background:var(--teal);border-color:var(--teal)}.toolbar input[type=search]{width:min(300px,100%)}
  .table-region{overflow:auto;max-height:64vh;background:var(--panel);border:1px solid var(--line);border-radius: var(--radius-md)}
  table{border-collapse:separate;border-spacing:0;width:100%;white-space:nowrap}
  th,td{text-align:left;padding:9px 11px;border-bottom:1px solid var(--line)}th{background:var(--raised);position:sticky;top:0;z-index:1}
  td:nth-child(3){font-family:ui-monospace,monospace;color:var(--ink)}td input{width:100px;padding:4px}
  tbody tr:hover{background:var(--hover)}summary{cursor:pointer}details small{white-space:pre-line;color:var(--muted)}
  #status{min-height:24px}#status[data-error]{color:var(--coral)}
  ${siteStyles}
  body.site-app main#site-main{max-width:none;padding-inline:clamp(12px,2vw,32px)}
  .table-region{max-height:73vh}td{vertical-align:top;padding:8px}td:nth-child(2),td:nth-child(3){white-space:normal;min-width:10em;max-width:18em;overflow-wrap:anywhere}.net{background:var(--success-bg)}td input[name=discount]{width:6em}.catalog-price{font-size: var(--fs-13)}.catalog-price+.catalog-price{border-top:1px solid var(--line)}
  .table-region :is(th,td):is(:nth-child(5),:nth-child(n+10):nth-child(-n+16)){text-align:right}
  </style></head><body class="site-app">${siteSidebar(admin ? "/model-list?manage=1" : "/model-list")}
  <main id="site-main"><h1>${html(title)}</h1>${admin ? '<a href="/sales">Back to pricing management</a>' : ""}<p>${live ? "Live SIRAYA catalog checked" : "Last available SIRAYA catalog"} · ${html(generatedAt)}</p>
  <div class="toolbar"><input id="search" type="search" placeholder="Search model, ID, or family" aria-label="Search models">
  <select id="category" aria-label="Category"><option value="">All categories</option>
  ${categories.map(category => `<option>${html(category)}</option>`).join("")}</select>
  <a class="button" href="/model-list${mode}">Refresh catalog</a>
  <a class="button" data-export="Billing items" href="/model-list.xlsx${mode}">Excel · By billing item</a>
  <a class="button" data-export="Models" href="/model-list.xlsx?layout=model${admin ? "&amp;manage=1" : ""}">Excel · By model</a>
  ${admin ? '<button type="button" id="import">Import Model List v3</button><input type="file" accept=".xlsx" id="file" hidden>' : ""}
  ${admin ? '<button type="button" class="primary" id="save-all">Save all changes</button>' : ""}
  <span id="count" aria-live="polite">${rows.length === 0 ? "No models are available" : rows.length === 1 ? "1 model" : `${rows.length} models`}</span></div>
  ${admin ? '<p><a href="/sales">Propose catalog pricing changes</a></p>' : ""}<p id="status" role="status"></p>
  <div class="table-region table-scroll" role="region" aria-label="Model specifications" tabindex="0"><table><thead><tr>
  ${[...headers.slice(1,4),"Siraya list price",headers[4],"Discounted price",...headers.slice(5)].map(name => {
    const note = name === "RPM" || name === "TPM" ? referenceNotes[1]
      : name === "TTFT (s)" || name === "TPS" ? referenceNotes[0] : "";
    return `<th scope="col"${note ? ` title="${html(note)}" aria-describedby="metric-notes"` : ""}>${html(name)}</th>`;
  }).join("")}${admin ? '<th scope="col">Actions</th>' : ""}</tr></thead>
  <tbody>${body}</tbody></table></div>
  <p id="metric-notes">${referenceNotes.map(html).join(" ")}</p>
  <p>Weekly benchmark snapshots. Infron uses the 30-day median. OpenRouter uses the median of endpoint p50s over the preceding 30 minutes. ${admin ? "Open Sources to compare weekly figures." : "Expand TPS to compare sources."}</p>
  <p>A discount factor of 0.88 means you pay 88% of the list price.</p>
  ${admin ? '<p>Clear a TTFT or TPS override to use the automatic value.</p>' : ""}
  </main><script src="/model-list.js" defer></script></body></html>`, {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }
  });
}

export const modelListScript = String.raw`
const search = document.querySelector("#search");
const category = document.querySelector("#category");
const rows = [...document.querySelectorAll("tbody tr")];
const status = document.querySelector("#status");

function filter() {
  const term = search.value.trim().toLowerCase();
  let count = 0;
  for (const row of rows) {
    const names = [0, 1, 2].map(index => row.cells[index].textContent).join(" ").toLowerCase();
    row.hidden = !names.includes(term) || Boolean(category.value && category.value !== row.dataset.category);
    if (!row.hidden) count++;
  }
  document.querySelector("#count").textContent = !rows.length ? "No models are available"
    : count === 0 ? "No models match these filters"
    : count === 1 ? "1 model" : count + " models";
}

function feedback(message, error = false) {
  status.textContent = message;
  status.toggleAttribute("data-error", error);
}

async function submit(path, method, body) {
  const response = await fetch(path, {
    method, headers: { "content-type": "application/json" }, body: JSON.stringify(body)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || result.error || "Request failed.");
  return result;
}

search.addEventListener("input", filter);
category.addEventListener("change", filter);
const saveAll = document.querySelector("#save-all");
const rowButtons = [...document.querySelectorAll("[data-save]")];
function updatePrice(row) {
  const factor = row.dataset.factor;
  for (const amount of row.querySelectorAll('[data-rate]')) {
    amount.textContent = factor !== ""
      ? String(Number((Number(amount.dataset.rate) * Number(factor)).toPrecision(15))) : "—";
  }
}
rows.forEach(updatePrice);
let saving = false;

async function saveRows(targetRows) {
  if (saving) return;
  const edits = [];
  for (const row of targetRows) {
    const inputs = [...row.querySelectorAll("input")].filter(input => input.validity.badInput || input.value !== input.defaultValue);
    if (inputs.some(input => !input.reportValidity())) {
      feedback("Check the values for " + row.dataset.id + ".", true);
      return;
    }
    if (inputs.length) {
      edits.push({ row, fields: inputs.map(input => ({ input, text: input.value, value: input.value === "" ? null : input.valueAsNumber })) });
    }
  }
  if (!edits.length) {
    feedback("No unsaved changes.");
    return;
  }

  saving = true;
  const controls = new Set([saveAll, ...rowButtons]);
  for (const control of controls) control.disabled = true;
  try {
    const payload = edits.map(({ row, fields }) => ({
      id: row.dataset.id, values: Object.fromEntries(fields.map(({ input, value }) => [input.name, value]))
    }));
    await submit("/admin/model-list/save", "POST", { rows: payload });
    const count = edits.length;
    for (const { fields } of edits) {
      for (const { input, text } of fields) {
        const current = input.value;
        input.defaultValue = text;
        input.value = current;
      }
    }
    feedback("Saved " + count + (count === 1 ? " model" : " models") + ".");
  } catch (error) {
    feedback(error.message, true);
  } finally {
    saving = false;
    for (const control of controls) control.disabled = false;
  }
}

saveAll?.addEventListener("click", () => saveRows(rows));
document.querySelector("tbody").addEventListener("click", event => {
  const button = event.target.closest("[data-save]");
  if (button) saveRows([button.closest("tr")]);
});
`;
