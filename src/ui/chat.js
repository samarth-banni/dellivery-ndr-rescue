const id = decodeURIComponent(location.pathname.split("/").pop());
const evalMode = new URLSearchParams(location.search).get("eval") === "1";
const conversationApi = evalMode ? "/api/eval/conversations/" : "/api/conversations/";
const form = document.getElementById("chat-form");
const input = document.getElementById("chat-input");
const messages = document.getElementById("chat-messages");
const windowEl = document.getElementById("chat-window");
const status = document.getElementById("chat-status");
const parcel = document.getElementById("parcel-reference");
let sending = false;
let lastSignature = "";
function time(value) {
  return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}
function bubble(message) {
  const box = document.createElement("div");
  box.className = "bubble " + (message.role === "customer" ? "customer" : "agent");
  const body = document.createElement("div"); body.textContent = message.text;
  const stamp = document.createElement("small"); stamp.textContent = time(message.created_at);
  box.append(body, stamp); return box;
}
function typingBubble() {
  const box = document.createElement("div");
  box.className = "bubble agent typing-bubble";
  box.setAttribute("role", "status");
  box.setAttribute("aria-label", "Dellivery Assist is typing");
  for (let i = 0; i < 3; i += 1) {
    const dot = document.createElement("i");
    dot.className = "typing-dot";
    dot.style.setProperty("--dot-index", i);
    box.append(dot);
  }
  return box;
}
async function load() {
  const response = await fetch(conversationApi + encodeURIComponent(id));
  if (!response.ok) throw new Error("Conversation unavailable");
  const data = await response.json();
  document.getElementById("chat-disclosure").textContent = data.human_takeover
    ? "The operations team is handling this chat."
    : "Dellivery Assist is an AI assistant.";
  const awb = data.awb?.trim() || "";
  const tracking = awb.length > 4 ? "Tracking ending in " + awb.slice(-4) : "";
  parcel.textContent = [data.brand?.trim(), tracking].filter(Boolean).join(" · ");
  parcel.hidden = !parcel.textContent;
  const signature = JSON.stringify(data.messages);
  if (signature !== lastSignature) {
    const atBottom = windowEl.scrollHeight - windowEl.scrollTop - windowEl.clientHeight < 80;
    messages.replaceChildren(...data.messages.map(bubble)); lastSignature = signature;
    if (atBottom || sending) windowEl.scrollTop = windowEl.scrollHeight;
  }
  const text = data.state === "opted_out" ? "Opted out" : data.human_takeover ? "Operations team is assisting" :
    ["resolved","closed"].includes(data.state) ? "Conversation complete" : "Delivery assistance";
  status.replaceChildren();
  const dot = document.createElement("i"); status.append(dot, document.createTextNode(" " + text));
  input.disabled = data.state === "opted_out";
  form.querySelector("button").disabled = input.disabled || sending;
  input.placeholder = input.disabled ? "Messaging stopped" : "Type a message";
}
form.onsubmit = async event => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text || sending) return;
  sending = true; form.querySelector("button").disabled = true;
  const draft = text;
  input.value = "";
  const atBottom = windowEl.scrollHeight - windowEl.scrollTop - windowEl.clientHeight < 80;
  messages.append(bubble({ role: "customer", text, created_at: new Date().toISOString() }));
  const typing = typingBubble();
  messages.append(typing);
  status.textContent = "Dellivery is typing…";
  if (atBottom) windowEl.scrollTop = windowEl.scrollHeight;
  try {
    const response = await fetch(conversationApi + encodeURIComponent(id) + "/messages", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text })
    });
    if (!response.ok) throw new Error("Could not send");
    typing.remove(); await load();
  } catch {
    typing.remove();
    input.value = draft;
    status.textContent = "Message could not be sent. Please try again.";
  }
  finally { sending = false; form.querySelector("button").disabled = input.disabled; input.focus(); }
};
load().catch(() => { status.textContent = "Conversation unavailable"; input.disabled = true; form.querySelector("button").disabled = true; });
setInterval(() => { if (!sending) load().catch(() => { status.textContent = "Connection interrupted"; }); }, 4000);
