/* Customer portal markets */
(function () {
  "use strict";

  const { $, $$, api, esc, toast } = window.UI;
  const ENDPOINT = "/api/v1/admin/market/";
  const MAX_WATCHLIST = 5;
  const RANGES = ["1D", "5D", "30D", "1M", "6M", "1Y"];
  const CHARTS = { line: "Line", area: "Area", candles: "Candles" };
  const SOURCES = { yahoo: "Yahoo Finance", coinbase: "Coinbase", kraken: "Kraken", massive: "Massive",
    twelvedata: "Twelve Data", gold_api: "Gold API" };
  const QUALITIES = { realtime: "Real-time", delayed: "Delayed", eod: "End of day", unknown: "Unknown" };
  const SESSIONS = { PRE: "Pre-market", REGULAR: "Open", POST: "After hours", OVERNIGHT: "Overnight", CLOSED: "Closed", "24H": "Open 24 hours" };
  const KINDS = {
    equity: ["stocks", "Stock"],
    etf: ["etfs", "ETF"],
    index: ["indices", "Index"],
    cryptocurrency: ["crypto", "Crypto"],
    currency: ["forex", "Forex"],
    forex: ["forex", "Forex"],
    mutualfund: ["funds", "Mutual fund"],
    commodity: ["commodities", "Commodity"],
    future: ["commodities", "Futures"],
  };
  const CATEGORIES = {
    all: "All", stocks: "Stocks", etfs: "ETFs", indices: "Indices",
    crypto: "Crypto", forex: "Forex", commodities: "Commodities", funds: "Funds",
  };
  const CATALOG = [
    ["AAPL", "AAPL", "Apple", "equity"],
    ["MSFT", "MSFT", "Microsoft", "equity"],
    ["NVDA", "NVDA", "NVIDIA", "equity"],
    ["SPY", "SPY", "SPDR S&P 500 ETF", "etf"],
    ["QQQ", "QQQ", "Invesco QQQ", "etf"],
    ["^GSPC", "SPX", "S&P 500", "index"],
    ["^IXIC", "IXIC", "Nasdaq Composite", "index"],
    ["BTC-USD", "BTC", "Bitcoin", "cryptocurrency"],
    ["ETH-USD", "ETH", "Ethereum", "cryptocurrency"],
    ["EURUSD=X", "EUR/USD", "Euro / U.S. dollar", "currency"],
    ["GBPUSD=X", "GBP/USD", "British pound / U.S. dollar", "currency"],
    ["JPY=X", "USD/JPY", "U.S. dollar / Japanese yen", "currency"],
    ["XAU/USD", "XAU/USD", "Gold Spot / U.S. dollar", "commodity"],
    ["VFIAX", "VFIAX", "Vanguard 500 Index Fund", "mutualfund"],
  ].map(([id, ticker, name, kind]) => ({ id, ticker, name, kind }));
  const DATE_TIME = new Intl.DateTimeFormat("en-US", {
    month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short",
  });
  const CHART_TIME = new Intl.DateTimeFormat("en-US", {
    hour: "numeric", minute: "2-digit", timeZoneName: "short",
  });
  const CHART_DATE = new Intl.DateTimeFormat("en-US", {
    month: "short", day: "numeric", year: "numeric",
  });
  const SEARCH_ICON = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="5.5"></circle><path d="m15 15 4 4"></path></svg>';
  const ACTION_ICONS = {
    up: '<path d="m7 14 5-5 5 5"></path>',
    down: '<path d="m7 10 5 5 5-5"></path>',
    remove: '<path d="m7 7 10 10M17 7 7 17"></path>',
  };

  function priceText(value) {
    if (!Number.isFinite(value)) return "—";
    return value.toLocaleString("en-US", {
      minimumFractionDigits: 2, maximumFractionDigits: Math.abs(value) < 5 ? 6 : 2,
    });
  }

  function symbolText(item) {
    return (item.ticker !== item.id && item.ticker) || CATALOG.find(symbol => symbol.id === item.id)?.ticker || item.id;
  }

  function quoteTime(epoch) {
    if (!validTime(epoch)) return "Unavailable";
    const time = new Date(epoch * 1000);
    return `<time datetime="${time.toISOString()}">${DATE_TIME.format(time)}</time>`;
  }

  function validTime(epoch) {
    return Number.isFinite(epoch) && epoch > 0 && epoch < 8.64e12;
  }

  function changeText(value) {
    if (!Number.isFinite(value)) return "";
    return `<span class="market-change ${value > 0 ? "rising" : value < 0 ? "falling" : ""}">${value > 0 ? "+" : ""}${value.toFixed(2)}%</span>`;
  }

  function pressedButtons(items, current, attribute) {
    return Object.entries(items).map(([value, title]) =>
      `<button type="button" ${attribute}="${value}" aria-pressed="${value === current}">${title}</button>`).join("");
  }

  function chartMarkup(quote, chart, range, points) {
    const closes = (quote.candles || []).filter(row => Array.isArray(row) && row.length >= 5 &&
      validTime(row[0]) && Number.isFinite(row[4])).sort((a, b) => a[0] - b[0]);
    const candles = closes.filter(row => row.slice(1, 4).every(Number.isFinite) &&
      row[2] >= Math.max(row[1], row[4]) && row[3] <= Math.min(row[1], row[4]));
    const series = (quote.series || []).filter(Number.isFinite);
    const timed = chart === "candles" ? candles : closes.length >= series.length ? closes : [];
    const prices = timed.length ? timed.map(row => row[4]) : chart === "candles" ? [] : series;
    if (prices.length < (chart === "candles" ? 1 : 2)) {
      return `<div class="market-chart-empty">${chart === "candles" ? "No candle data for this range. Try a line chart." : "No price history for this range."}</div>`;
    }

    const bounds = chart === "candles" ? candles.flatMap(row => [row[2], row[3]]) : prices;
    const low = Math.min(...bounds);
    const high = Math.max(...bounds);
    const padding = (high - low) * 0.08 || Math.max(Math.abs(high) * 0.005, 0.01);
    const ceiling = high + padding;
    const floor = low - padding;
    const plotLeft = 9, plotRight = 700, plotTop = 17, plotBottom = 183;
    const plotWidth = plotRight - plotLeft;
    const step = plotWidth / prices.length;
    const x = i => chart === "candles" ? plotLeft + (i + 0.5) * step :
      plotLeft + i * plotWidth / (prices.length - 1);
    const y = n => plotTop + (ceiling - n) * (plotBottom - plotTop) / (ceiling - floor);
    const mid = (high + low) / 2;
    prices.forEach((price, i) => {
      const row = timed[i];
      const label = row ? DATE_TIME.format(row[0]*1000) : `Point ${i+1} of ${prices.length}`;
      const summary = chart === "candles" ?
        `Open ${priceText(row[1])} · High ${priceText(row[2])} · Low ${priceText(row[3])} · Close ${priceText(price)}` :
        priceText(price);
      points.push({ label, summary, x: x(i), y: y(price) });
    });
    const ticks = high === low ? [high] : [high, mid, low];
    const axis = ticks.map(value => `<div class="market-axis-tick" style="top:${y(value) / 2}%">${priceText(value)}</div>`).join("");
    const axisWidth = Math.max(...ticks.map(value => priceText(value).length));
    const grid = ticks.map(value =>
      `<line class="market-gridline" x1="${plotLeft}" y1="${y(value)}" x2="${plotRight}" y2="${y(value)}"></line>`).join("");
    const direction = prices.at(-1) >= prices[0] ? "rising" : "falling";
    let marks = "";
    if (chart === "candles") {
      const width = Math.min(28, Math.max(2, step * 0.62));
      marks = candles.map(([epoch, open, high, low, close], i) => {
        const center = x(i);
        const body = Math.min(y(open), y(close));
        const height = Math.max(1.5, Math.abs(y(close) - y(open)));
        const description = `${DATE_TIME.format(epoch * 1000)}. Open ${priceText(open)}, high ${priceText(high)}, low ${priceText(low)}, close ${priceText(close)}.`;
        return `<g class="market-candle ${close >= open ? "rising" : "falling"}" data-market-candle>
          <title>${description}</title>
          <line x1="${center}" y1="${y(high)}" x2="${center}" y2="${y(low)}"></line>
          <rect x="${center - width / 2}" y="${body}" width="${width}" height="${height}"></rect>
        </g>`;
      }).join("");
    } else {
      const line = prices.map((value, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(value)}`).join(" ");
      if (chart === "area") {
        marks = `<path class="market-area ${direction}" d="${line} L${plotRight},${plotBottom} H${plotLeft} Z"></path>`;
      }
      marks += `<path class="market-line ${direction}" d="${line}"></path>`;
    }

    const dates = timed.length >= 2 ? [timed[0][0], timed.at(-1)[0]] : [];
    const dateFmt = range === "1D" && dates.length &&
      CHART_DATE.format(dates[0] * 1000) === CHART_DATE.format(dates[1] * 1000) ? CHART_TIME : CHART_DATE;
    const dateAxis = dates.length ? `<div class="market-date-axis" aria-hidden="true">
      <span>${dateFmt.format(dates[0] * 1000)}</span><span>${dateFmt.format(dates[1] * 1000)}</span></div>` : "";
    const description = `${symbolText(quote)} ${range} ${CHARTS[chart].toLowerCase()} chart. ${prices.length} data points. Low ${priceText(low)} and high ${priceText(high)}.`;
    return `<figure class="market-plot" role="group" style="--mk-axis:${Math.max(6,axisWidth)}ch" aria-label="${esc(description)}" data-chart="${chart}">
      <div class="market-plot-grid" aria-hidden="true">
        <svg viewBox="0 0 710 200" preserveAspectRatio="none" focusable="false">${grid}${marks}
          <line class="mk-crosshair" y1="10" y2="190" visibility="hidden"/></svg>
        <div class="market-price-axis" style="width:${axisWidth}ch">${axis}</div>
        ${dateAxis}
      </div>
      <input class="mk-inspect" aria-label="Inspect chart prices" type="range" min="0" max="${prices.length-1}" value="${prices.length-1}">
      <output class="mk-value" hidden></output>
    </figure>`;
  }

  function bindInspection(card, points) {
    const input = $(".mk-inspect",card);
    if (!input || !points.length) return;
    const output = $(".mk-value",card);
    const line = $(".mk-crosshair",card);
    const describe = p => p.label + " · " + p.summary;
    function inspect() {
      const point = points[input.valueAsNumber];
      if (!point) return;
      line.setAttribute("x1", point.x);
      line.setAttribute("x2", point.x);
      line.setAttribute("visibility", "visible");
      input.setAttribute("aria-valuetext", describe(point));
      output.textContent = describe(point);
      output.classList.toggle("mk-bottom", point.y < 100);
      output.hidden = false;
    }
    function hide() {
      line.setAttribute("visibility", "hidden");
      output.hidden = true;
    }
    input.setAttribute("aria-valuetext", describe(points.at(-1)));
    input.addEventListener("input", inspect);
    input.addEventListener("focus", inspect);
    input.addEventListener("blur", hide);
    input.addEventListener("keydown",e=>{ if (e.key === "Escape") input.blur(); });
    input.addEventListener("pointermove",e=>{
      if (e.pointerType !== "mouse" || e.buttons) return;
      const rect = input.getBoundingClientRect();
      input.value = Math.round((e.clientX - rect.left) / rect.width * (points.length - 1));
      inspect();
    });
    input.addEventListener("pointerleave",()=>{ if (input !== document.activeElement) hide(); });
  }

  function tip(label, body) {
    return `<button type="button" class="mk-help" aria-expanded="false" aria-label="${esc(label)}" data-tip="${esc(body)}">?</button>`;
  }

  function ageText(seconds) {
    if (!Number.isFinite(seconds) || seconds < -60) return "";
    if (seconds < 60) return `${Math.max(0,Math.floor(seconds))}s ago`;
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    return `${Math.floor(seconds / 86400)}d ago`;
  }

  // Quoted trade time, feed type and the last server check have different meanings.
  function quoteStatus(quote, now, disconnected) {
    if (!Number.isFinite(quote.price)) return ["Unavailable", "neutral"];
    if (disconnected || quote.stale || quote.freshness === "cached" || (validTime(quote.updated) && now - quote.updated > 90)) return ["Cached", "warn"];
    if (quote.freshness === "closed") return ["Closed", "neutral"];
    if (quote.quality === "eod") return ["End of day", "neutral"];
    if (quote.freshness === "delayed" || quote.quality === "delayed") return ["Delayed", "warn"];
    if (!validTime(quote.quote_ts)) return ["Time unknown", "neutral"];
    if (quote.freshness === "fresh" && now - quote.quote_ts >= -60 && now - quote.quote_ts <= 120) {
      return [quote.quality === "realtime" ? "Real-time" : "Recent", "good"];
    }
    if (quote.freshness === "fresh" && now - quote.quote_ts > 120) return ["Delayed", "warn"];
    return ["Unverified", "neutral"];
  }

  function layoutChoice(key, title, subtitle, icon) {
    return `<button type="button" class="mk-layout-option" data-market-layout="${key}" data-market-write>
      <svg viewBox="0 0 40 40" aria-hidden="true" stroke-width="1.7" stroke="currentColor" fill="none" stroke-linejoin="round" stroke-linecap="round">${icon}</svg>
      <span><b>${title}</b><small>${subtitle}</small></span>
      <span class="mk-radio" aria-hidden="true"></span></button>`;
  }

  function miniature(series) {
    const prices = (series || []).filter(Number.isFinite);
    if (prices.length < 2) return "";
    const lo = Math.min(...prices), hi = Math.max(...prices);
    const points = prices.map((p,i) => `${(i*52/(prices.length-1)).toFixed(2)},${hi===lo?12:(21-(p-lo)*18/(hi-lo)).toFixed(2)}`);
    return `<svg class="mk-trace" viewBox="0 0 52 24" aria-hidden="true" focusable="false">
      <polyline points="${points.join(" ")}" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" fill="none"/></svg>`;
  }

  function mount(host, { mac, scheme, active, device, readDevice, reloadDevice, requestPage, paintPageStatus }) {
    const suffix = "?mac=" + encodeURIComponent(mac);
    const url = ENDPOINT + "preferences" + suffix;
    let config, searchTimer, searchRequest, readRequest, pendingRemoval;
    let selected = "", category = "all", query = "", searchItems = [], searchMessage = "";
    let saving = false, closed = false, disconnected = false;
    let serverEpoch, receivedAt;
    const isActive = () => !closed && active();
    const currentDevice = () => readDevice?.() || device || {};
    const now = () => serverEpoch + (performance.now() - receivedAt) / 1000;
    const root = document.createElement("div");
    root.id = "marketsPanel";
    root.dataset.scheme = scheme || "us";
    root.innerHTML = `<section class="card market-loading"><div class="empty" role="status">Loading markets…</div></section>`;
    host.replaceChildren(root);

    function receive(next) {
      config = next;
      disconnected = false;
      receivedAt = performance.now();
      serverEpoch = validTime(next.market.server_time) ? next.market.server_time : Date.now() / 1000;
      if (pendingRemoval && (config.watchlist.length >= MAX_WATCHLIST ||
          config.watchlist.some(row => row.id === pendingRemoval.item.id))) pendingRemoval = null;
    }

    function supportsFive() {
      if (typeof config.market.supports_five === "boolean") return config.market.supports_five;
      const version = (config.market.firmware || currentDevice().device?.fw || "").match(/(\d+)\.(\d+)\.(\d+)/);
      return !!version && (+version[1] > 0 || +version[2] > 4 || (+version[2] === 4 && +version[3] >= 18));
    }

    function quoteFor(item) {
      const quote = config.market.symbols.find(q => q.id === item.id);
      return quote ? { ...item, ...quote, name: quote.name && quote.name !== quote.id ? quote.name : item.name } : item;
    }

    function badge(quote) {
      const [label, kind] = quoteStatus(quote, now(), disconnected);
      return `<span class="mk-quality" data-feed="${kind}">${label}</span>`;
    }

    function paintQuote() {
      const activeItem = config.watchlist.find(item => item.id === selected) || config.watchlist[0];
      selected = activeItem?.id || "";
      const card = $("#marketQuote", root);
      $("#marketQuoteTools", root).hidden = !activeItem;
      if (!activeItem) {
        card.innerHTML = `<div class="market-quote-empty"><h2>Choose a symbol to see its chart</h2>
          <p>Use the search below to add stocks, funds, currencies or crypto.</p></div>`;
        return;
      }
      const quote = quoteFor(activeItem);
      const points = [];
      const inspection = $(".mk-inspect",card);
      const previousIndex = inspection === document.activeElement ? inspection.value : null;
      const hasPrice = Number.isFinite(quote.price);
      const title = symbolText(quote);
      const session = SESSIONS[quote.state] || "Session unknown";
      const cached = hasPrice && (disconnected || quote.stale || quote.freshness === "cached");
      const source = SOURCES[quote.source] || quote.source || "Unavailable";
      const quality = QUALITIES[quote.quality] || QUALITIES.unknown;
      const age = validTime(quote.quote_ts) ? ageText(now() - quote.quote_ts) : "";
      const feed = quality === "Real-time" && quoteStatus(quote, now(), disconnected)[0] !== quality ? "" : quality;
      const sessionText = cached ? "Last known · " + session :
        quote.state && quote.state !== "UNKNOWN" && quote.state_verified === false ? session + " (estimated)" : session;
      card.innerHTML = `
        <div class="market-quote-top">
          <div><h2>${esc(title)}</h2>
            ${quote.name && quote.name !== title ? `<div class="market-quote-name">${esc(quote.name)}</div>` : ""}</div>
          <div class="mk-badges">${badge(quote)}<span>${esc(sessionText)}</span></div>
        </div>
        <div class="market-quote-value">${hasPrice ?
          `<strong>${priceText(quote.price)}</strong>${quote.currency ? `<span>${esc(quote.currency)}</span>` : ""}${changeText(quote.pct)}` :
          '<span class="market-quote-unavailable">No quote available</span>'}</div>
        ${chartMarkup(quote, config.settings.chart, config.range, points)}
        <dl class="market-quote-meta">
          <div><dt>${quote.quote_kind === "bar" ? "Latest bar" : "Quote time"}${age ? " · " + age : ""}</dt><dd>${quoteTime(quote.quote_ts)}</dd></div>
          <div><dt>Source</dt><dd>${esc(source)}${feed && feed !== "Unknown" && feed !== quoteStatus(quote, now(), disconnected)[0] ? " · " + feed : ""}</dd></div>
        </dl>`;
      bindInspection(card,points);
      const input = $(".mk-inspect",card);
      if (previousIndex !== null && input) {
        input.value = previousIndex;
        input.focus({preventScroll:true});
      }
    }

    function actionButton(item, action, bounds) {
      const label = action === "remove" ? `Remove ${symbolText(item)}` : `Move ${symbolText(item)} ${action}`;
      const attr = action === "remove" ? `data-market-remove="${esc(item.id)}"` :
        `data-market-move="${action}" data-market-id="${esc(item.id)}"`;
      return `<button type="button" class="market-icon-action" aria-label="${esc(label)}" title="${esc(label)}"
        ${attr} data-market-focus="${esc(action + ":" + item.id)}" data-market-write ${bounds ? "disabled" : ""}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ACTION_ICONS[action]}</svg>
      </button>`;
    }

    function paintWatchlist() {
      const list = $("#marketWatchlist", root);
      const items = config.watchlist;
      $("#marketFind", root).textContent = items.length === MAX_WATCHLIST ? "Replace" : "+ Add";
      $("#marketCapacity", root).textContent = `${items.length} / ${MAX_WATCHLIST}`;
      list.innerHTML = items.map((item, i) => {
        const quote = quoteFor(item);
        const title = symbolText(quote);
        return `<li>
          <button type="button" class="market-watch-symbol" data-market-symbol="${esc(item.id)}"
            data-market-focus="${esc("watch:" + item.id)}" aria-pressed="${item.id === selected}">
            <span class="market-watch-name"><b>${esc(title)}</b>${badge(quote)}</span>
            ${miniature(quote.series)}
            <span class="market-watch-price"><b>${priceText(quote.price)}</b>${changeText(quote.pct)}</span>
          </button>
          <div class="market-watch-actions">
            ${actionButton(item, "up", i === 0)}
            ${actionButton(item, "down", i === items.length - 1)}
            ${actionButton(item, "remove", false)}
          </div>
        </li>`;
      }).join("");
      $("#marketWatchEmpty", root).hidden = !!items.length;
      $("#marketUndo", root).hidden = !pendingRemoval;
      if (pendingRemoval) $("#marketUndo", root).textContent = `Undo removal of ${symbolText(pendingRemoval.item)}`;
      $("#marketEdit", root).hidden = !items.length;
      if (!items.length) setEditing(false);
    }

    function setEditing(value) {
      const button = $("#marketEdit", root);
      button.setAttribute("aria-pressed", String(value));
      button.textContent = value ? "Done" : "Edit";
      root.classList.toggle("mk-editing", value);
    }

    function paintSettings() {
      const settings = config.settings;
      for (const [name, value] of Object.entries({ range: config.range, chart: settings.chart, layout: settings.layout })) {
        $$(`[data-market-${name}]`, root).forEach(button =>
          button.setAttribute("aria-pressed", String(button.getAttribute(`data-market-${name}`) === value)));
      }
      const primary = $("#marketPrimary", root);
      const automatic = config.watchlist[0] ? "First on watchlist" : "Add a symbol first";
      primary.replaceChildren(new Option(automatic, ""), ...config.watchlist.map(item =>
        new Option(symbolText(quoteFor(item)), item.id)));
      primary.value = settings.primary_symbol || "";
      primary.disabled = config.watchlist.length === 0;
      $("#marketClockOnClose", root).checked = !!settings.clock_on_close;
      paintDisplayOrder();
    }

    function pageOrder() {
      const pages = currentDevice().pages;
      return Array.isArray(pages?.display_order) ? pages.display_order : [];
    }

    function paintDisplayOrder() {
      const expanded = supportsFive();
      const detail = config.settings.layout === "detail";
      const order = config.watchlist.slice(0, expanded ? 5 : detail ? 1 : 3);
      const isAdded = pageOrder().includes("market");
      const deviceInfo = currentDevice();
      const target = order.find(item => item.id === selected) || order[0];
      const count = order.length;
      const legacy = $("#marketLegacy", root);
      legacy.hidden = expanded;
      const firmware = config.market.firmware || deviceInfo.device?.fw || "";
      if (!expanded) legacy.textContent = `${firmware ? firmware.replace(/^tfx1-/,"v") + " supports" : "Older firmware supports"} three symbols together or the first symbol in detail. All five require v0.4.18 or later.`;
      const display = $("#marketDisplayOrder", root);
      const layoutText = !count ? "No symbols yet" : config.clock_active ? "Showing clock · Primary market closed" :
        detail ? (count === 1 ? "1 page" : `${count} pages · Tap through in order`) :
        `1 page · ${count} ${count === 1 ? "symbol" : "symbols"}`;
      $("#marketLayoutHint", root).textContent = layoutText;
      const contents = config.clock_active ? "" : order.map((item,i) =>
        `<button type="button" data-market-on-display="${esc(item.id)}"
          data-market-focus="${esc("slot:" + item.id)}" aria-pressed="${item.id === selected}">
          ${detail ? `<span>${i+1}</span>` : ""}${esc(symbolText(quoteFor(item)))}</button>`).join("");
      if (display.dataset.render !== contents) {
        display.innerHTML = contents;
        display.dataset.render = contents;
      }
      const button = $("#marketShow", root);
      const destination = detail && target && !config.clock_active ? symbolText(quoteFor(target)) : "Markets";
      button.textContent = config.clock_active ? (isAdded ? "Show market clock" : "Add market clock") :
        isAdded ? `Show ${destination} on display` : `Add & show ${destination}`;
      button.disabled = !count || !pageOrder().length;
      const hint = $("#marketDeviceNote", root);
      hint.textContent = !count ? "Add a symbol to your watchlist to get started." :
        !pageOrder().length ? "Check your display pages before switching." :
        !isAdded ? "This adds Markets after your current display pages." :
        !deviceInfo.device_online ? "Your changes will sync when the display reconnects." :
        config.clock_active ? "Turn off the closing clock below to see market prices." : "";
    }

    function paintDiscovery(restore) {
      const focused = restore && document.activeElement?.dataset.marketFocus;
      const source = query ? searchItems : CATALOG;
      const matches = source.filter(item => category === "all" || KINDS[item.kind]?.[0] === category);
      const message = searchMessage || (matches.length ? "" : "No symbols found. Try a ticker or another category.");
      $("#marketFindStatus", root).textContent = message;
      const full = config.watchlist.length >= MAX_WATCHLIST;
      const replace = $("#marketReplace", root);
      $("#marketReplaceRow", root).hidden = !full;
      if (full) {
        const before = replace.value;
        replace.replaceChildren(new Option("Choose which to replace", ""), ...config.watchlist.map(item =>
          new Option(symbolText(quoteFor(item)), item.id)));
        if (config.watchlist.some(item => item.id === before)) replace.value = before;
      }
      $("#marketCategories", root).querySelectorAll("button").forEach(button =>
        button.setAttribute("aria-pressed", String(button.dataset.marketCategory === category)));
      $("#marketSearchResults", root).innerHTML = matches.map(item => {
        const added = config.watchlist.some(saved => saved.id === item.id);
        const label = added ? "Added" : full ? "Replace" : "Add";
        const title = symbolText(item);
        const details = [item.name !== title && item.name, KINDS[item.kind]?.[1], item.exchange].filter(Boolean).join(" · ");
        return `<li>
          <div class="market-discover-name"><b>${esc(title)}</b>${details ? `<small>${esc(details)}</small>` : ""}</div>
          <button type="button" class="btn btn-quiet market-add" data-market-add="${esc(item.id)}" data-market-write
            data-market-focus="${esc("add:" + item.id)}" aria-label="${esc(label+" "+title)}" ${added || (full && !replace.value) ? "disabled" : ""}>${label}</button>
        </li>`;
      }).join("");
      applyWriteLock();
      if (focused?.startsWith("add:")) restoreFocus(focused);
    }

    function applyWriteLock() {
      $$("[data-market-write]", root).forEach(control => {
        if (saving) control.setAttribute("aria-disabled", "true");
        else control.removeAttribute("aria-disabled");
      });
    }

    function restoreFocus(key) {
      if (!key) return;
      const controls = $$("[data-market-focus]", root);
      const target = controls.find(control => control.dataset.marketFocus === key && !control.disabled);
      if (target) {
        target.focus({preventScroll:true});
        return;
      }
      const id = key.slice(key.indexOf(":") + 1);
      const row = controls.find(control => control.dataset.marketFocus === "watch:" + id);
      (key.startsWith("add:") ? $("#marketSearch", root) : row || controls.find(control => control.dataset.marketSymbol) || $("#marketSearch", root))?.focus({preventScroll:true});
    }

    function paintFeed() {
      const check = config.market.updated;
      const slot = $("#marketFeed", root);
      const last = config.market.last_success_at;
      const haveQuotes = config.market.symbols.some(item=>Number.isFinite(item.price) && !item.stale);
      slot.dataset.status = disconnected ? "error" : !haveQuotes || !validTime(last) || now() - last > 90 ? "waiting" : "ready";
      if (disconnected) slot.textContent = "Updates interrupted · Retrying";
      else if (!config.watchlist.length) slot.textContent = "No symbols selected";
      else if (validTime(last)) slot.textContent = `Last fetch ${ageText(now()-last) || "time unavailable"}`;
      else slot.textContent = validTime(check) ? `Checked ${ageText(now()-check)}` : "Waiting for prices";
    }

    function paint(focusKey) {
      paintQuote();
      paintWatchlist();
      paintSettings();
      paintDiscovery();
      paintFeed();
      restoreFocus(focusKey);
    }

    function saveStatus(message, error = false) {
      const status = $("#marketSaveStatus", root);
      status.textContent = message;
      status.classList.toggle("market-error", error);
    }

    async function save(body, focusKey, onSaved) {
      if (saving || !isActive() || !config) return;
      readRequest?.abort();
      saving = true;
      applyWriteLock();
      saveStatus("Saving…");
      let message = "Saved.", failed = false;
      try {
        const response = await api(url, { method: "POST", body });
        if (!isActive()) return;
        receive(response);
        if (onSaved) onSaved();
      } catch (error) {
        message = error.message;
        failed = true;
        if (error.status === 409 && isActive()) {
          try {
            receive(await api(url));
            message = "Your watchlist changed and has been refreshed. Try again.";
          } catch {
            message = "Your watchlist changed. Refresh before editing it again.";
          }
        }
      } finally {
        saving = false;
        if (isActive()) {
          const current = document.activeElement;
          paint(current?.dataset.marketFocus || (current === document.body ? focusKey : null));
          saveStatus(message, failed);
          if (failed) toast(message, true);
        }
      }
    }

    function saveWatchlist(items, control, onSaved) {
      save({ watchlist: items, expected_watchlist: config.watchlist.map(item => item.id) }, control.dataset.marketFocus, onSaved);
    }

    async function showOnDisplay() {
      if (saving || !config.watchlist.length || !isActive()) return;
      const order = pageOrder();
      if (!order.length) return;
      const id = selected;
      const body = {page:"market"};
      if (supportsFive() && config.settings.layout === "detail" && !config.clock_active) {
        body.market_index = Math.max(0, config.watchlist.findIndex(item => item.id === id));
      }
      readRequest?.abort();
      saving = true;
      applyWriteLock();
      let added = false;
      let needsRefresh = true;
      try {
        if (!order.includes("market")) {
          await api("/api/v1/admin/pages"+suffix, {method:"POST", body:{
            expected_order:order, display_order:[...order, "market"]
          }});
          added = true;
        }
        if (!isActive()) return;
        if (requestPage) {
          await requestPage(body, body.market_index === undefined ? "Markets" : id);
          needsRefresh = false;
          return;
        }
        await api("/api/v1/admin/page"+suffix, {method:"POST",body});
        if (!isActive()) return;
        toast(currentDevice().device_online ? "Display change requested." : "Saved for the next connection.");
        saveStatus("Saved.");
      } catch (error) {
        if (isActive()) toast((added ? "Markets added. " : "") + error.message, true);
      } finally {
        if (needsRefresh && isActive() && reloadDevice) {
          try { device = await reloadDevice() || device; }
          catch { if (isActive()) saveStatus("Waiting for display status.", true); }
        }
        saving = false;
        if (isActive()) { applyWriteLock(); paintDisplayOrder(); }
      }
    }
    function queueSearch() {
      const value = $("#marketSearch", root).value.trim();
      if (query === value) return;
      clearTimeout(searchTimer);
      searchRequest?.abort();
      query = value;
      const terms = value.toLowerCase().split(/\s+/);
      const local = query ? CATALOG.filter(item => {
        const description = [item.id, item.ticker, item.name].join(" ").toLowerCase();
        return terms.every(term => description.includes(term));
      }) : [];
      searchItems = local;
      searchMessage = query ? "Searching…" : "";
      paintDiscovery();
      if (!query) return;
      searchTimer = setTimeout(async () => {
        const controller = new AbortController();
        searchRequest = controller;
        try {
          const result = await api(`${ENDPOINT}search?mac=${encodeURIComponent(mac)}&q=${encodeURIComponent(value)}`, { signal: controller.signal });
          if (!isActive() || controller.signal.aborted) return;
          const found = new Map(local.map(item => [item.id, item]));
          (result.items || []).forEach(item => found.set(item.id, item));
          searchItems = [...found.values()];
          searchMessage = "";
        } catch (error) {
          if (!isActive() || controller.signal.aborted) return;
          searchMessage = error.message || "Search is temporarily unavailable.";
        }
        paintDiscovery(true);
      }, 250);
    }

    function renderControls() {
      root.innerHTML = `
        <section class="card mk-display" aria-labelledby="marketLayoutLabel">
          <div class="mk-topline"><h2 id="marketLayoutLabel">Display layout ${tip("About market pages","The watchlist sets the order. Add Markets to your display, then tap the device to go through its pages.")}</h2>
            <div class="mk-update"><span id="marketFeed"></span>
              <button id="marketRefresh" type="button" aria-label="Reload latest prices" class="mk-icon">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <path d="M20 11a8 8 0 1 0-1.6 6M20 4v7h-7"/></svg></button>
              ${tip("About quote updates","Reload checks the latest server snapshot. Quote time is the provider’s timestamp. A bar shows the time of the latest trading interval. Cached prices may be out of date.")}</div>
          </div>
          <div class="mk-layout-body">
            <div id="marketLayout" role="group" aria-labelledby="marketLayoutLabel" aria-describedby="marketLayoutHint">
              ${layoutChoice("list", "Together", "Up to 5 on one page",'<rect x="3" y="3" width="34" height="34" rx="7"/><path d="M10 10h8m5 0h7M10 15h9m4 0h7M10 20h6m7 0h7M10 25h9m4 0h7M10 30h7m6 0h7"/>')}
              ${layoutChoice("detail", "One per page", "A full chart for each",'<rect x="3" y="5" width="29" height="30" rx="6"/><path d="M37 10v20M8 12h7m-7 14 6-6 5 3 7-8M9 29h17"/>')}
            </div>
            <div class="mk-output">
              <p id="marketLayoutHint"></p>
              <div id="marketDisplayOrder"></div>
            </div>
            <div class="mk-display-action"><button class="btn btn-primary" id="marketShow" data-market-write type="button">Show on display</button>
              <p id="marketDeviceNote"></p><p id="pageStatus" class="fine" role="status" hidden></p></div>
          </div>
          <p id="marketLegacy" hidden></p>
        </section>
        <div class="mk-grid">
          <div class="mk-column">
          <section class="card mk-watch" aria-labelledby="marketWatchHeading">
            <div class="mk-topline">
              <h2 id="marketWatchHeading">Watchlist <span id="marketCapacity"></span></h2>
              <div class="mk-actions">
                <button class="mk-text" id="marketEdit" type="button" aria-controls="marketWatchlist" aria-pressed="false">Edit</button>
                <button class="mk-text" id="marketFind" type="button">+ Add</button>
              </div>
            </div>
            <ol id="marketWatchlist" class="market-watchlist"></ol>
            <p class="market-empty-note" id="marketWatchEmpty" hidden>Your watchlist is empty.</p>
            <button type="button" class="mk-text" id="marketUndo" hidden data-market-write></button>
          </section>
          <section class="card mk-discover" aria-labelledby="marketDiscoverHeading">
            <div class="mk-topline"><h2 id="marketDiscoverHeading">Find symbols</h2>
              ${tip("About symbol search","Search by ticker or company. Choose All to include stocks, funds, currencies, commodities and crypto. When all five slots are in use, choose which symbol to replace.")}</div>
            <label class="market-search">${SEARCH_ICON}<input id="marketSearch" type="search" placeholder="Search symbol or name" aria-label="Search symbol or name" autocomplete="off" maxlength="80"></label>
            <div id="marketCategories" class="market-buttons market-categories" role="group" aria-label="Instrument categories">
              ${pressedButtons(CATEGORIES, category, "data-market-category")}
            </div>
            <label id="marketReplaceRow" hidden>All five slots are in use<select id="marketReplace" aria-label="Choose which symbol to replace"></select></label>
            <p id="marketFindStatus" class="market-empty-note" role="status"></p>
            <ul id="marketSearchResults" class="market-discover-list" aria-label="Instruments"></ul>
          </section>
          </div>
          <div class="mk-column">
          <section class="card mk-quote" aria-label="Selected instrument">
            <div id="marketQuote"></div>
            <div id="marketQuoteTools">
              <div id="marketRange" class="market-buttons market-range" role="group" aria-label="Chart range" data-market-write>
                ${pressedButtons(Object.fromEntries(RANGES.map(range => [range, range])), config.range, "data-market-range")}
              </div>
              <div class="mk-chart-row">
                <div id="marketChart" class="market-buttons market-chart-type" role="group" aria-label="Chart type" data-market-write>
                  ${pressedButtons(CHARTS, config.settings.chart, "data-market-chart")}
                </div>
                ${tip("About charts","Drag across the chart or use the arrow keys to inspect prices. Times use your browser’s time zone. Chart style and range apply to every symbol on this display.")}
              </div>
            </div>
          </section>
          <section class="card mk-close" aria-labelledby="marketHoursHeading">
            <div class="mk-topline"><h2 id="marketHoursHeading">After market close ${tip("About market hours","The clock appears only after the primary market is confirmed closed. Delayed or missing status keeps your market pages visible. Markets that trade around the clock may never trigger this switch.")}</h2></div>
            <label class="market-setting market-clock-setting">
              <span>
                <span class="market-setting-label">Switch to clock</span>
                <span class="market-setting-hint">Replace the market pages with your clock face until the primary market reopens.</span>
              </span>
              <input id="marketClockOnClose" type="checkbox" role="switch" data-market-write>
            </label>
            <div class="market-setting">
              <label class="market-setting-label" for="marketPrimary">Primary market</label>
              <select id="marketPrimary" data-market-write></select>
            </div>
            <a href="#display" class="mk-text">Manage display pages <span aria-hidden="true">→</span></a>
          </section>
          </div>
        </div>
        <p id="marketSaveStatus" role="status"></p>`;
      $("#marketSearch", root).addEventListener("input", queueSearch);
      paintPageStatus?.();
      $("#marketReplace", root).addEventListener("change", () => paintDiscovery());
      $("#marketPrimary", root).addEventListener("change", event => {
        if (saving) event.target.value = config.settings.primary_symbol || "";
        else save({ settings: { primary_symbol: event.target.value } });
      });
      $("#marketClockOnClose", root).addEventListener("change", event => {
        if (saving) event.target.checked = !!config.settings.clock_on_close;
        else save({ settings: { clock_on_close: event.target.checked } });
      });
      paint();
    }

    async function refresh(manual = false) {
      if (!isActive() || saving || readRequest) return;
      const controller = new AbortController();
      readRequest = controller;
      if (manual) {
        saveStatus("Refreshing…");
        $("#marketRefresh", root).setAttribute("aria-busy","true");
      }
      try {
        const oldConfig = config;
        const next = await api(url, { signal: controller.signal });
        if (!isActive() || controller.signal.aborted) return;
        receive(next);
        if (!oldConfig) renderControls();
        else {
          const focusKey = document.activeElement?.dataset.marketFocus;
          if (oldConfig.range !== next.range || JSON.stringify([oldConfig.settings, oldConfig.watchlist]) !==
              JSON.stringify([next.settings, next.watchlist])) {
            paint(focusKey);
          } else {
            paintQuote();
            paintWatchlist();
            paintDisplayOrder();
            paintFeed();
            if (focusKey && !focusKey.startsWith("add:")) restoreFocus(focusKey);
          }
        }
        if (manual) { saveStatus("Snapshot reloaded."); toast("Latest available snapshot loaded."); }
      } catch (error) {
        if (!isActive() || controller.signal.aborted) return;
        if (!config) {
          root.innerHTML = `<div class="card"><div class="empty"><b>Markets are unavailable</b>${esc(error.message)}
            <p><button type="button" class="btn btn-quiet" id="marketRetry">Retry</button></p></div></div>`;
        } else {
          disconnected = true;
          paintQuote();
          paintWatchlist();
          paintFeed();
          if (manual) { saveStatus(error.message, true); toast(error.message, true); }
        }
      } finally {
        if (readRequest === controller) {
          readRequest = null;
          $("#marketRefresh", root)?.removeAttribute("aria-busy");
        }
      }
    }

    root.addEventListener("click", event => {
      const control = event.target.closest("button");
      if (!control || !isActive() || control.disabled) return;
      if (control.id === "marketRetry" || control.id === "marketRefresh") {
        refresh(control.id === "marketRefresh");
        return;
      }
      if (control.id === "marketEdit") { setEditing(!root.classList.contains("mk-editing")); return; }
      if (control.id === "marketFind") {
        const full = config.watchlist.length === MAX_WATCHLIST;
        const field = $(full ? "#marketReplace" : "#marketSearch",root);
        field.focus({preventScroll:true});
        field.scrollIntoView({block:"center"});
        return;
      }
      const { marketCategory, marketSymbol, marketRange, marketChart, marketLayout,
        marketAdd, marketRemove, marketMove, marketId } = control.dataset;
      if (marketCategory) {
        category = marketCategory;
        paintDiscovery();
        return;
      }
      if (marketSymbol || control.dataset.marketOnDisplay) {
        selected = marketSymbol || control.dataset.marketOnDisplay;
        paintQuote();
        paintDisplayOrder();
        $$("[data-market-symbol]", root).forEach(button =>
          button.setAttribute("aria-pressed", String(button.dataset.marketSymbol === selected)));
        if (control.dataset.marketOnDisplay) restoreFocus("slot:"+selected);
        else if (!root.classList.contains("mk-editing") && root.clientWidth < 780) {
          $(".mk-quote",root).scrollIntoView({block:"start"});
        }
        return;
      }
      if (saving) return;
      if (control.id === "marketShow") { showOnDisplay(); return; }
      if (control.id === "marketUndo" && pendingRemoval && config.watchlist.length < MAX_WATCHLIST) {
        const { item, i, primary } = pendingRemoval;
        const next = [...config.watchlist];
        next.splice(i, 0, item);
        const body = { watchlist:next, expected_watchlist:config.watchlist.map(row => row.id) };
        if (primary && !config.settings.primary_symbol) body.settings = {primary_symbol:item.id};
        save(body, "watch:"+item.id, () => { selected = item.id; pendingRemoval = null; });
        return;
      }
      if (marketRange && marketRange !== config.range) save({ range: marketRange });
      if (marketChart && marketChart !== config.settings.chart) save({ settings: { chart: marketChart } });
      if (marketLayout && marketLayout !== config.settings.layout) save({ settings: { layout: marketLayout } });
      if (marketAdd && !config.watchlist.some(item => item.id === marketAdd)) {
        const instrument = (query ? searchItems : CATALOG).find(item => item.id === marketAdd);
        if (!instrument) return;
        const { id, name, kind } = instrument;
        const full = config.watchlist.length >= MAX_WATCHLIST, replaceId = $("#marketReplace",root).value;
        const items = [...config.watchlist];
        if (full) {
          const i = items.findIndex(item => item.id === replaceId);
          if (i < 0) return;
          items[i] = {id,name,kind};
        } else items.push({id,name,kind});
        const body = { watchlist:items, expected_watchlist:config.watchlist.map(item=>item.id) };
        if (full && config.settings.primary_symbol === replaceId) body.settings = { primary_symbol:id };
        save(body,control.dataset.marketFocus,() => {
          selected = id;
          $("#marketReplace",root).value = "";
          toast(`${symbolText(instrument)} added to your watchlist.`);
        });
      }
      if (marketRemove) {
        const i = config.watchlist.findIndex(item => item.id === marketRemove);
        const item = config.watchlist[i];
        const primary = config.settings.primary_symbol === marketRemove;
        if (item) saveWatchlist(config.watchlist.filter(row => row.id !== marketRemove), control,
          () => { pendingRemoval = {i,item,primary}; });
      }
      if (marketMove) {
        const next = config.watchlist.slice();
        const i = next.findIndex(item => item.id === marketId);
        const target = i + (marketMove === "up" ? -1 : 1);
        if (i >= 0 && target >= 0 && target < next.length) {
          [next[i], next[target]] = [next[target], next[i]];
          saveWatchlist(next, control);
        }
      }
    });

    function onVisibility() { if (!document.hidden) refresh(); }
    document.addEventListener("visibilitychange",onVisibility);
    refresh();
    const poll = setInterval(onVisibility,15000);
    const agePoll = setInterval(() => {
      if (config && isActive() && !document.hidden) {
        paintFeed();
        if (!saving) paintDisplayOrder();
      }
    }, 3000);
    return () => {
      closed = true;
      document.removeEventListener("visibilitychange", onVisibility);
      clearInterval(poll);
      clearInterval(agePoll);
      clearTimeout(searchTimer);
      searchRequest?.abort();
      readRequest?.abort();
    };
  }

  window.PortalMarkets = { mount };
})();
