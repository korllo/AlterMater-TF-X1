/* 三端共用的小工具：请求、提示、格式化、导出 */
(function (g) {
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.prototype.slice.call((r || document).querySelectorAll(s));

  async function api(path, opts) {
    const o = Object.assign({ headers: {} }, opts || {});
    if (o.body && typeof o.body !== "string") {
      o.headers["Content-Type"] = "application/json";
      o.body = JSON.stringify(o.body);
    }
    const r = await fetch(path, o);
    const txt = await r.text();
    let d = {};
    try { d = JSON.parse(txt); } catch (e) { /* html/空 */ }
    if (!r.ok || d.ok === false) {
      const error = new Error(d.error || ("HTTP " + r.status));
      error.status = r.status;
      throw error;
    }
    return d;
  }

  function toast(msg, err) {
    let box = $("#toasts");
    if (!box) {
      box = document.createElement("div");
      box.id = "toasts";
      box.className = "toasts";
      document.body.appendChild(box);
    }
    const el = document.createElement("div");
    el.className = "toast" + (err ? " err" : "");
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => {
      el.style.transition = "opacity .22s, transform .22s";
      el.style.opacity = "0";
      el.style.transform = "translateY(6px)";
      setTimeout(() => el.remove(), 240);
    }, 1900);
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  const relativeTime = new Intl.RelativeTimeFormat("en-US", { numeric: "auto", style: "short" });
  function ago(ts) {
    if (!ts) return "—";
    const s = Math.max(0, Math.floor(Date.now() / 1000 - ts));
    if (s < 60) return relativeTime.format(-s, "second");
    if (s < 3600) return relativeTime.format(-Math.floor(s / 60), "minute");
    if (s < 86400) return relativeTime.format(-Math.floor(s / 3600), "hour");
    return relativeTime.format(-Math.floor(s / 86400), "day");
  }

  function date(ts) {
    if (!ts) return "—";
    const d = new Date(ts * 1000);
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function dt(ts) {
    if (!ts) return "—";
    const d = new Date(ts * 1000);
    const p = (n) => String(n).padStart(2, "0");
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function num(n) {
    if (n == null) return "—";
    return Number(n).toLocaleString("en-US");
  }

  function initials(name) {
    const s = String(name || "?").trim();
    const parts = s.split(/\s+/);
    return (parts[0][0] + (parts[1] ? parts[1][0] : "")).toUpperCase();
  }

  function csv(filename, rows) {
    const body = rows.map((r) => r.map((c) => {
      const v = c == null ? "" : String(c);
      return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
    }).join(",")).join("\n");
    const blob = new Blob(["\ufeff" + body], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function debounce(fn, ms) {
    let h;
    return function () {
      const args = arguments;
      clearTimeout(h);
      h = setTimeout(() => fn.apply(null, args), ms || 300);
    };
  }

  function deviceTarget(devices, requested) {
    if (requested == null || requested === "") return devices[0];
    return devices.find(d => d.mac.toUpperCase() === requested.toUpperCase());
  }

  const hasHan = value => /\p{Script=Han}/u.test(String(value || ""));
  const regionNames = new Intl.DisplayNames(["en-US"], { type: "region", fallback: "none" });
  const placeNames = new Map(Object.entries({
    "上海": "Shanghai", "北京": "Beijing", "天津": "Tianjin", "重庆": "Chongqing",
    "广州": "Guangzhou", "深圳": "Shenzhen", "杭州": "Hangzhou", "南京": "Nanjing",
    "苏州": "Suzhou", "成都": "Chengdu", "武汉": "Wuhan", "西安": "Xi'an",
    "长沙": "Changsha", "郑州": "Zhengzhou", "青岛": "Qingdao", "济南": "Jinan",
    "宁波": "Ningbo", "厦门": "Xiamen", "福州": "Fuzhou", "香港": "Hong Kong",
    "澳门": "Macao", "台北": "Taipei", "纽约": "New York", "洛杉矶": "Los Angeles",
    "旧金山": "San Francisco", "芝加哥": "Chicago", "西雅图": "Seattle",
    "休斯敦": "Houston", "休斯顿": "Houston", "波士顿": "Boston",
    "伦敦": "London", "东京": "Tokyo", "首尔": "Seoul", "新加坡": "Singapore",
  }));
  function locationName(location = {}, city = location.city) {
    if (!city || !hasHan(city)) return city || "";
    const known = placeNames.get(String(city).trim().replace(/(?:特别行政区|市)$/, ""));
    if (known) return known;
    const code = String(location.cc || "").toUpperCase();
    return (/^[A-Z]{2}$/.test(code) && regionNames.of(code)) || "Configured location";
  }

  function timerLabel(label) {
    if (label === "专注") return "Focus";
    if (label === "倒计时") return "Timer";
    return label || "";
  }

  function placementEditor(device) {
    return `<details class="placement-editor"><summary aria-label="Edit placement note">${esc(device.placement_note || "Add placement note")}</summary>
      <form><label>Placement note<input type="text" name="placement" maxlength="80" placeholder="e.g. Home office"
        value="${esc(device.placement_note || "")}"></label><button class="btn btn-primary btn-sm">Save placement</button></form></details>`;
  }

  function bindPlacement(editor, device, endpoint, account, saved) {
    const form = editor.querySelector("form"), input = form.elements.placement;
    form.addEventListener("submit", async e => {
      e.preventDefault();
      if (input.disabled) return;
      const note = input.value.trim();
      input.disabled = form.querySelector("button").disabled = true;
      try {
        const result = await api(endpoint, { method: "POST", body: { account, device_id: device.id,
          placement_note: note, expected_note: device.placement_note || "" } });
        device.placement_note = input.value = result.placement_note;
        editor.querySelector("summary").textContent = result.placement_note || "Add placement note";
        editor.open = false;
        if (editor.isConnected) {
          if (saved) saved();
          editor.querySelector("summary").focus();
          toast(note ? "Placement note saved." : "Placement note cleared.");
        }
      } catch (err) { if (editor.isConnected) toast(err.message, true); }
      finally { input.disabled = form.querySelector("button").disabled = false; }
    });
  }

  g.UI = { $, $$, api, toast, esc, ago, date, dt, num, initials, csv, debounce, deviceTarget,
    placementEditor, bindPlacement, hasHan, locationName, timerLabel };
})(window);
;
/* Read-only examples and the first-run device setup guide. */
(function () {
  const screen = { year: 2026, month: 9, day: 24, hour: 9, minute: 41, second: 0, weekday: 3 };
  const examples = {
    device: [
      ["Quick controls", [["Switch to Weather", "Show the latest forecast on your display", "Switch page"],
        ["Screen diagnostics", "Run the built-in display test", "Run screen test"],
        ["Firmware update", "Check the version installed on your display", "Check for updates"]]],
    ],
    display: [
      ["My Display Pages", [["Page order", "Clock · Weather · Calendar", "Save display pages"]]],
      ["Clock Faces", ["Minimal", "Rings", "Flip"].map((face) => [face, "", "Select " + face])],
      ["Screen", [["Brightness", "60%", "Adjust brightness"]]],
    ],
    "agent-lights": [
      ["Windows Relay", [["Agent status", "Idle · Working · Needs you · Turn complete", "Connect Windows relay"]]],
    ],
    content: [
      ["To-dos", [["Review morning notes", "Example to-do", "Add a to-do"]]],
      ["Alarms & timers", [["Morning alarm", "Weekdays at 7:00 AM", "Add an alarm"], ["Focus timer", "25 minutes", "Start timer"]]],
    ],
    markets: [
      ["Watchlist", [["MSFT", "Microsoft · Example symbol", "Edit watchlist"], ["EUR/USD", "Euro / US dollar", "Add a symbol"]]],
      ["Chart style", [["Line chart", "1-day view", "Change chart style"]]],
    ],
    prefs: [
      ["Location", [["Time zone and city", "New York, US · Eastern Time", "Apply city"], ["Weather", "Partly cloudy · 64 °F", "Refresh weather"]]],
      ["Display preferences", [["Display language", "English", "Change language"], ["Time format", "12-hour", "Change time format"]]],
    ],
    chime: [
      ["Chimes", [["Hourly chime", "English voice", "Play on display"]]],
      ["U.S. Weather Alerts", [["Alert region", "New York · Statewide", "Choose alert region"]]],
    ],
  };

  function renderExample(host, view) {
    const { esc } = window.UI;
    const cards = examples[view].map(([title, rows]) =>
      '<section class="card example-card"><div class="card-head"><h2>' + esc(title) + '</h2></div>' +
      rows.map(([label, value, action]) =>
        '<div class="example-row"><div><b>' + esc(label) + '</b>' +
        (value ? '<p>' + esc(value) + '</p>' : '') + '</div>' +
        '<button type="button" class="btn btn-quiet" data-pair-action>' + esc(action) + '</button></div>').join('') +
      '</section>').join('');

    host.innerHTML =
      '<div class="example-banner"><div><strong>Example device</strong><p>Browse the controls and pair a TF-X1 when you’re ready to use them.</p></div>' +
      '<a class="btn btn-primary" href="#pair">Pair your display</a></div>' +
      (view === "device" ?
        '<div class="example-grid"><figure class="example-stage"><div class="example-hardware">' +
        '<canvas width="240" height="240" aria-label="Example TF-X1 clock at 9:41"></canvas></div>' +
        '<figcaption><strong>TF-X1</strong><span>Clock preview</span></figcaption></figure><div>' + cards + '</div></div>'
        : '<div class="example-sections">' + cards + '</div>');
    const canvas = host.querySelector("canvas");
    if (canvas) window.Preview.drawWeb(canvas, {
      face: "rings", local: screen, pages: { current: "clock", display_order: ["clock", "weather", "calendar"] },
      time_format: "12h", settings: {}, location: {},
    });
  }

  const steps = [
    { view: "prefs", anchor: "setupTimezone", field: "city", title: "Set your city and time zone",
      text: "Search by city or postal code, then select the matching location. Your clock, calendar, and alarms will use the local time." },
    { view: "prefs", anchor: "setupWeather", field: "refreshWeather", title: "Check the weather",
      text: "The forecast follows the city you saved. Choose °C or °F and refresh the weather here. You can choose a separate U.S. alert region in Chimes & Alerts." },
    { view: "display", anchor: "pageLayoutEditor", field: "pageCatalog", title: "Choose your display pages",
      text: "Select the pages you want and save their order. Keep Weather for the forecast and Clock to choose a clock face." },
  ];

  function createGuide(navigate) {
    const { $ } = window.UI;
    let position = -1;
    let focusOnPaint = false;
    let device = "";

    function close(focus = false) {
      const guide = $("#setupCoach");
      const restore = guide?.contains(document.activeElement);
      guide?.remove();
      $(".setup-highlight")?.classList.remove("setup-highlight");
      position = -1;
      device = "";
      if (focus && restore) $("#startSetup")?.focus();
    }

    function move(index) {
      $("#setupCoach")?.remove();
      $(".setup-highlight")?.classList.remove("setup-highlight");
      position = index;
      focusOnPaint = true;
      navigate(steps[index].view);
    }

    function paint(view, mac) {
      if (position < 0) return;
      const step = steps[position];
      if (!mac || mac !== device || view !== step.view) { close(); return; }
      const anchor = $("#" + step.anchor);
      if (!anchor || $("#setupCoach")) return;
      anchor.classList.add("setup-highlight");
      const coach = document.createElement("aside");
      coach.id = "setupCoach";
      coach.className = "setup-coach";
      coach.setAttribute("aria-labelledby", "coachTitle");
      coach.innerHTML = '<div class="coach-top"><span class="coach-count">Step ' + (position + 1) + ' of ' + steps.length +
        '</span><button type="button" class="coach-dismiss" aria-label="Close setup guide" data-coach="close">×</button></div>' +
        '<h3 id="coachTitle" tabindex="-1">' + step.title + '</h3><p>' + step.text + '</p>' +
        '<div class="coach-actions"><button type="button" class="btn btn-quiet" data-coach="back"' + (position ? '' : ' hidden') +
        '>Back</button><button type="button" class="btn btn-quiet" data-coach="setting">Go to setting</button>' +
        '<button type="button" class="btn btn-primary" data-coach="next">' + (position + 1 === steps.length ? "Done" : "Next") + '</button></div>';
      anchor.after(coach);
      coach.addEventListener("click", (event) => {
        switch (event.target.closest("[data-coach]")?.dataset.coach) {
          case "close": close(true); break;
          case "back": move(position - 1); break;
          case "next": if (position + 1 === steps.length) close(true); else move(position + 1); break;
          case "setting": {
            const field = $("#" + step.field);
            const control = field?.matches("input,button") ? field : field?.querySelector("input,button");
            control?.focus();
            break;
          }
        }
      });
      if (focusOnPaint) {
        focusOnPaint = false;
        $("#coachTitle").focus({ preventScroll: true });
        coach.scrollIntoView({ block: "nearest", behavior: "instant" });
      }
    }

    function start(mac, view) {
      if (!mac) return;
      close();
      device = mac;
      position = 0;
      focusOnPaint = true;
      if (view === "prefs") paint(view, mac);
      else navigate("prefs");
    }

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && $("#setupCoach") && !$("#pairPrompt").open) close(true);
    });
    return { start, paint, close };
  }

  window.PortalSetup = { renderExample, createGuide };
})();
;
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
;
/* Customer portal */
(function () {
  const { $, $$, api, toast, esc, ago, date, dt, num, debounce } = window.UI;

  const TITLES = {
    pair: ["Pair your display", "Connect your display to Wi-Fi to get its pairing code."],
    device: ["Device Overview", "See what’s on your display right now."],
    display: ["Display & Clock Faces", "Choose which pages appear, set the clock face, and adjust brightness."],
    "agent-lights": ["Agent Status Lights", "Connect Claude Code or Codex to displays on the same Wi-Fi."],
    content: ["Content", "Manage to-dos, alarms, and timers."],
    markets: ["Markets", "Track prices and choose what your display shows."],
    prefs: ["Basic Settings", "Manage the clock, location, weather and language for this display."],
    chime: ["Chimes & Alerts", "Customize hourly chimes and view U.S. weather alerts."],
    profile: ["Profile", "Manage your contact and billing details."],
    security: ["Security & Sign-in", "Manage your password and active sessions."],
    plan: ["Plan & Usage", "See how much you’ve used in this billing period."],
    feedback: ["Feedback & Tickets", "Report a problem or request a feature."],
    help: ["Help Center", "Find answers to common questions."],
  };

  const state = {
    view: "device",
    accountId: null,
    mac: null,
    me: null,
    dev: null,       // /api/v1/admin/state
    webLabels: null,
  };

  function localParts() {
    const d0 = state.dev;
    if (!d0) return { year: 2026, month: 1, day: 1, hour: 0, minute: 0, second: 0, weekday: 0 };
    const off = (d0.location && d0.location.utc_offset) || 0;
    const ms = (d0.server_time || 0) * 1000 + (performance.now() - state.devReceivedAt) + off * 1000;
    const d = new Date(ms);
    return {
      year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(),
      hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds(),
      weekday: (d.getUTCDay() + 6) % 7,
    };
  }

  const AGENT_PAGE_NAME = "Agent Status Lights";
  const pageName = (key) => key === "agent" ? AGENT_PAGE_NAME : state.webLabels?.web?.["page_" + key] || key;
  const faceName = (id) => state.webLabels?.faces?.find((face) => face.id === id)?.name || id;
  const translationRequests = new Map();

  // Avoid hanging controls on a stalled request. Never retry a write automatically.
  async function deviceApi(path, options) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try { return await api(path, { ...options, signal: controller.signal }); }
    catch (error) {
      if (controller.signal.aborted) throw new Error(options?.method === "POST"
        ? "Request timed out. Check the display before trying again." : "Request timed out. Try refreshing.");
      throw error;
    } finally { clearTimeout(timer); }
  }

  function loadTranslations(locale) {
    if (!translationRequests.has(locale)) {
      const request = deviceApi("/api/v1/i18n?locale=" + encodeURIComponent(locale)).catch((error) => {
        translationRequests.delete(locale);
        throw error;
      });
      translationRequests.set(locale, request);
    }
    return translationRequests.get(locale);
  }

  const PAGE_GROUPS = [
    ["Everyday", ["clock", "weather", "calendar"]],
    ["Productivity", ["todo", "timer"]],
    ["Agent", ["agent"]],
    ["Markets", ["market"]],
  ];
  const savedPages = (d) => window.Preview.displayOrder(d?.pages);
  function visiblePage(d) {
    const order = savedPages(d);
    return order.includes(d?.pages?.current) ? d.pages.current : order[0];
  }

  function reportedPage(d) {
    const page = d?.device?.page;
    if (d?.device_online && d.device?.page_layout && savedPages(d).includes(page)) return page;
    return visiblePage(d);
  }

  function stockPages(d) {
    return d?.market?.supports_five && d.market_settings?.layout==="detail" && !d.market_clock_active
      ? (d.market_symbols || []).slice(0,5) : [];
  }
  let pageRequest = null, pageQueue = Promise.resolve();

  function paintPageStatus() {
    const node = $("#pageStatus");
    if (!node) return;
    const request = pageRequest;
    const text = !statusUnavailable && navigator.onLine !== false && request && request.mac === state.mac ? request.message : "";
    node.hidden = !text;
    if (node.textContent !== text) node.textContent = text;
  }

  function reconcilePage(d) {
    const request = pageRequest;
    if (!request?.accepted || request.mac !== state.mac) return;
    const elapsed = performance.now() - request.acceptedAt;
    const dev = d.device || {};
    const matches = d.device_online && !d.sync_delayed && dev.page === request.body.page &&
      (request.body.market_index === undefined || dev.market_index === request.body.market_index);
    // Test sessions have a separate revision range. A heartbeat alone is not a page acknowledgement.
    if (request.confirmed) {
      if (!matches || elapsed > 8000) pageRequest = null;
    } else if (matches && Number.isInteger(request.rev) && request.rev === dev.reported_rev) {
      request.message = request.label + " · Confirmed on display.";
      request.confirmed = true;
    } else if (matches && !state.factory && !d.sync_delayed && Number.isInteger(request.rev) &&
               Number.isInteger(dev.reported_rev) && dev.reported_rev > request.rev &&
               dev.reported_rev === d.rev && d.pages?.current === request.body.page) {
      // A reconnect may apply the requested page as part of a newer snapshot.
      // This confirms what is on screen, without attributing it to an earlier write.
      request.message = request.label + " · Display reports this page.";
      request.confirmed = true;
    } else if (elapsed > 30000) {
      pageRequest = null;
    } else if (!d.device_online) {
      request.message = request.label + " · Saved for the next connection.";
    } else if (matches && (request.rev == null || dev.reported_rev == null)) {
      request.message = request.label + " · Last reported page. Confirmation unavailable.";
    } else {
      request.message = request.label + (elapsed > 8000 ? " · Still waiting for confirmation." : " · Requested. Waiting for display…");
    }
    paintPageStatus();
  }

  function requestPage(body, label) {
    const mac = state.mac;
    if (navigator.onLine === false) return Promise.reject(new Error("You’re offline. Reconnect and try again."));
    if (!mac || changingDisplay) return Promise.reject(new Error("Select a display first."));
    if (state.factory && state.me.factory?.active?.page === "pairing") {
      return Promise.reject(new Error("Resume the display before switching pages."));
    }
    const request = pageRequest = { mac, body, label, message: label + " · Sending…" };
    paintPageStatus();
    // Serialize writes so a slower first click cannot supersede a later one.
    const action = pageQueue.then(async () => {
      if (request !== pageRequest || mac !== state.mac) return;
      const result = await deviceApi("/api/v1/admin/page?mac=" + encodeURIComponent(mac), { method: "POST", body });
      if (request !== pageRequest || mac !== state.mac) return;
      appliedRead = ++nextRead;
      state.dev.pages = { ...state.dev.pages, ...result.pages, current: result.pages?.current || body.page };
      Object.assign(request, { rev: result.rev, accepted: true, acceptedAt: performance.now(),
        message: label + (state.dev.device_online ? " · Requested. Waiting for display…" : " · Saved for the next connection.") });
      paintPageStatus();
      updatePageButtons($("#quick") || $("#pg"), state.dev);
      schedulePoll(state.dev.device_online ? 450 : 3000);
    }).catch(error => {
      if (request !== pageRequest || mac !== state.mac) return;
      pageRequest = null;
      paintPageStatus();
      schedulePoll(0);
      throw error;
    });
    pageQueue = action.catch(() => {});
    return action;
  }

  function switchPage(button) {
    const body = { page: button.dataset.p };
    if (button.dataset.index !== undefined) body.market_index = Number(button.dataset.index);
    requestPage(body, button.textContent).catch(showError);
  }
  function screenPageLabel(d) {
    const page=reportedPage(d);
    const item=page==="market" && stockPages(d)[d.device?.market_index??0];
    return item?(item.id || pageName(page)):pageName(page);
  }
  function updatePageButtons(box, d) {
    if (!box) return;
    const order = savedPages(d);
    const stocks=stockPages(d);
    const signature = JSON.stringify([order.map(pageName),stocks.map(s=>s.id)]);
    if (box.dataset.order !== signature) {
      box.dataset.order = signature;
      box.innerHTML = order.map(p => p==="market"&&stocks.length
        ? stocks.map((s,i)=>`<button type="button" class="chip" data-p="market" data-index="${i}">${esc(s.id)}</button>`).join("")
        : `<button type="button" class="chip" data-p="${p}">${esc(pageName(p))}</button>`).join("");
    }
    const current = reportedPage(d);
    box.querySelectorAll("[data-p]").forEach(b => {
      const active = b.dataset.p === current && (b.dataset.index===undefined || Number(b.dataset.index)===d.device?.market_index);
      b.classList.toggle("on", active);
      b.setAttribute("aria-pressed", String(active));
    });
    paintPageStatus();
  }


  /* ---------------- Data ---------------- */
  function deviceOptionLabel(d) {
    return [d.name, d.placement_note, d.mac].filter(Boolean).join(" · ");
  }

  const TEST_API = "/api/v1/portal/factory";
  let changingDisplay = false, pollingTest = false, renewed = 0;
  const testAction = (action, mac) => deviceApi(TEST_API, { method: "POST", body: { action, mac } });

  async function changeDisplay(action, mac) {
    if (changingDisplay || !mac) return;
    changingDisplay = true;
    pageRequest = null;
    paintPageStatus();
    try {
      await testAction(action, mac);
      renewed = Date.now();
      if (action === "open" || action === "end") setupGuide.close();
    } catch (error) { showError(error); }
    finally {
      try { await route(); }
      finally { changingDisplay = false; }
    }
  }

  function paintTestDevices(inventory) {
    const picker = $("#targetDevice"), active = inventory.active;
    const signature = JSON.stringify(inventory.devices.map(d => [d.mac, d.fw, d.online, d.ready]));
    if (picker.dataset.list !== signature) {
      picker.dataset.list = signature;
      picker.replaceChildren(...inventory.devices.map(d => {
        const option = new Option(d.mac + (d.ready ? "" : d.online ? " · Busy" : " · Offline"), d.mac);
        option.disabled = !d.ready;
        return option;
      }));
    }
    picker.hidden = !active;
    picker.value = active?.mac || "";
    const bar = $("#testSession");
    bar.hidden = !active;
    if (active) {
      const pairing = active.page === "pairing";
      if (bar.dataset.key !== active.mac + pairing) {
        bar.dataset.key = active.mac + pairing;
        bar.innerHTML = `<div><strong>Temporary test</strong><p>Pairing ends the test and clears these changes.</p></div>
          <div class="actions-row"><button type="button" class="btn btn-quiet btn-sm" id="testPairing">${pairing ? "Resume display" : "Show pairing code"}</button>
          <button type="button" class="btn btn-primary btn-sm" id="endTest">End test</button></div>`;
        $("#testPairing").onclick = () => changeDisplay(pairing ? "resume" : "pairing", active.mac);
        $("#endTest").onclick = () => changeDisplay("end", active.mac);
      }
      return;
    }
    bar.replaceChildren();
    delete bar.dataset.key;
    $("#devText").textContent = "Select a display";
    const list = $("#testDevices");
    if (!list || list.dataset.list === signature) return;
    list.dataset.list = signature;
    list.innerHTML = inventory.devices.map(d => `<div class="example-row">
      <div><b class="mono">${esc(d.mac)}</b><p>${d.online ? "Online" : "Offline"} · ${esc(d.fw || "TF-X1")}</p></div>
      <button type="button" data-test-mac="${esc(d.mac)}" class="btn ${d.ready ? "btn-primary" : "btn-quiet"} btn-sm" ${d.ready ? "" : "disabled"}>
      ${d.ready ? "Start test" : d.online ? "Busy" : "Offline"}</button></div>`).join("") ||
        '<p class="fine">No unpaired displays are registered.</p>';
  }

  function renderTestPicker() {
    window.PortalSetup.renderExample($("#view"), state.view);
    $("#view .example-banner").outerHTML = `<section class="card" id="testPicker" style="margin-bottom:var(--portal-card-gap)">
      <div class="card-head"><div><h2>Unpaired displays</h2>
      <p>Choose a display to test without pairing. Offline displays need a Wi-Fi connection.</p></div>
      <button type="button" class="btn btn-quiet btn-sm" id="refreshTests">Refresh</button></div>
      <div id="testDevices"></div>${wifiGuide()}</section>
      <h2 style="margin-bottom:12px">Example controls</h2>`;
    $("#refreshTests").onclick = () => pollTest(true);
    $("#testDevices").onclick = event => {
      const button = event.target.closest("[data-test-mac]");
      if (button && !button.disabled) changeDisplay("open", button.dataset.testMac);
    };
    paintTestDevices(state.me.factory);
  }

  async function pollTest(force = false) {
    if (!state.factory || !state.me || pollingTest || changingDisplay || document.hidden) return;
    const mac = state.mac, version = routeVersion;
    if (!force && mac && Date.now() - renewed < 15000) return;
    pollingTest = true;
    try {
      const inventory = mac ? await testAction("keep", mac) : await deviceApi(TEST_API);
      if (version !== routeVersion || changingDisplay) return;
      renewed = Date.now();
      if ((inventory.active?.mac || null) !== mac) return route();
      state.me.factory = inventory;
      paintTestDevices(inventory);
      if (force) toast("Display list refreshed.");
    } catch (error) {
      if (version !== routeVersion || changingDisplay) return;
      if (error.status === 401) location.replace("/portal/login.html");
      else if (mac && [403, 409].includes(error.status)) {
        toast("Test ended. Select another available display.");
        await route();
      } else if (force) showError(error);
    } finally { pollingTest = false; }
  }

  async function loadAccount(version = routeVersion, initial = null) {
    const me = initial || await deviceApi("/api/v1/portal/me?account=" + state.accountId);
    if (version !== routeVersion) return;
    state.me = me;
    const devices = me.devices || [];
    const requested = new URLSearchParams(location.search).get("mac");
    const selected = state.factory ? devices[0] : window.UI.deviceTarget(devices, state.mac || requested);
    const nextMac = selected ? selected.mac : null;
    if (nextMac !== state.mac) {
      pageRequest = null;
      appliedRead = ++nextRead;
      state.dev = null;
      layoutDraft = layoutBase = null;
      layoutNotice = "";
    }
    state.mac = nextMac;
    if (state.factory && !state.mac) setupGuide.close();
    if (!nextMac) {
      $("#devDot").className = "dot neutral";
      $("#devText").textContent = devices.length ? "Select a device" : "No device paired";
    }
    const picker = $("#targetDevice");
    if (state.factory) {
      paintTestDevices(me.factory);
      document.title = "My Devices · TF-X1";
      return;
    }
    picker.replaceChildren(...devices.map((d) => new Option(deviceOptionLabel(d), d.mac)));
    if (devices.length && !selected) picker.prepend(new Option("Select a device", ""));
    picker.value = state.mac || "";
    picker.hidden = devices.length < 2 && !(devices.length && !selected);

    if (me.name) document.title = me.name + " · TF-X1";
  }

  let nextRead = 0, appliedRead = 0, deviceRead;
  function loadDevice(fresh = false) {
    const mac = state.mac;
    if (!mac) return Promise.resolve();
    if (!fresh && deviceRead?.mac === mac && deviceRead.read >= appliedRead) return deviceRead.promise;
    const entry = deviceRead = { mac, read: ++nextRead };
    entry.promise = readDevice(entry).finally(() => { if (deviceRead === entry) deviceRead = null; });
    return entry.promise;
  }

  async function readDevice({ read, mac }) {
    const [snapshot, webLabels] = await Promise.all([
      deviceApi("/api/v1/admin/state?mac=" + encodeURIComponent(mac)).then(async device => {
        const receivedAt = performance.now();
        const screen = await loadTranslations(device.locale || "en-US");
        return { device, receivedAt, screen };
      }),
      loadTranslations("en-US"),
    ]);
    const { device, receivedAt, screen } = snapshot;
    if (mac !== state.mac || read < appliedRead) return;
    appliedRead = read;
    state.dev = device;
    state.devReceivedAt = receivedAt;
    state.webLabels = webLabels;
    state.screenLabels = screen.device;
    reconcilePage(device);
    statusUnavailable = navigator.onLine === false;
    paintOverviewConnection(!!state.dev.device_online);
  }

  async function post(url, body) {
    if (!state.mac) throw new Error("Select a device first.");
    const d = await deviceApi(url + "?mac=" + encodeURIComponent(state.mac), { method: "POST", body: body || {} });
    try {
      await loadDevice(true);
    } catch (e) {
      throw new Error("Request sent. We couldn’t refresh the device status. " + e.message);
    }
    return d;
  }

  function showError(err) {
    toast(err.message || "The action couldn’t be completed.", true);
  }

  /* ---------------- Device Overview ---------------- */
  function wifiGuide() {
    return `<details class="setup-help"><summary>Connect your display to Wi-Fi with your phone</summary>
      <ol><li>Power the display via USB-C. If it’s already set up, hold the touch area for about 3 seconds to reopen Wi-Fi setup.</li>
        <li>In your phone’s Wi-Fi settings, select the hotspot shown on the display and enter its eight-digit password. Stay connected if your phone reports no internet.</li>
        <li>Open the setup page. If it doesn’t open automatically, open http://192.168.4.1/ in your phone’s browser.</li>
        <li>Select your 2.4 GHz Wi-Fi network, enter its password, and save. Switch your phone back to the internet and scan the display’s QR code after restart.</li></ol>
    </details>`;
  }

  function renderBind(me, nearbyMac = "") {
    setupGuide.close();
    $("#startSetup").hidden = true;
    $("#title").textContent = "Pair your display";
    $("#subtitle").textContent = nearbyMac
      ? "Nearby display " + nearbyMac + " · Confirm ownership with its pairing code."
      : "Connect the display to Wi-Fi, then return your phone to the internet.";
    $("#view").innerHTML = `
      <form id="bindForm" class="card bind-card">
        <label class="field"><span class="field-label">Pairing code</span>
          <input type="text" id="bindCode" class="bind-code" placeholder="e.g., WXYZ" aria-describedby="pairHelp" maxlength="6"
                 autocomplete="off" autocapitalize="characters" spellcheck="false" pattern="(?:[A-Za-z]{4}|[A-Za-z0-9]{6})" required>
        </label>
        <p class="fine" id="pairHelp">Enter the four letters shown below the QR code on your display. Older displays and transfers may show six characters. Use the email code only for registration or a password reset.</p>
        <label class="field" style="margin-top:10px"><span class="field-label">Device name (optional)</span>
          <input type="text" id="bindName" maxlength="32" placeholder="e.g., Front desk display">
        </label>
        <details class="setup-help"><summary>Moving a paired display?</summary><p>In Wi-Fi setup on firmware 0.4.17 or later, choose “Move to another account”. Enter the six-character code shown after restart. Confirming disconnects the old account and keeps its data private.</p></details>
        <div class="actions-row" style="margin-top:14px">
          <button type="submit" class="btn btn-primary" id="bindGo">Pair Device</button>
          ${me.devices?.length && state.view !== "pair"
            ? '<button type="button" class="btn btn-quiet" id="bindBack">Back to settings</button>'
            : '<a class="btn btn-quiet" href="#device">Back to overview</a>'}
        </div>
        <p id="bindStatus" class="bind-status" role="status"></p>
        <details class="setup-help"><summary>Can’t find your pairing code?</summary><p>Hold the touch area on the back for about three seconds to see the pairing code in Wi-Fi setup. Connect the display to Wi-Fi before pairing. Codes supplied with older displays still work.</p></details>
        ${wifiGuide()}
        <a class="nearby-link" href="#agent-lights?discover=1">Find a display on Wi-Fi with Windows</a>
      </form>`;

    const submit = $("#bindGo");
    $("#bindForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (submit.disabled) return;
      const code = ($("#bindCode").value || "").trim().toUpperCase();
      const status = $("#bindStatus");
      status.textContent = "Pairing your display…";
      submit.disabled = true;
      try {
        const body = { code, name: $("#bindName").value.trim(), ...(nearbyMac ? { mac: nearbyMac } : {}) };
        const pair = () => deviceApi("/api/v1/portal/bind", { method: "POST", body });
        let result = await pair();
        if (result.requires_transfer) {
          if (!submit.isConnected || !window.confirm(result.notice + " Continue with this account?")) {
            submit.disabled = false;
            status.textContent = "";
            return;
          }
          body.confirm_transfer = true;
          result = await pair();
        }
        toast("Device paired.");
        const url = new URL(location.href);
        url.searchParams.set("mac", result.device.mac);
        url.hash = "prefs?setup=1";
        location.href = url.toString();
      } catch (e) {
        if (submit.isConnected) status.textContent = e.message + (/invalid/i.test(e.message)
          ? " Use the code on the screen, not the email or hotspot password." : "");
        submit.disabled = false;
      }
    });
    $("#bindCode").addEventListener("input", (e) => { e.target.value = e.target.value.toUpperCase(); });
    $("#bindBack")?.addEventListener("click", route);
  }

  // A failed browser read tells us nothing about the current state of the display.
  let statusUnavailable = false;
  function paintOverviewConnection(online) {
    paintPageStatus();
    const unknown = statusUnavailable || navigator.onLine === false;
    const delayed = online && !!state.dev?.sync_delayed;
    const live = !unknown && online && !delayed;
    const text = unknown ? "Status unknown" : delayed ? "Sync delayed" : online ? "Online" : "Offline";
    const dot = "dot " + (live ? "on" : unknown || delayed ? "neutral" : "off");
    $("#devDot").className = dot;
    $("#devText").textContent = unknown || delayed ? text : online ? "Device online" : "Device offline";
    const label = $("#overviewConnection");
    if (!label) return;
    label.textContent = text;
    $("#overviewDot").className = dot;
    const badge = $("#overviewBadge");
    badge.className = "badge " + (live ? "ok" : "muted");
    badge.textContent = text;
    const note = $("#setupOffline");
    note.hidden = live;
    note.textContent = unknown
      ? "Can’t reach AlterMater. This preview may be out of date. Check this browser’s connection. We’ll retry automatically."
      : delayed ? "No recent sync. Waiting for the display to reconnect. The preview may be out of date."
      : "The display is offline. Check its power and Wi-Fi. Saved changes will sync when it reconnects.";
    const hint = $("#statusHint");
    hint.hidden = live;
    hint.textContent = unknown ? "Connection lost. Retrying…" : delayed ? "Waiting for a recent sync…" :
      "Preview only. Changes sync when the display reconnects.";
  }

  function refreshConnection() {
    if (!state.mac || !state.dev) return;
    statusUnavailable = true;
    paintOverviewConnection(!!state.dev.device_online);
    if (navigator.onLine !== false) schedulePoll(0);
  }
  window.addEventListener("offline", refreshConnection);
  window.addEventListener("online", refreshConnection);

  function bindDeviceName(editor, device) {
    const form = $("form", editor), field = $("input", form), submit = $("button", form);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      try {
        const updated = await api("/api/v1/portal/devices/name", { method: "POST", body: {
          device_id: device.id, name: field.value, expected_name: device.name || "",
        } });
        if (!editor.isConnected) return;
        device.name = updated.name;
        field.value = $("summary", editor).textContent = updated.name;
        $("#deviceOverviewName").textContent = updated.name;
        const option = Array.from($("#targetDevice").options).find(row => row.value === device.mac);
        if (option) option.textContent = deviceOptionLabel(device);
        editor.open = false;
        toast(state.dev?.device_online ? "Device name saved." : "Name saved. It will sync when the display is online.");
      } catch (error) {
        if (editor.isConnected) showError(error);
      } finally { submit.disabled = false; }
    });
  }

  function bindAgentLink(root, mac) {
    const endpoint = "/api/v1/portal/agent-link?mac=" + encodeURIComponent(mac);
    const create = $("[data-link-create]", root), revoke = $("[data-link-revoke]", root);
    const status = $("[data-link-info]", root), secret = $("[data-link-secret]", root);
    let paired = false, busy = false;
    async function update(action) {
      if (busy) return;
      busy = create.disabled = revoke.disabled = true;
      status.textContent = "Checking pairing…";
      try {
        const info = await api(endpoint, action ? { method: "POST", body: { action } } : undefined);
        if (!root.isConnected) return;
        paired = info.linked;
        secret.hidden = !info.token;
        $("input", secret).value = info.token || "";
        create.textContent = paired ? "Replace pairing token" : "Create pairing token";
        status.textContent = info.token ? "Copy this token into the desktop relay. It is shown once."
          : paired ? "Desktop relay paired." : "No desktop relay paired.";
      } catch (error) {
        status.textContent = error.message;
      } finally {
        create.disabled = busy = false;
        revoke.disabled = !paired;
      }
    }
    root.addEventListener("toggle", () => {
      if (root.open && !status.textContent) update();
    });
    create.addEventListener("click", () => update("create"));
    revoke.addEventListener("click", () => update("revoke"));
    $("input", secret).addEventListener("focus", (e) => e.target.select());
  }

  const DESKTOP_AGENT = "/api/v1/portal/desktop-agent";
  const AGENT_LABELS = { working: "Working", waiting: "Needs you", done: "Turn complete", idle: "Idle" };
  const AGENT_DEVICE_STATES = { thinking: "working", confirm: "waiting", done: "done" };

  function agentLight(target, status, fallback = "Idle") {
    const value = Object.hasOwn(AGENT_LABELS, status) ? status : "idle";
    target.dataset.agentState = value;
    $("span:last-child", target).textContent = value === "idle" ? fallback : AGENT_LABELS[value];
  }

  function overviewAgentLight() {
    const light = $("#overviewAgentLight");
    if (!light) return;
    const value = state.dev?.device_online && state.dev?.agent?.slot === "Hook"
      ? AGENT_DEVICE_STATES[state.dev.agent.state] : "idle";
    agentLight(light, value, "Agent idle");
  }

  function agentRequest() {
    return new URLSearchParams(location.hash.split("?")[1] || "").get("request") || "";
  }

  async function refreshAgentLights(root = $("#desktopAgentPage")) {
    if (state.factory) return;
    if (!root?.isConnected || root.dataset.busy) return;
    root.dataset.busy = "true";
    const request = agentRequest();
    try {
      let info = await api(DESKTOP_AGENT + (request ? "?request=" + encodeURIComponent(request) : ""));
      if (!root.isConnected) return;
      const status = $("[data-desktop-status]", root);
      if (request) {
        $("[data-desktop-approve]", root).hidden = info.request_state !== "pending";
        status.textContent = info.request_state === "pending" ? "Confirm pairing for the computer you just opened."
          : info.request_state === "approved" ? "Approved. Waiting for the Windows relay to connect…" : "Computer paired.";
        if (info.request_state !== "paired") return;
        history.replaceState(null, "", state.me.devices?.length ? "#agent-lights" : "#agent-lights?discover=1");
        info = await api(DESKTOP_AGENT);
        if (!root.isConnected) return;
      }
      status.textContent = info.online ? "Desktop relay connected."
        : info.linked ? "Desktop relay offline. Open it on your Windows computer." : "No computer paired yet.";
      $("[data-desktop-disconnect]", root).hidden = !info.linked;
      agentLight($("[data-desktop-light]", root), info.state, info.online ? "Idle" : "Offline");
      const agentHelp = $("[data-desktop-hook-help]", root);
      agentHelp.hidden = !info.linked || info.has_recent_events === true;
      $("[data-desktop-no-events]", agentHelp).hidden = !info.online || info.has_recent_events !== false;
      const displays = $("[data-desktop-displays]", root);
      const devices = [...(info.displays || []), ...(info.unbound || []).map(row => ({ ...row, unbound: true }))];
      const signature = JSON.stringify(devices);
      if (signature !== displays.dataset.signature) {
        displays.dataset.signature = signature;
        displays.innerHTML = devices.map(device => `
          <li><div><strong>${esc(device.name || "Nearby TF-X1")}</strong><small>${esc(device.mac)}</small></div>
          ${device.unbound ? `<button type="button" class="btn btn-quiet btn-sm" data-bind-nearby="${esc(device.mac)}">Bind display</button>`
            : `<span class="badge ${device.nearby ? "ok" : "muted"}">${device.nearby ? "On this Wi-Fi" : "Not discovered"}</span>`}</li>`).join("");
      }
      $("[data-desktop-empty]", root).hidden = devices.length > 0;
    } catch (error) {
      if (root.isConnected) $("[data-desktop-status]", root).textContent = error.message;
    } finally { delete root.dataset.busy; }
  }

  function renderAgentLights() {
    $("#view").innerHTML = `
      <section id="desktopAgentPage" class="card">
        <div class="card-head">
          <div><h2>Windows relay</h2><p>Keep the relay open while your Agents are running.</p></div>
          <div class="agent-relay-connection" role="status" data-desktop-status>Checking relay…</div>
        </div>
        <div class="actions-row agent-relay-actions">
          <button class="btn btn-primary btn-sm" data-desktop-approve type="button" hidden>Pair this computer</button>
          <a class="btn btn-primary btn-sm" href="tfx1-agent://connect">Open Windows relay</a>
          <a class="btn btn-quiet btn-sm" href="/downloads/TFX1-Agent-Lights.bat" download>Download Windows relay</a>
          <button class="btn btn-quiet btn-sm" data-desktop-disconnect type="button" hidden>Disconnect computer</button>
        </div>
        <p class="fine agent-relay-help">First time? Download and run the Windows relay once, then confirm pairing here.
          <a href="#display">Add the status page to your display</a>.</p>
        <p class="fine agent-relay-help" data-desktop-hook-help hidden>
          <span data-desktop-no-events hidden>No recent status events from your Agents. </span>
          In Codex, open <strong>Settings → Hooks</strong> and review and trust the TF-X1 hooks before starting a new turn.
        </p>
        <div class="agent-lights-row">
          <div class="agent-current"><strong>Current status</strong>
            <span class="agent-light" data-desktop-light data-agent-state="idle"><span class="agent-light-dot" aria-hidden="true"></span><span>Offline</span></span>
          </div>
          <div class="agent-light-key" role="group" aria-label="Light colors">
            <span class="agent-light" data-agent-state="working"><span class="agent-light-dot" aria-hidden="true"></span><span>Working</span></span>
            <span class="agent-light" data-agent-state="waiting"><span class="agent-light-dot" aria-hidden="true"></span><span>Needs you</span></span>
            <span class="agent-light" data-agent-state="done"><span class="agent-light-dot" aria-hidden="true"></span><span>Turn complete</span></span>
          </div>
        </div>
        <div class="agent-displays">
          <h3>Displays</h3>
          <p class="fine">Keep your computer and displays on the same Wi-Fi. Nearby discovery requires firmware 0.4.11 or later.</p>
          <ul class="agent-display-list" data-desktop-displays></ul>
          <p class="fine" data-desktop-empty>No displays found yet.</p>
        </div>
      </section>
      ${state.mac ? `<details class="card" id="agentLink"><summary>Manual pairing for an older relay</summary>
        <div class="actions-row">
          <button class="btn btn-quiet btn-sm" type="button" data-link-create disabled>Create pairing token</button>
          <button class="btn btn-quiet btn-sm" type="button" data-link-revoke disabled>Disconnect relay</button>
        </div>
        <label class="field" data-link-secret hidden><span class="field-label">Desktop relay token</span>
          <input type="text" readonly autocomplete="off" spellcheck="false">
        </label>
        <p class="fine" role="status" data-link-info></p>
      </details>` : ""}`;
    const root = $("#desktopAgentPage");
    if (state.factory) {
      $("#agentLink")?.remove();
      $(".agent-relay-actions", root).remove();
      $(".agent-displays", root).remove();
      $("[data-desktop-status]", root).textContent = "Pairing required";
      $(".agent-relay-help", root).textContent = "A permanent computer link requires a paired display.";
      return;
    }
    if (state.mac) bindAgentLink($("#agentLink"), state.mac);
    async function action(button, body) {
      button.disabled = true;
      try {
        await api(DESKTOP_AGENT, { method: "POST", body });
        await refreshAgentLights(root);
      } catch (error) { showError(error); }
      finally { button.disabled = false; }
    }
    $("[data-desktop-approve]", root).addEventListener("click", (event) => {
      action(event.currentTarget, { action: "approve", request: agentRequest() });
    });
    $("[data-desktop-disconnect]", root).addEventListener("click", (event) => {
      action(event.currentTarget, { action: "disconnect" });
    });
    $("[data-desktop-displays]", root).addEventListener("click", (event) => {
      const button = event.target.closest("[data-bind-nearby]");
      if (button) renderBind(state.me, button.dataset.bindNearby);
    });
    refreshAgentLights(root);
  }

  function renderDevice() {
    if (state.view !== "device") return;
    const me = state.me || {};
    const d = state.dev || {};
    const dev = d.device || {};
    const bound = me.devices.find((item) => item.mac === state.mac);
    if (!bound) return;
    const mac = dev.mac || bound.mac || "—";
    const rssi = dev.rssi || bound.rssi || 0;
    const cur = reportedPage(d);
    const face = (d.faces || []).find((f) => f.id === d.face);

    $("#view").innerHTML = `
      <div class="device-grid">
        <div class="stage-card">
          <div class="stage"><canvas id="cv" width="240" height="240"></canvas></div>
          <div class="stage-meta">
            <span class="pg">${esc(screenPageLabel(d))}</span>
            <span class="st"><span id="overviewDot" class="dot"></span><span id="overviewConnection"></span> · <span id="overviewFirmware">${esc((dev.fw || "—").replace("tfx1-", "v"))}</span></span>
          </div>
          <p id="statusHint" class="offline-note" role="status" hidden></p>
          <div class="quick" id="quick" role="group" aria-label="Quick page switching"></div>
          <p class="fine" id="pageStatus" role="status" hidden></p>
          <div class="stage-actions">
            <a class="btn btn-quiet btn-sm" href="#display">Manage display pages</a>
            <a class="agent-light" id="overviewAgentLight" href="#agent-lights" data-agent-state="idle"><span class="agent-light-dot" aria-hidden="true"></span><span>Agent idle</span></a>
          </div>
        </div>

        <div>
          <div class="card">
            <div class="card-head"><div><h2>This Device</h2><p id="deviceOverviewName">${esc(bound.name || "My Display")}</p></div>
              <span id="overviewBadge" class="badge"></span>
            </div>
            <p id="setupOffline" class="offline-note" hidden>The display is offline. Check that it has power, then follow the Wi-Fi steps below.</p>
            <div class="kv">
              <div class="kv-row"><span class="k">Device name</span>
                <details class="device-name-editor" id="deviceNameEditor"><summary>${esc(bound.name || "My Display")}</summary>
                  <form><label class="field"><span class="field-label">Name shown on the display</span>
                    <input type="text" maxlength="32" required value="${esc(bound.name || "")}"></label>
                    <button class="btn btn-primary btn-sm" type="submit">Save name</button>
                    <p class="fine" role="status">Shown on the Status page with firmware 0.4.10 or later.</p>
                  </form>
                </details>
              </div>
              <div class="kv-row"><span class="k">Placement</span>${window.UI.placementEditor(bound)}</div>
              <div class="kv-row"><span class="k">MAC</span><span class="v mono">${esc(mac)}</span></div>
              <div class="kv-row"><span class="k">Signal</span><span class="v">${rssi ? rssi + " dBm" : "—"}</span></div>
              <div class="kv-row"><span class="k">Current clock face</span><span class="v">${esc(face ? faceName(face.id) : "—")}</span></div>
            </div>
            <div class="actions-row" style="margin-top:12px">
              <button class="btn btn-quiet btn-sm" id="btnRefresh">Refresh Preview</button>
              <button class="btn btn-quiet btn-sm" id="btnSelftest">Run Screen Test</button>
              <button class="btn btn-quiet btn-sm" id="bindAnother">Pair Another Device</button>
              <button class="btn btn-quiet btn-sm" id="btnReboot">Restart Device</button>
            </div>
            ${wifiGuide()}
          </div>

          <section class="card">
            <div class="card-head"><h2>Firmware Update</h2></div>
            <div id="deviceFirmware"></div>
          </section>

          <div class="card">
            <div class="card-head"><div><h2>Today</h2><p>To-dos, timer, and next alarm</p></div></div>
            <div class="kv" id="todayKv"></div>
          </div>

          <div class="card">
            <div class="card-head"><div><h2>Need Help?</h2><p>Browse common questions or open a support ticket.</p></div></div>
            <div class="actions-row">
              <button class="btn btn-quiet btn-sm" onclick="location.hash='#help'">Help Center</button>
              <button class="btn btn-quiet btn-sm" onclick="location.hash='#feedback'">Send Feedback</button>
              <button class="btn btn-quiet btn-sm" onclick="location.hash='#plan'">View Plan</button>
            </div>
          </div>
        </div>
      </div>`;

    if (state.factory) {
      $("#deviceNameEditor").closest(".kv-row").remove();
      $("#view .placement-editor").closest(".kv-row").remove();
      $("#deviceFirmware").closest("section").remove();
      $("#btnReboot").remove();
      $("#bindAnother").remove();
    } else {
      window.UI.bindPlacement($("#view .placement-editor"), bound, "/api/v1/portal/devices/placement", me.id, () => {
        const option = Array.from($("#targetDevice").options).find(o => o.value === bound.mac);
        if (option) option.textContent = deviceOptionLabel(bound);
      });
      bindDeviceName($("#deviceNameEditor"), bound);
      window.FirmwarePanel.mount($("#deviceFirmware"), { mac: state.mac, name: bound.name, current: dev.fw || bound.fw });
    }
    overviewAgentLight();
    paintOverviewConnection(!!d.device_online);
    drawPreview();
    updatePageButtons($("#quick"), d);
    $("#quick").addEventListener("click", (e) => {
      const b = e.target.closest("[data-p]");
      if (!b) return;
      switchPage(b);
    });
    $("#btnRefresh").addEventListener("click", async e => {
      const button=e.currentTarget;
      button.disabled=true;
      try { await loadDevice(); if(button.isConnected){ drawPreview(); toast("Preview refreshed."); } }
      catch(error){ showError(error); }
      finally { button.disabled=false; }
    });
    $("#btnSelftest").addEventListener("click", () => {
      post("/api/v1/admin/command", { cmd: "SELFTEST" }).then(() => toast("Screen test started. Watch the display for 8 seconds.")).catch(showError);
    });
    $("#bindAnother")?.addEventListener("click", () => { location.hash = "pair"; });
    $("#btnReboot")?.addEventListener("click", () => {
      if (!confirm("Restart the device? It takes about 5 seconds and keeps your settings.")) return;
      post("/api/v1/admin/command", { cmd: "REBOOT" }).then(() => toast("Restart requested.")).catch(showError);
    });

    const todos = (d.todos || []).filter((x) => !x.done).length;
    const timers = d.timers || [];
    const tm = timers.length ? timers[timers.length - 1] : null;
    let timerTxt = "Not started";
    if (tm) {
      const r = Math.max(0, tm.live_remain != null ? tm.live_remain : tm.remain_sec);
      timerTxt = String(Math.floor(r / 60)).padStart(2, "0") + ":" + String(r % 60).padStart(2, "0");
    }
    $("#todayKv").innerHTML = `
      <div class="kv-row"><span class="k">Open to-dos</span><span class="v">${todos}</span></div>
      <div class="kv-row"><span class="k">Timer</span><span class="v">${timerTxt}</span></div>
      <div class="kv-row"><span class="k">Next reminder</span><span class="v" id="nextReminder">${esc(nextDescription(d))}</span></div>`;
  }

  function drawPreview() {
    const cv = $("#cv");
    if (!cv || !state.dev || !state.webLabels) return;
    const elapsed = Math.floor((performance.now() - state.devReceivedAt) / 1000);
    const st = Object.assign({}, state.dev, { local: localParts(), server_time: state.dev.server_time + elapsed });
    st.pages = { ...st.pages, current: reportedPage(st) };
    if (st.alert_playback) {
      const age = performance.now() - state.devReceivedAt;
      st.alert_playback = age < 6000 ? { ...st.alert_playback, elapsed_ms: st.alert_playback.elapsed_ms + age } : null;
    }
    drawScreen(cv, st);
  }

  function drawScreen(canvas, st) {
    if (!st.preview && st.locale === "en-US") {
      window.Preview.drawWeb(canvas, st, state.screenLabels);
      return;
    }
    const screen = { ...st, ...st.preview };
    if (screen.locale === "en-US" && screen.location) {
      screen.location = { ...screen.location, city: window.UI.locationName(screen.location) };
    }
    window.Preview.draw(canvas, screen, state.screenLabels);
  }

  /* ---------------- Display & Clock Faces ---------------- */
  let layoutDraft = null;
  let layoutBase = null;
  let savingLayout = false;
  let layoutNotice = "";

  function paintPageEditor() {
    const editor = $("#pageLayoutEditor");
    if (!editor) return;
    const saved = savedPages(state.dev);
    const order = layoutDraft || saved;
    const dirty = order.join() !== saved.join();
    const supported = state.dev.device?.page_layout === true;
    const signature = [order, saved, savingLayout, supported, layoutNotice].join("|");
    if (editor.dataset.signature === signature) return;
    editor.dataset.signature = signature;
    const focused = editor.contains(document.activeElement) ? document.activeElement.dataset : {};
    const controls = (id, action, name, icon, disabled) =>
      `<button type="button" class="layout-action" data-layout-action="${action}" data-page="${id}"
        aria-label="${esc(name + " " + pageName(id))}" ${disabled || savingLayout ? "disabled" : ""}>
        <span class="layout-action-label">${name}</span><span class="layout-action-icon" aria-hidden="true">${icon}</span></button>`;
    $("#pageOrder").innerHTML = order.map((id, i) => `<li>
      <span class="layout-rank" aria-hidden="true">${i + 1}</span>
      <span class="layout-name">${esc(pageName(id))}${id==="market" && state.dev?.market?.supports_five && state.dev.market_settings?.layout==="detail" ? " · "+Math.max(1,state.dev.market_symbols?.length||1)+" pages" : ""}${i === 0 ? ' <span class="layout-home">Home</span>' : ""}</span>
      <span class="layout-actions">${controls(id, "up", "Move up", "↑", i === 0)}${controls(id, "down", "Move down", "↓", i === order.length - 1)}${controls(id, "remove", "Remove", "×", order.length === 1)}</span>
    </li>`).join("");
    $("#pageCatalog").innerHTML = PAGE_GROUPS.map(([name, pages]) => `<fieldset><legend>${name}</legend>
      <div class="layout-options">${pages.map(id => `<label><input type="checkbox" data-layout-action="toggle" data-page="${id}"
        ${id === "agent" ? 'aria-describedby="agentPageHint"' : ""}
        ${order.includes(id) ? "checked" : ""} ${savingLayout || (order.length === 1 && id === order[0]) ? "disabled" : ""}>
        ${esc(pageName(id))}</label>`).join("")}</div>
        ${pages.includes("agent") ? '<p class="fine layout-option-hint" id="agentPageHint">A full screen for Working, Needs you, and Turn complete.</p>' : ""}
        </fieldset>`).join("");
    $("#savePages").disabled = !dirty || savingLayout;
    $("#savePages").textContent = savingLayout ? "Saving…" : "Save Display Pages";
    $("#reloadPages").hidden = !layoutDraft;
    $("#reloadPages").disabled = savingLayout;
    $("#layoutCapability").hidden = supported;
    const stale = layoutBase && saved.join() !== layoutBase.join();
    $("#layoutStatus").textContent = layoutNotice || (stale ? "Display pages changed in another session. Discard your draft and reload to continue." : dirty ? "Unsaved changes" : "");
    if (focused.layoutAction) {
      editor.querySelector(`[data-layout-action="${focused.layoutAction}"][data-page="${focused.page}"]:enabled`)?.focus();
    }
  }

  function editPageLayout(action, id) {
    if (savingLayout) return;
    const order = [...(layoutDraft || savedPages(state.dev))];
    const index = order.indexOf(id);
    let focusPage = id;
    if (action === "toggle" && index < 0) order.push(id);
    else if (action === "toggle" || action === "remove") {
      if (index < 0 || order.length < 2) return;
      order.splice(index, 1);
      if (action === "remove") focusPage = order[Math.min(index, order.length - 1)];
    } else {
      const target = index + (action === "up" ? -1 : 1);
      if (index < 0 || target < 0 || target >= order.length) return;
      [order[index], order[target]] = [order[target], order[index]];
    }
    const saved = savedPages(state.dev);
    if (!layoutBase) layoutBase = [...saved];
    if (order.join() === layoutBase.join() || order.join() === saved.join()) {
      layoutDraft = layoutBase = null;
    } else {
      layoutDraft = order;
    }
    layoutNotice = "";
    paintPageEditor();
    const editor = $("#pageLayoutEditor");
    const next = editor.querySelector(`[data-page="${focusPage}"][data-layout-action="${action}"]:enabled`) ||
      editor.querySelector(`[data-page="${focusPage}"]:enabled`) || editor.querySelector("#savePages:enabled");
    next?.focus();
  }

  async function savePageLayout() {
    if (!layoutDraft || savingLayout) return;
    const order = [...layoutDraft];
    const mac = state.mac;
    savingLayout = true;
    layoutNotice = "";
    paintPageEditor();
    try {
      const result = await api("/api/v1/admin/pages?mac=" + encodeURIComponent(mac),
        { method: "POST", body: { display_order: order, expected_order: layoutBase } });
      if (state.mac !== mac) return;
      // A poll sent before the save must not overwrite the confirmed configuration.
      appliedRead = ++nextRead;
      state.dev.pages = { ...state.dev.pages, ...result.pages, display_order: result.pages?.display_order || order };
      state.dev.pages.current = visiblePage(state.dev);
      layoutDraft = layoutBase = null;
      layoutNotice = "Display pages saved.";
      try { await loadDevice(); }
      catch (_) { layoutNotice = "Display pages saved. Waiting for the device status to refresh."; }
    } catch (e) {
      layoutNotice = "Couldn’t save. Your draft is still available. " + e.message;
    } finally {
      savingLayout = false;
      if (state.view === "display" && state.mac === mac && $("#pageLayoutEditor")) {
        paintPageEditor();
        updatePageButtons($("#pg"), state.dev);
        $("#clockFaces").hidden = !savedPages(state.dev).includes("clock");
      }
    }
  }

  function renderDisplay() {
    if (state.view !== "display") return;
    const d = state.dev || {};
    const s = d.settings || {};
    const faces = d.faces || [];

    $("#view").innerHTML = `
      <section class="card" id="pageLayoutEditor" aria-labelledby="layoutTitle">
        <div class="card-head"><div><h2 id="layoutTitle">My Display Pages</h2><p>The first page is Home. Tap the display to cycle through pages in order. Keep at least one page.</p></div></div>
        <div class="layout-editor">
          <div><h3 class="layout-heading" id="pageOrderTitle">Page Order</h3>
            <ol class="layout-order" id="pageOrder" aria-labelledby="pageOrderTitle"></ol></div>
          <div><h3 class="layout-heading">Choose Pages</h3><div id="pageCatalog"></div></div>
        </div>
        <div class="layout-footer"><button id="savePages" type="button" class="btn btn-primary">Save Display Pages</button>
          <button id="reloadPages" type="button" class="btn btn-quiet" hidden>Discard Draft and Reload</button>
          <span id="layoutStatus" role="status" aria-live="polite"></span></div>
        <p id="layoutCapability" class="fine">You can save your page order now. It will sync once the display reconnects with firmware that supports custom pages.</p>
      </section>
      <div class="card">
        <div class="card-head"><div><h2>Switch Pages</h2><p>Jump to a saved display page.</p></div></div>
        <div class="quick" id="pg" role="group" aria-label="Switch Pages"></div>
        <p class="fine" id="pageStatus" role="status" hidden></p>
      </div>
      <div class="card" id="clockFaces">
        <div class="card-head"><div><h2>Clock Faces</h2><p>Choose a style for your clock page.</p></div></div>
        <div class="faces-grid" id="faces">
          ${faces.map((f) => `<button class="face-tile ${f.id === d.face ? "on" : ""}" data-f="${f.id}" aria-pressed="${f.id === d.face}">
            <canvas aria-hidden="true" width="240" height="240"></canvas><span>${esc(faceName(f.id))}</span></button>`).join("")}
        </div>
      </div>

      <div class="card">
        <div class="pref-row">
          <div><div class="lbl">Brightness</div><div class="sub">About 60% works well in daylight.</div></div>
          <div style="display:flex;align-items:center;gap:10px">
            <input type="range" id="bright" aria-label="Screen brightness" min="5" max="100" value="${s.brightness || 60}" style="width:180px">
            <span class="fine mono" id="brightVal" style="width:38px;text-align:right">${s.brightness || 60}%</span>
          </div>
        </div>
        <div class="pref-row">
          <div><div class="lbl">Night Dimming</div><div class="sub">Automatically dims to 15% after 10:00 PM.</div></div>
          <button class="switch" id="night" aria-label="Night Dimming" role="switch" aria-checked="${s.night_mode ? "true" : "false"}"><span></span></button>
        </div>
      </div>`;

    paintPageEditor();
    $("#pageLayoutEditor").addEventListener("click", e => {
      const b = e.target.closest("button[data-layout-action]");
      if (b && !b.disabled) editPageLayout(b.dataset.layoutAction, b.dataset.page);
    });
    $("#pageCatalog").addEventListener("change", e => {
      if (e.target.matches("input[data-page]")) editPageLayout("toggle", e.target.dataset.page);
    });
    $("#savePages").addEventListener("click", savePageLayout);
    $("#reloadPages").addEventListener("click", async () => {
      if (savingLayout) return;
      savingLayout = true;
      layoutNotice = "Loading the latest display pages…";
      paintPageEditor();
      try {
        await loadDevice();
        layoutDraft = layoutBase = null;
        layoutNotice = "Display pages reloaded.";
      } catch (e) {
        layoutNotice = "Couldn’t reload. Your draft is still available. " + e.message;
      } finally {
        savingLayout = false;
        if (state.view === "display" && $("#pageLayoutEditor")) {
          paintPageEditor();
          updatePageButtons($("#pg"), state.dev);
          $("#clockFaces").hidden = !savedPages(state.dev).includes("clock");
        }
      }
    });
    updatePageButtons($("#pg"), d);
    $("#pg").addEventListener("click", e => {
      const b = e.target.closest("[data-p]");
      if (b) switchPage(b);
    });
    $("#clockFaces").hidden = !savedPages(d).includes("clock");

    // Clock face thumbnails
    const base = Object.assign({}, d, { alert_playback: null, alarm: null, alert: null, local: localParts(), pages: Object.assign({}, d.pages, { current: "clock" }) });
    $$("#faces .face-tile").forEach((el) => {
      const cv = el.querySelector("canvas");
      drawScreen(cv, { ...base, face: el.dataset.f });
      el.addEventListener("click", () =>
        post("/api/v1/admin/face", { face: el.dataset.f })
          .then(() => { toast("Clock face updated."); renderDisplay(); })
          .catch(showError));
    });

    const br = $("#bright");
    br.addEventListener("input", () => { $("#brightVal").textContent = br.value + "%"; });
    br.addEventListener("change", async () => {
      br.disabled = true;
      try {
        await post("/api/v1/admin/patch", { settings: { brightness: +br.value } });
      } catch (err) {
        br.value = state.dev.settings.brightness;
        if ($("#bright") === br) $("#brightVal").textContent = br.value + "%";
        showError(err);
      } finally { br.disabled = false; }
    });
    $("#night").addEventListener("click", () => {
      const on = $("#night").getAttribute("aria-checked") === "true";
      post("/api/v1/admin/patch", { settings: { night_mode: !on } }).then(renderDisplay).catch(showError);
    });
    setupGuide.paint(state.view, state.mac);
  }

  /* ---------------- Content ---------------- */
  const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const minuteLabel = (minutes) => minutes + (minutes === 1 ? " minute" : " minutes");
  const hourLabel = (hours) => hours + (hours === 1 ? " hour" : " hours");

  function deviceTime(utc, d) {
    const shifted = new Date((utc + (d.location?.utc_offset || 0)) * 1000);
    return shifted.toISOString().slice(11, 16);
  }

  function nextDescription(d) {
    const next = d.next_reminder;
    if (!next || !Number.isFinite(next.due)) return "No upcoming reminders";
    const kind = {alarm: "Alarm", timer: "Timer", focus: "Focus"}[next.kind] || "Reminder";
    const minutes = Math.max(0, Math.ceil((next.due - d.server_time) / 60));
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    let relative = minutes ? "In " + minuteLabel(minutes) : "Due now";
    if (days) relative = "In " + days + (days === 1 ? " day" : " days") + (hours % 24 ? " " + hourLabel(hours % 24) : "");
    else if (hours) relative = "In " + hourLabel(hours) + (minutes % 60 ? " " + minuteLabel(minutes % 60) : "");
    return kind + " · " + deviceTime(next.due, d) + " · " + relative;
  }

  function alarmCard(d) {
    const alarms = d.alarms || [];
    return `<section class="card">
      <div class="card-head"><div><h2>Alarms</h2><p>Alarms follow the display’s local time.</p></div></div>
      <div class="kv">${alarms.map((a, i) => {
        const days = WEEKDAYS.filter((_, n) => (a.days || []).includes(n));
        return `<div class="alarm-row"><div><strong class="mono">${esc(a.time)}</strong> ${esc(a.label || "")}
          <div class="fine">${days.length === 0 || days.length === 7 ? "Daily" : days.join(", ")}</div></div>
          <button type="button" class="switch" data-alarm-toggle="${i}" role="switch" aria-label="${esc(a.time)} Alarm" aria-checked="${!!a.enabled}"><span></span></button>
          <button type="button" class="btn btn-quiet btn-sm" data-alarm-remove="${i}">Delete</button></div>`;
      }).join("")}</div>
      <form id="alarmForm">
        <div class="alarm-fields">
          <label class="field"><span class="field-label">Time</span><input id="alarmTime" type="time" required></label>
          <label class="field"><span class="field-label">Reminder name (optional)</span><input id="alarmLabel" maxlength="40" placeholder="e.g., End of lunch break"></label>
        </div>
        <fieldset class="day-picker"><legend class="field-label">Repeat on</legend>
          ${WEEKDAYS.map((s, i) => `<label><input type="checkbox" name="day" value="${i}" checked>${s}</label>`).join("")}
        </fieldset>
        <button class="btn btn-primary btn-sm" type="submit">Add Alarm</button>
      </form>
      ${d.device?.reminders ? `<div class="pref-row"><div><div class="lbl">Hide reminder names on the display</div><div class="sub">The calendar page still shows the type and time of the next reminder.</div></div>
        <button class="switch" id="hideLabels" role="switch" aria-label="Hide reminder names on the display" aria-checked="${d.quiet?.hide_labels !== false}"><span></span></button></div>` : ""}
    </section>`;
  }

  function bindAlarms(d) {
    const form = $("#alarmForm");
    async function change(button, path, body) {
      button.disabled = true;
      try {
        await post("/api/v1/admin/" + path, body);
        if (form.isConnected) renderContent();
      } catch (err) { showError(err); }
      finally { button.disabled = false; }
    }
    form.onsubmit = (e) => {
      e.preventDefault();
      const days = $$("input[name=day]:checked", form).map(el => +el.value);
      if (!days.length) { toast("Select at least one day.", true); return; }
      change(form.querySelector("button"), "alarm", {action: "add", time: $("#alarmTime").value,
        days, label: $("#alarmLabel").value.trim(), enabled: true});
    };
    $$("[data-alarm-toggle]").forEach(button => button.onclick = () => {
      const a = d.alarms[+button.dataset.alarmToggle];
      change(button, "alarm", {action: "toggle", id: a.id, enabled: !a.enabled});
    });
    $$("[data-alarm-remove]").forEach(button => button.onclick = () => {
      const a = d.alarms[+button.dataset.alarmRemove];
      if (confirm("Delete the " + a.time + " alarm?")) change(button, "alarm", {action: "delete", id: a.id});
    });
    const privacy = $("#hideLabels");
    if (privacy) privacy.onclick = () => change(privacy, "quiet", {hide_labels: privacy.getAttribute("aria-checked") !== "true"});
  }

  function paintTimers() {
    if(state.view!=="content"||!$("#tmVal"))return;
    const timers=state.dev?.timers||[];
    const now=(state.dev.server_time||0)+Math.floor((performance.now()-state.devReceivedAt)/1000);
    const left=t=>!t?0:Math.max(0,t.running&&t.started_at?
      Math.ceil(t.started_at+t.remain_sec-now):(t.live_remain??t.remain_sec??0));
    const format=n=>String(Math.floor(n/60)).padStart(2,"0")+":"+String(n%60).padStart(2,"0");
    const tm=timers.at(-1);
    $("#tmVal").textContent=format(left(tm));
    $("#tmState").textContent=!tm?"Not started":!left(tm)?"Finished":tm.running?"Running":left(tm)===tm.total_sec?"Ready":"Paused";
    $("#tmPause").disabled=!tm?.running||!left(tm);
    $("#tmResume").disabled=!tm||!!tm.running||!left(tm);
    $("#tmReset").disabled=!tm;
    const other=timers.slice(0,-1).filter(t=>left(t)>0);
    const extra=$("#otherTimers");
    const signature=JSON.stringify(other.map(t=>[t.id,t.running]));
    if(extra.dataset.signature!==signature){
      extra.dataset.signature=signature;
      extra.innerHTML=other.map(t=>`<div class="timer-more"><span>${esc(t.label||"Timer")} · <b class="mono" data-time-left></b></span>
        <button class="btn btn-quiet btn-sm" data-timer="${esc(t.id)}" data-action="${t.running?"pause":"resume"}">${t.running?"Pause":"Resume"}</button>
        <button class="btn btn-quiet btn-sm" data-timer="${esc(t.id)}" data-action="remove">Remove</button></div>`).join("");
    }
    $$("[data-time-left]",extra).forEach((el,i)=>{el.textContent=format(left(other[i]));});
  }

  function renderContent() {
    if (state.view !== "content") return;
    const d = state.dev || {};
    const todos = d.todos || [];
    const timers = d.timers || [];
    const tm = timers.length ? timers[timers.length - 1] : null;

    $("#view").innerHTML = `
      <div class="card">
        <div class="card-head"><div><h2>To-dos</h2><p>The display shows up to 4 items.</p></div></div>
        <div class="kv" id="todos">
          ${todos.length ? todos.map((t, i) => `
            <div class="kv-row">
              <label class="todo-label">
                <input type="checkbox" data-t="${i}" ${t.done ? "checked" : ""}>
                <span class="${t.done?"completed":""}">${esc(t.text)}</span>
              </label>
              <div class="actions-row"><button class="btn btn-quiet" data-edit="${i}">Edit</button>
              <button class="btn btn-quiet" data-delete="${i}">Delete</button></div>
            </div>`).join("") : `<div class="empty">No to-dos yet</div>`}
        </div>
        <div class="inline" style="margin-top:12px">
          <input type="text" id="newTodo" aria-label="New to-do" maxlength="160" placeholder="New to-do">
          <button class="btn btn-primary" id="addTodo">Add</button>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><div><h2>Timer</h2><p>${d.device?.reminders ? (d.device.local_reminders ? "Timers synced to the display can alert you while it’s offline." : "The display receives timer reminders from the server.") + " On the display’s timer page, press and hold for about one second, then release to start or pause a 25-minute focus session." : "Alerts when the timer ends according to your device settings."}</p></div></div>
        <div style="display:flex;align-items:baseline;gap:10px;margin-bottom:12px">
          <span class="timer-count" id="tmVal">00:00</span>
          <span class="fine" id="tmState"></span>
        </div>
        <div class="quick" id="tmPreset">
          ${[5, 15, 25, 45].map((m) => `<button class="chip" data-m="${m}">${minuteLabel(m)}</button>`).join("")}
        </div>
        <div class="actions-row" style="margin-top:12px">
          <button class="btn btn-quiet btn-sm" id="tmPause">Pause</button>
          <button class="btn btn-quiet btn-sm" id="tmResume">Resume</button>
          <button class="btn btn-quiet btn-sm" id="tmReset">Reset</button>
          ${tm?'<button class="btn btn-quiet btn-sm" id="tmRemove">Remove</button>':""}
        </div>
        <div id="otherTimers"></div>
      </div>
      ${alarmCard(d)}`;

    bindAlarms(d);
    const todoInput=$("#newTodo"), list=$("#todos");
    let saving=false;
    const saveTodos=async(next,after)=>{
      if(saving)return;
      saving=true;
      const result=$$("#todos input,#todos button,#addTodo,#newTodo");
      result.forEach(el=>el.disabled=true);
      try{
        await post("/api/v1/admin/todos",{todos:next,expected:todos});
        if(list.isConnected){
          const text=todoInput.value;
          renderContent();
          $("#newTodo").value=text;
          after?.();
        }
      }catch(error){
        showError(error);
        if(list.isConnected){
          $$("[data-t]",list).forEach(el=>el.checked=!!todos[+el.dataset.t].done);
          if(error.status===409){
            const draft=todoInput.value;
            await loadDevice();
            if(list.isConnected){renderContent();$("#newTodo").value=draft;}
          }
        }
      }finally{saving=false;result.forEach(el=>el.disabled=false);}
    };
    $$("[data-delete]",list).forEach(b=>b.onclick=()=>{
      if(confirm("Delete this to-do from the display?"))saveTodos(todos.filter((_,i)=>i!==+b.dataset.delete));
    });
    $$("[data-edit]",list).forEach(b=>b.onclick=()=>{
      const index=+b.dataset.edit, row=b.closest(".kv-row");
      const original=Array.from(row.children);
      row.innerHTML=`<input type="text" class="todo-edit" aria-label="Edit to-do" maxlength="160">
        <div class="actions-row"><button class="btn btn-primary">Save</button><button class="btn btn-quiet">Cancel</button></div>`;
      const input=$("input",row),cancel=()=>{row.replaceChildren(...original);b.focus();};
      input.value=todos[index].text;input.select();
      const save=()=>{
        if(!input.value.trim())return toast("Enter a to-do.",true);
        saveTodos(todos.map((item,i)=>i===index?{...item,text:input.value.trim()}:item));
      };
      $(".btn-primary",row).onclick=save;
      $(".btn-quiet",row).onclick=cancel;
      input.onkeydown=e=>{if(e.key==="Escape")cancel();if(e.key==="Enter"&&!e.isComposing)save();};
    });
    $$("#todos [data-t]").forEach((cb) => cb.addEventListener("change", () => {
      const next = todos.map((t, i) => (i === +cb.dataset.t ? Object.assign({}, t, { done: cb.checked }) : t));
      saveTodos(next);
    }));
    const add = () => {
      const v = $("#newTodo").value.trim();
      if (!v) return;
      const next = todos.concat([{ id: Date.now() % 100000, text: v, done: false }]);
      saveTodos(next,()=>{ $("#newTodo").value=""; $("#newTodo").focus(); toast("To-do added."); });
    };
    $("#addTodo").addEventListener("click", add);
    $("#newTodo").addEventListener("keydown", (e) => { if (e.key === "Enter"&&!e.isComposing) add(); });

    $$("#tmPreset [data-m]").forEach((b) => b.addEventListener("click", () =>
      post("/api/v1/admin/timer", { action: "start", total_sec: +b.dataset.m * 60, label: "Focus" })
        .then(() => { toast(minuteLabel(+b.dataset.m) + " timer started."); renderContent(); }).catch(showError)));
    const timerAction=(action,id)=>{
      if(action==="remove"&&!confirm("Remove this timer?"))return;
      post("/api/v1/admin/timer",{action,id}).then(renderContent).catch(showError);
    };
    for(const action of ["Pause","Resume","Reset","Remove"]){
      const el=$("#tm"+action);
      if(el)el.onclick=()=>timerAction(action.toLowerCase(),state.dev.timers.at(-1)?.id);
    }
    $("#otherTimers").onclick=e=>{
      const b=e.target.closest("button[data-timer]");
      if(b)timerAction(b.dataset.action,+b.dataset.timer);
    };
    paintTimers();
  }

  /* ---------------- Preferences ---------------- */
  function timeZoneOptions(loc) {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const names = new Set(["UTC",detected,loc.tz_id,"America/New_York","America/Chicago","America/Los_Angeles",
      "Europe/London","Europe/Berlin","Asia/Shanghai","Asia/Tokyo","Asia/Kolkata","Australia/Sydney"]);
    try { Intl.supportedValuesOf("timeZone").forEach(name=>names.add(name)); } catch {}
    const zones=[...names].filter(Boolean).sort().map(name=>
      `<option value="${esc(name)}" ${loc.tz_id===name?"selected":""}>${esc(name.replaceAll("_"," "))}</option>`);
    const offsets=[];
    for(let n=-48;n<=56;n++){
      const mins=Math.abs(n*15);
      offsets.push(`<option value="fixed-${n*900}" ${!loc.tz_id && (loc.utc_offset||0)===n*900?"selected":""}>UTC${n<0?"−":"+"}${String(Math.floor(mins/60)).padStart(2,"0")}:${String(mins%60).padStart(2,"0")}</option>`);
    }
    return `<optgroup label="Region · seasonal changes included">${zones.join("")}</optgroup>
            <optgroup label="Fixed UTC offset">${offsets.join("")}</optgroup>`;
  }

  function bindTimeZone() {
    const form=$("#timeZoneForm"), zones=$("#zoneChoice"), status=$("#zoneStatus");
    const preview=()=>{
      const name=zones.value;
      const fixed=name.startsWith("fixed-");
      try {
        const date=new Date(Date.now()+(fixed?Number(name.slice(6))*1000:0));
        const time=new Intl.DateTimeFormat("en-US",{timeZone:fixed?"UTC":name,weekday:"short",hour:"numeric",minute:"2-digit",
          hour12:state.dev.time_format==="12h"}).format(date);
        status.textContent=`${time} · ${fixed?"Fixed offset":"Regional time"}`;
      } catch {status.textContent=zones.selectedOptions[0]?.textContent||"";}
    };
    preview();
    zones.onchange=preview;
    $("#clientZone").onclick=()=>{
      const name=Intl.DateTimeFormat().resolvedOptions().timeZone;
      if(!name){status.textContent="Choose a region from the list.";return;}
      zones.value=name;preview();zones.focus();
    };
    form.onsubmit=async e=>{
      e.preventDefault();
      const value=zones.value;
      const body=value.startsWith("fixed-")?{utc_offset:Number(value.slice(6))}:{tz_id:value};
      const controls=$$("button,select",form);
      controls.forEach(el=>el.disabled=true);
      try {
        await post("/api/v1/admin/timezone",body);
        if(!form.isConnected)return;
        renderPrefs();
        $("#zoneChoice").focus({preventScroll:true});
        toast("Time zone saved. Weather city unchanged.");
      } catch(error){status.textContent=error.message;showError(error);}
      finally{controls.forEach(el=>el.disabled=false);}
    };
  }

  function bindLocationSearch() {
    const input = $("#city"), places = $("#places"), status = $("#cityStatus"), mac = state.mac;
    const modes = $$("#searchMode button");
    const active = () => input.isConnected && state.mac === mac;
    let mode = "city", serial = 0, timer, saving = false;
    function clear() {
      clearTimeout(timer);
      serial++;
      places.replaceChildren();
      status.textContent = "";
    }
    function highlight() {
      modes.forEach(b => {
        b.classList.toggle("on", b.dataset.k === mode);
        b.setAttribute("aria-pressed", b.dataset.k === mode);
      });
    }
    highlight();
    modes.forEach(b => b.onclick = () => {
      clear();
      mode = b.dataset.k;
      highlight();
      input.value = "";
      input.placeholder = mode === "postal" ? "e.g., 941 or SW1A" : "e.g., New York";
      $("#cityLabel").textContent = mode === "postal" ? "Postal code or prefix" : "City";
      input.focus();
    });
    async function apply(place) {
      if (saving || !active()) return;
      saving = true;
      clearTimeout(timer);
      serial++;
      const controls = $$("#setupTimezone button, #city");
      controls.forEach(b => b.disabled = true);
      status.textContent = "Saving location and updating weather…";
      try {
        await post("/api/v1/admin/location", { choice: place.choice, keep_timezone: $("#keepZone").checked });
        if (active()) {
          renderPrefs();
          $("#city").focus();
          toast(place.city + " saved.");
        }
      } catch (error) {
        if (active()) status.textContent = error.message;
      } finally {
        saving = false;
        controls.forEach(b => b.disabled = false);
      }
    }
    async function search(suggest = false, ip = "") {
      if (!active() || saving) return;
      clear();
      const query = input.value.trim(), id = serial;
      if (!suggest && query.length < 2) return;
      status.textContent = suggest ? "Looking up your approximate city…" : "Searching…";
      try {
        const path = "/api/v1/admin/geo/" + (suggest ? "suggest" : "search");
        const { results } = await api(path + "?mac=" + encodeURIComponent(mac), {
          method: "POST", body: suggest ? (ip ? {ip} : {}) : { query, mode }
        });
        if (!active() || id !== serial) return;
        status.textContent = results.length ? (suggest ? "Suggested city · select it to save" : "Choose a location to apply")
          : suggest ? "No suggestion available. Search by city or postal code." : "No matches. Try a longer name or another spelling.";
        for (const place of results) {
          const b = document.createElement("button");
          b.type = "button";
          const title = document.createElement("strong"), detail = document.createElement("span");
          title.textContent = [place.postal, place.city].filter(Boolean).join(" · ");
          detail.textContent = [place.region, place.country || place.cc, place.offset_label].filter(Boolean).join(" · ");
          b.append(title, detail);
          b.onclick = () => apply(place);
          places.append(b);
        }
      } catch (error) {
        if (active() && id === serial) status.textContent = error.message;
      }
    }
    input.oninput = e => {
      clear();
      if (!e.isComposing && input.value.trim().length >= 2) timer = setTimeout(search, 350);
    };
    $("#cityForm").onsubmit = e => { e.preventDefault(); search(); };
    $("#suggestCity").onclick = () => search(true);
    $("#ipForm").onsubmit=e=>{
      e.preventDefault();
      const ip=$("#manualIP").value.trim();
      if(ip)search(true,ip);
    };
    $("#manualIP").oninput=clear;
  }

  function renderPrefs() {
    if (state.view !== "prefs") return;
    const d = state.dev || {};
    const s = d.settings || {};
    const loc = d.location || {};
    const seg = (id, items, cur) => `<div class="seg" id="${id}">${items.map((i) =>
      `<button type="button" data-k="${i[0]}" aria-pressed="${i[0]===cur}" class="${i[0] === cur ? "on" : ""}">${esc(i[1])}</button>`).join("")}</div>`;

    const city = d.locale === "zh-CN" ? loc.city : window.UI.locationName(loc);
    const savedPlace = [city, loc.region, loc.country || loc.cc].filter(Boolean).join(", ");
    const weather = d.weather || {};
    const freshCity = weather.city && weather.city === loc.city && weather.updated >= (loc.updated || 0);
    const observed = freshCity && typeof weather.temp === "number";

    $("#view").innerHTML = `
      ${d.device_online ? "" : '<p class="offline-note">Your display is offline. Saved settings sync when it reconnects.</p>'}
      <nav class="section-tabs" aria-label="Basic settings sections" id="basicSettings">
        <button type="button" data-section="setupTimezone">Location</button>
        <button type="button" data-section="timeZoneForm">Time zone</button>
        <button type="button" data-section="setupWeather">Weather</button>
        <button type="button" data-section="otherPrefsTitle">Display</button>
        <button type="button" data-section="connection">Device</button>
      </nav>
      <div class="prefs-locations">
        <div>
          <section class="card" id="setupTimezone" aria-labelledby="timeZoneTitle">
            <div class="card-head"><div><h2 id="timeZoneTitle">Location</h2><p>Choose a result to update this display. You can change it at any time.</p></div></div>
            <p class="location-current">${esc(savedPlace || "No city set")}${d.offset_label ? " <small>" + esc(d.offset_label) + "</small>" : ""}</p>
            <div class="location-tools">
              <div role="group" aria-label="Search by">${seg("searchMode", [["city","City"],["postal","Postal code"]], "city")}</div>
              <div class="inline-help"><button type="button" class="btn btn-quiet btn-sm" id="suggestCity" aria-describedby="ipNote">Use my IP</button>
              ${Desk.tip("Uses the current browser’s public address for a city suggestion. A VPN may change the result. Select a city to apply it.","About IP suggestions")}</div>
            </div>
            <form id="cityForm">
              <label class="field" for="city"><span class="field-label" id="cityLabel">City</span>
                <input type="search" id="city" name="city" placeholder="e.g., New York" autocomplete="off" maxlength="128" minlength="2" required aria-controls="places">
              </label>
              <button class="btn btn-primary" id="cityGo" type="submit">Search</button>
            </form>
            <details class="custom-ip"><summary>Enter a public IP address</summary>
              <form id="ipForm"><label class="field"><span class="field-label">Public IPv4 or IPv6</span>
                <input id="manualIP" type="text" autocapitalize="none" autocomplete="off" spellcheck="false" maxlength="45" required></label>
                <button type="submit" class="btn btn-quiet">Look up</button></form>
              <p class="fine">For location lookup only. This does not change Wi-Fi or assign an address.</p>
            </details>
            <label class="choice-line"><input type="checkbox" id="keepZone" ${loc.tz_manual?"checked":""}>Keep my current time zone when changing cities</label>
            <p id="cityStatus" class="fine" role="status"></p>
            <div id="places"></div>
            <p class="fine" id="ipNote">IP lookups send the public address to ipwho.is only on request. Only the selected location is saved.</p>
            <small class="fine">Location data from <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a> and GeoNames.</small>
          </section>
        </div>
        <div>
          <section class="card" id="zonePanel">
            <div class="card-head"><div><h2>Time zone</h2><p>Set the clock and alarms independently of the weather city.</p></div>
              ${Desk.tip("Regions follow seasonal clock changes. A fixed UTC offset stays the same year-round.","About time zones")}</div>
            <form id="timeZoneForm">
              <label class="field"><span class="field-label">Region or fixed UTC offset</span>
              <select id="zoneChoice">${timeZoneOptions(loc)}</select></label>
              <p id="zoneStatus" role="status" class="fine"></p>
              <div class="actions-row"><button type="button" id="clientZone" class="btn btn-quiet btn-sm">Use browser zone</button>
              <button type="submit" class="btn btn-primary btn-sm" id="saveZone">Save time zone</button></div>
            </form>
          </section>
          <section class="card" id="setupWeather" aria-labelledby="weatherSettingsTitle">
            <div class="card-head"><div><h2 id="weatherSettingsTitle">Weather</h2><p>The forecast uses your saved city.</p></div></div>
            <p class="location-current">${observed ? esc(city) + " · " + esc(weather.temp) + " °" + (weather.unit === "F" ? "F" : "C")
              : city ? "Waiting for weather in " + esc(city) : "Set a city to get a forecast"}</p>
            <div class="unit-choice" role="group" aria-label="Temperature unit">
              ${seg("temperatureUnit", [["C","°C"],["F","°F"]], d.temperature_unit || (observed ? weather.unit : loc.cc === "US" ? "F" : "C"))}
            </div>
            <div class="actions-row"><button class="btn btn-quiet" id="refreshWeather" type="button">Refresh weather</button></div>
            ${observed?`<p class="fine">Last fetched ${esc(ago(weather.updated))}</p>`:""}
          </section>
        </div>
      </div>
      <section class="card" aria-labelledby="otherPrefsTitle">
        <div class="card-head"><div><h2 id="otherPrefsTitle">Display preferences</h2><p>These choices save automatically.</p></div></div>
        <div class="pref-row">
          <div><div class="lbl">Display language</div><div class="sub">Changes the menus and labels on the display.</div></div>
          ${seg("lang", [["zh-CN", "Chinese (Simplified)"], ["en-US", "English"]], d.locale)}
        </div>
        <div class="pref-row">
          <div><div class="lbl">Time format</div><div class="sub">Choose how the display shows time.</div></div>
          ${seg("time", [["24h", "24-hour"], ["12h", "12-hour"]], d.time_format || "24h")}
        </div>
        <div class="pref-row">
          <div><div class="lbl">Market colors</div><div class="sub">Choose how the display colors price movements.</div></div>
          ${seg("scheme", [["us", "Green up, red down"], ["cn", "Red up, green down"]], s.color_scheme || "us")}
        </div>
      </section>
      <section class="card" id="connection">
        <div class="card-head"><div><h2>Device connection</h2><p class="mono">${esc(state.mac)} · ${esc(d.device?.fw||"TF-X1")}</p></div>
          <a class="btn btn-quiet btn-sm" href="#device">Overview</a></div>
        <p class="fine">${d.device_online?"Online":"Offline"} · ${d.device?.last_seen?"Last contact "+esc(ago(d.device.last_seen)):"Waiting for the first connection"}</p>${wifiGuide()}
      </section>`;
    bindTimeZone();
    $$("#basicSettings button").forEach(btn=>btn.onclick=()=>{
      const el=document.getElementById(btn.dataset.section);
      el.scrollIntoView({block:"start"});
      el.tabIndex=-1;el.focus({preventScroll:true});
    });

    const bind = (id, fn) => $$("#" + id + " button").forEach((b) => b.addEventListener("click", () => fn(b.dataset.k)));
    bind("lang", (k) => post("/api/v1/admin/locale", { locale: k }).then(renderPrefs).catch(showError));
    bind("time", (k) => post("/api/v1/admin/patch", { time_format: k }).then(renderPrefs).catch(showError));
    bind("scheme", (k) => post("/api/v1/admin/patch", { settings: { color_scheme: k } }).then(renderPrefs).catch(showError));
    const unitButtons = $$("#temperatureUnit button");
    unitButtons.forEach(b => b.setAttribute("aria-pressed", b.classList.contains("on")));
    bind("temperatureUnit", async unit => {
      unitButtons.forEach(b => b.disabled = true);
      try {
        await post("/api/v1/admin/weather/unit", { unit });
        if (unitButtons[0].isConnected) {
          renderPrefs();
          document.querySelector('#temperatureUnit [data-k="'+unit+'"]').focus();
        }
      } catch (error) { showError(error); }
      finally { unitButtons.forEach(b => b.disabled = false); }
    });
    bindLocationSearch();
    $("#refreshWeather").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      if (!loc.city && !loc.city_code) { $("#city").focus(); toast("Save a city to refresh the weather."); return; }
      button.disabled = true;
      try {
        await post("/api/v1/admin/weather/refresh");
        toast("Weather refreshed.");
        if (button.isConnected) { renderPrefs(); $("#refreshWeather").focus(); }
      } catch (error) { showError(error); }
      finally { button.disabled = false; }
    });
    setupGuide.paint(state.view, state.mac);
  }

  /* ---------------- Chimes & Alerts ---------------- */
  const PRESETS = [
    ["westminster", "Westminster", "The classic Westminster melody"],
    ["bigben", "Big Ben", "A deep bell that strikes the hour"],
    ["school", "School bell", "Four ascending notes, like a school bell"],
    ["digital", "Digital", "Three short beeps"],
    ["marimba", "Marimba", "A soft marimba arpeggio"],
  ];

  function updateAlertSummary() {
    const el = $("#alertSummary");
    if (!el || !state.dev) return;
    const { alert_region: region, alert_status: status, location: loc, alert } = state.dev;
    if (!region || !status) return;
    const preview = $("#alertPreview");
    if (preview) {
      preview.disabled = preview.dataset.sending === "yes" || !(alert && state.dev.device_online && state.dev.device?.speech);
      const diag = state.dev.device?.diag;
      const feedback = $("#alertPlayback");
      if (feedback && preview.dataset.delivery && diag?.speech_id === preview.dataset.delivery) {
        const messages = { dynamic_ok: "The display finished playing the English alert.", dynamic_fallback: "The display couldn’t download speech and played its built-in English alert.", audio_error: "The display couldn’t play the alert.", muted: "The display is muted." };
        if (messages[diag.speech_result]) feedback.textContent = messages[diag.speech_result];
      }
    }
    const where = region.mode === "manual" ? [region.name, region.state].filter(Boolean).join(" · ") : [window.UI.locationName(loc), loc.cc].filter(Boolean).join(" · ");
    const messages = { outside: "The device city is outside NWS coverage. Choose a U.S. region manually.", pending: "Waiting to check the NWS", error: "The NWS is temporarily unavailable. The next check will retry automatically.", ready: alert ? "Active alerts" : "No active alerts" };
    const rows = [["Monitored region", where || "Location unavailable"], ["Status", messages[status.state] || "Waiting to check the NWS"]];
    if (status.checked) rows.push(["Last successful check", dt(status.checked)]);
    if (alert) rows.push([status.state === "error" ? "Last known alert" : "Highest priority alert", alert.event + " · " + alert.severity + " (" + alert.count + (alert.count === 1 ? " alert)" : " alerts)")],
      ["Affected area", alert.area], ["Summary", alert.headline], ["Estimated end", alert.ends]);
    const html = rows.filter(([, v]) => v).map(([k, v]) => `<div class="kv-row"><span class="k">${esc(k)}</span><span class="v">${esc(v)}</span></div>`).join("");
    if (html !== el.innerHTML) el.innerHTML = html;
  }

  let alertStates;
  function bindAlertRegion() {
    const pref = state.dev.alert_region || { mode: "auto" };
    const form = $("#alertForm"), mode = $("#alertMode"), area = $("#alertState"), scope = $("#alertScope"), county = $("#alertCounty");
    const note = $("#catalogNote"), retry = $("#retryCatalog"), save = $("#saveAlert"), refresh = $("#refreshAlert");
    const url = "/api/v1/admin/alert/counties?mac=" + encodeURIComponent(state.mac);
    let request = 0;
    mode.value = pref.mode;
    scope.value = pref.county ? "county" : "area";
    async function populate() {
      const seq = ++request;
      const manual = mode.value === "manual", byCounty = manual && scope.value === "county";
      $("#alertManual").hidden = !manual;
      $("#countyField").hidden = !byCounty;
      area.disabled = !manual;
      county.disabled = !byCounty;
      retry.hidden = true;
      note.textContent = "";
      save.disabled = manual;
      if (!manual) return;
      try {
        if (!area.options.length) {
          if (!alertStates) alertStates = (await api(url)).states;
          if (seq !== request || !form.isConnected) return;
          area.replaceChildren(new Option("Select a state or territory", ""), ...Object.entries(alertStates).map(([k,v]) => new Option(v + " · " + k, k)));
          area.value = pref.state || "";
        }
        if (byCounty && area.value) {
          const selected = county.dataset.state === area.value ? county.value : area.value === pref.state ? pref.county : "";
          county.replaceChildren();
          note.textContent = "Loading counties…";
          const { counties } = await api(url + "&state=" + encodeURIComponent(area.value));
          if (seq !== request || !form.isConnected) return;
          county.dataset.state = area.value;
          county.replaceChildren(new Option("Select a county or equivalent", ""), ...Object.entries(counties).map(([k,v]) => new Option(v + " · " + k, k)));
          county.value = selected || "";
          note.textContent = Object.keys(counties).length ? "" : "The NWS has no county list for this region. You can select the entire state or territory.";
        }
        save.disabled = !area.value || (byCounty && !county.value);
      } catch (err) {
        if (seq !== request || !form.isConnected) return;
        note.textContent = err.message;
        retry.hidden = false;
      }
    }
    for (const input of [mode, area, scope]) input.onchange = populate;
    county.onchange = () => { save.disabled = !county.value; };
    retry.onclick = populate;
    form.onsubmit = async (event) => {
      event.preventDefault();
      const prefs = mode.value === "auto" ? { mode: "auto" } : { mode: "manual", state: area.value, county: scope.value === "county" ? county.value : "" };
      save.disabled = true;
      try {
        await post("/api/v1/admin/alert/region", prefs);
        if (form.isConnected) { updateAlertSummary(); toast("Alert region saved."); }
      } catch (err) { showError(err); }
      finally { if (form.isConnected) save.disabled = false; }
    };
    refresh.onclick = async () => {
      refresh.disabled = true;
      try { await post("/api/v1/admin/alert/refresh", {}); updateAlertSummary(); }
      catch (err) { showError(err); }
      finally { refresh.disabled = false; }
    };
    populate();
  }

  function quietCard(d) {
    const q = d.quiet;
    if (!q) return "";
    const available = !!d.device?.reminders;
    return `<section class="card quiet-card">
      <div class="card-head"><div><h2>Do Not Disturb</h2>
        <p>${available ? "Mute sounds during a set period in the device’s local time. Manual previews still play." : "Update the display to 0.4.0 and reconnect it to use these settings."}</p></div></div>
      ${available ? `<form id="quietForm">
        <label class="choice-line"><input type="checkbox" id="quietEnabled" ${q.enabled ? "checked" : ""}>Mute on a daily schedule</label>
        <div class="alarm-fields">
          <label class="field"><span class="field-label">Start</span><input id="quietStart" type="time" required value="${esc(q.start)}"></label>
          <label class="field"><span class="field-label">End</span><input id="quietEnd" type="time" required value="${esc(q.end)}"></label>
        </div>
        <label class="choice-line"><input type="checkbox" id="quietSevere" ${q.allow_severe ? "checked" : ""}>Play sounds for severe or extreme weather alerts</label>
        <button type="submit" class="btn btn-primary btn-sm">Save Do Not Disturb</button>
      </form>
      <div class="pref-row"><div><div class="lbl">Meeting Mute</div><div id="meetingStatus" class="sub" role="status"></div></div>
        <button class="btn btn-quiet btn-sm" type="button" id="meetingToggle"></button></div>` : ""}
    </section>`;
  }

  function updateMeeting() {
    const button = $("#meetingToggle");
    if (!button) return;
    const d = state.dev;
    const end = d.quiet?.meeting_until || 0;
    const active = end > d.server_time;
    $("#meetingStatus").textContent = active ? "Muted until " + deviceTime(end, d) : "Mute the display temporarily for one hour.";
    button.textContent = active ? "Unmute Now" : "Mute for 1 Hour";
  }

  function bindQuiet() {
    const form = $("#quietForm");
    if (!form) return;
    const save = form.querySelector("button");
    form.onsubmit = async e => {
      e.preventDefault();
      const enabled = $("#quietEnabled").checked, start = $("#quietStart").value, end = $("#quietEnd").value;
      if (enabled && start === end) { toast("Choose different start and end times.", true); return; }
      save.disabled = true;
      try {
        await post("/api/v1/admin/quiet", {enabled, start, end, allow_severe: $("#quietSevere").checked});
        toast("Do Not Disturb settings saved.");
      } catch (err) { showError(err); }
      finally { save.disabled = false; }
    };
    const meeting = $("#meetingToggle");
    meeting.onclick = async () => {
      meeting.disabled = true;
      const now = state.dev.server_time + Math.floor((performance.now() - state.devReceivedAt) / 1000);
      const until = state.dev.quiet.meeting_until > now ? 0 : now + 3600;
      try { await post("/api/v1/admin/quiet", {meeting_until: until}); updateMeeting(); }
      catch (err) { showError(err); }
      finally { meeting.disabled = false; }
    };
    updateMeeting();
  }

  function renderChime() {
    if (state.view !== "chime") return;
    const d = state.dev || {};
    const ch = d.chime || { enabled: false, volume: 60, preset: "westminster" };
    const speech = !!d.device?.speech;
    const voiceMode = speech && ch.mode !== "tone";

    $("#view").innerHTML = `
      <div class="card">
        <div class="pref-row">
          <label for="playMode" class="lbl">Display audio mode</label>
          <select id="playMode" ${speech ? "" : "disabled"} aria-label="Display audio mode">
            <option value="voice" ${voiceMode ? "selected" : ""}>English speech</option>
            <option value="tone" ${voiceMode ? "" : "selected"}>Chimes and tones</option>
          </select>
        </div>
        <div class="pref-row">
          <div><div class="lbl">Hourly chime</div><div class="sub">${voiceMode ? "Announces the hour in English using the device’s local time." : "Plays the selected chime on the hour in the device’s local time."}</div></div>
          <button class="switch" id="chimeOn" aria-label="Hourly chime" role="switch" aria-checked="${ch.enabled ? "true" : "false"}"><span></span></button>
        </div>
        <div class="pref-row" style="display:${voiceMode ? "none" : "block"}">
          <div class="lbl">Chime sound</div>
          <div class="sub" style="margin:4px 0 10px">Choose a sound or use Preview to hear it on your display.</div>
          <div class="quick" id="presets" style="flex-wrap:wrap">
            ${PRESETS.map((p) => `<button class="chip ${p[0] === (ch.preset || "westminster") ? "on" : ""}" data-p="${p[0]}" title="${esc(p[2])}">${esc(p[1])}</button>`).join("")}
          </div>
          <p class="fine" style="margin-top:8px" id="presetHint">${esc((PRESETS.find((p) => p[0] === (ch.preset || "westminster")) || PRESETS[0])[2])}</p>
        </div>
        <div class="pref-row">
          <div><div class="lbl">Volume</div><div class="sub">Speaker volume for hourly chimes and alert previews.</div></div>
          <div style="display:flex;align-items:center;gap:10px">
            <input type="range" id="chimeVol" aria-label="Volume" min="0" max="100" value="${ch.volume != null ? ch.volume : 60}" style="width:160px">
            <span class="fine mono" id="chimeVolVal" style="width:38px;text-align:right">${ch.volume != null ? ch.volume : 60}%</span>
          </div>
        </div>
        <div class="pref-row" style="border:0;padding-top:2px">
          <div><div class="sub">Preview the sound on your display at any time.</div></div>
          <button class="btn btn-quiet" id="chimeTest">Preview</button>
        </div>
      </div>

      ${quietCard(d)}
      <div class="card" style="margin-top:14px">
        <div class="card-head">
          <div><h2>U.S. Weather Alerts</h2><p>Choose a region for National Weather Service (NWS) alerts. The display uses its configured city for local time and forecasts.</p></div>
        </div>
        <form id="alertForm">
          <label class="field"><span class="field-label">Alert region</span>
            <select id="alertMode"><option value="auto">Use the device city</option><option value="manual">Choose a U.S. region manually</option></select>
          </label>
          <div id="alertManual" hidden>
            <div class="inline" style="flex-wrap:wrap;margin:10px 0">
              <label class="field"><span class="field-label">State or territory</span><select id="alertState" required></select></label>
              <label class="field"><span class="field-label">Coverage</span><select id="alertScope"><option value="area">Entire state or territory</option><option value="county">Specific county</option></select></label>
              <div id="countyField" hidden><label class="field"><span class="field-label">County or equivalent</span><select id="alertCounty" required></select></label></div>
            </div>
            <span class="fine" id="catalogNote" role="status"></span>
            <button type="button" class="btn btn-quiet btn-sm" id="retryCatalog" hidden>Retry Loading Regions</button>
          </div>
          <div class="actions-row" style="margin:12px 0">
            <button class="btn btn-primary" id="saveAlert">Save Region</button>
            <button type="button" class="btn btn-quiet" id="refreshAlert">Refresh Alerts</button>
            <button type="button" class="btn btn-quiet" id="alertPreview" disabled>Preview English Alert on Display</button>
            <span class="fine" role="status" id="alertPlayback"></span>
          </div>
        </form>
        <div class="kv" id="alertSummary"></div>
      </div>`;

    bindQuiet();
    bindAlertRegion();
    updateAlertSummary();
    const playMode = $("#playMode");
    playMode.onchange = async () => {
      playMode.disabled = true;
      try {
        await post("/api/v1/admin/chime", { mode: playMode.value });
        if (playMode.isConnected) renderChime();
      } catch (err) { playMode.value = voiceMode ? "voice" : "tone"; showError(err); }
      finally { if (playMode.isConnected) playMode.disabled = !speech; }
    };
    const preview = $("#alertPreview"), feedback = $("#alertPlayback");
    preview.onclick = async () => {
      preview.dataset.sending = "yes";
      preview.dataset.delivery = "";
      preview.disabled = true;
      feedback.textContent = "Preparing English speech…";
      try {
        const result = await post("/api/v1/admin/alert/preview", {});
        preview.dataset.delivery = result.id;
        feedback.textContent = "Preview sent. Waiting for the display to play it.";
      } catch (err) { feedback.textContent = err.message; }
      finally { preview.dataset.sending = ""; updateAlertSummary(); }
    };
    $("#chimeOn").addEventListener("click", () => {
      const on = $("#chimeOn").getAttribute("aria-checked") === "true";
      post("/api/v1/admin/chime", { enabled: !on })
        .then(() => toast(on ? "Hourly chime turned off." : "Hourly chime turned on."))
        .then(renderChime).catch(showError);
    });
    $$("#presets .chip").forEach((b) => b.addEventListener("click", () => {
      const id = b.dataset.p;
      const hint = (PRESETS.find((p) => p[0] === id) || PRESETS[0])[2];
      post("/api/v1/admin/chime", { preset: id, test: true })
        .then(() => {
          $("#presetHint").textContent = hint;
          $$("#presets .chip").forEach((x) => x.classList.toggle("on", x === b));
          toast("Sound updated and preview sent.");
        }).catch(showError);
    }));
    const vol = $("#chimeVol");
    vol.addEventListener("input", () => { $("#chimeVolVal").textContent = vol.value + "%"; });
    vol.addEventListener("change", async () => {
      vol.disabled = true;
      try {
        await post("/api/v1/admin/chime", { volume: +vol.value });
        toast("Volume updated.");
      } catch (err) {
        vol.value = (state.dev.chime || ch).volume;
        if ($("#chimeVol") === vol) $("#chimeVolVal").textContent = vol.value + "%";
        showError(err);
      } finally { vol.disabled = false; }
    });
    $("#chimeTest").addEventListener("click", () =>
      post("/api/v1/admin/chime", { test: true }).then(() => toast("Preview sent to the display.")).catch(showError));
  }

  /* ---------------- Profile ---------------- */
  function renderProfile() {
    if (state.view !== "profile") return;
    const a = state.me || {};
    const statuses = { active: "Active", trial: "Trial", expired: "Expired", suspended: "Suspended" };
    $("#view").innerHTML = `
      <div class="card">
        <div class="card-head"><div><h2>Contact Details</h2><p>Used for billing and customer support.</p></div></div>
        <div class="grid grid-2">
          <label class="field"><span class="field-label">Name</span><input type="text" id="pName" value="${esc(a.name || "")}"></label>
          <label class="field"><span class="field-label">Company</span><input type="text" id="pCompany" value="${esc(a.company || "")}"></label>
          <label class="field"><span class="field-label">Sign-in email</span><input type="email" id="pEmail" readonly value="${esc(a.email || "")}"></label>
          <label class="field"><span class="field-label">Account ID</span><input type="text" value="#${esc(a.id || "")}" disabled></label>
        </div>
        <div class="actions-row" style="margin-top:14px">
          <button class="btn btn-primary" id="pSave">Save Profile</button>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><div><h2>Billing Details</h2><p>See Plan & Usage for your limits and usage.</p></div></div>
        <div class="kv">
          <div class="kv-row"><span class="k">Current plan</span><span class="v">${esc(a.plan_label || a.plan || "—")}</span></div>
          <div class="kv-row"><span class="k">Account status</span><span class="v">${esc(statuses[a.status] || a.status || "—")}</span></div>
          <div class="kv-row"><span class="k">Member since</span><span class="v">${date(a.created_at)}</span></div>
        </div>
      </div>`;

    $("#pSave").addEventListener("click", async event => {
      const button=event.currentTarget;
      if(!$("#pName").value.trim()){ $("#pName").focus();toast("Enter a name.",true);return; }
      button.disabled=true;
      try {
        await api("/api/v1/portal/profile", {
          method: "POST",
          body: {
            account: state.accountId,
            name: $("#pName").value.trim(),
            company: $("#pCompany").value.trim(),
          },
        });
        await loadAccount();
        toast("Profile saved.");
        renderProfile();
      } catch (e) { toast("Couldn’t save. " + e.message, true); }
      finally { button.disabled=false; }
    });
  }

  /* ---------------- Security ---------------- */
  function renderSecurity() {
    if (state.view !== "security") return;
    const a = state.me || {};
    const ss = a.sessions || [];
    $("#view").innerHTML = `
      <div class="card">
        <div class="card-head"><div><h2>Sign-in Activity</h2><p>Sign out any device you don’t recognize.</p></div></div>
        <div class="kv">
          ${ss.length ? ss.map((s) => `
            <div class="kv-row">
              <span class="k">${esc(s.region || "—")}<br><span class="mono" style="font-size:10.5px">${esc(s.ip)}</span></span>
              <span class="v">${esc(s.ua || "")}<br>
                <span class="fine">${ago(s.last_active)}${s.current ? " · Current session" : s.active ? "" : " · Signed out"}</span>
                ${s.current || !s.active ? "" : ` · <button type="button" class="desk-status-link" data-revoke="${s.id}">Sign out</button>`}
              </span>
            </div>`).join("") : `<div class="empty">No sign-in activity yet</div>`}
        </div>
      </div>

      <div class="card">
        <div class="card-head"><div><h2>Change Password</h2><p>After you change your password, sign in again on your other devices.</p></div></div>
        <form id="pwForm" style="display:grid;gap:12px;max-width:420px">
          <label class="field"><span class="field-label">Current password</span>
            <input type="password" id="pwCur" autocomplete="current-password" required></label>
          <label class="field"><span class="field-label">New password</span>
            <input type="password" id="pwNew" autocomplete="new-password" minlength="8" placeholder="At least 8 characters" required></label>
          <label class="field"><span class="field-label">Confirm new password</span>
            <input type="password" id="pwNew2" autocomplete="new-password" minlength="8" required></label>
          <div class="actions-row" style="align-items:center">
            <button class="btn btn-primary btn-sm" id="pwSave" type="submit">Save New Password</button>
            <span class="fine" id="pwMsg"></span>
          </div>
        </form>
        <div class="kv" style="margin-top:16px">
          <div class="kv-row"><span class="k">Sign-in method</span><span class="v">Email and password</span></div>
          <div class="kv-row"><span class="k">Two-step verification</span><span class="v"><span class="badge muted">Unavailable</span></span></div>
        </div>
      </div>`;

    const pf = $("#pwForm");
    if (pf) pf.addEventListener("submit", async (e) => {
      e.preventDefault();
      const cur = $("#pwCur").value;
      const n1 = $("#pwNew").value;
      const n2 = $("#pwNew2").value;
      const msg = $("#pwMsg");
      const say = (t, bad) => { msg.textContent = t; msg.style.color = bad ? "#d70015" : "#1d7a3d"; };
      if (n1.length < 8) return say("Enter at least 8 characters for the new password.", true);
      if (n1 !== n2) return say("The new passwords don’t match.", true);
      if (n1 === cur) return say("Choose a password different from your current one.", true);
      const btn = $("#pwSave");
      btn.disabled = true;
      try {
        await api("/api/v1/auth/password", { method: "POST", body: { current: cur, password: n1 } });
        pf.reset();
        say("Password updated. Sign in again on your other devices.");
        toast("Password updated.");
      } catch (err) {
        say(err.message || "Couldn’t update your password.", true);
      } finally { btn.disabled = false; }
    });

    $$("[data-revoke]").forEach((b) => b.addEventListener("click", async () => {
      try {
        await api("/api/v1/portal/sessions/revoke", {
          method: "POST", body: { account: state.accountId, session_id: +b.dataset.revoke },
        });
        await loadAccount();
        toast("Session signed out.");
        renderSecurity();
      } catch (e) { toast("The action couldn’t be completed.", true); }
    }));
  }

  /* ---------------- Plan ---------------- */
  function renderPlan() {
    if (state.view !== "plan") return;
    const a = state.me || {};
    const used = a.used_minutes || 0;
    const quota = a.quota_minutes || 1;
    const pct = Math.min(100, Math.round(used / quota * 100));
    const usage = (a.usage || []).slice().reverse();
    const max = Math.max.apply(null, usage.map((u) => u.minutes).concat([1]));

    $("#view").innerHTML = `
      <div class="plan-hero">
        <h2>${esc(a.plan_label || a.plan || "Trial")} Plan</h2>
        <p>Display usage across your devices over the last 30 days.</p>
        <div class="row">
          <span class="num">${num(used)}<small>/ ${num(quota)} minutes</small></span>
          <span style="font-size:12.5px;opacity:.7">${pct}% used</span>
        </div>
        <div class="quota"><i style="width:${pct}%"></i></div>
      </div>

      <div class="card">
        <div class="card-head"><div><h2>Daily usage</h2><p>${usage.length?"Select a bar to see minutes for that day.":"Usage appears after a paired display connects."}</p></div></div>
        <div class="bars" style="height:96px" ${usage.length?"":"hidden"}>
          ${usage.map((u) => `<button type="button" class="bar" aria-label="${esc(u.day)} · ${minuteLabel(+u.minutes)}"><i style="height:${Math.max(2,Math.round(u.minutes / max * 100))}%"></i></button>`).join("")}
        </div>
        <p id="usageLabel" role="status" class="fine" ${usage.length?"":"hidden"}></p>
      </div>

      <div class="card">
        <div class="card-head"><div><h2>My Devices</h2><p>Pair multiple displays with one account.</p></div></div>
        <div class="kv">
          ${(a.devices || []).map((d) => `
            <div class="kv-row"><span class="k">${esc(d.name)}${d.placement_note ? " · "+esc(d.placement_note) : ""}<br><span class="mono" style="font-size:10.5px">${esc(d.mac)}</span></span>
            <span class="v">${d.status === "online" ? `<span class="badge ok">Online</span>` : `<span class="badge muted">Offline</span>`}<br><span class="fine">${esc(d.fw || "")}</span></span></div>`).join("")
            || `<div class="empty">No devices paired yet</div>`}
        </div>
      </div>`;
    const bars=$$(".bars button");
    bars.forEach(bar=>bar.onclick=()=>{ $("#usageLabel").textContent=bar.getAttribute("aria-label"); });
    bars.at(-1)?.click();
  }

  /* ---------------- Feedback ---------------- */
  function renderFeedback() {
    if (state.view !== "feedback") return;
    const a = state.me || {};
    const list = a.feedback || [];
    const statusMap = { open: ["Open", "warn"], replied: ["Replied", "ok"], closed: ["Closed", "muted"] };
    const kindMap = { bug: ["Issue", "danger"], feature: ["Feature request", "info"], other: ["Other", "muted"] };

    $("#view").innerHTML = `
      <div class="card">
        <div class="card-head"><div><h2>Send Feedback</h2><p>Include what happened and select the affected device if applicable.</p></div></div>
        <div class="grid grid-2">
          <label class="field"><span class="field-label">Type</span>
            <select id="fbKind">
              <option value="bug">Report an issue</option>
              <option value="feature">Request a feature</option>
              <option value="other">Other</option>
            </select>
          </label>
          <label class="field"><span class="field-label">Affected device</span>
            <select id="fbDev">
              <option value="">None selected</option>
              ${(a.devices || []).filter(d => d.id).map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join("")}
            </select>
          </label>
        </div>
        <label class="field" style="margin-top:10px"><span class="field-label">Subject</span>
          <input type="text" id="fbTitle" placeholder="e.g., The second hand stopped after I changed the clock face">
        </label>
        <label class="field" style="margin-top:10px"><span class="field-label">Description</span>
          <textarea id="fbBody" placeholder="When did it happen? What were you doing? Did you restart the display?"></textarea>
        </label>
        <div class="actions-row" style="margin-top:12px">
          <button class="btn btn-primary" id="fbSend">Submit</button>
          <span class="fine">Check My Tickets below for replies.</span>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><div><h2>My Tickets</h2><p>${list.length} ${list.length === 1 ? "ticket" : "tickets"}</p></div></div>
        ${list.length ? list.map((f) => `
          <div class="ticket">
            <div class="h">
              <span class="badge ${(kindMap[f.kind] || ["", "muted"])[1]}">${esc((kindMap[f.kind] || [f.kind])[0])}</span>
              <b>${esc(f.title)}</b>
              <span class="badge ${(statusMap[f.status] || ["", "muted"])[1]}">${esc((statusMap[f.status] || [f.status])[0])}</span>
              <span class="fine" style="margin-left:auto">${date(f.created_at)}</span>
            </div>
            <div class="body">${esc(f.body || "")}</div>
            ${f.reply ? `<div class="rep"><b>Support reply: </b>${esc(f.reply)}<div class="fine" style="margin-top:4px">${esc(f.replied_by || "")} · ${dt(f.updated_at)}</div></div>` : ""}
          </div>`).join("") : `<div class="empty"><b>No tickets yet</b>Use the form above to contact support.</div>`}
      </div>`;

    if(state.mac && $("#fbDev option[value='"+String(a.devices?.find(d=>d.mac===state.mac)?.id||"")+"']"))
      $("#fbDev").value=String(a.devices?.find(d=>d.mac===state.mac)?.id||"");
    $("#fbSend").addEventListener("click", async event => {
      const title = $("#fbTitle").value.trim();
      if (!title) { $("#fbTitle").focus();toast("Enter a subject.", true); return; }
      const button=event.currentTarget;
      button.disabled=true;
      try {
        await api("/api/v1/portal/feedback", {
          method: "POST",
          body: {
            account: state.accountId, kind: $("#fbKind").value, title,
            body: $("#fbBody").value.trim(), device_id: $("#fbDev").value || null,
          },
        });
        await loadAccount();
        toast("Ticket submitted. We’ll get back to you soon.");
        renderFeedback();
      } catch (e) { toast("Couldn’t submit your ticket. " + e.message, true); }
      finally { button.disabled=false; }
    });
  }

  /* ---------------- Help ---------------- */
  function renderHelp() {
    if (state.view !== "help") return;
    const faqs = [
      ["What should I do if my display goes dark?", "Check that the display has power. In Device Overview, select Run Screen Test. If markers appear in all four corners, check the brightness and Night Dimming settings."],
      ["How do I reconnect after changing my Wi-Fi?", "Hold the touch button on the back for 3 seconds to start setup. Connect your phone to the display’s hotspot (such as TF-X1-xxxx), then open 192.168.4.1 to enter your new Wi-Fi settings."],
      ["Can I change the time zone after pairing?", "Open Basic Settings. Select a time zone and save, or look up a city by name, postal code or public IP. Choose a result to change the weather city."],
      ["How do I see five stocks?", "With firmware 0.4.18 or later, save up to five symbols in Markets. Add Markets to the display and choose either the list or a separate page for each symbol."],
      ["How recent are the quotes?", "Read the quote time for each symbol. Providers may delay updates. Closed markets show their last price, and a cached price may be older than the last refresh."],
      ["How do I find a setting?", "Use the search icon or press Ctrl K. Click a question mark for more information. On a touchscreen, press and hold it."],
      ["Can I add a custom clock face?", "The display includes six built-in faces. Submit a feature request for a custom face with your brand colors or logo, and we’ll review it."],
      ["Where can I check usage?", "Open Plan & Usage to see connected minutes and a breakdown by day."],
    ];
    $("#view").innerHTML = `
      <div class="card">
        <div class="card-head"><div><h2>Frequently Asked Questions</h2><p>If you need more help, open a ticket and include the device name.</p></div></div>
        ${faqs.map(([q, a]) => `<details class="faq-item"><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join("")}
      </div>
      <div class="card">
        <div class="card-head"><div><h2>Contact support</h2><p>Describe what happened and choose the affected device. You can follow replies in Feedback & Tickets.</p></div></div>
        <div class="actions-row" style="margin-top:12px">
          <button class="btn btn-quiet btn-sm" onclick="location.hash='#feedback'">Open a Ticket</button>
        </div>
      </div>`;
  }

  /* ---------------- Navigation ---------------- */
  let closeMarkets;
  function renderMarkets() {
    const version = routeVersion;
    const mac = state.mac;
    closeMarkets = window.PortalMarkets.mount($("#view"), {
      mac,
      scheme: state.dev?.settings?.color_scheme,
      device: state.dev, readDevice: () => state.dev,
      requestPage, paintPageStatus,
      reloadDevice: async () => { await loadDevice(); return state.dev; },
      active: () => version === routeVersion && state.mac === mac && location.hash === "#markets",
    });
  }

  const DEVICE_VIEWS = ["device", "display", "content", "markets", "prefs", "chime"];
  const setupGuide = window.PortalSetup.createGuide((view) => {
    if (location.hash === "#" + view && state.view === view) setupGuide.paint(view, state.mac);
    else location.hash = view;
  });
  const RENDER = {
    device: renderDevice, "agent-lights": renderAgentLights, display: renderDisplay, content: renderContent, markets: renderMarkets,
    prefs: renderPrefs, chime: renderChime, profile: renderProfile, security: renderSecurity,
    plan: renderPlan, feedback: renderFeedback, help: renderHelp,
  };

  let routeVersion = 0;
  function showLoadFailure(error, retry) {
    $("#view").innerHTML = `<div class="card"><div class="empty"><b>Temporarily unavailable</b>${esc(error.message)}
      <p><button type="button" class="btn btn-quiet" id="retryLoad">Retry</button></p></div></div>`;
    $("#retryLoad").addEventListener("click", (event) => {
      event.currentTarget.disabled = true;
      event.currentTarget.textContent = "Loading…";
      retry();
    }, { once: true });
  }

  // The pairing form needs neither the screen preview nor markets or OTA controls.
  let features;
  function loadFeatures() {
    if (features) return features;
    features = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = new URL("features.js", $("#portalScript").src);
      const timer = setTimeout(fail, 12000);
      function fail() {
        clearTimeout(timer);
        script.onload = script.onerror = null;
        script.remove();
        features = null;
        reject(new Error("Couldn’t load display controls. Check your connection."));
      }
      script.onerror = fail;
      script.onload = () => {
        if (!window.Preview || !window.FirmwarePanel || !window.PortalMarkets) return fail();
        clearTimeout(timer);
        resolve();
      };
      document.head.append(script);
    });
    return features;
  }

  async function route(initial) {
    const version = ++routeVersion;
    if ($("#pairPrompt").open) $("#pairPrompt").close();
    closeMarkets?.();
    closeMarkets = null;
    const hash = (location.hash || "#device").slice(1).replace(/^basics(?=\?|$)/,"prefs");
    if (state.view !== hash.split("?")[0]) window.scrollTo(0,0);
    const [v, query] = hash.split("?");
    const params = new URLSearchParams(query);
    const startAfterPair = v === "prefs" && params.get("setup") === "1";
    const discover = v === "agent-lights" && (params.get("discover") === "1" || agentRequest());
    state.view = Object.hasOwn(TITLES, v) ? v : "device";
    if (state.factory && state.view === "pair") {
      state.view = "device";
      history.replaceState(null, "", "#device");
    }
    $$(".nav-item").forEach((b) => {
      b.classList.toggle("on", b.dataset.view === state.view);
      if (b.dataset.view === state.view) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
    $("#title").textContent = TITLES[state.view][0];
    $("#subtitle").textContent = TITLES[state.view][1];
    if (state.view === "markets" || $("#marketsPanel")) {
      $("#view").innerHTML = '<div class="card"><p class="empty" role="status">Loading…</p></div>';
    }
    try {
      const display = DEVICE_VIEWS.includes(state.view) || state.view === "agent-lights";
      const data = loadAccount(version, Array.isArray(initial?.devices) ? initial : null).then(() => {
        if (version !== routeVersion) return;
        if (DEVICE_VIEWS.includes(state.view) || (state.factory && state.mac)) return loadDevice();
      });
      await Promise.all([data, display ? loadFeatures() : null]);
      if (version !== routeVersion) return;
      const hasDevices = !!state.me.devices?.length;
      const deviceView = display;
      $("#startSetup").hidden = !state.mac || !deviceView;
      if (state.factory && !state.mac && deviceView) {
        $("#subtitle").textContent = "Select an online display to try the controls below.";
        renderTestPicker();
        return;
      }
      if (state.view === "pair") { renderBind(state.me); return; }
      if (discover && !hasDevices) {
        setupGuide.close();
        $("#title").textContent = "Find your display";
        $("#subtitle").textContent = "Use the Windows relay to find a TF-X1 on your Wi-Fi network.";
        renderAgentLights();
        return;
      }
      if (!state.mac && deviceView) {
        setupGuide.close();
        if (hasDevices) {
          $("#view").innerHTML = '<div class="card"><div class="empty"><b>This device isn’t on your account</b>Select a device above to view it.</div></div>';
        } else {
          if (state.view === "device") $("#subtitle").textContent = "Explore what you can do with a TF-X1.";
          window.PortalSetup.renderExample($("#view"), state.view);
        }
        return;
      }
      if (state.view !== "prefs" && state.view !== "display") setupGuide.close();
      (RENDER[state.view] || renderDevice)();
      if (startAfterPair && state.mac) {
        history.replaceState(null, "", "#prefs");
        setupGuide.start(state.mac, state.view);
      }
    } catch (e) {
      if (version !== routeVersion) return;
      if (e.status === 401) { signIn(); return; }
      showLoadFailure(e, route);
    } finally {
      if (version === routeVersion) Desk.finish();
    }
  }

  function signIn() {
    const login = new URL("/portal/login.html", location.origin);
    const mac = new URLSearchParams(location.search).get("mac");
    if (mac) login.searchParams.set("mac", mac);
    login.hash = location.hash;
    location.replace(login.toString());
  }

  async function boot() {
    let who, initial;
    try {
      state.accountId = window.portalStart.account;
      const result = await window.portalStart.take();
      if (result.signedOut) return signIn();
      if (result.error) throw new Error(result.error);
      initial = result.data;
      who = initial.who || await deviceApi("/api/v1/auth/me");
    } catch (e) { showLoadFailure(e, boot); return; }
    if (!who.authed && !who.demo) return signIn();
    delete window.portalStart;
    state.factory = who.account?.role === "factory_test";
    Desk.start(state, (view) => {
      setupGuide.close();
      if (location.hash === "#" + view) route();
      else location.hash=view;
    });
    $("#who").hidden = !who.demo;
    if (who.authed && who.account) {
      $("#logout").hidden = false;
      $("#whoami").hidden = false;
      $("#whoami").textContent = who.account.email;
      $("#logout").addEventListener("click", async (e) => {
        e.preventDefault();
        try {
          await api("/api/v1/auth/logout", { method: "POST" });
          location.href = "/portal/login.html";
        } catch (error) { showError(error); }
      });
    }

    const menu = $("#mobileMenu");
    function toggleMenu(open) {
      menu.closest(".portal-shell").classList.toggle("menu-open", open);
      menu.setAttribute("aria-expanded", String(open));
    }
    menu.addEventListener("click", () => toggleMenu(menu.getAttribute("aria-expanded") !== "true"));
    menu.closest(".sidebar").addEventListener("keydown", e => {
      if (e.key === "Escape" && menu.getAttribute("aria-expanded") === "true") { toggleMenu(false); menu.focus(); }
    });
    $$(".nav-item").forEach((b) => b.addEventListener("click", () => {
      toggleMenu(false);
      if (menu.getClientRects().length) {
        $("#title").tabIndex = -1;
        $("#title").focus();
      }
      const hash = "#" + b.dataset.view;
      if (location.hash === hash) route();
      else location.hash = hash;
    }));
    window.addEventListener("hashchange", route);
    document.addEventListener("click",e=>{
      if(menu.getAttribute("aria-expanded")==="true"&&!e.target.closest(".sidebar")) toggleMenu(false);
    });
    $(".portal-skip").addEventListener("click", (event) => {
      event.preventDefault();
      $("#mainContent").focus();
    });
    $("#startSetup").addEventListener("click", () => setupGuide.start(state.mac, state.view));
    const pairPrompt = $("#pairPrompt");
    $("#view").addEventListener("click", (event) => {
      if (state.factory && event.target.closest("[data-pair-action]")) {
        $("#testPicker")?.scrollIntoView({ block: "start" });
        toast("Select an online display first.");
        return;
      }
      if (event.target.closest("[data-pair-action]") && !state.me?.devices?.length && !pairPrompt.open) {
        pairPrompt.showModal();
      }
    });
    $("#promptPair").addEventListener("click", () => pairPrompt.close());

    if (who.demo) try {
      const d = await api("/api/v1/portal/accounts");
      const sel = $("#who");
      sel.innerHTML = d.items.map((a) =>
        `<option value="${a.id}" ${a.id === state.accountId ? "selected" : ""}>${esc(a.name)} · ${esc(a.company || a.email)}</option>`).join("");
      sel.addEventListener("change", () => {
        localStorage.setItem("portal.account", sel.value);
        location.href = "/?account=" + encodeURIComponent(sel.value) + location.hash;
      });
    } catch (e) { /* ignore */ }

    $("#targetDevice").addEventListener("change", (e) => {
      if (state.factory) { changeDisplay("open", e.target.value); return; }
      const url = new URL(location.href);
      url.searchParams.set("mac", e.target.value);
      location.href = url.toString();
    });
    await route(initial);
    if (state.factory) {
      setInterval(() => pollTest(), 3500);
      document.addEventListener("visibilitychange", () => pollTest());
    }

    // Update the preview every second so the second hand keeps moving.
    setInterval(()=>{ if(!document.hidden && state.view==="content")paintTimers(); },1000);
    let lastPreviewAt = 0;
    setInterval(() => {
      if (state.view !== "device" || document.hidden) return;
      const now = performance.now();
      const playing = state.dev?.alert_playback && now - state.devReceivedAt < 6000;
      if (playing || now - lastPreviewAt >= 1000) {
        drawPreview();
        lastPreviewAt = now;
      }
    }, 100);
    document.addEventListener("visibilitychange", () => schedulePoll(0));
    schedulePoll();
  }

  let pollTimer, pollVersion = 0;
  function schedulePoll(delay = 3000) {
    clearTimeout(pollTimer);
    const generation = ++pollVersion;
    if (document.hidden) return;
    pollTimer = setTimeout(async () => {
      const version = routeVersion, mac = state.mac;
      try {
        if (document.hidden || changingDisplay) return;
        if (state.view === "agent-lights") { await refreshAgentLights(); return; }
        if (!mac || !DEVICE_VIEWS.includes(state.view)) return;
        await loadDevice();
        if (version !== routeVersion || generation !== pollVersion || mac !== state.mac) return;
        if (state.view === "chime") { updateAlertSummary(); updateMeeting(); }
        if (state.view === "content" && state.dev) paintTimers();
        if (state.view === "display" && $("#pageLayoutEditor") && state.dev) {
          paintPageEditor();
          updatePageButtons($("#pg"), state.dev);
          $("#clockFaces").hidden = !savedPages(state.dev).includes("clock");
        }
        if (state.dev && state.view === "device") {
          drawPreview();
          overviewAgentLight();
          const version = $("#overviewFirmware");
          if (version && state.dev.device?.fw) version.textContent = state.dev.device.fw.replace(/^tfx1-/, "v");
          const next = $("#nextReminder");
          if (next) next.textContent = nextDescription(state.dev);
          updatePageButtons($("#quick"), state.dev);
          const title = $(".stage-meta .pg");
          if (title) title.textContent = screenPageLabel(state.dev);
        }
      } catch (error) {
        if (generation !== pollVersion || version !== routeVersion || mac !== state.mac || changingDisplay) return;
        if (error.status === 401) { location.replace("/portal/login.html"); return; }
        if (error.status !== 403 && state.mac && state.dev && DEVICE_VIEWS.includes(state.view)) {
          statusUnavailable = true;
          paintOverviewConnection(!!state.dev.device_online);
        }
        if (error.status === 403 && state.mac) {
          pageRequest = null;
          appliedRead = ++nextRead;
          state.mac = null;
          state.dev = null;
          toast(state.factory ? "Test ended. Select another available display." : "Your account no longer controls this display.", true);
          await route();
        }
      } finally {
        if (generation === pollVersion) {
          const waiting = pageRequest?.accepted && !pageRequest.confirmed && state.dev?.device_online &&
            performance.now() - pageRequest.acceptedAt < 4200;
          schedulePoll(waiting ? 900 : 3000);
        }
      }
    }, delay);
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
