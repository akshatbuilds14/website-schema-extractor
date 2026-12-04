const COLS = ["Website schema","Breadcrumb schema","LocalBusiness schema","Organization schema","FAQPage schema","Open Graph tags","Canonical tag"];
let advancing = false;
let finishingTabs = new Set();

chrome.runtime.onInstalled.addListener(() => chrome.alarms.create("audit-resume", {periodInMinutes: 1}));
chrome.runtime.onStartup.addListener(() => chrome.alarms.create("audit-resume", {periodInMinutes: 1}));
chrome.alarms.onAlarm.addListener(a => { if (a.name === "audit-resume") recover(); });

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    if (msg.type === "START") {
      const urls = [...new Set((msg.urls || []).map(x => String(x).trim()).filter(Boolean))];
      await chrome.storage.local.set({auditState:{urls,index:0,status:"running",tabId:null,currentUrl:null,runId:Date.now()},auditResults:[]});
      scheduleNext();
    } else if (msg.type === "RESUME") await recover(true);
    else if (msg.type === "STOP") await stop();
    else if (msg.type === "EXPORT") await exportCsv();
    sendResponse({ok:true});
  })().catch(e => sendResponse({ok:false,error:String(e)}));
  return true;
});

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.status === "complete") scanAndFinish(tabId, tab.url).catch(()=>{});
});

async function recover(force=false) {
  const {auditState} = await chrome.storage.local.get("auditState");
  if (!auditState || auditState.status !== "running") return;
  if (auditState.tabId != null) {
    try {
      const tab = await chrome.tabs.get(auditState.tabId);
      if (tab.status === "complete") await scanAndFinish(tab.id, tab.url || auditState.currentUrl);
      return;
    } catch (_) {
      auditState.tabId = null;
      await chrome.storage.local.set({auditState});
    }
  }
  if (force || auditState.index < auditState.urls.length) await next();
}

async function next() {
  if (advancing) return;
  advancing = true;
  try {
    const {auditState} = await chrome.storage.local.get("auditState");
    if (!auditState || auditState.status !== "running") return;
    if (auditState.tabId != null) return;
    if (auditState.index >= auditState.urls.length) {
      auditState.status = "completed";
      auditState.currentUrl = null;
      await chrome.storage.local.set({auditState});
      notify();
      return;
    }
    const url = auditState.urls[auditState.index];
    auditState.currentUrl = url;
    await chrome.storage.local.set({auditState});
    const tab = await chrome.tabs.create({url, active:false});
    const latest = (await chrome.storage.local.get("auditState")).auditState;
    if (!latest || latest.status !== "running" || latest.runId !== auditState.runId) {
      try { await chrome.tabs.remove(tab.id); } catch (_) {}
      return;
    }
    latest.tabId = tab.id;
    await chrome.storage.local.set({auditState:latest});
const currentTab = await chrome.tabs.get(tab.id);
if (currentTab.status === "complete") {
  await scanAndFinish(tab.id, currentTab.url || url);
}  } finally {
    advancing = false;
  }
}

