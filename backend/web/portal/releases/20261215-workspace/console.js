/* Shared navigation, contextual help, and basic settings for the TF-X1 portal. */
(() => {
  "use strict";
  const { $, $$, esc, toast } = UI;
  const entries = [
    ["device","cv","Live preview","screen status online offline refresh"],
    ["prefs","timeZoneForm","Time zone & daylight saving","clock local time UTC GMT region offset 时区"],
    ["prefs","setupTimezone","City & IP lookup","location address weather postal zip suggest 城市 IP地址"],
    ["prefs","setupWeather","Weather & temperature","forecast celsius fahrenheit unit weather city 天气"],
    ["prefs","otherPrefsTitle","Language & time format","English Chinese AM PM 12 hour 24 hour market colors 语言"],
    ["prefs","connection","Device & Wi-Fi","wifi reconnect network hotspot USB firmware version"],
    ["pair","bindCode","Pair a display","transfer another code move account 配对"],
    ["display","pageLayoutEditor","Display pages","swipe order home add remove"],
    ["display","clockFaces","Clock faces","rings pixel modular analog flip watch 表盘"],
    ["display","bright","Brightness & night dimming","dark screen night mode light 亮度"],
    ["markets","marketLayout","Market layout","five stocks single full page summary list 股票 行情"],
    ["markets","marketWatchlist","Watchlist","ticker add remove reorder price quote update delay"],
    ["markets","marketClockOnClose","Market close","clock trading hours exchange"],
    ["content","newTodo","To-dos","tasks list reminders complete 待办"],
    ["content","tmPreset","Timer","focus countdown pause resume"],
    ["content","alarmForm","Alarms","schedule weekdays reminder 闹钟"],
    ["chime","alertForm","Weather alerts","region forecast emergency county"],
    ["chime","quietForm","Quiet hours","meeting mute sound night"],
    ["chime","","Chimes","volume hourly sound bell voice"],
    ["agent-lights","desktopAgentPage","Agent status lights","relay windows computer codex claude"],
    ["device","deviceFirmware","Firmware update","version install ota reboot 固件"],
    ["device","deviceNameEditor","Name & placement","rename display label room"],
    ["profile","pName","Profile","name company email account id"],
    ["security","pwForm","Change password","account login security access 密码"],
    ["security","","Sign-in activity","sessions sign out login"],
    ["plan","","Plan & usage","billing minutes allowance devices"],
    ["feedback","fbTitle","Feedback & tickets","support bug help report issue request"],
    ["help","","Help Center","FAQ instructions guide"]
  ];
  let app, go, pending, focusTarget, timer, held, lastTouch=0;
  const tipNode = document.createElement("div");
  tipNode.id = "deskTip";
  tipNode.setAttribute("role","tooltip");
  tipNode.hidden = true;
  document.body.append(tipNode);
  function hideTip() {
    clearTimeout(timer);
    held = null;
    if (focusTarget) {
      focusTarget.removeAttribute("aria-describedby");
      focusTarget.setAttribute("aria-expanded","false");
    }
    focusTarget=null;
    tipNode.hidden=true;
  }
  function showTip(target) {
    const open = target === focusTarget;
    hideTip();
    if (open || !target?.isConnected) return;
    focusTarget = target;
    tipNode.textContent=target.dataset.tip;
    tipNode.hidden=false;
    const b=target.getBoundingClientRect(), w=tipNode.offsetWidth, h=tipNode.offsetHeight;
    tipNode.style.left=Math.max(10,Math.min(innerWidth-w-10,b.left+b.width/2-w/2))+"px";
    tipNode.style.top=Math.max(8,Math.min(innerHeight-h-8,b.bottom+10+h<innerHeight?b.bottom+10:b.top-h-10))+"px";
    target.setAttribute("aria-describedby",tipNode.id);
    target.setAttribute("aria-expanded","true");
  }
  function installTips() {
    const target=e=>e.target.closest?.("button[data-tip]");
    document.addEventListener("pointerdown",e=>{
      const node=target(e);
      if (!node) { hideTip(); return; }
      if(e.pointerType==="mouse"){lastTouch=0;return;}
      lastTouch=Date.now();
      clearTimeout(timer);
      held={x:e.clientX,y:e.clientY};
      timer=setTimeout(()=>showTip(node),480);
    },true);
    document.addEventListener("pointermove",e=>{
      if(held && Math.hypot(held.x-e.clientX,held.y-e.clientY)>9) { clearTimeout(timer); held=null; }
    },true);
    for(const event of ["pointercancel","pointerup"]) document.addEventListener(event,()=>{
      clearTimeout(timer);
      if(held)lastTouch=Date.now();
      held=null;
    },true);
    document.addEventListener("contextmenu",e=>{if(target(e))e.preventDefault();},true);
    document.addEventListener("click",e=>{
      const node=target(e);
      if (!node) return;
      e.preventDefault();
      e.stopPropagation();
      if(e.detail===0 || (e.pointerType!=="touch" && Date.now()-lastTouch>900))showTip(node);
    },true);
    document.addEventListener("keydown",e=>{if(e.key==="Escape"||e.key==="Tab")hideTip();});
    window.addEventListener("resize",hideTip);
    document.addEventListener("scroll",hideTip,true);
  }
  function tip(message,label) {
    return `<button type="button" class="tip-btn" data-tip="${esc(message)}" aria-label="${esc(label || "More information")}" aria-expanded="false">?</button>`;
  }
  function annotate() {
    const help=[
      ["#btnSelftest","Shows a pattern for eight seconds. Check all four corners and the colors."],
      ["#btnReboot","The screen will be unavailable briefly. Saved settings stay on the display."],
      ["#savePages","The first page becomes Home. Changes apply to this display after you save."],
      ["#bindGo","Enter the code from the display. A transfer needs a separate confirmation."],
      ["#testPairing","Displays the buyer’s code on the screen. Pairing immediately ends the temporary test."],
      ["#refreshWeather","Updates the forecast for your saved city. This does not change your time zone."],
      ["#refreshAlert","Fetches the latest advisory for your saved region."],
      ["#chimeTest","Plays a sample on the selected display using the current volume."],
      ["#alarmForm button[type=submit]","Alarms use the device’s time zone. Check Basic Settings after traveling."],
      ["#tmReset","Stops this timer and restores its original duration."],
      ["#pSave","Your sign-in address stays the same. Only your profile name and company change."],
      ["#pwSave","Other devices will need to sign in again."],
      ["#fbSend","Tickets are visible in this account. Leave passwords and pairing codes out."],
      ["#agentLink [data-link-create]","Links an older relay to this display. Keep the generated code private."]
    ];
    for(const [selector,message] of help){
      const control=$(selector);
      if(!control || control.hidden || control.nextElementSibling?.classList.contains("tip-btn"))continue;
      control.insertAdjacentHTML("afterend",tip(message,"About "+control.textContent.trim()));
    }
  }
  function items() {
    return entries.filter(([view,id])=>!app.factory || (view!=="pair" && !["deviceFirmware","deviceNameEditor"].includes(id)));
  }
  function installIndex() {
    const modal=document.createElement("dialog");
    modal.className="setting-index";
    modal.id="settingIndex";
    modal.setAttribute("aria-labelledby","indexLabel");
    modal.innerHTML=`<div class="index-head"><h2 id="indexLabel">Find a setting</h2>
      <button type="button" class="dismiss-index" aria-label="Close index">×</button></div>
      <input type="search" placeholder="Search pages and actions" id="indexQuery" autocomplete="off" aria-label="Search pages and actions">
      <div id="indexLinks"></div><p class="index-note">For extra help, click a question mark or press and hold it on touchscreens.</p>`;
    document.body.append(modal);
    const field=$("#indexQuery"), links=$("#indexLinks");
    function paint() {
      const words=field.value.toLowerCase().trim().split(/\s+/);
      links.innerHTML=items().map(([view,id,label,terms],i)=>{
        const group=$('.nav-item[data-view="'+view+'"] span')?.textContent||"My Devices";
        if(!words.every(word=>[label,terms,group].join(" ").toLowerCase().includes(word)))return "";
        return `<button type="button" data-jump="${i}"><b>${esc(label)}</b><small>${esc(group)}</small><span aria-hidden="true">↗</span></button>`;
      }).join("")||'<p class="empty">No settings found. Try “time”, “stock” or “Wi-Fi”.</p>';
      links.scrollTop=0;
    }
    function open() {
      hideTip();
      if($("#pairPrompt")?.open || modal.open)return;
      if($("#mobileMenu").getAttribute("aria-expanded")==="true")$("#mobileMenu").click();
      field.value="";
      paint();
      modal.showModal();
      field.focus();
    }
    $("#findSettings").onclick=open;
    $(".dismiss-index").onclick=()=>modal.close();
    field.oninput=paint;
    modal.onclick=e=>{
      const b=e.target.closest("[data-jump]");
      if(!b){if(e.target===modal)modal.close();return;}
      const [view,id]=items()[+b.dataset.jump];
      modal.close();
      pending={view,id};
      go(view);
    };
    modal.onkeydown=e=>{
      const all=$$("button[data-jump]",links);
      if(e.key==="Enter"&&e.target===field&&!e.isComposing){ e.preventDefault(); all[0]?.click(); }
      if(e.key==="ArrowDown"||e.key==="ArrowUp"){
        e.preventDefault();
        const index=all.indexOf(document.activeElement)+(e.key==="ArrowDown"?1:-1);
        (index<0?field:all[Math.min(index,all.length-1)])?.focus();
      }
    };
    document.addEventListener("keydown",e=>{
      if((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==="k"){e.preventDefault();open();}
    });
  }
  function context() {
    const section=$(".nav-item.on")?.closest(".nav-group")?.querySelector(".nav-label")?.textContent;
    $("#contextPath").textContent=section||"My Devices";
    const current=app.me?.devices?.find(d=>d.mac===app.mac);
    $("#contextDevice").textContent=current?[current.name, current.mac?.slice(-5)].filter(Boolean).join("  ·  "):"TF-X1";
    $("#contextDevice").title=current?.mac||"TF-X1";
  }
  function finish() {
    hideTip();
    context();
    annotate();
    $("#mainContent").dataset.screen=app.view;
    const target=pending;
    pending=null;
    if(target && target.view===app.view && target.id){
      let n=0;
      const locate=()=>{
        if(app.view!==target.view)return;
        const node=document.getElementById(target.id);
        if(!node){
          if(app.mac && n++<16){setTimeout(locate,90);return;}
          toast(app.mac?"That control is unavailable on this device.":"Connect a display to use this setting.");
          return;
        }
        if(node.tagName==="DETAILS")node.open=true;
        const area=node.closest(".card,.stage-card")||node;
        node.scrollIntoView({block:"center"});
        if(!node.matches("button,input,select,textarea,a,summary"))node.tabIndex=-1;
        node.focus({preventScroll:true});
        area.classList.add("jump-here");
        setTimeout(()=>area.classList.remove("jump-here"),1800);
      };
      requestAnimationFrame(locate);
    }
  }
  function start(state,navigate) {
    app=state; go=navigate;
    installIndex();
    installTips();
    new MutationObserver(annotate).observe($("#view"),{childList:true});
    if(/Mac/.test(navigator.platform))$("#findSettings kbd").textContent="⌘ K";
  }
  window.Desk={start,finish,tip,annotate,context};
})();
