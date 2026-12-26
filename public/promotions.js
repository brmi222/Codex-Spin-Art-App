(() => {
  "use strict";
  const page = document.body.dataset.page;
  const $ = id => document.getElementById(id);
  const TYPES = {special:"Special",bundle:"Bundle",seasonal:"Seasonal offer",announcement:"Announcement","holiday-hours":"Holiday hours","new-product":"New experience"};
  const PLACEMENTS = {both:"Popup + strip",popup:"Popup only",banner:"Strip only"};
  const make = (tag, className, text) => {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  function safe(raw) {
    const value = String(raw || "").trim();
    if (!value || /[\s\\\u0000-\u001f\u007f]/.test(value)) return "";
    if (value.startsWith("/") && !value.startsWith("//")) return value;
    try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password ? url.href : ""; } catch { return ""; }
  }
  function active(p) {
    const now = Date.now();
    return p.isActive !== false && (!p.startsAt || Date.parse(p.startsAt) <= now) && (!p.endsAt || Date.parse(p.endsAt) > now);
  }
  const memory = new Set();
  function seen(key) {
    try { return sessionStorage.getItem(key) === "1" || memory.has(key); } catch { return memory.has(key); }
  }
  function remember(key) {
    memory.add(key);
    try { sessionStorage.setItem(key, "1"); } catch {}
  }
  function track(p, event) {
    const key = "spinart-promo-event:" + p.id + ":" + event;
    if (seen(key)) return;
    remember(key);
    fetch("/api/promotion-events", {
      method: "POST", credentials: "omit", keepalive: true,
      headers: {"Content-Type":"application/json"},
      body: JSON.stringify({id:p.id,event})
    }).catch(() => {});
  }
  function image(p, className) {
    const src = safe(p.imageUrl);
    if (!src) return null;
    const img = make("img", className);
    img.src = src; img.alt = ""; img.loading = "lazy"; img.decoding = "async";
    img.addEventListener("error", () => img.remove(), {once:true});
    return img;
  }
  function action(p, className, event, preview=false) {
    const url = safe(p.ctaUrl);
    if (!url || !p.ctaLabel) return null;
    if (preview) {
      const button = make("button", className, p.ctaLabel + " →");
      button.type="button"; button.disabled=true; return button;
    }
    const link = make("a", className, p.ctaLabel + " →");
    link.href = url;
    const destination = new URL(url, window.location.href);
    if ((destination.protocol === "https:" && destination.origin !== window.location.origin) ||
        (destination.origin === window.location.origin && ["/book.html", "/book"].includes(destination.pathname))) {
      link.target = "_blank";
      link.rel = "noopener";
      link.title = "Opens in a new tab";
    }
    link.addEventListener("click", () => track(p, event));
    return link;
  }
  function showPopup(p, preview=false) {
    if (document.querySelector("dialog[open]")) return false;
    const dialog = make("dialog", "promotion-popup");
    if (typeof dialog.showModal !== "function") return false;
    const suffix = preview ? "preview" : "live";
    dialog.setAttribute("aria-labelledby","promo-title-" + suffix);
    dialog.setAttribute("aria-describedby","promo-copy-" + suffix);
    const close = make("button","promotion-close","×");
    close.type="button"; close.setAttribute("aria-label","Close promotion");
    const card = make("div","promotion-popup-inner");
    const photo = image(p,"promotion-popup-image");
    if (photo) { photo.loading="eager"; card.append(photo); }
    const copy=make("div","promotion-popup-copy");
    const title = make("h2","",p.title); title.id="promo-title-" + suffix;
    const body = make("p","promotion-body",p.body); body.id="promo-copy-" + suffix;
    copy.append(make("p","promotion-kicker",preview ? "Preview · " + (TYPES[p.type] || "Offer") : TYPES[p.type] || "Offer"), title, body);
    const cta=action(p,"promotion-cta","popup_click",preview);
    if (cta) copy.append(cta);
    const dismiss=make("button","promotion-dismiss",preview ? "Close preview" : "Continue browsing");
    dismiss.type="button"; copy.append(dismiss);
    card.append(copy,close); dialog.append(card); document.body.append(dialog);
    let clicked = false;
    if (cta && !preview) cta.addEventListener("click",() => { clicked=true; dialog.close(); });
    close.addEventListener("click",() => dialog.close());
    dismiss.addEventListener("click",() => dialog.close());
    dialog.addEventListener("click",e => { if(e.target===dialog) dialog.close(); });
    dialog.addEventListener("close",() => {
      if (!preview && !clicked) track(p,"popup_dismissal");
      dialog.remove();
    },{once:true});
    try { dialog.showModal(); close.focus(); }
    catch { dialog.remove(); return false; }
    if (!preview) track(p,"popup_impression");
    return true;
  }
  function renderStrip(items) {
    const host=$("promotionStrip");
    if (!host) return;
    const offers=items.filter(p => p.placement !== "popup" && active(p));
    host.replaceChildren();
    host.hidden=offers.length===0;
    if (!offers.length) return;
    const details=make("details","promotion-disclosure");
    const summary=make("summary","promotion-summary");
    const description=make("span","promotion-summary-left");
    const title=make("strong","","Specials & packages");
    const highlight=make("span","promotion-highlight",offers.length===1 ? offers[0].title : offers.length+" current offers");
    description.append(title,highlight);
    const view=make("span","promotion-view");
    view.append(make("span","promotion-open-label","View offers"),make("span","promotion-closed-label","Hide offers"),make("span","promotion-chevron"));
    summary.append(description,view);
    const list=make("div","promotion-offers");
    for (const p of offers) {
      const card=make("article","promotion-offer");
      const photo=image(p,"promotion-offer-image"); if(photo) card.append(photo);
      const content=make("div","promotion-offer-copy");
      content.append(make("h3","",p.title),make("p","",p.body));
      const cta=action(p,"promotion-offer-link","banner_click"); if(cta) content.append(cta);
      card.append(content); list.append(card);
    }
    details.append(summary,list); host.append(details);
    details.addEventListener("toggle",() => {
      if (!details.open) return;
      remember("spinart-promo-session-interacted");
      for (const p of offers) track(p,"banner_expand");
    });
  }
  async function getJSON(url, options={}) {
    const response=await fetch(url,{cache:"no-store",...options,headers:{"Content-Type":"application/json",...(options.headers || {})}});
    const data=await response.json();
    if (!response.ok) throw new Error(data.error || "Unable to load promotions.");
    return data;
  }
  async function initLanding() {
    try {
      const data=await getJSON("/api/promotions"), items=(data.promotions || []).filter(active);
      renderStrip(items);
      const popup=items.find(p => p.placement !== "banner");
      const sessionKey="spinart-promo-popup-shown";
      const attempt=()=>{
        if (!popup || seen(sessionKey)) return;
        if (!active(popup) || seen(sessionKey) || seen("spinart-promo-session-interacted") || document.querySelector("dialog[open]")) return;
        if (document.visibilityState==="hidden") return;
        if (showPopup(popup)) remember(sessionKey);
      };
      if (popup && !seen(sessionKey)) setTimeout(attempt,7000);
      // Re-evaluate the strip when the visitor returns or leaves this tab open past the expiry.
      const refresh=()=>renderStrip(items);
      const expires=items.map(p => Date.parse(p.endsAt || "")).filter(t => Number.isFinite(t) && t>Date.now()).sort((a,b)=>a-b)[0];
      if(expires && expires-Date.now()<2147483000) setTimeout(refresh,expires-Date.now()+100);
      document.addEventListener("visibilitychange",()=>{ if(document.visibilityState==="visible") { if(items.some(p=>!active(p))) refresh(); } });
    } catch { /* Marketing must never prevent access to the booking page. */ }
  }
  const wallClock = new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
  function localDate(value) {
    if (!value) return "";
    const date=new Date(value); if(!Number.isFinite(date.getTime())) return "";
    const p=Object.fromEntries(wallClock.formatToParts(date).map(x=>[x.type,x.value]));
    return p.year+"-"+p.month+"-"+p.day+"T"+p.hour+":"+p.minute;
  }
  function campaignStatus(p) {
    if (!p.isActive) return "Draft / paused";
    if(p.endsAt && Date.parse(p.endsAt)<=Date.now()) return "Expired";
    if(p.startsAt && Date.parse(p.startsAt)>Date.now()) return "Scheduled";
    return "Live";
  }
  async function initAdmin() {
    const host=$("promotionAdmin"), form=$("promotionEditor");
    if(!host || !form) return;
    let items=[], metrics={}, media=[], editing=null, busy=false, loaded=false;
    const field=name=>form.elements.namedItem(name);
    const status=(msg,error=false)=>{ $("promotionStatus").textContent=msg; $("promotionStatus").classList.toggle("promotion-error",error); };
    function setBusy(value) {
      busy=value;
      for (const control of host.querySelectorAll("button, input, textarea, select")) control.disabled=value;
    }
    function mediaOptions() {
      const datalist=$("promotionMediaOptions"); datalist.replaceChildren();
      for(const m of media) {
        const option=make("option"); option.value=m.url; option.label=m.title; datalist.append(option);
      }
    }
    function fill(p) {
      editing=p.id;
      for(const name of ["title","body","type","ctaLabel","ctaUrl","imageUrl","placement","priority"]) field(name).value=p[name]??"";
      field("startsAt").value=localDate(p.startsAt); field("endsAt").value=localDate(p.endsAt);
      field("isActive").checked=Boolean(p.isActive);
      form.hidden=false; $("promotionEditorTitle").textContent=items.some(x=>x.id===p.id)?"Edit promotion":"New promotion";
      $("promotionDelete").hidden=!items.some(x=>x.id===p.id);
      renderImage(); status("");
    }
    function formValue() {
      const data=new FormData(form), p=Object.fromEntries(data);
      p.id=editing; p.priority=Number(p.priority || 0); p.isActive=field("isActive").checked;
      return p;
    }
    function renderImage() {
      const preview=$("promotionImagePreview"); preview.replaceChildren();
      const photo=image({imageUrl:field("imageUrl").value},"promotion-admin-photo"); if(photo) {photo.loading="eager";preview.append(photo);}
    }
    function renderList() {
      const target=$("promotionAdminList"); target.replaceChildren();
      if(!items.length) { target.append(make("p","admin-help","No promotions yet. Create one when you have an offer ready.")); return; }
      for(const p of [...items].sort((a,b)=>b.priority-a.priority)) {
        const row=make("article","promotion-admin-row");
        const content=make("div","promotion-admin-row-content");
        const name=make("strong","",p.title || "Untitled promotion");
        const line=make("small","",campaignStatus(p)+" · "+(PLACEMENTS[p.placement] || p.placement));
        const count=metrics[p.id] || {};
        const stats=make("small","promotion-metrics",
          (count.popup_impression||0)+" popup views · "+(count.popup_dismissal||0)+" dismissals · "+(count.banner_expand||0)+" strip opens · "+(count.popup_click||0)+" popup clicks · "+(count.banner_click||0)+" strip clicks");
        const photo=image(p,"promotion-admin-thumb"); if(photo) row.append(photo);
        content.append(name,line,stats); row.append(content);
        const edit=make("button","","Edit"); edit.type="button";
        edit.addEventListener("click",()=>fill(p)); row.append(edit); target.append(row);
      }
    }
    async function load() {
      if(busy) return;
      setBusy(true); status("Loading promotions…");
      try {
        const result=await getJSON("/api/admin/promotions");
        items=result.promotions || []; metrics=result.metrics || {}; media=result.media || [];
        loaded=true; mediaOptions(); renderList(); status("");
      } catch(error) { status(error.message,true); } finally {setBusy(false);}
    }
    async function save(next) {
      setBusy(true); status("Saving promotions…");
      try {
        const result=await getJSON("/api/admin/promotions",{method:"PUT",body:JSON.stringify({promotions:next})});
        items=result.promotions || []; metrics=result.metrics || {}; media=result.media || [];
        mediaOptions(); renderList(); form.hidden=true; editing=null; status("Saved. Active offers appear automatically on the homepage.");
      } catch(error) {status(error.message,true);} finally {setBusy(false);}
    }
    $("promotionNew").addEventListener("click",()=>{
      if(!loaded || busy) return;
      const id="promotion-"+(window.crypto?.randomUUID?.() || Date.now()+"-"+Math.random().toString(36).slice(2,9));
      fill({id,title:"",body:"",type:"special",ctaLabel:"",ctaUrl:"",imageUrl:"",placement:"both",priority:0,startsAt:"",endsAt:"",isActive:false});
    });
    $("promotionRefresh").addEventListener("click",load);
    field("imageUrl").addEventListener("input",renderImage);
    $("promotionCancel").addEventListener("click",()=>{ form.hidden=true;editing=null;status(""); });
    $("promotionPreview").addEventListener("click",()=>{ if(form.reportValidity()) showPopup(formValue(),true); });
    $("promotionDelete").addEventListener("click",()=>{
      if(!editing || busy || !confirm("Remove this promotion? Its existing event counts will remain in storage.")) return;
      save(items.filter(p=>p.id!==editing));
    });
    form.addEventListener("submit",event=>{
      event.preventDefault();
      if(!editing || busy || !form.reportValidity()) return;
      const p=formValue();
      const next=items.some(x=>x.id===editing)?items.map(x=>x.id===editing?p:x):[...items,p];
      save(next);
    });
    await load();
  }
  if(page==="landing") initLanding();
  if(page==="admin") initAdmin();
})();