async function scanAndFinish(tabId, url) {
  if (finishingTabs.has(tabId)) return;
  finishingTabs.add(tabId);
  try {
    const {auditState} = await chrome.storage.local.get("auditState");
    if (!auditState || auditState.status !== "running" || auditState.tabId !== tabId) return;
    let result;
    try {
      const injected = await chrome.scripting.executeScript({
        target:{tabId},
        func:() => {
          const cols = ["Website schema","Breadcrumb schema","LocalBusiness schema","Organization schema","FAQPage schema","Open Graph tags","Canonical tag"];
          const local = ["LocalBusiness","AnimalShelter","AutomotiveBusiness","ChildCare","Dentist","DryCleaningOrLaundry","EmergencyService","EmploymentAgency","EntertainmentBusiness","FinancialService","FoodEstablishment","GovernmentOffice","HealthAndBeautyBusiness","HomeAndConstructionBusiness","InternetCafe","LegalService","Library","LodgingBusiness","MedicalBusiness","ProfessionalService","RealEstateAgent","Store","SportsActivityLocation","TouristInformationCenter","TravelAgency","VeterinaryCare"];
          const org = ["Organization","Airline","Consortium","Corporation","EducationalOrganization","GovernmentOrganization","LibrarySystem","MedicalOrganization","NewsMediaOrganization","PerformingGroup","SportsOrganization"];
          const values = Object.fromEntries(cols.map(c => [c,"NF"]));
          const matchesType = (node, types) => {
            if (!node || typeof node !== "object") return false;
            const t = node["@type"];
            return (Array.isArray(t) ? t : [t]).some(x => types.some(y => String(x || "").toLowerCase() === y.toLowerCase()));
          };
          const walk = (node, types) => {
            if (Array.isArray(node)) { for (const x of node) { const found = walk(x, types); if (found) return found; } }
            else if (node && typeof node === "object") {
              if (matchesType(node, types)) return node;
              for (const v of Object.values(node)) { const found = walk(v, types); if (found) return found; }
            }
            return null;
          };
          for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
            try {
              const parsed = JSON.parse(script.textContent || "");
              for (const [label, types] of [
                ["Website schema",["WebSite","Website"]],
                ["Breadcrumb schema",["BreadcrumbList"]],
                ["LocalBusiness schema",local],
                ["Organization schema",org],
                ["FAQPage schema",["FAQPage"]]
              ]) {
                if (values[label] === "NF") {
                  const found = walk(parsed, types);
                  if (found) values[label] = JSON.stringify(found, null, 2);
                }
              }
            } catch (_) {}
          }
          const og = [...document.querySelectorAll('meta[property^="og:"],meta[name^="og:"]')].map(e => e.outerHTML);
          if (og.length) values["Open Graph tags"] = og.join(" | ");
          const canonical = [...document.querySelectorAll('link[rel~="canonical"]')].map(e => e.outerHTML);
          if (canonical.length) values["Canonical tag"] = canonical.join(" | ");
          return values;
        }
      });
      result = injected && injected[0] && injected[0].result;
    } catch (_) {}
    if (!result) result = Object.fromEntries(COLS.map(c => [c,"NF"]));
    const stored = await chrome.storage.local.get(["auditState","auditResults"]);
    const state = stored.auditState;
    if (!state || state.status !== "running" || state.tabId !== tabId) return;
    const rows = stored.auditResults || [];
    rows.push({url: url || state.currentUrl || "Unknown URL", ...result});
    state.index++;
    state.tabId = null;
    state.currentUrl = null;
    await chrome.storage.local.set({auditState:state,auditResults:rows});
    try { await chrome.tabs.remove(tabId); } catch (_) {}
    notify();
  } finally {
    finishingTabs.delete(tabId);
  }
  scheduleNext();
}
function scheduleNext() {
  setTimeout(() => {
    if (advancing) {
      scheduleNext();
      return;
    }
    next().catch(error => console.error("Failed to continue audit queue:", error));
  }, 0);
}
async function stop() {
  const {auditState} = await chrome.storage.local.get("auditState");
  if (!auditState) return;
  const id = auditState.tabId;
  auditState.status = "stopped";
  auditState.tabId = null;
  auditState.currentUrl = null;
  await chrome.storage.local.set({auditState});
  if (id != null) try { await chrome.tabs.remove(id); } catch (_) {}
  notify();
}
function notify() { chrome.runtime.sendMessage({type:"STATUS"}).catch(()=>{}); }

async function exportCsv() {
  const {auditResults=[]} = await chrome.storage.local.get("auditResults");
  const headers = ["S.No.","URL",...COLS];
  const quote = v => '"' + String(v ?? "").replace(/"/g,'""') + '"';
  const csv = [headers,...auditResults.map((r,i)=>[i+1,r.url,...COLS.map(c=>r[c] || "NF")])]
    .map(row=>row.map(quote).join(",")).join("\r\n");
  const dataUrl = "data:text/csv;charset=utf-8,%EF%BB%BF" + encodeURIComponent(csv);
  await chrome.downloads.download({url:dataUrl,filename:"website-schema-code-audit.csv",saveAs:true});
}
