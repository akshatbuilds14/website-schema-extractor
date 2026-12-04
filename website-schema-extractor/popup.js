const $ = id => document.getElementById(id);
async function send(message) {
  try {
    const response = await chrome.runtime.sendMessage(message);
    if (response && response.ok === false) throw new Error(response.error || "Request failed");
    return response;
  } catch (error) {
    $("status").textContent = "Error: " + error.message;
    throw error;
  }
}
async function refresh() {
  const {auditState, auditResults=[]} = await chrome.storage.local.get(["auditState","auditResults"]);
  if (!auditState) {
    $("status").textContent = `No active audit. Saved results: ${auditResults.length}`;
    return;
  }
  $("status").textContent = `Status: ${auditState.status}\nProgress: ${auditState.index}/${auditState.urls.length}\nResults saved: ${auditResults.length}\n${auditState.currentUrl || ""}`;
}
$("start").onclick = async () => {
  const urls = $("urls").value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  if (!urls.length) { $("status").textContent = "Paste at least one URL."; return; }
  const bad = urls.filter(x => { try { return !["http:","https:"].includes(new URL(x).protocol); } catch (_) { return true; } });
  if (bad.length) { $("status").textContent = "Invalid URL(s):\n" + bad.join("\n"); return; }
  await send({type:"START",urls});
  await refresh();
};
$("resume").onclick = async () => { await send({type:"RESUME"}); await refresh(); };
$("stop").onclick = async () => { await send({type:"STOP"}); await refresh(); };
$("export").onclick = async () => { await send({type:"EXPORT"}); };
chrome.runtime.onMessage.addListener(m => { if (m.type === "STATUS") refresh(); });
refresh();
