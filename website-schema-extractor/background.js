const COLS = ["Website schema","Breadcrumb schema","LocalBusiness schema","Organization schema","FAQPage schema","Open Graph tags","Canonical tag"];
// One URL gets at most this long to load and be scanned. After that it is
// recorded as TIMEOUT and the audit moves on to the next URL, so a single
// slow or dead page can no longer freeze the whole run.
const URL_TIMEOUT_MS = 30000;
let advancing = false;
let finishingTabs = new Set();

chrome.runtime.onInstalled.addListener(() => chrome.alarms.create("audit-resume", {periodInMinutes: 1}));
chrome.runtime.onStartup.addListener(() => chrome.alarms.create("audit-resume", {periodInMinutes: 1}));
chrome.alarms.onAlarm.addListener(a => { if (a.name === "audit-resume") recover(); });

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    if (msg.type === "START") {
      const urls = [...new Set((msg.urls || []).map(x => String(x).trim()).filter(Boolean))];
      await chrome.storage.local.set({auditState:{urls,index:0,status:"running",tabId:null,currentUrl:null,deadlineAt:null,runId:Date.now()},auditResults:[]});
      await next();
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

function blankResult(value) {
  return Object.fromEntries(COLS.map(c => [c, value]));
}

async function recover(force=false) {
  const {auditState} = await chrome.storage.local.get("auditState");
  if (!auditState) return;
  // Stop then Resume: a stopped audit resumes from the URL it stopped on,
  // keeping the results collected so far. The periodic alarm (force=false)
  // must not restart a stopped audit on its own.
  if (auditState.status === "stopped") {
    if (!force) return;
    if (auditState.index >= auditState.urls.length) {
      auditState.status = "completed";
      auditState.currentUrl = null;
      auditState.deadlineAt = null;
      await chrome.storage.local.set({auditState});
      notify();
      return;
    }
    auditState.status = "running";
    auditState.tabId = null;
    auditState.currentUrl = null;
    auditState.deadlineAt = null;
    await chrome.storage.local.set({auditState});
    await next();
    return;
  }
  if (auditState.status !== "running") return;
  if (auditState.tabId != null) {
    let tab;
    try {
      tab = await chrome.tabs.get(auditState.tabId);
    } catch (_) {
      // The tab is gone (closed or crashed): record ERROR and move on
      // instead of retrying the same URL forever.
      await finishCurrent(auditState.tabId, blankResult("ERROR"));
      return;
    }
    if (tab.status === "complete") {
      await scanAndFinish(tab.id, tab.url || auditState.currentUrl);
      return;
    }
    // Tab is still loading. If its deadline has passed (including when the
    // user presses Resume on a stuck URL), record TIMEOUT and advance.
    if (auditState.deadlineAt && Date.now() >= auditState.deadlineAt) {
      await finishCurrent(auditState.tabId, blankResult("TIMEOUT"));
      return;
    }
    if (!auditState.deadlineAt) {
      auditState.deadlineAt = Date.now() + URL_TIMEOUT_MS;
      await chrome.storage.local.set({auditState});
    }
    // Re-arm the timer in case the service worker was restarted.
    armUrlTimeout(auditState.tabId, auditState.runId, auditState.index, auditState.deadlineAt - Date.now());
    return;
  }
  if (force || auditState.index < auditState.urls.length) await next();
}

function armUrlTimeout(tabId, runId, index, delayMs) {
  setTimeout(() => {
    (async () => {
      const {auditState} = await chrome.storage.local.get("auditState");
      if (!auditState || auditState.status !== "running") return;
      if (auditState.tabId !== tabId || auditState.runId !== runId || auditState.index !== index) return;
      if (auditState.deadlineAt && Date.now() < auditState.deadlineAt) {
        armUrlTimeout(tabId, runId, index, auditState.deadlineAt - Date.now());
        return;
      }
      await finishCurrent(tabId, blankResult("TIMEOUT"));
    })().catch(error => console.error("Failed to time out audit URL:", error));
  }, Math.max(0, delayMs));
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
      auditState.deadlineAt = null;
      await chrome.storage.local.set({auditState});
      notify();
      return;
    }
    const url = auditState.urls[auditState.index];
    const runId = auditState.runId;
    const index = auditState.index;
    auditState.currentUrl = url;
    await chrome.storage.local.set({auditState});
    let tab;
    try {
      tab = await chrome.tabs.create({url, active:false});
    } catch (_) {
      // The URL could not even be opened: record ERROR and continue.
      advancing = false;
      await finishCurrent(null, blankResult("ERROR"), {runId, index});
      return;
    }
    const latest = (await chrome.storage.local.get("auditState")).auditState;
    if (!latest || latest.status !== "running" || latest.runId !== runId || latest.index !== index) {
      try { await chrome.tabs.remove(tab.id); } catch (_) {}
      return;
    }
    latest.tabId = tab.id;
    latest.deadlineAt = Date.now() + URL_TIMEOUT_MS;
    await chrome.storage.local.set({auditState:latest});
    armUrlTimeout(tab.id, runId, index, URL_TIMEOUT_MS);
    let currentTab;
    try {
      currentTab = await chrome.tabs.get(tab.id);
    } catch (_) {
      advancing = false;
      await finishCurrent(tab.id, blankResult("ERROR"));
      return;
    }
    if (currentTab.status === "complete") {
      advancing = false;
      await scanAndFinish(tab.id, currentTab.url || url);
    }
  } finally {
    advancing = false;
  }
}

