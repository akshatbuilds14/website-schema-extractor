const COLS=["Website schema","Breadcrumb schema","LocalBusiness schema","Organization schema","FAQPage schema","Open Graph tags","Canonical tag"];
let advancing=false;

chrome.runtime.onInstalled.addListener(()=>chrome.alarms.create("audit-resume",{periodInMinutes:1}));
chrome.runtime.onStartup.addListener(()=>chrome.alarms.create("audit-resume",{periodInMinutes:1}));
chrome.alarms.onAlarm.addListener(async a=>{if(a.name==="audit-resume")await recover();});

chrome.runtime.onMessage.addListener((msg,sender,sendResponse)=>{
 (async()=>{
  if(msg.type==="START"){
   const urls=msg.urls;
   await chrome.storage.local.set({auditState:{urls,index:0,status:"running",tabId:null,currentUrl:null},auditResults:[]});
   await next();
  } else if(msg.type==="RESUME"){await recover(true);}
  else if(msg.type==="STOP"){await stop();}
  else if(msg.type==="EXPORT"){await exportCsv();}
  sendResponse({ok:true});
 })().catch(e=>sendResponse({ok:false,error:String(e)}));
 return true;
});

chrome.tabs.onUpdated.addListener(async(tabId,change,tab)=>{
 if(change.status!=="complete")return;
 const {auditState}=await chrome.storage.local.get("auditState");
 if(auditState?.status==="running" && auditState.tabId===tabId) await scanAndFinish(tabId,tab.url||auditState.currentUrl);
});

async function recover(force=false){
 const {auditState}=await chrome.storage.local.get("auditState");
 if(!auditState||auditState.status!=="running")return;
 if(auditState.tabId!==null){
  try{
   const t=await chrome.tabs.get(auditState.tabId);
   if(t.status==="complete"){await scanAndFinish(t.id,t.url||auditState.currentUrl);}
   return;
  }catch(e){
   auditState.tabId=null;
   await chrome.storage.local.set({auditState});
  }
 }
 if(force||auditState.index<auditState.urls.length)await next();
}

async function next(){
 if(advancing)return;
 advancing=true;
 try{
  const {auditState}=await chrome.storage.local.get("auditState");
  if(!auditState||auditState.status!=="running")return;
  if(auditState.index>=auditState.urls.length){
   auditState.status="completed";auditState.tabId=null;auditState.currentUrl=null;
   await chrome.storage.local.set({auditState});notify();return;
  }
  const url=auditState.urls[auditState.index];
  auditState.currentUrl=url;
  await chrome.storage.local.set({auditState});
  const tab=await chrome.tabs.create({url,active:false});
  auditState.tabId=tab.id;
  await chrome.storage.local.set({auditState});
  if(tab.status==="complete")await scanAndFinish(tab.id,tab.url||url);
 } finally {advancing=false; await recover();}
}

async function scanAndFinish(tabId,url){
 const {auditState}=await chrome.storage.local.get("auditState");
 if(!auditState||auditState.status!=="running"||auditState.tabId!==tabId)return;
 let result;
 try{
  const injected=await chrome.scripting.executeScript({
   target:{tabId},
   func:async()=>{
    const html=await (async()=>{try{return await (await fetch(location.href,{credentials:"include"})).text()}catch(e){return document.documentElement.outerHTML}})();
    const dom=document.documentElement.outerHTML;
    const source=html+"\n"+dom;

    const extractJsonLd = (targetTypes) => {
     const scripts = source.match(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi) || [];
     for(const script of scripts){
      for(const t of targetTypes){
       if(new RegExp('"@type"\\s*:\\s*(?:"'+t+'"|\\[[^\\]]*"'+t+'")', "i").test(script)){
        const match = script.match(/<script\b[^>]*>([\s\S]*?)<\/script>/i);
        return match ? match[1].trim() : script;
       }
      }
     }
     return "NF";
    };

    const extractTags = (regex) => {
     const matches = source.match(regex);
     if(matches && matches.length > 0){
      return matches.join(" | ");
     }
     return "NF";
    };

    const local=["LocalBusiness","AnimalShelter","AutomotiveBusiness","ChildCare","Dentist","DryCleaningOrLaundry","EmergencyService","EmploymentAgency","EntertainmentBusiness","FinancialService","FoodEstablishment","GovernmentOffice","HealthAndBeautyBusiness","HomeAndConstructionBusiness","InternetCafe","LegalService","Library","LodgingBusiness","MedicalBusiness","ProfessionalService","RealEstateAgent","Store","SportsActivityLocation","TouristInformationCenter","TravelAgency","VeterinaryCare"];
    const org=["Organization","Airline","Consortium","Corporation","EducationalOrganization","GovernmentOrganization","LibrarySystem","MedicalOrganization","NewsMediaOrganization","PerformingGroup","Project","SportsOrganization"];

    return {
      "Website schema": extractJsonLd(["WebSite", "Website"]),
      "Breadcrumb schema": extractJsonLd(["BreadcrumbList"]),
      "LocalBusiness schema": extractJsonLd(local),
      "Organization schema": extractJsonLd(org),
      "FAQPage schema": extractJsonLd(["FAQPage"]),
      "Open Graph tags": extractTags(/<meta\b[^>]*(?:property|name)\s*=\s*["']og:[^"']+["'][^>]*>/gi),
      "Canonical tag": extractTags(/<link\b[^>]*rel\s*=\s*["'][^"']*canonical[^"']*["'][^>]*>/gi)
    };
   }
  });
  result=injected?.[0]?.result;
 }catch(e){result=null;}
 if(!result)result=Object.fromEntries(COLS.map(c=>[c,"NF"]));
 const stored=await chrome.storage.local.get(["auditState","auditResults"]);
 const st=stored.auditState;
 if(!st||st.status!=="running"||st.tabId!==tabId)return;
 const rows=stored.auditResults||[];
 rows.push({url,...result});
 st.index++;st.tabId=null;st.currentUrl=null;
 await chrome.storage.local.set({auditState:st,auditResults:rows});
 try{await chrome.tabs.remove(tabId);}catch(e){}
 notify();
 await next();
}

async function stop(){
 const {auditState}=await chrome.storage.local.get("auditState");
 if(!auditState)return;
 const id=auditState.tabId;auditState.status="stopped";auditState.tabId=null;
 await chrome.storage.local.set({auditState});
 if(id!==null)try{await chrome.tabs.remove(id)}catch(e){}
 notify();
}
function notify(){chrome.runtime.sendMessage({type:"STATUS"}).catch(()=>{});}

async function exportCsv(){
 const {auditResults=[]}=await chrome.storage.local.get("auditResults");
 const headers=["S.No.","URL",...COLS];
 const quote=v=>'"'+String(v??"").replace(/"/g,'""')+'"';
 const csv=[headers,...auditResults.map((r,i)=>[i+1,r.url,...COLS.map(c=>r[c]||"NF")])].map(row=>row.map(quote).join(",")).join("\r\n");
 const dataUrl="data:text/csv;charset=utf-8,%EF%BB%BF"+encodeURIComponent(csv);
 await chrome.downloads.download({url:dataUrl,filename:"website-schema-code-audit.csv",saveAs:true});
}
