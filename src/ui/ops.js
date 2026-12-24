const $ = id => document.getElementById(id);
const state = { view: "shipments", offset: 0, limit: 25, selected: null, tab: "chat", total: 0, request: 0, telegramEnabled: false };
const labels = { en: "English", hi: "Hindi", hinglish: "Hinglish", ta: "Tamil" };
const pretty = value => String(value ?? "—").toLowerCase().replaceAll("_", " ").replace(/\b\w/g, c => c.toUpperCase());
const date = value => value ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(value)) : "—";
function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}
async function api(path, options) {
  const response = await fetch(path, options);
  if (!response.ok) throw new Error("Request failed (" + response.status + ")");
  return response.json();
}
function notify(message) {
  $("toast").textContent = message; $("toast").hidden = false;
  clearTimeout(notify.timer); notify.timer = setTimeout(() => $("toast").hidden = true, 3500);
}
function cell(row, text, className) {
  const td = element("td", text, className); row.append(td); return td;
}
function statusBadge(value) { return element("span", pretty(value), "status " + (value || "")); }
function clickable(row, select) {
  row.tabIndex = 0;
  row.addEventListener("click", select);
  row.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(); } });
}
function heading(names) {
  const tr = element("tr");
  names.forEach(name => tr.append(element("th", name)));
  $("table-head").replaceChildren(tr);
}
function shipmentRow(item) {
  const tr = element("tr");
  const first = cell(tr);
  const primary = element("div", null, "cell-primary");
  primary.append(element("span", (item.brand || "D").slice(0, 2).toUpperCase(), "avatar"));
  const name = element("span", item.awb); name.append(element("small", item.brand)); primary.append(name); first.append(primary);
  cell(tr, pretty(item.reason_code)); cell(tr).append(statusBadge(item.state));
  cell(tr, labels[item.language] || "—"); cell(tr, date(item.created_at));
  clickable(tr, () => openDetail(item)); return tr;
}
function supportRow(item) {
  const tr = element("tr");
  cell(tr, item.awb, "cell-primary"); cell(tr, item.brand); cell(tr, pretty(item.category));
  cell(tr).append(statusBadge(item.status)); cell(tr, date(item.created_at));
  clickable(tr, () => openDetail({ ...item, id: item.conversation_id, handoff_id: item.id })); return tr;
}
function duration(seconds) {
  if (seconds == null) return "—";
  const n = Number(seconds);
  return n < 60 ? Math.round(n) + "s" : n < 3600 ? Math.round(n / 60) + "m" : (n / 3600).toFixed(1) + "h";
}
async function metrics() {
  const m = await api("/api/ops/metrics");
  $("m-contacted").textContent = m.contacted.toLocaleString("en-IN");
  $("m-resolved").textContent = m.resolved.toLocaleString("en-IN");
  $("m-rescued").textContent = m.rescue_percent == null ? "—" : m.rescue_percent + "%";
  $("m-rescue-note").textContent = m.rescued + " delivered / " + m.rescue_requested + " requested";
  $("m-time").textContent = duration(m.median_seconds);
  $("m-cost").textContent = m.estimated_cost_per_rescue_inr == null ? "—" :
    new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(m.estimated_cost_per_rescue_inr);
}
async function options() {
  const data = await api("/api/ops/options");
  for (const [id, values] of [["brand", data.brands], ["reason", data.reasons]]) {
    for (const value of values) {
      const option = element("option", id === "reason" ? pretty(value) : value);
      option.value = value; $(id).append(option);
    }
  }
}
async function queue() {
  const request = ++state.request;
  const params = new URLSearchParams({ limit: state.limit, offset: state.offset });
  let path;
  if (state.view === "shipments") {
    for (const [key, id] of [["q","search"],["brand","brand"],["reason","reason"],["state","state"],["language","language"]]) {
      if ($(id).value) params.set(key, $(id).value);
    }
    path = "/api/ops/shipments?";
  } else {
    params.set("status", $("support-status").value); path = "/api/handoffs?";
  }
  const result = await api(path + params);
  if (request !== state.request) return;
  const shipments = state.view === "shipments";
  heading(shipments ? ["Shipment", "Failure reason", "State", "Language", "Contact created"] :
    ["Shipment", "Brand", "Issue", "Status", "Logged"]);
  $("rows").replaceChildren(...result.data.map(shipments ? shipmentRow : supportRow));
  if (!result.data.length) {
    const tr = element("tr"); const td = cell(tr, "No matching records.", "empty"); td.colSpan = 5; $("rows").append(tr);
  }
  state.total = result.total ?? (state.offset + result.data.length + (result.data.length === state.limit ? 1 : 0));
  $("total").textContent = shipments ? state.total.toLocaleString("en-IN") + " shipments" : result.data.length + " on this page";
  $("page-info").textContent = result.data.length ? (state.offset + 1) + "–" + (state.offset + result.data.length) + (shipments ? " of " + state.total : "") : "No results";
  $("prev").disabled = state.offset === 0;
  $("next").disabled = shipments ? state.offset + state.limit >= state.total : result.data.length < state.limit;
}
function bubble(message) {
  const box = element("div", null, "bubble " + message.role);
  box.append(element("div", message.text), element("small", pretty(message.role) + " · " + date(message.created_at)));
  return box;
}
async function detail() {
  if (!state.selected) return;
  const selected = state.selected;
  const data = await api("/api/conversations/" + selected.id);
  if (selected !== state.selected) return;
  state.selected.data = data;
  $("detail-title").textContent = data.awb || selected.awb || "Conversation";
  $("detail-meta").textContent = [data.brand, pretty(data.state), labels[data.language] || data.language].filter(Boolean).join(" · ");
  $("open-chat").href = "/chat/" + selected.id;
  $("telegram-link").hidden = !state.telegramEnabled || !["collecting", "confirming", "human"].includes(data.state);
  $("takeover").textContent = data.human_takeover ? "Resume automation" : "Take over";
  $("takeover").disabled = ["resolved","closed","opted_out","write_pending"].includes(data.state);
  $("human-form").hidden = !data.human_takeover;
  $("resolve-support").hidden = !selected.handoff_id;
  if (state.tab === "chat") {
    $("detail-content").replaceChildren(...data.messages.map(bubble));
    $("detail-content").scrollTop = $("detail-content").scrollHeight;
  } else {
    const timeline = await api("/api/ndrs/" + encodeURIComponent(data.ndr_id) + "/timeline");
    if (selected !== state.selected || state.tab !== "timeline") return;
    $("detail-content").replaceChildren(...timeline.data.map(event => {
      const entry = element("div", pretty(event.kind), "timeline-entry");
      entry.append(element("small", date(event.created_at))); return entry;
    }));
  }
}
function openDetail(item) {
  state.selected = item; state.tab = "chat";
  $("drawer").hidden = $("backdrop").hidden = false;
  $("tab-chat").classList.add("selected"); $("tab-timeline").classList.remove("selected");
  detail().catch(() => notify("Could not load conversation"));
}
function closeDetail() { state.selected = null; $("drawer").hidden = $("backdrop").hidden = true; }
function switchView(view) {
  state.view = view; state.offset = 0;
  $("nav-shipments").classList.toggle("active", view === "shipments");
  $("nav-support").classList.toggle("active", view === "support");
  $("shipment-filters").hidden = view !== "shipments"; $("support-filters").hidden = view !== "support";
  $("queue-title").textContent = view === "shipments" ? "Shipment conversations" : "Order support log";
  queue().catch(() => notify("Could not load queue"));
}
$("nav-shipments").onclick = () => switchView("shipments");
$("nav-support").onclick = () => switchView("support");
for (const id of ["brand","reason","state","language","support-status"]) {
  $(id).onchange = () => { state.offset = 0; queue().catch(() => notify("Could not load queue")); };
}
let searchTimer;
$("search").oninput = () => {
  clearTimeout(searchTimer); searchTimer = setTimeout(() => { state.offset = 0; queue().catch(() => notify("Could not load queue")); }, 250);
};
$("prev").onclick = () => { state.offset = Math.max(0, state.offset - state.limit); queue().catch(() => notify("Could not load queue")); };
$("next").onclick = () => { state.offset += state.limit; queue().catch(() => notify("Could not load queue")); };
$("close-drawer").onclick = $("backdrop").onclick = closeDetail;
document.addEventListener("keydown", event => { if (event.key === "Escape") closeDetail(); });
for (const tab of ["chat","timeline"]) $("tab-" + tab).onclick = () => {
  state.tab = tab;
  $("tab-chat").classList.toggle("selected", tab === "chat");
  $("tab-timeline").classList.toggle("selected", tab === "timeline");
  detail().catch(() => notify("Could not load detail"));
};
$("takeover").onclick = async () => {
  if (!state.selected?.data) return;
  try {
    await api("/api/ops/conversations/" + state.selected.id + "/takeover", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: !state.selected.data.human_takeover })
    });
    await detail(); await queue(); notify("Conversation updated");
  } catch { notify("Takeover could not be changed"); }
};
$("human-form").onsubmit = async event => {
  event.preventDefault(); const text = $("human-text").value.trim();
  if (!text || !state.selected) return;
  try {
    await api("/api/ops/conversations/" + state.selected.id + "/messages", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text })
    });
    $("human-text").value = ""; state.tab = "chat"; $("tab-chat").classList.add("selected");
    $("tab-timeline").classList.remove("selected"); await detail();
  } catch { notify("Reply could not be sent"); }
};
$("resolve-support").onclick = async () => {
  if (!state.selected?.handoff_id) return;
  try {
    await api("/api/handoffs/" + state.selected.handoff_id + "/resolve", { method: "POST" });
    closeDetail(); await queue(); notify("Order issue resolved");
  } catch { notify("Could not resolve issue"); }
};
$("telegram-link").onclick = async () => {
  if (!state.selected) return;
  try {
    const result = await api("/api/ops/conversations/" + state.selected.id + "/telegram-link", { method: "POST" });
    try {
      await navigator.clipboard.writeText(result.url);
      notify("Telegram link copied. Share it with the customer; it expires in 30 minutes.");
    } catch {
      window.prompt("Copy this secure Telegram backup link:", result.url);
    }
  } catch { notify("Telegram backup is unavailable or the conversation has ended"); }
};
async function refresh() {
  try { await Promise.all([metrics(), queue(), detail()]); }
  catch { notify("Could not refresh workspace"); }
}
$("refresh").onclick = refresh;
options().catch(() => notify("Could not load filters"));
api("/api/telegram/status").then(result => { state.telegramEnabled = result.enabled; if (state.selected) detail().catch(() => {}); }).catch(() => {});
refresh();
setInterval(refresh, 15000);
