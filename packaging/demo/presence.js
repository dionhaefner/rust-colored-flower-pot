const counter = document.getElementById("demo-sessions");
const sessionId = crypto.randomUUID();
let pending = false;

async function heartbeat() {
  if (document.visibilityState !== "visible" || pending) return;
  pending = true;
  try {
    const response = await fetch(counter.dataset.url, {
      method: "POST",
      body: sessionId,
      credentials: "omit",
      signal: AbortSignal.timeout(7000),
    });
    if (!response.ok) throw new Error("Heartbeat failed");
    const { active_sessions: count } = await response.json();
    if (!Number.isSafeInteger(count) || count < 0)
      throw new Error("Invalid session count");
    counter.textContent = `${count.toLocaleString()} active session${count === 1 ? "" : "s"}`;
    counter.title = "Demo tabs seen in the last two minutes";
  } catch {
    counter.textContent = "Active sessions unavailable";
    counter.removeAttribute("title");
  } finally {
    counter.hidden = false;
    pending = false;
  }
}

document.addEventListener("visibilitychange", heartbeat);
setInterval(heartbeat, 60_000);
heartbeat();