async function scanAndFinish(tabId, url) {
  const {auditState} = await chrome.storage.local.get("auditState");
  if (!auditState || auditState.status !== "running" || auditState.tabId !== tabId) return;
  let result = null;
  try {
    const injected = await chrome.scripting.executeScript({
      target:{tabId},
      func:() => {
        const cols = ["Website schema","Breadcrumb schema","LocalBusiness schema","Organization schema","FAQPage schema","Open Graph tags","Canonical tag"];
        // schema.org LocalBusiness subtypes (Restaurant, Hotel, Bakery,
        // Pharmacy, ...) and Organization subtypes (NGO, School, ...).
        const local = ["LocalBusiness","AnimalShelter","ArchiveOrganization","Aquarium","AutomotiveBusiness","AutoBodyShop","AutoDealer","AutoPartsStore","AutoRental","AutoRepair","AutoWash","GasStation","MotorcycleDealer","MotorcycleRepair","ChildCare","Dentist","DryCleaningOrLaundry","EmergencyService","FireStation","Hospital","PoliceStation","EmploymentAgency","EntertainmentBusiness","AdultEntertainment","AmusementPark","ArtGallery","Casino","ComedyClub","MovieTheater","Museum","NightClub","FinancialService","AccountingService","AutomatedTeller","BankOrCreditUnion","InsuranceAgency","FoodEstablishment","Bakery","BarOrPub","Brewery","CafeOrCoffeeShop","Distillery","FastFoodRestaurant","IceCreamShop","Restaurant","Winery","GovernmentOffice","PostOffice","HealthAndBeautyBusiness","BeautySalon","DaySpa","HairSalon","HealthClub","NailSalon","TattooParlor","HomeAndConstructionBusiness","Electrician","GeneralContractor","HVACBusiness","HousePainter","Locksmith","MovingCompany","Plumber","RoofingContractor","InternetCafe","LegalService","Attorney","Notary","Library","LodgingBusiness","BedAndBreakfast","Campground","Hostel","Hotel","Motel","Resort","VacationRental","MedicalBusiness","CommunityHealth","Dermatology","DietNutrition","Emergency","Geriatric","Gynecologic","MedicalClinic","Midwifery","Nursing","Obstetric","Oncologic","Optician","Optometric","Otolaryngologic","Pediatric","Pharmacy","Physician","Physiotherapy","PlasticSurgery","Podiatric","PrimaryCare","Psychiatric","PublicHealth","ProfessionalService","RealEstateAgent","RecyclingCenter","SelfStorage","ShoppingCenter","SportsActivityLocation","BowlingAlley","ExerciseGym","GolfCourse","PublicSwimmingPool","SkiResort","SportsClub","StadiumOrArena","TennisComplex","Store","BikeStore","BookStore","ClothingStore","ComputerStore","ConvenienceStore","DepartmentStore","ElectronicsStore","Florist","FurnitureStore","GardenStore","GroceryStore","HardwareStore","HobbyShop","HomeGoodsStore","JewelryStore","LiquorStore","MensClothingStore","MobilePhoneStore","MovieRentalStore","MusicStore","OfficeEquipmentStore","OutletStore","PawnShop","PetStore","ShoeStore","SportingGoodsStore","TireShop","ToyStore","WholesaleStore","TouristInformationCenter","TravelAgency","VeterinaryCare","Zoo"];
        const org = ["Organization","Airline","Consortium","Corporation","EducationalOrganization","CollegeOrUniversity","ElementarySchool","HighSchool","MiddleSchool","Preschool","School","GovernmentOrganization","LibrarySystem","MedicalOrganization","NGO","NewsMediaOrganization","PerformingGroup","DanceGroup","MusicGroup","TheaterGroup","PoliticalParty","SportsOrganization","SportsTeam","WorkersUnion"];
        // Common schema types that are neither a local business nor an
        // organization; the generic fallback below must not claim them.
        const other = ["Thing","WebSite","Website","WebPage","BreadcrumbList","FAQPage","Article","BlogPosting","NewsArticle","Product","Offer","AggregateOffer","Review","AggregateRating","Person","ImageObject","VideoObject","AudioObject","ItemList","ListItem","Question","Answer","PostalAddress","GeoCoordinates","OpeningHoursSpecification","ContactPoint","Brand","Event","JobPosting","Recipe","Course","HowTo","VideoGallery","SearchAction","EntryPoint","PropertyValue","QuantitativeValue","MonetaryAmount","Rating","Place","TouristAttraction","LandmarksOrHistoricalBuildings","CivicStructure","Apartment","House","Residence","Accommodation","Room","Suite","Service","WebApplication","SoftwareApplication","MobileApplication","Book","Movie","MusicRecording","TVEpisode","TVSeries","CreativeWork","MediaObject","DataFeed","Dataset","DefinedTerm","Enumeration","Intangible","StructuredValue","Action","Order","Invoice","Permit","Ticket","Trip","Flight","BusTrip","TrainTrip","Reservation"];
        const values = Object.fromEntries(cols.map(c => [c,"NF"]));
        const schemaCols = cols.slice(0, 5);
        // Accept "Restaurant", "schema:Restaurant" and
        // "https://schema.org/Restaurant" alike.
        const typeName = x => String(x || "").split(/[/#:]/).filter(Boolean).pop() || "";
        const typesOf = node => {
          const t = node && node["@type"];
          return (Array.isArray(t) ? t : [t]).map(typeName).filter(Boolean);
        };
        const hasType = (node, types) => {
          const lower = types.map(y => y.toLowerCase());
          return typesOf(node).some(x => lower.includes(x.toLowerCase()));
        };
        // Collect every typed node (including @graph members), remembering
        // the nearest ancestor @context so exported snippets keep it.
        const candidates = [];
        const collect = (node, context) => {
          if (Array.isArray(node)) { for (const x of node) collect(x, context); return; }
          if (!node || typeof node !== "object") return;
          const ctx = node["@context"] || context;
          if (node["@type"]) candidates.push({node, context:ctx});
          for (const [key, v] of Object.entries(node)) {
            if (key !== "@context") collect(v, ctx);
          }
        };
        let invalidJsonLd = false;
        for (const script of document.querySelectorAll('script[type="application/ld+json"],script[type^="application/ld+json;"]')) {
          try {
            collect(JSON.parse(script.textContent || ""), null);
          } catch (_) {
            invalidJsonLd = true;
          }
        }
        const snippet = found => {
          if (!found) return null;
          const node = found.node;
          const withContext = node["@context"] || !found.context
            ? node
            : {"@context":found.context, ...node};
          return JSON.stringify(withContext, null, 2);
        };
        const firstOfType = types => candidates.find(c => hasType(c.node, types)) || null;
        // Generic fallback for business/organization types not in the lists
        // above: a typed node that looks like a business (address, geo,
        // opening hours or price range) counts as LocalBusiness, and one
        // that looks like an organization (logo, sameAs, contact point...)
        // counts as Organization, instead of being reported as not found.
        const looksLocal = c => {
          const n = c.node;
          if (!n.name || hasType(n, other) || hasType(n, org)) return false;
          return Boolean(n.address || n.geo || n.openingHours || n.openingHoursSpecification || n.priceRange);
        };
        const looksOrg = c => {
          const n = c.node;
          if (!n.name || hasType(n, other) || hasType(n, local)) return false;
          return Boolean(n.logo || n.sameAs || n.contactPoint || n.email || n.telephone || n.foundingDate);
        };
        const localFound = firstOfType(local) || candidates.find(looksLocal) || null;
        const orgFound = firstOfType(org)
          || candidates.find(c => c !== localFound && looksOrg(c)) || null;
        const foundByLabel = {
          "Website schema": firstOfType(["WebSite","Website"]),
          "Breadcrumb schema": firstOfType(["BreadcrumbList"]),
          "LocalBusiness schema": localFound,
          "Organization schema": orgFound,
          "FAQPage schema": firstOfType(["FAQPage"])
        };
        for (const label of schemaCols) {
          const text = snippet(foundByLabel[label]);
          if (text) values[label] = text;
          // Broken JSON-LD might have contained this schema, so say INVALID
          // rather than claiming the schema is not there (NF).
          else if (invalidJsonLd) values[label] = "INVALID";
        }
        const og = [...document.querySelectorAll('meta[property^="og:"],meta[name^="og:"]')].map(e => e.outerHTML);
        if (og.length) values["Open Graph tags"] = og.join(" | ");
        const canonical = [...document.querySelectorAll('link[rel~="canonical"]')].map(e => e.outerHTML);
        if (canonical.length) values["Canonical tag"] = canonical.join(" | ");
        return values;
      }
    });
    result = injected && injected[0] && injected[0].result;
  } catch (_) {
    result = null;
  }
  // Injection failed (blocked page, browser error page, ...) or returned
  // nothing: that is ERROR, not "no schema found".
  if (!result || typeof result !== "object") result = blankResult("ERROR");
  await finishCurrent(tabId, result);
}

// Record the result for the URL currently being audited, then advance.
// expected (optional) pins the run/index for cases with no tab.
async function finishCurrent(tabId, result, expected=null) {
  const guardKey = tabId == null ? "no-tab" : tabId;
  if (finishingTabs.has(guardKey)) return false;
  finishingTabs.add(guardKey);
  let finished = false;
  try {
    const stored = await chrome.storage.local.get(["auditState","auditResults"]);
    const state = stored.auditState;
    if (!state || state.status !== "running" || state.tabId !== tabId) return false;
    if (expected && (state.runId !== expected.runId || state.index !== expected.index)) return false;
    const rows = stored.auditResults || [];
    // Report the URL that was asked for, even if the page redirected.
    rows.push({url: state.currentUrl || state.urls[state.index] || "Unknown URL", ...result});
    state.index++;
    state.tabId = null;
    state.currentUrl = null;
    state.deadlineAt = null;
    await chrome.storage.local.set({auditState:state,auditResults:rows});
    if (tabId != null) try { await chrome.tabs.remove(tabId); } catch (_) {}
    notify();
    finished = true;
    return true;
  } finally {
    finishingTabs.delete(guardKey);
    if (finished) scheduleNext();
  }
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
  auditState.deadlineAt = null;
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
