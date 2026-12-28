const SCOPES = ["server.cfg", "vimp.ini"];
const PUBLIC_STATUSES = ["active", "experimental", "legacy", "planned"];
const FIELD_NAMES = ["scope","key","group","default","type","description","example","status","reload"];
export function validateCatalog(raw) {
  if (!raw || raw.schemaVersion !== 1 || (Array.isArray(raw.releases) && Object.keys(raw).some(k=>!["schemaVersion","releases"].includes(k)))) throw new Error("Invalid configuration catalog");
  const releases = Array.isArray(raw.releases) ? raw.releases : [raw];
  if (!releases.length) throw new Error("No verified releases");
  const versions = new Set();
  for (const rel of releases) {
    if (!rel || Object.keys(rel).some(k=>!["schemaVersion","version","channel","entries"].includes(k)) || typeof rel.version !== "string" || !/^v?\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(rel.version) || !["stable","beta"].includes(rel.channel) || versions.has(rel.version) || !Array.isArray(rel.entries) || !rel.entries.length) throw new Error("Invalid release");
    versions.add(rel.version);
    const keys = new Set();
    for (const entry of rel.entries) {
      if (!entry || Object.keys(entry).some(k => !FIELD_NAMES.includes(k)) || FIELD_NAMES.some(k => typeof entry[k] !== "string") || !SCOPES.includes(entry.scope) || !PUBLIC_STATUSES.includes(entry.status) || !entry.key || !entry.group || !entry.description || !entry.type || !entry.reload || keys.has(entry.scope+"\0"+entry.key)) throw new Error("Invalid public entry");
      keys.add(entry.scope+"\0"+entry.key);
    }
  }
  return releases;
}
export function filterEntries(entries, scope, group, status, query) {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter(e => (scope === "all" || scope === e.scope) && (group === "all" || group === e.group) && (status === "all" || status === e.status) && tokens.every(t => Object.values(e).join(" ").toLowerCase().includes(t)));
}
export function entryId(e) {
  return "setting-"+encodeURIComponent(e.scope)+"-"+encodeURIComponent(e.key);
}
function element(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
async function boot() {
  const $ = id => document.getElementById(id);
  const root = $("config-results");
  if (!root) return;
  const search=$("config-search"), release=$("config-release"), scope=$("config-scope"), group=$("config-group"), status=$("config-status"), reset=$("config-reset"), result=$("config-result-count"), copyStatus=$("config-copy-status");
  const shortcuts=[...document.querySelectorAll("[data-config-scope]")];
  const controls=[search,release,scope,group,status,reset,...shortcuts];
  try {
    const response = await fetch("/data/config-reference.json", {credentials:"same-origin"});
    if (!response.ok) throw new Error("Reference unavailable");
    const releases=validateCatalog(await response.json());
    const params=new URLSearchParams(location.search);
    const selected=releases.find(r=>r.version===params.get("version")) || releases.find(r=>r.channel==="stable") || releases[0];
    const option=(value,text)=>{ const n=element("option",text); n.value=value; return n; };
    release.replaceChildren(...releases.map(r=>option(r.version,r.version+" · "+(r.channel==="stable"?"Stable":"Beta"))));
    release.value=selected.version;
    search.value=params.get("q")||"";
    scope.value=SCOPES.includes(params.get("scope"))?params.get("scope"):"all";
    status.value=PUBLIC_STATUSES.includes(params.get("status"))?params.get("status"):"all";
    const current=()=>releases.find(r=>r.version===release.value);
    function groups(wanted) {
      const values=[...new Set(current().entries.filter(e=>scope.value==="all"||scope.value===e.scope).map(e=>e.group))].sort((a,b)=>a.localeCompare(b));
      group.replaceChildren(option("all","All"),...values.map(g=>option(g,g)));
      group.value=values.includes(wanted)?wanted:"all";
    }
    groups(params.get("group"));
    function saveUrl() {
      const u=new URL(location.href);
      for (const [key,value] of Object.entries({version:release.value,scope:scope.value,group:group.value,status:status.value,q:search.value.trim()})) {
        if (value && value!=="all") u.searchParams.set(key,value); else u.searchParams.delete(key);
      }
      u.hash="";
      history.replaceState(null,"",u);
    }
    function makeCard(entry) {
      const card=element("article",undefined,"config-card");
      card.id=entryId(entry);
      card.dataset.status=entry.status;
      const head=element("div",undefined,"config-card-head");
      const title=element("h4");
      const link=element("a",entry.key);
      const u=new URL(location.href); u.searchParams.set("version",release.value); for(const key of ["scope","group","status","q"])u.searchParams.delete(key); u.hash=card.id;
      link.href=u.pathname+u.search+u.hash; link.setAttribute("aria-label","Link to "+entry.key);
      title.append(link);
      head.append(title,element("span",entry.status,"config-badge"));
      const detail=element("p",entry.description);
      const list=element("dl");
      for(const [label,value] of [["Default",entry.default],["Type",entry.type],["Takes effect",entry.reload]]) {
        const dd=element("dd"); dd.append(label==="Default"?element("code",value===""?'"" (empty)':value):document.createTextNode(value)); list.append(element("dt",label),dd);
      }
      card.append(head,detail,list);
      if(entry.example) {
        const example=element("div",undefined,"config-example");
        const pre=element("pre"); pre.append(element("code",entry.example)); example.append(pre);
        if(entry.status!=="planned"){
          const copy=element("button","Copy example","config-copy"); copy.type="button"; copy.setAttribute("aria-label","Copy example for "+entry.key);
          copy.addEventListener("click",async()=>{
            try { await navigator.clipboard.writeText(entry.example); copyStatus.textContent="Copied "+entry.key+" example."; }
            catch { copyStatus.textContent="Clipboard unavailable. Select and copy the example manually."; }
          }); example.append(copy);
        }
        card.append(example);
      }
      return card;
    }
    function render(updateUrl=true) {
      const rel=current(), entries=filterEntries(rel.entries,scope.value,group.value,status.value,search.value);
      root.replaceChildren(); copyStatus.textContent="";
      shortcuts.forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.configScope===scope.value)));
      result.textContent=entries.length+" of "+rel.entries.length+" settings · "+rel.version+" · "+(rel.channel==="stable"?"Stable":"Beta");
      if(!entries.length){root.append(element("p","No matching settings. Try fewer search terms or reset the filters.","config-empty"));}
      for(const file of SCOPES) {
        const items=entries.filter(e=>e.scope===file); if(!items.length)continue;
        const section=element("section",undefined,"config-section");
        const heading=element("h2",file==="server.cfg"?"Server":"Client"); heading.append(element("code",file)); section.append(heading);
        for(const name of [...new Set(items.map(e=>e.group))].sort((a,b)=>a.localeCompare(b))){
          const area=element("div",undefined,"config-group"), title=element("h3",name), grid=element("div",undefined,"config-grid");
          for(const e of items.filter(e=>e.group===name).sort((a,b)=>a.key.localeCompare(b.key)))grid.append(makeCard(e));
          area.append(title,grid); section.append(area);
        }
        root.append(section);
      }
      if(updateUrl)saveUrl();
    }
    search.addEventListener("input",()=>render()); status.addEventListener("change",()=>render()); group.addEventListener("change",()=>render());
    scope.addEventListener("change",()=>{groups(group.value);render();});
    shortcuts.forEach(b=>b.addEventListener("click",()=>{scope.value=scope.value===b.dataset.configScope?"all":b.dataset.configScope;groups(group.value);render();}));
    release.addEventListener("change",()=>{groups(group.value);render();});
    reset.addEventListener("click",()=>{search.value="";scope.value="all";status.value="all";groups("all");render();search.focus();});
    controls.forEach(c=>c.disabled=false);
    render(false);
    if(location.hash){
      const id=location.hash.slice(1);
      const target=document.getElementById(id) || (()=>{try{return document.getElementById(decodeURIComponent(id));}catch{return null;}})();
      if(target){target.classList.add("config-highlight"); target.scrollIntoView({block:"start",behavior:"instant"});}
    }
  } catch {
    root.replaceChildren(element("p","Configuration reference unavailable. No defaults are shown until the verified release data loads. Please retry later.","config-error"));
    result.textContent="Reference unavailable";
  }
}
if (typeof document !== "undefined") boot();
