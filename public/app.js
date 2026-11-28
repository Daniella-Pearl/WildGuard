const $ = (s) => document.querySelector(s),
  esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
const uuid = () => {
  try {
    return crypto.randomUUID();
  } catch {
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (crypto.getRandomValues(new Uint8Array(1))[0] & 15) | 0;
      return (c === "x" ? r : (r & 3) | 8).toString(16);
    });
  }
};
const roleNames = {
  admin: "Administrator",
  ranger: "Ranger / verifier",
  lodge: "Lodge manager",
  security: "Lodge security",
  guide: "Tour guide / driver",
  reporter: "Community member / reporter",
  guest: "Tourist / guest",
};
const icon = {
  Overview: "◫",
  Incidents: "◉",
  "Safety map": "⌖",
  Alerts: "⚑",
  SOS: "✚",
  "Check-in": "✓",
  Rewards: "◇",
  Accessibility: "◐",
  Messages: "✉",
  Integration: "⌘",
};
const safeAccess = () => {
  try {
    return JSON.parse(localStorage.wgAccess || "{}") || {};
  } catch {
    return {};
  }
};
let state = {
  data: null,
  page: "Overview",
  showSignIn: false,
  authMode: "signin",
  user: null,
  role: null,
  park: null,
  guestId: localStorage.wgGuestId || null,
  stayType: localStorage.wgStayType || null,
  filters: {},
  online: navigator.onLine,
  access: safeAccess(),
  search: "",
  incidentFilter: "ALL",
  liveControlToken: "",
  mapParkForGuest: "ALL",
  mapZone: "ALL",
  mapStatus: "ALL",
  _pendingDays: new Set(),
};
const liveHeaders = () =>
  state.liveControlToken
    ? { "X-Live-Control-Token": state.liveControlToken }
    : {};
const liveActionHeaders = () =>
  state.data?.mode === "live" && state.liveControlToken
    ? { "X-Live-Control-Token": state.liveControlToken }
    : {};
const q = async (url, opts = {}) => {
  const r = await fetch(url, {
    ...opts,
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
  });
  let d = {};
  try {
    d = await r.json();
  } catch {}
  if (!r.ok) throw Error(d.error || `Request failed (${r.status})`);
  return d;
};
function toast(msg) {
  const t = $("#toast");
  t.classList.add("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove("show"), 3400);
}
function sayErr(e) {
  toast(e.message || "Something went wrong. Please try again.");
}
function disableNativeValidation(root = document) {
  root.querySelectorAll("form").forEach((form) => { form.noValidate = true; });
}
function validateForm(form) {
  form.querySelectorAll(".js-field-error").forEach((node) => node.remove());
  form.querySelectorAll("[aria-invalid='true']").forEach((field) => field.removeAttribute("aria-invalid"));
  form.querySelector(".js-form-errors")?.remove();
  const errors = [];
  for (const field of form.querySelectorAll("input, select, textarea")) {
    if (field.disabled) continue;
    const value = String(field.value || "").trim();
    let message = "";
    if (field.required && !value) message = "This field is required.";
    else if (value && field.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) message = "Enter a valid email address.";
    else if (value && field.minLength >= 0 && value.length < field.minLength) message = `Enter at least ${field.minLength} characters.`;
    else if (value && field.maxLength >= 0 && value.length > field.maxLength) message = `Use no more than ${field.maxLength} characters.`;
    else if (value && field.type === "number" && !Number.isFinite(Number(value))) message = "Enter a valid number.";
    else if (value && field.min !== "" && Number(value) < Number(field.min)) message = `Enter a value of at least ${field.min}.`;
    else if (value && field.max !== "" && Number(value) > Number(field.max)) message = `Enter a value no greater than ${field.max}.`;
    else if (value && field.pattern && !(new RegExp(`^(?:${field.pattern})$`)).test(value)) message = "Use the requested format.";
    if (!message) continue;
    field.setAttribute("aria-invalid", "true");
    const label = (field.id && form.querySelector(`label[for="${CSS.escape(field.id)}"]`)) || field.closest(".form-group")?.querySelector("label");
    errors.push({ field, label: label?.textContent.replace(/\s*\*\s*$/, "").trim() || field.name || "Field", message });
  }
  if (!errors.length) return true;
  const summary = document.createElement("div");
  summary.className = "js-form-errors";
  summary.setAttribute("role", "alert");
  summary.setAttribute("aria-live", "polite");
  summary.textContent = errors.length === 1
    ? `${errors[0].label}: ${errors[0].message}`
    : `Please correct ${errors.length} fields before continuing.`;
  form.prepend(summary);
  for (const { field, message } of errors) {
    const error = document.createElement("span");
    error.className = "js-field-error";
    error.setAttribute("role", "alert");
    error.textContent = message;
    field.insertAdjacentElement("afterend", error);
  }
  errors[0].field.focus();
  return false;
}
document.addEventListener("submit", (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  if (!validateForm(form)) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }
}, true);
document.addEventListener("input", (event) => {
  const field = event.target;
  if (!(field instanceof HTMLElement) || !field.closest("form")) return;
  field.removeAttribute("aria-invalid");
  field.nextElementSibling?.classList.contains("js-field-error") && field.nextElementSibling.remove();
  field.closest("form").querySelector(".js-form-errors")?.remove();
});
async function refresh() {
  try {
    state.data = await q("/api/bootstrap");
    state.online = navigator.onLine;
    render();
  } catch (e) {
    state.online = navigator.onLine;
    state.data = state.data || {
      incidents: [],
      sos: [],
      notifications: [],
      checkins: [],
      rewards: [],
      audit: [],
      zones: [],
      contacts: [],
      guests: [],
      ussdActivity: [],
      smsLog: [],
      ussdSessions: [],
    };
    render();
    if (state.online) toast("Could not reach WildGuard server.");
  }
}
let dashboardPollInFlight = false;
async function pollDashboardLivePanels() {
  const watchDeafAlerts = isGuest() && localStorage.wgDeafMode === "true";
  if (
    dashboardPollInFlight || !navigator.onLine || document.hidden ||
    (state.page !== "Overview" && state.page !== "Check-in" && state.page !== "Messages" && !watchDeafAlerts)
  ) return;
  dashboardPollInFlight = true;
  try {
    const latest = await q("/api/bootstrap");
    state.data = latest;
    if (state.page === "Overview") {
      const alerts = $("#dashboard-door-alerts");
      const log = $("#dashboard-dispatch-log");
      const risk = $("#dashboard-zone-risk");
      if (alerts) alerts.innerHTML = doorKnockAlerts();
      if (log) log.innerHTML = dispatchLog();
      if (risk) risk.innerHTML = zoneRiskSummary(scopeByPark(incidents(), "incidents"));
    }
    if (state.page === "Check-in" && ["admin", "lodge"].includes(state.role)) {
      const accountability = guestAccountabilitySnapshot(
        latest.guests || [], latest.checkins || [], latest.doorKnocks || [],
      );
      const summary = $("#guest-accountability-summary");
      const rows = $("#guest-accountability-rows");
      const empty = $("#guest-accountability-empty");
      if (summary) summary.innerHTML = accountability.summary;
      if (rows) rows.innerHTML = accountability.tableRows;
      if (empty) empty.hidden = accountability.guestsCount > 0;
    }
    if (state.page === "Messages") {
      const activity = $("#ussd-activity-table");
      if (activity) activity.innerHTML = ussdActivityTable(
        latest.ussdActivity || [], latest.checkins || [], latest.sos || [], latest.incidents || [],
      );
    }
    if (watchDeafAlerts) checkDeafAlerts();
  } catch {
    // A transient polling failure leaves the last confirmed dashboard state visible.
  } finally {
    dashboardPollInFlight = false;
  }
}

function navItems() {
  if (!state.role) return [];
  const r = state.role;
  if (r === "guest")
    return [
      "Overview",
      "Safety map",
      "Alerts",
      "SOS",
      "Check-in",
      "Accessibility",
    ];
  if (r === "reporter")
    return ["Overview", "Incidents", "Safety map", "Rewards"];
  if (r === "security") return ["Overview", "Alerts", "SOS", "Check-in"];
  if (r === "lodge")
    return ["Overview", "Incidents", "Safety map", "Alerts", "SOS", "Check-in", "Rewards"];
  if (r === "ranger")
    return ["Overview", "Incidents", "Safety map", "Alerts", "SOS"];
  return [
    "Overview",
    "Incidents",
    "Safety map",
    "Alerts",
    "SOS",
    "Check-in",
    "Rewards",
    "Messages",
    "Accessibility",
    "Integration",
  ];
}

const allParks = () =>
  [...new Set([
    ...(data().parks || []),
    ...(data().zones || []).map((z) => z.park),
    ...(data().guests || []).map((guest) => guest.park),
  ].filter(Boolean))].sort();
const allZonesForPark = (p) => (data().zones || []).filter((z) => z.park === p);
const isStaff = () =>
  ["admin", "ranger", "lodge", "security"].includes(state.role);
const isGuest = () => state.role === "guest";
const currentPark = () => (isGuest() ? state.park : state.park || null);

/**
 * Scope a list of records by the viewer's role and park.
 * kind='incidents' → guests see ALL parks (item 3); staff see own park.
 * kind='sos' | 'checkins' → everyone sees own park only (item 4 / item 8).
 */
function scopeByPark(items, kind = "incidents") {
  if (!Array.isArray(items)) return [];
  if (isGuest()) {
    if (kind === "incidents") return items;
    return items.filter((x) => x.park === state.park);
  }
  if (!state.park) return [];
  return items.filter((x) => x.park === state.park);
}

function layout() {
  document.body.classList.toggle("high-contrast", !!state.access.contrast);
  document.documentElement.classList.toggle("large-text", !!state.access.large);
  document.body.classList.toggle("reduce-motion", !!state.access.motion);
  document.body.classList.toggle("deaf-visual", !!state.access.deaf);

  if (!state.role) {
    $("#app").innerHTML = state.showSignIn ? loginScreen() : homeScreen();
    disableNativeValidation($("#app"));
    return state.showSignIn ? wireLogin() : wireHome();
  }
  if (!state.park) {
    $("#app").innerHTML = parkPickerScreen();
    disableNativeValidation($("#app"));
    return wireParkPicker();
  }

  const nav = navItems();
  const staff = isStaff();
  const parkLabel = staff
    ? `${esc(state.park)}`
    : `${esc(state.park || "All parks")}`;
  $("#app").innerHTML =
    `<div class="shell"><aside class="sidebar"><a class="brand" href="#" data-action="home" aria-label="Return to WildGuard home"><span class="brandmark">W</span><span><span class="brand-name">WildGuard Access</span><div class="brand-sub">SAFETY · COMMUNITY · WILDLIFE</div></span></a><div class="nav-label">Workspace</div><nav class="nav">${nav.map((n) => `<button data-page="${n}" class="${n === state.page ? "active" : ""}" aria-label="${n}"><span class="ico">${icon[n] || "•"}</span>${n}</button>`).join("")}</nav><div class="side-bottom"><div class="nav-label">Context</div><div class="demo-tag">● ${esc(parkLabel)}<br>Role: ${esc(roleNames[state.role])}<br>AT mode: ${esc(String(data().mode || "simulator").toUpperCase())}</div></div></aside><main class="main"><header class="topbar"><div class="crumb">WildGuard <span style="color:#b0b9b2">/</span> ${esc(state.page)} <span style="color:#b0b9b2">/</span> ${esc(state.park)}</div><div class="top-actions"><span class="online"><i class="dot ${state.online ? "" : "off"}"></i>${state.online ? "Connected" : "Offline"}</span><button class="link-btn" data-action="switch-park">Change park</button><button class="link-btn" data-action="switch-role">Sign out</button><span class="avatar" aria-hidden="true">${roleNames[state.role].slice(0, 1)}</span></div></header><section id="content" class="content"></section></main></div>`;
}

function homeScreen() {
  return `<main class="home-screen"><header class="home-header"><a class="home-brand" href="#"><span class="brandmark">W</span><span><strong>WildGuard</strong><small>ACCESS</small></span></a><div class="home-header-right"><span class="home-header-label"><i></i> SAFER JOURNEYS, TOGETHER</span><button class="btn btn-light" id="home-report">Report incident</button><button class="btn btn-light" id="home-signin">Sign in <span aria-hidden="true">&rarr;</span></button></div></header><section class="home-hero"><div class="home-copy"><span class="home-kicker">SAFETY &middot; COMMUNITY &middot; WILDLIFE</span><h1>Explore wild places.<br><em>Stay connected.</em></h1><p>One community-powered space for wildlife safety, visitor check-ins, and rapid incident reporting across protected areas.</p><div class="home-actions"><button class="btn btn-home-cta" id="home-get-started">Get started <span aria-hidden="true">&rarr;</span></button><span class="home-action-note">A safer visit starts with connection.</span></div><div class="home-note"><span class="home-note-dot"></span>Built for visitors, guides, lodge teams, and rangers</div></div><aside class="home-info-card" aria-label="WildGuard safety tools"><div class="home-info-top"><span class="home-info-icon">&#10022;</span><span class="home-live"><i></i> COMMUNITY READY</span></div><h2>Look out for one another.</h2><p>Simple tools help people share what is happening across the places we all care for.</p><div class="home-tools"><div><span class="home-tool-icon">&#8982;</span><span><b>Know your surroundings</b><small>See local wildlife activity</small></span></div><div><span class="home-tool-icon">&#8599;</span><span><b>Share a safety update</b><small>Help nearby teams respond</small></span></div><div><span class="home-tool-icon">&#9825;</span><span><b>Check in with your team</b><small>Stay connected on the move</small></span></div></div><div class="home-card-foot"><span>WILD PLACES &middot; SHARED CARE</span><span>&#10022;</span></div></aside></section><footer class="home-footer"><span>WILDGUARD ACCESS</span><span>Community-powered park safety</span></footer></main>`;
}

function wireHome() {
  const openSignIn = () => {
    state.showSignIn = true;
    render();
  };
  $("#home-signin")?.addEventListener("click", openSignIn);
  $("#home-get-started")?.addEventListener("click", openSignIn);
  $("#home-report")?.addEventListener("click", () => reportModal());
}

function loginScreen() {
  const parks = allParks();
  const register = state.authMode === "register";
  return `<div class="login-shell login-screen"><div class="login-card"><button class="login-back" id="login-back">← Back to home</button><div class="brand" style="padding:0 0 22px"><span class="brandmark">W</span><span><span class="brand-name">WildGuard Access</span><div class="brand-sub">SAFETY · COMMUNITY · WILDLIFE</div></span></div>
    <div class="auth-tabs"><button class="auth-tab ${register ? "" : "active"}" data-auth-mode="signin">Sign in</button><button class="auth-tab ${register ? "active" : ""}" data-auth-mode="register">Create account</button></div>
    <h1 style="font:700 22px Manrope;margin:0 0 6px">${register ? "Create your account" : "Welcome back"}</h1>
    <p class="subtitle" style="margin:0 0 20px">${register ? "Join WildGuard with your name, email, and a password." : "Sign in with the email and password for your account."}</p>
    <form id="auth-form">${register ? `<div class="form-group"><label for="auth-name">Full name</label><input id="auth-name" class="field" name="name" autocomplete="name" maxlength="100" required></div><div class="form-group" style="margin-top:12px"><label for="auth-phone">Phone for airtime rewards</label><input id="auth-phone" class="field" name="phone" type="tel" autocomplete="tel" placeholder="+2567XXXXXXXX"><span class="helper">Used to send your airtime if you report an incident and it is verified.</span></div>` : ""}
    <div class="form-group" style="margin-top:${register ? 12 : 0}px"><label for="auth-email">Email</label><input id="auth-email" class="field" name="email" type="email" autocomplete="email" required></div>
    <div class="form-group" style="margin-top:12px"><label for="auth-password">Password</label><input id="auth-password" class="field" name="password" type="password" minlength="8" autocomplete="${register ? "new-password" : "current-password"}" required>${register ? '<span class="helper">Use at least 8 characters.</span>' : ""}</div>
    ${register ? `<div class="form-group" style="margin-top:12px"><label for="auth-role">Account type</label><select id="auth-role" class="field">${Object.entries(roleNames).map(([key, value]) => `<option value="${key}" ${key === "reporter" ? "selected" : ""}>${esc(value)}</option>`).join("")}</select></div><div class="form-group" style="margin-top:12px"><label for="auth-park">Park</label><select id="auth-park" class="field" required>${parks.map((park) => `<option value="${esc(park)}">${esc(park)}</option>`).join("")}</select></div>` : ""}
    <button class="btn btn-primary" id="auth-submit" style="width:100%;margin-top:20px">${register ? "Create account" : "Sign in"}</button></form>
    <p class="helper" style="margin-top:16px">A demonstration workspace. Do not rely on it as a replacement for official emergency services.</p></div></div>`;
}

function wireLogin() {
  $("#login-back")?.addEventListener("click", () => {
    state.showSignIn = false;
    render();
  });
  document.querySelectorAll("[data-auth-mode]").forEach((button) => button.addEventListener("click", () => {
    state.authMode = button.dataset.authMode;
    render();
  }));
  $("#auth-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const register = state.authMode === "register";
    const form = new FormData(event.currentTarget);
    const payload = {
      email: String(form.get("email") || "").trim(),
      password: String(form.get("password") || ""),
      ...(register ? {
        name: String(form.get("name") || "").trim(),
        role: $("#auth-role").value,
        park: $("#auth-park").value,
        phone: String(form.get("phone") || "").trim(),
      } : {}),
    };
    try {
      const result = await q(`/api/auth/${register ? "register" : "login"}`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setSignedInUser(result.user);
      state.page = "Overview";
      await refresh();
    } catch (error) { sayErr(error); }
  });
}

function setSignedInUser(user) {
  state.user = user;
  state.role = user.role;
  state.park = user.park || null;
  state.guestId = null;
  state.stayType = null;
  localStorage.wgRole = user.role;
  localStorage.removeItem("wgGuestId");
  localStorage.removeItem("wgStayType");
  if (user.park) localStorage.wgPark = user.park;
  else localStorage.removeItem("wgPark");
}

function parkPickerScreen() {
  const parks = allParks();
  return `<div class="login-shell login-screen"><div class="login-card"><button class="login-back" data-action="home">← Back to home</button><h1 style="font:700 22px Manrope;margin:0 0 6px">Which park?</h1><p class="subtitle" style="margin:0 0 20px">Pick the park you're working or staying in. You can change this later.</p>${parks.length ? `<div class="form-group"><select id="park-pick" class="field">${parks.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join("")}</select></div><div class="form-actions" style="margin-top:20px"><button class="btn btn-primary" id="park-go" style="width:100%">Continue →</button></div>` : `<div class="park-empty">No parks are configured yet. Add park zones in <code>config/zones.json</code>, or return home.</div>`}</div></div>`;
}
function wireParkPicker() {
  if (!$("#park-pick")) return;
  $("#park-go").onclick = async () => {
    state.park = $("#park-pick").value;
    localStorage.wgPark = state.park;
    state.page = "Overview";
    await refresh();
  };
}

function go(page) {
  state.page = page;
  render();
}
const data = () => state.data || {},
  incidents = () => data().incidents || [],
  sosList = () => data().sos || [];
function badge(s) {
  return `<span class="badge ${esc(s)}">${esc(String(s).replaceAll("_", " "))}</span>`;
}
function pageHead(title, sub, action = "") {
  return `<div class="pagehead"><div><div class="eyebrow">${esc(roleNames[state.role])} workspace</div><h1>${title}</h1><div class="subtitle">${sub}</div></div>${action}</div>`;
}
function stats(items) {
  return `<div class="stats">${items.map(([label, val, note, ic]) => `<article class="stat"><div class="stat-top">${label}<span class="stat-icon">${ic}</span></div><div class="stat-value">${val}</div><div class="stat-note">${note}</div></article>`).join("")}</div>`;
}
function incidentRows(list, limit = 6) {
  if (!list.length)
    return '<div class="empty">No incidents match your filters.</div>';
  return `<div class="incident-list">${list
    .slice(0, limit === Infinity ? undefined : limit)
    .map(
      (i) =>
        `<div class="incident-row"><i class="severity-dot ${esc(i.severity)}"></i><div><div class="row-title">${esc(i.type)} · ${esc(i.id)}</div><div class="row-meta">${esc(i.park)} · ${esc(i.zone)} · ${new Date(i.createdAt).toLocaleString()}</div></div><div class="row-right">${badge(i.status)}<div class="row-meta">${esc(i.severity)}</div></div></div>`,
    )
    .join("")}</div>`;
}

let _wgMap = null;
let _wgMapElement = null;
let _wgLayer = null;
let _wgUserMarker = null;
let _wgUserLocation = null;
let _wgSavedView = null;
let _wgLocationRequested = false;
let _wgMapRenderToken = 0;

function mapPreview(list) {
  const items = (list || []).filter((i) => i.status !== "REJECTED");
  const token = ++_wgMapRenderToken;
  // Wait until the map card has been laid out before Leaflet measures it.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (token === _wgMapRenderToken) initOrUpdateLeaflet(items);
    }),
  );
  return `<div id="wg-map" class="wg-map" role="img" aria-label="Interactive map of park safety incidents"></div>
    <div class="map-legend">
      <span class="legend-item"><i class="legend-dot wg-legend-you"></i>You are here</span>
      <span class="legend-item"><i class="legend-dot wg-legend-verified"></i>Verified / escalated</span>
      <span class="legend-item"><i class="legend-dot wg-legend-pending"></i>Pending</span>
      <span class="legend-item"><i class="legend-dot wg-legend-resolved"></i>Resolved</span>
    </div>`;
}

function initOrUpdateLeaflet(items) {
  const el = document.getElementById("wg-map");
  if (!el) return;
  if (typeof L === "undefined") {
    el.innerHTML =
      '<div class="map-unavailable">Interactive map tiles could not load. Check your connection and reload.</div>';
    return;
  }

  if (_wgMap && _wgMapElement !== el) {
    _wgSavedView = { center: _wgMap.getCenter(), zoom: _wgMap.getZoom() };
    _wgMap.remove();
    _wgMap = null;
    _wgLayer = null;
    _wgUserMarker = null;
  }
  if (!_wgMap) {
    _wgMap = L.map(el, { zoomControl: true, scrollWheelZoom: true });
    _wgMapElement = el;
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(_wgMap);
    _wgLayer = L.layerGroup().addTo(_wgMap);
    if (_wgSavedView) _wgMap.setView(_wgSavedView.center, _wgSavedView.zoom);
    else _wgMap.setView([1.37, 32.29], 7);
    if (_wgUserLocation) addUserMarker(_wgUserLocation);
  }

  _wgLayer.clearLayers();
  const located = [];
  for (const i of items) {
    let lat = Number(i.lat),
      lng = Number(i.lng);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      i.lat == null ||
      i.lng == null ||
      (lat === 0 && lng === 0)
    ) {
      const zone = (data().zones || []).find(
        (z) => z.zone === i.zone && z.park === i.park,
      );
      lat = Number(zone?.lat);
      lng = Number(zone?.lng);
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    located.push([lat, lng]);
    const fillColor =
      i.status === "VERIFIED" || i.status === "ESCALATED"
        ? "#c0392b"
        : i.status === "RESOLVED"
          ? "#8c9990"
          : "#bf7541";
    L.circleMarker([lat, lng], {
      radius: 8,
      color: "#fff",
      weight: 2,
      fillColor,
      fillOpacity: 0.95,
    })
      .bindPopup(
        `<b>${esc(i.severity)} · ${esc(i.type)}</b><br>${esc(i.park || "")} — ${esc(i.zone || "")}<br><i>${esc(i.id)}</i> · ${esc(String(i.status || "").replaceAll("_", " "))}<br>${esc(i.description || "")}`,
      )
      .addTo(_wgLayer);
  }

  if (!_wgSavedView && located.length) {
    _wgMap.fitBounds(L.latLngBounds(located).pad(0.25), { maxZoom: 13 });
    _wgSavedView = { center: _wgMap.getCenter(), zoom: _wgMap.getZoom() };
  }
  requestAnimationFrame(() => _wgMap?.invalidateSize());
  if (!_wgLocationRequested) locateUserOnMap();
}

function locateUserOnMap() {
  if (!navigator.geolocation) return;
  _wgLocationRequested = true;
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      if (!_wgMap) return;
      _wgUserLocation = [pos.coords.latitude, pos.coords.longitude];
      addUserMarker(_wgUserLocation);
      _wgMap.setView(_wgUserLocation, Math.max(_wgMap.getZoom(), 10));
      _wgSavedView = { center: _wgMap.getCenter(), zoom: _wgMap.getZoom() };
    },
    () => {},
    { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 },
  );
}

function addUserMarker(point) {
  if (!_wgMap) return;
  if (_wgUserMarker) _wgUserMarker.remove();
  _wgUserMarker = L.circleMarker(point, {
    radius: 9,
    color: "#fff",
    weight: 3,
    fillColor: "#1d6fd6",
    fillOpacity: 1,
  })
    .addTo(_wgMap)
    .bindPopup("You are here");
}

function doorKnockAlerts() {
  if (!["admin", "lodge", "security"].includes(state.role)) return "";
  const tasks = (data().doorKnocks || []).filter((t) => t.status === "PENDING");
  if (!tasks.length) return "";

  return `<div class="big-alert door-knock-alert" role="alert" aria-live="assertive">
    <h3 style="color: #c0392b; margin-top: 0;">⚠️ Mandatory Physical Door-Knock Required</h3>
    <p style="color: #333;">A verified incident is within 5 km of this guest's lodging. Please physically knock and confirm once they are aware.</p>
    <div style="display:flex; gap:10px; flex-wrap:wrap; margin-top:15px;">
      ${tasks
        .map(
          (t) => `
        <div style="background:#fff; border:1px solid #ddd; padding:12px; border-radius:6px; flex:1; min-width:250px;">
          <div style="font-weight:bold;">Room ${esc(t.room)} — ${esc(t.guestName)}</div>
          <div style="color:#666; font-size:13px; margin-top:4px;">${esc(t.incidentType)} at ${esc(t.zone)} · ${t.distanceKm != null ? `${Number(t.distanceKm).toFixed(1)} km from ${esc(t.lodgingZone || "guest lodging")}` : "same lodging zone"}</div>
          <button class="btn btn-primary btn-small" style="margin-top:10px; width:100%;" data-action="complete-door-knock" data-id="${esc(t.id)}">Confirm Door-Knock Completed</button>
        </div>
      `,
        )
        .join("")}
    </div>
  </div>`;
}

function mapPoint(record, zoneName) {
  if (record.lat != null && record.lng != null && record.lat !== "" && record.lng !== "") {
    const lat = Number(record.lat), lng = Number(record.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0)) return { lat, lng };
  }
  const zone = (data().zones || []).find((z) => z.park === record.park && z.zone === (zoneName || record.zone));
  return zone && Number.isFinite(Number(zone.lat)) && Number.isFinite(Number(zone.lng))
    ? { lat: Number(zone.lat), lng: Number(zone.lng) }
    : null;
}
function distanceKmBetween(a, b) {
  const rad = (v) => v * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
function deafIncidentDistanceKm(guest, incident) {
  if (guest.park !== incident.park) return null;
  const guestZone = guest.lodgingZone || guest.zone;
  if (guestZone && guestZone === incident.zone) return 0;
  const from = mapPoint(guest, guestZone), to = mapPoint(incident, incident.zone);
  return from && to ? distanceKmBetween(from, to) : null;
}
function deafAlertAcknowledgedIds() {
  try { return JSON.parse(sessionStorage.wgDeafAcknowledged || "[]"); }
  catch { return []; }
}
function respondToDeafAlert(incidentId, status) {
  const acknowledged = new Set(deafAlertAcknowledgedIds());
  acknowledged.add(incidentId);
  sessionStorage.wgDeafAcknowledged = JSON.stringify([...acknowledged]);
  $("#deaf-overlay")?.remove();
  if (status === "NEED_HELP") sosModal();
  else submitCheckin("I AM SAFE");
}

function checkDeafAlerts() {
  const isDeafMode = localStorage.wgDeafMode === "true";
  if (!isGuest() || !isDeafMode) return;
  const guest = (data().guests || []).find((g) => g.id === state.guestId);
  const acknowledged = new Set(deafAlertAcknowledgedIds());
  const activeAlerts = incidents().filter((i) => {
    if (i.park !== state.park || !["VERIFIED", "ESCALATED"].includes(i.status) || acknowledged.has(i.id)) return false;
    const distance = guest ? deafIncidentDistanceKm(guest, i) : null;
    return distance !== null && distance <= 5;
  });

  if (activeAlerts.length > 0) {
    if (!$("#deaf-overlay")) {
      const a = activeAlerts[0];
      if (navigator.vibrate) navigator.vibrate([500, 200, 500, 200, 500]);

      const icon = a.type.toLowerCase().includes("elephant")
        ? "🐘"
        : a.type.toLowerCase().includes("flood")
          ? "🌊"
          : a.type.toLowerCase().includes("fire")
            ? "🔥"
            : "🚨";

      const overlay = document.createElement("div");
      overlay.id = "deaf-overlay";
      overlay.style =
        "position:fixed; inset:0; background:#ff0000; color:#fff; z-index:99999; display:flex; flex-direction:column; align-items:center; justify-content:center; text-align:center; padding:30px; animation: pulseAlert 1.5s infinite;";
      overlay.innerHTML = `
        <div style="font-size:6rem; margin:0; line-height:1;">${icon}</div>
        <h2 style="font-size:3rem; margin:10px 0;">${esc(a.type.toUpperCase())}</h2>
        <h3 style="font-size:2rem; margin:0 0 20px 0;">AT ${esc(String(a.zone || "AREA").toUpperCase())} — STAY INSIDE</h3>
        <p style="font-size:1.2rem; max-width:600px; margin-bottom:30px;">${esc(a.description)}</p>
        <div style="display:flex; gap:20px; flex-wrap:wrap; justify-content:center;">
          <button class="btn" style="background:#fff; color:#c0392b; font-size:1.2rem; padding:15px 30px; font-weight:bold;" onclick="respondToDeafAlert('${esc(a.id)}', 'I AM SAFE')">✅ I AM SAFE</button>
          <button class="btn" style="background:#333; color:#fff; font-size:1.2rem; padding:15px 30px; font-weight:bold;" onclick="respondToDeafAlert('${esc(a.id)}', 'NEED_HELP')">🆘 NEED HELP</button>
        </div>
      `;
      document.body.appendChild(overlay);
    }
  } else {
    const overlay = $("#deaf-overlay");
    if (overlay) overlay.remove();
  }
}

function zoneRiskSummary(list) {
  const verified = (list || []).filter((incident) => incident.status === "VERIFIED");
  const escalations = (list || []).filter((incident) => incident.status === "ESCALATED");
  const hazardCounts = new Map();
  const zoneCounts = new Map();
  for (const incident of verified) {
    const type = incident.type || "Unspecified hazard";
    hazardCounts.set(type, (hazardCounts.get(type) || 0) + 1);
    if (!incident.park || !incident.zone) continue;
    const key = `${incident.park}\u001f${incident.zone}`;
    const group = zoneCounts.get(key) || { park: incident.park, zone: incident.zone, count: 0, types: new Map() };
    group.count++;
    group.types.set(type, (group.types.get(type) || 0) + 1);
    zoneCounts.set(key, group);
  }
  const topHazard = [...hazardCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  const highRiskZones = [...zoneCounts.values()]
    .filter((group) => group.count >= 2)
    .sort((a, b) => b.count - a.count || a.park.localeCompare(b.park) || a.zone.localeCompare(b.zone));
  return `<article class="card zone-risk-card"><div class="card-head"><div><div class="card-title">Zone risk summary</div><div class="card-sub">Transparent rule: a zone is HIGH RISK at 2 or more VERIFIED incidents.</div></div></div>
    <div class="risk-kpis">${stats([
      ["Verified incidents", verified.length, "Confirmed by responders", "✓"],
      ["Top reported hazard", topHazard ? `${esc(topHazard[0])} · ${topHazard[1]}` : "—", "Most common verified report type", "⚠"],
      ["Active escalations", escalations.length, "Require response follow-up", "↑"],
    ])}</div>
    <div class="zone-risk-list">${highRiskZones.length
      ? highRiskZones.slice(0, 8).map((group) => {
        const topType = [...group.types.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
        return `<div class="zone-risk-item"><strong>⚠ ${esc(group.park)} · ${esc(group.zone)}: HIGH RISK</strong><span>${group.count} verified incident${group.count === 1 ? "" : "s"}${topType ? ` · most common: ${esc(topType[0])} (${topType[1]})` : ""}</span></div>`;
      }).join("")
      : '<div class="zone-risk-clear">No zone currently meets the high-risk rule.</div>'}</div>
  </article>`;
}

function dashboard() {
  let r = state.role,
    rawAll = incidents(),
    all = scopeByPark(rawAll, "incidents"),
    pending = all.filter((x) =>
      ["PENDING_VERIFICATION", "UNDER_REVIEW"].includes(x.status),
    ).length,
    verified = all.filter((x) => x.status === "VERIFIED").length,
    active = all.filter((x) =>
      ["VERIFIED", "ESCALATED"].includes(x.status),
    ).length,
    rawSOS = sosList(),
    scopedSOS = scopeByPark(rawSOS, "sos"),
    openSOS = scopedSOS.filter(
      (x) => !["CLOSED", "ASSISTANCE_COMPLETED"].includes(x.status),
    ).length;
  let title =
    r === "guest"
      ? "Your safety, at a glance"
      : r === "reporter"
        ? "Your community reports"
        : r === "ranger"
          ? "Incident response desk"
          : r === "guide"
            ? "Route safety briefing"
            : r === "lodge" || r === "security"
              ? "Lodge safety overview"
              : "Safety operations overview";
  let act = `<button class="btn btn-primary" data-action="report">＋ Report incident</button>`;
  let lead = pageHead(
    title,
    "A shared picture of wildlife activity and safety across demonstration park zones.",
    act,
  );
  lead += `<div id="dashboard-zone-risk">${zoneRiskSummary(all)}</div>`;
  if (r === "guest")
    return `${lead}<div class="banner"><div><h2>Safety information for your visit</h2><p>Current safety notices and practical next steps for guests in your zone. Tell lodge staff about access needs so they can arrange the right response.</p></div><button class="btn btn-gold" data-page="Accessibility">Set access needs</button></div>${openSOS ? `<div class="big-alert"><h3>Responder assistance is active</h3><p>${openSOS} request${openSOS === 1 ? "" : "s"} open in this demonstration environment.</p></div>` : ""}${stats(
      [
        [
          "Nearby safety alerts",
          active,
          "Verified or escalated incidents",
          "⚑",
        ],
        [
          "Open assistance requests",
          openSOS,
          "Tracked in responder dashboard",
          "✚",
        ],
        [
          "Your check-ins",
          data().checkins?.length || 0,
          "Shared through the same service",
          "✓",
        ],
        [
          "Connection status",
          state.online ? "Online" : "Offline",
          state.online ? "Updates can sync" : "New requests will be queued",
          "⌁",
        ],
      ],
    )}<div class="grid-main"><article class="card"><div class="card-head"><div><div class="card-title">Safety notices</div><div class="card-sub">Verified incidents and clear guidance</div></div><button class="link-btn" data-page="Alerts">View alerts →</button></div>${incidentRows(all.filter((i) => i.status === "VERIFIED" || i.status === "ESCALATED"))}</article><article class="card"><div class="card-head"><div><div class="card-title">Quick assistance</div><div class="card-sub">Emergency coordination support</div></div></div><button class="sos-button" data-action="sos">SOS · I NEED HELP</button><p class="helper">Use only when you need urgent assistance. This platform does not replace official emergency services or trained responders.</p><button class="btn btn-outline" data-action="checkin">✓ &nbsp; I AM SAFE</button></article></div>`;
  let kpis =
    r === "reporter"
      ? [
          [
            "My reports",
            all.filter(
                (i) =>
                  (state.user && i.reporterUserId === state.user.id) ||
                  (state.user && i.reporter === state.user.name),
              ).length,
            "Reports in the shared system",
            "◉",
          ],
          ["Awaiting review", pending, "Reports not yet verified", "◷"],
          [
            "Verified reports",
            verified,
            "Eligibility is reviewed separately",
            "✓",
          ],
          [
            "Reward entries",
            data().rewards?.length || 0,
            "Simulator history",
            "◇",
          ],
        ]
      : [
          ["Total reports", all.length, "Across PWA, USSD and SMS", "◉"],
          ["Pending verification", pending, "Needs authorized review", "◷"],
          ["Verified incidents", verified, "Confirmed by responders", "✓"],
          ["Open SOS requests", openSOS, "Tracked response workflow", "✚"],
        ];
  return `${lead}<div id="dashboard-door-alerts">${doorKnockAlerts()}</div>${!state.online ? offlineBanner() : ""}${stats(kpis)}<div class="grid-main"><article class="card"><div class="card-head"><div><div class="card-title">Recent incident reports</div><div class="card-sub">Unverified reports remain clearly marked until a responder verifies them.</div></div><button class="link-btn" data-page="Incidents">View all →</button></div>${incidentRows(all)}</article><article class="card"><div class="card-head"><div><div class="card-title">Park safety map</div><div class="card-sub">Interactive map with incident locations</div></div><button class="link-btn" data-page="Safety map">Open →</button></div>${mapPreview(all)}</article></div><div class="grid-main"><article class="card"><div class="card-head"><div><div class="card-title">Reporting activity</div><div class="card-sub">Illustrative monthly volume from demo records</div></div><span class="badge">DEMO</span></div>${chart()}</article><article class="card"><div class="card-head"><div><div class="card-title">Recent activity</div><div class="card-sub">Shared incident and response events</div></div></div>${feed()}</article></div>
  <div id="dashboard-dispatch-log">${dispatchLog()}</div>
  `;

}
function chart() {
  const days = ["S", "M", "T", "W", "T", "F", "S"],
    counts = days.map(
      (_, ix) =>
        incidents().filter((i) => new Date(i.createdAt).getDay() === ix).length,
    ),
    max = Math.max(1, ...counts);
  return `<div class="chart">${days.map((d, i) => `<div class="bar-col"><div class="bar" style="height:${Math.max(7, (counts[i] / max) * 92)}%"></div><span class="bar-label">${d}</span></div>`).join("")}</div><div class="small-muted">Bars are calculated from real submitted records; no data is fabricated.</div>`;
}

function dispatchLog() {
  if (isGuest()) return "";
  const notes = (data().notifications || []).slice(0, 5);
  const doorKnocks = (data().doorKnocks || []).slice(0, 5);

  return `<article class="card" style="margin-top:14px;">
    <div class="card-head"><div><div class="card-title">Dispatch log</div><div class="card-sub">Updates every few seconds · provider status is shown per channel</div></div></div>
    <div class="dispatch-log">
      ${notes
        .map((n) => {
          const simulated = n.status === "SIMULATED" || n.simulated;
          const failed = /FAILED|NO_RECIPIENTS|MISSING|DISABLED/.test(n.status || "");
          const color = failed ? "#ff7777" : simulated ? "#f0c36a" : "#7de0a3";
          const icon = n.channel === "VOICE" ? "📞" : "📱";
          const recipients = (n.recipients || []).map(esc).join(", ") || "no recipients configured";
          const delivery = failed ? "Not sent" : simulated ? "Simulated" : "Submitted";
          return `<div class="dispatch-log-line"><span style="color:${color}">[${esc(n.channel)} · ${esc(n.status)}]</span> ${icon} ${delivery} to ${recipients}<small>${esc(n.message || "")} · ${new Date(n.createdAt).toLocaleTimeString()}</small></div>`;
        })
        .join("")}
      ${doorKnocks.map((task) => `<div class="dispatch-log-line"><span style="color:${task.status === "PENDING" ? "#d7a8ff" : "#7de0a3"}">[ACCESSIBILITY · ${esc(task.status)}]</span> 🚪 Room ${esc(task.room)} · ${esc(task.guestName)} · ${esc(task.incidentType)} at ${esc(task.zone)}${task.distanceKm != null ? ` (${Number(task.distanceKm).toFixed(1)} km)` : ""}<small>${task.status === "PENDING" ? "Physical door-knock requested" : `Completed by ${esc(task.completedBy || "staff")}`} · ${new Date(task.completedAt || task.createdAt).toLocaleTimeString()}</small></div>`).join("")}
      ${notes.length || doorKnocks.length ? "" : '<div class="dispatch-log-empty">No dispatches yet. Verifying an incident will add its routing status here.</div>'}
    </div>
  </article>`;
}

function feed() {
  let items = [
    ...incidents()
      .slice(0, 4)
      .map((i) => ({
        icon: "◉",
        title: `${i.status.replaceAll("_", " ")} · ${i.type}`,
        sub: `${i.zone} · ${i.id}`,
        at: i.updatedAt || i.createdAt,
      })),
    ...sosList()
      .slice(0, 2)
      .map((s) => ({
        icon: "✚",
        title: `SOS ${s.status.toLowerCase()}`,
        sub: `${s.name} · ${s.id}`,
        at: s.updatedAt || s.createdAt,
      })),
  ]
    .sort((a, b) => new Date(b.at) - new Date(a.at))
    .slice(0, 5);
  return (
    items
      .map(
        (x) =>
          `<div class="feed-item"><div class="feed-icon">${x.icon}</div><div class="feed-copy"><strong>${esc(x.title)}</strong><div>${esc(x.sub)}</div><div class="feed-time">${new Date(x.at).toLocaleString()}</div></div></div>`,
      )
      .join("") || '<div class="empty">No recent activity.</div>'
  );
}
function offlineBanner() {
  let n = queueCount;
  return `<div class="offline-banner"><strong>Offline mode.</strong> Your browser can save incident and SOS drafts locally as PENDING_SYNC. They have not reached responders until this app reconnects and the server confirms receipt. ${n ? `<b>${n} queued.</b> ` : ""}<button class="link-btn" data-action="sync">Retry sync</button></div>`;
}
function incidentsPage() {
  let list = scopeByPark(incidents(), "incidents")
    .filter(
      (i) =>
        state.incidentFilter === "ALL" || i.status === state.incidentFilter,
    )
    .filter((i) =>
      `${i.id} ${i.type} ${i.zone} ${i.park} ${i.status}`
        .toLowerCase()
        .includes(state.search.toLowerCase()),
    );
  let canVerify = ["admin", "ranger", "lodge"].includes(state.role);
  return `${pageHead("Incident management", "One shared queue for reports submitted through PWA, USSD and SMS.", `<button class="btn btn-primary" data-action="report">＋ New report</button>`)}<div class="toolbar"><input id="search" class="field search" placeholder="Search incidents…" value="${esc(state.search)}"><select id="ifilter" class="field filter"><option value="ALL">All statuses</option>${["PENDING_VERIFICATION", "UNDER_REVIEW", "VERIFIED", "ESCALATED", "RESOLVED", "REJECTED"].map((s) => `<option ${s === state.incidentFilter ? "selected" : ""} value="${s}">${s.replaceAll("_", " ")}</option>`).join("")}</select><span class="role-note">${list.length} records · access: ${esc(roleNames[state.role])}</span></div><article class="card table-wrap"><table class="table"><thead><tr><th>Incident</th><th>Park / zone</th><th>Severity</th><th>Status</th><th>Source</th><th>Reported</th><th>Actions</th></tr></thead><tbody>${list.map((i) => `<tr><td class="main-cell">${esc(i.id)}<div class="small-muted">${esc(i.type)}</div></td><td>${esc(i.park)}<div class="small-muted">${esc(i.zone)}</div></td><td>${badge(i.severity)}</td><td>${badge(i.status)}</td><td>${esc(i.channel)}</td><td>${new Date(i.createdAt).toLocaleString()}</td><td><div class="actions">${canVerify && i.status === "PENDING_VERIFICATION" ? `<button class="btn btn-primary btn-small" data-action="verify" data-id="${esc(i.id)}">Verify</button>` : ""}${canVerify && i.status === "PENDING_VERIFICATION" ? `<button class="btn btn-outline btn-small" data-action="reject" data-id="${esc(i.id)}">Reject</button>` : ""}${canVerify && ["VERIFIED", "UNDER_REVIEW"].includes(i.status) ? `<button class="btn btn-outline btn-small" data-action="escalate" data-id="${esc(i.id)}">Escalate</button>` : ""}${i.status === "VERIFIED" ? `<button class="btn btn-outline btn-small" data-action="resolve" data-id="${esc(i.id)}">Resolve</button>` : ""}<button class="btn btn-outline btn-small" data-action="details" data-id="${esc(i.id)}">Details</button></div></td></tr>`).join("")}</tbody></table>${list.length ? "" : '<div class="empty">No incidents found.</div>'}</article><p class="helper" style="margin-top:12px">Verification and escalation are demonstration actions. Only verified incidents trigger simulated alert routing. Map locations in this demo use approximate park zone coordinates.</p>`;
}

function mapPage() {
  const all = incidents().filter((i) => i.status !== "REJECTED");
  const scoped = scopeByPark(all, "incidents").filter(
    (i) => i.status !== "REJECTED",
  );
  const parks = allParks();

  const parkOrZoneSelect = isGuest()
    ? `<select class="field filter" id="mapPark"><option value="ALL">All parks</option>${parks.map((p) => `<option value="${esc(p)}" ${p === state.mapParkForGuest ? "selected" : ""}>${esc(p)}</option>`).join("")}</select>`
    : `<select class="field filter" id="mapZone"><option value="ALL">All ${esc(state.park)} zones</option>${allZonesForPark(
        state.park,
      )
        .map(
          (z) =>
            `<option value="${esc(z.zone)}" ${z.zone === state.mapZone ? "selected" : ""}>${esc(z.zone)} (${esc(z.type)})</option>`,
        )
        .join("")}</select>`;

  let shown = scoped;
  if (isGuest() && state.mapParkForGuest !== "ALL") {
    shown = shown.filter((i) => i.park === state.mapParkForGuest);
  }
  if (!isGuest() && state.mapZone !== "ALL") {
    shown = shown.filter((i) => i.zone === state.mapZone);
  }
  if (state.mapStatus !== "ALL") {
    shown = shown.filter((i) => i.status === state.mapStatus);
  }

  return `${pageHead("Safety map", "Interactive park map with incident locations and optional current location.")}
    <div class="offline-banner"><strong>${state.online ? "Synchronized records" : "Cached / offline"}.</strong> Guests see every park; staff see only their assigned park. Base map tiles require an internet connection.</div>
    <article class="card">${mapPreview(shown)}
      <div class="toolbar" style="margin-top:15px">${parkOrZoneSelect}<select class="field filter" id="mapStatus"><option value="ALL">All statuses</option>${["PENDING_VERIFICATION", "VERIFIED", "ESCALATED", "RESOLVED"].map((s) => `<option value="${s}" ${s === state.mapStatus ? "selected" : ""}>${s.replaceAll("_", " ")}</option>`).join("")}</select></div>
    </article>
    <article class="card" style="margin-top:14px"><div class="card-title">Incident locations</div>${incidentRows(shown, Infinity)}</article>`;
}

function alertsPage() {
  let list = scopeByPark(incidents(), "incidents").filter((i) =>
    ["VERIFIED", "ESCALATED"].includes(i.status),
  );
  let notes = data().notifications || [];
  return `${pageHead("Safety alerts", "Only verified or escalated incidents are presented as active safety alerts.")}<div class="offline-banner"><strong>Notification delivery:</strong> In Sandbox mode, registered guest numbers receive SMS in the Africa’s Talking simulator. “Submitted to provider” confirms Sandbox acceptance, not delivery to a real handset. Voice entries remain simulated; browser push is not enabled.</div>${list.map((i) => `<div class="big-alert"><h3>${esc(i.severity)} · ${esc(i.type)} · ${esc(i.id)}</h3><p><b>Location:</b> ${esc(i.park)}, ${esc(i.zone)}<br>${esc(i.description)}<br><b>Action:</b> Follow local ranger or lodge instructions. Contact reception or a trained responder for help.</p><div class="helper">Verified by ${esc(i.verifiedBy || "authorized responder")} · ${new Date(i.updatedAt || i.createdAt).toLocaleString()}</div><button class="btn btn-outline btn-small" data-action="ack" data-id="${esc(i.id)}">Acknowledge alert</button></div>`).join("") || '<div class="card empty">No verified active alerts.</div>'}<article class="card" style="margin-top:14px"><div class="card-head"><div><div class="card-title">Notification activity</div><div class="card-sub">Delivery status records from the integration adapter</div></div></div>${notes.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Channel</th><th>Incident</th><th>Recipients</th><th>Delivery</th><th>Queued at</th></tr></thead><tbody>${notes.map((n) => `<tr><td>${n.channel}${n.simulated ? '<div class="small-muted">Simulator</div>' : ""}</td><td>${esc(n.incidentId)}</td><td>${esc(n.recipients?.join(", ") || "None configured")}</td><td>${badge(n.status)}</td><td>${new Date(n.createdAt).toLocaleString()}</td></tr>`).join("")}</tbody></table></div>` : '<div class="empty">No notification records yet. Verifying an incident creates simulator delivery records.</div>'}</article>`;
}

function sosPage() {
  let list = scopeByPark(sosList(), "sos"),
    canAct = ["admin", "ranger", "lodge", "security"].includes(state.role);
  return `${pageHead("Emergency response", "Track assistance requests and record each responder handoff.", `<button class="btn btn-danger" data-action="sos">＋ Request assistance</button>`)}<div class="offline-banner"><strong>Coordination support only.</strong> WildGuard does not replace official emergency services, UWA systems, trained rangers, or medical responders. Offline SOS requests remain on this device until synchronized.</div><article class="card table-wrap"><table class="table"><thead><tr><th>Request</th><th>Guest / reporter</th><th>Location</th><th>Category</th><th>Channel</th><th>Status</th><th>Response</th></tr></thead><tbody>${list
    .map(
      (s) =>
        `<tr><td class="main-cell">${esc(s.id)}<div class="small-muted">${new Date(s.createdAt).toLocaleString()}</div></td><td>${esc(s.name)}</td><td>${esc(s.park)}<div class="small-muted">${esc(s.zone)}</div></td><td>${esc(s.category)}</td><td>${esc(s.channel)}</td><td>${badge(s.status)}</td><td>${
          canAct && !["CLOSED", "ASSISTANCE_COMPLETED"].includes(s.status)
            ? `<select class="field filter sos-status" data-id="${esc(s.id)}"><option>${esc(s.status)}</option>${[
                "ACKNOWLEDGED",
                "ASSIGNED",
                "RESPONDING",
                "ASSISTANCE_COMPLETED",
                "CLOSED",
              ]
                .filter((x) => x !== s.status)
                .map((x) => `<option>${x}</option>`)
                .join("")}</select>`
            : esc(s.notes || "—")
        }</td></tr>`,
    )
    .join(
      "",
    )}</tbody></table>${list.length ? "" : '<div class="empty">No SOS requests.</div>'}</article><p class="helper" style="margin-top:12px">For Deaf guests, lodge staff may configure a physical reception assistance procedure. The software can notify designated staff; it cannot physically alert a guest at their door.</p>`;
}

function guestRegistrationCard() {
  const parks = allParks();
  const selectedPark = parks.includes(state.park) ? state.park : parks[0] || "";
  const parkZones = allZonesForPark(selectedPark);
  const lodgingZones = parkZones.filter((z) => z.type === "lodge");
  const choices = lodgingZones.length ? lodgingZones : parkZones;
  return `<article class="card">
    <div class="card-title">Register a tourist &amp; allocate room</div>
    <div class="card-sub">Assign the guest's lodging zone so nearby Deaf/HoH safety alerts can reach lodge staff.</div>
    <div class="grid-main" style="margin-top:14px">
      <div>
        <div class="form-group"><label>Guest name</label>
          <input id="g-name" class="field" placeholder="Full name"></div>
        <div class="form-group" style="margin-top:10px"><label>Park</label>
          <select id="g-park" class="field">${parks.map((p) => `<option value="${esc(p)}" ${p === selectedPark ? "selected" : ""}>${esc(p)}</option>`).join("")}</select></div>
        <div class="form-group" style="margin-top:10px"><label>Room number</label>
          <input id="g-room" class="field" placeholder="e.g. 10"></div>
        <div class="form-group" style="margin-top:10px"><label>Contact (optional)</label>
          <input id="g-contact" class="field" placeholder="+256…"></div>
        <div class="form-group" style="margin-top:10px"><label>Lodging zone</label>
          <select id="g-lodging-zone" class="field"><option value="">Choose lodging zone</option>${choices.map((z) => `<option value="${esc(z.zone)}">${esc(z.zone)}</option>`).join("")}</select></div>
        <div class="form-group" style="margin-top:10px">
          <label style="display:flex; align-items:center; gap:8px"><input type="checkbox" id="g-deaf"> Deaf / hard of hearing (needs physical alert)</label>
        </div>
      </div>
      <div>
        <label style="display:block;margin-bottom:6px">Days allocated a room</label>
        ${dayCalendarHTML(new Date(), new Set())}
        <button class="btn btn-primary" style="margin-top:12px" data-action="register-guest">Register tourist</button>
      </div>
    </div>
  </article>`;
}

function stayCalendarCard(guest) {
  const booked = new Set(guest.days || []);
  return `<article class="card">
    <div class="card-title">Your room allocation calendar</div>
    <div class="card-sub">Room ${esc(guest.room || "—")} · ${esc(guest.park || "—")}</div>
    ${dayCalendarHTML(new Date(), booked, /*readOnly*/ true)}
    <div class="helper">Highlighted dates are the days the lodge has assigned you this room. Contact reception for changes.</div>
  </article>`;
}

// Simple month grid; returns clickable cells (not readOnly) or highlighted (readOnly)
function dayCalendarHTML(base, selectedSet, readOnly = false) {
  const y = base.getFullYear(),
    m = base.getMonth();
  const first = new Date(y, m, 1);
  const startDow = first.getDay();
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < startDow; i++)
    cells.push('<div class="cal-cell empty"></div>');
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const sel = selectedSet.has(iso);
    cells.push(
      `<div class="cal-cell${sel ? " selected" : ""}" data-day="${iso}"${readOnly ? "" : ` data-action="toggle-day"`}>${d}</div>`,
    );
  }
  return `<div class="calendar">
    <div class="cal-head">${first.toLocaleString(undefined, { month: "long", year: "numeric" })}</div>
    <div class="cal-grid cal-dow">${["S", "M", "T", "W", "T", "F", "S"].map((x) => `<div class="cal-cell dow">${x}</div>`).join("")}</div>
    <div class="cal-grid">${cells.join("")}</div>
  </div>`;
}

function guestAccountabilitySnapshot(guests, checkins, doorKnocks) {
  const rows = guests.map((guest) => {
    const guestCheckins = checkins
      .filter((c) => c.guestId === guest.id || (c.park === guest.park && c.room === guest.room))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const latestCheckin = guestCheckins[0] || null;
    const latestSafe = guestCheckins.find((c) => c.status === "I AM SAFE") || null;
    const guestTasks = doorKnocks
      .filter((task) => task.guestId === guest.id)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const pendingDoorKnock = guestTasks.some((task) => task.status === "PENDING");
    const latestTask = guestTasks[0] || null;
    const safeAfterLatestTask = latestSafe &&
      (!latestTask || new Date(latestSafe.createdAt) >= new Date(latestTask.createdAt));
    const needsHelp = latestCheckin?.status === "NEED_HELP";
    const accounted = Boolean(safeAfterLatestTask && !pendingDoorKnock && !needsHelp);
    const status = needsHelp && pendingDoorKnock
      ? "NEED HELP · DOOR-KNOCK PENDING"
      : needsHelp ? "NEED HELP"
        : pendingDoorKnock ? "DOOR-KNOCK PENDING"
          : accounted ? "SAFE"
            : "UNACKNOWLEDGED";
    const priority = needsHelp ? 0 : pendingDoorKnock ? 1 : accounted ? 3 : 2;
    return { guest, latestCheckin, status, priority, accounted, pendingDoorKnock, needsHelp };
  }).sort((a, b) => a.priority - b.priority ||
    String(a.guest.room || "").localeCompare(String(b.guest.room || ""), undefined, { numeric: true }) ||
    String(a.guest.name || "").localeCompare(String(b.guest.name || "")));
  const pendingGuests = rows.filter((row) => row.pendingDoorKnock).length;
  const accountedGuests = rows.filter((row) => row.accounted).length;
  const unacknowledgedGuests = rows.filter((row) => row.status.includes("UNACKNOWLEDGED")).length;
  const needsHelpGuests = rows.filter((row) => row.needsHelp).length;
  const summary = `<div class="accountability-summary"><strong>Accounted for: ${accountedGuests} / ${rows.length} guests</strong><span>${pendingGuests} priority door-knock${pendingGuests === 1 ? "" : "s"} pending</span><span>${unacknowledgedGuests} unacknowledged</span>${needsHelpGuests ? `<span class="accountability-needs-help">${needsHelpGuests} need help</span>` : ""}</div>`;
  const tableRows = rows.map(({ guest, latestCheckin, status }) => {
    const statusClass = status.includes("NEED HELP") || status.includes("PENDING")
      ? "accountability-priority"
      : status === "SAFE" ? "accountability-safe" : "accountability-unacknowledged";
    return `<tr>
      <td>${esc(guest.room || "—")}</td>
      <td>${esc(guest.name || "—")}</td>
      <td>${guest.accessibility ? '<span class="badge HIGH">Deaf / HoH</span>' : "—"}</td>
      <td><span class="accountability-status ${statusClass}">${esc(status)}</span></td>
      <td>${esc(guest.park || "—")}</td>
      <td>${latestCheckin ? new Date(latestCheckin.createdAt).toLocaleString() : "No check-in yet"}</td>
    </tr>`;
  }).join("");
  return { summary, tableRows, guestsCount: rows.length };
}

function checkinPage() {
  const all = data().checkins || [];
  const guests = data().guests || [];

  // Admin & lodge manager: tourist records only + registration form
  if (["admin", "lodge"].includes(state.role)) {
    const accountability = guestAccountabilitySnapshot(
      guests,
      all,
      data().doorKnocks || [],
    );
    return `${pageHead("Tourist check-ins", "Registered tourists and their safety status. Register a new tourist and allocate a room below.")}
      <div id="guest-accountability-summary">${accountability.summary}</div>
      <article class="card table-wrap" style="margin-top:14px">
        <div class="card-head"><div><div class="card-title">Room accountability</div>
        <div class="card-sub">Priority order: help requests, pending physical door-knocks, unacknowledged guests, then safe.</div></div></div>
        <table class="table"><thead><tr>
          <th>Room</th><th>Guest</th><th>Accessibility</th><th>Safety status</th><th>Park</th><th>Last check-in</th>
        </tr></thead><tbody id="guest-accountability-rows">${accountability.tableRows}</tbody></table>
        <div id="guest-accountability-empty" class="empty" ${accountability.guestsCount ? "hidden" : ""}>No tourists registered yet.</div>
      </article>
      ${guestRegistrationCard()}`;
  }

  // Guest view: calendar + self check-in
  if (isGuest()) {
    const guest =
      (data().guests || []).find((g) => g.id === state.guestId) || {};
    const myCheckins = all.filter(
      (c) => c.guestId === state.guestId || c.room === guest.room,
    );
    return `${pageHead("Safety check-in", "Confirm your safety and review the days you are allocated a room.")}
      ${stayCalendarCard(guest)}
      <div class="grid-main" style="margin-top:14px">
        <article class="card"><div class="card-title">Your status</div>
          <p class="card-sub">Your check-in is recorded in this shared demonstration workspace.</p>
          <div class="actions" style="margin-top:17px">
            <button class="btn btn-primary" data-action="checkin">✓ I AM SAFE</button>
            <button class="btn btn-danger" data-action="needhelp">I NEED HELP</button>
          </div>
        </article>
        <article class="card"><div class="card-title">Recent check-ins</div>
          <table class="table"><thead><tr><th>Reference</th><th>Status</th><th>Recorded</th></tr></thead>
          <tbody>${myCheckins
            .map(
              (x) => `<tr>
            <td>${esc(x.id)}</td>
            <td>${x.status === "I AM SAFE" ? '<span class="badge">SAFE</span>' : '<span class="badge HIGH">NEEDS HELP</span>'}</td>
            <td>${new Date(x.createdAt).toLocaleString()}</td>
          </tr>`,
            )
            .join("")}</tbody></table>
          ${myCheckins.length ? "" : '<div class="empty">No check-ins recorded yet.</div>'}
        </article>
      </div>`;
  }

  // Other staff (ranger / security): keep prior behavior
  const rows = scopeByPark(all, "checkins");
  return `${pageHead("Safety check-in", "Confirm status and request help.")}
    <article class="card table-wrap"><table class="table"><thead><tr>
      <th>Reference</th><th>User</th><th>Status</th><th>Zone</th><th>Channel</th><th>Recorded</th>
    </tr></thead><tbody>${rows
      .map(
        (x) => `<tr>
      <td>${esc(x.id)}</td><td>${esc(x.user)}</td>
      <td>${x.status === "I AM SAFE" ? '<span class="badge">SAFE</span>' : '<span class="badge HIGH">NEEDS HELP</span>'}</td>
      <td>${esc(x.zone)}</td><td>${esc(x.channel)}</td>
      <td>${new Date(x.createdAt).toLocaleString()}</td></tr>`,
      )
      .join("")}</tbody></table>
    </article>`;
}

function rewardsPage() {
  let list = data().rewards || [],
    can = ["admin", "lodge"].includes(state.role),
    mode = data().mode || "simulator",
    sent = list.filter((x) => ["SENT", "SIMULATED"].includes(x.status)).length;
  const banner =
    mode === "live"
      ? "<strong>Live airtime mode.</strong> Verified reports dispatch real UGX airtime through Africa’s Talking. Check each transaction status before treating a reward as delivered."
      : mode === "sandbox"
        ? "<strong>AT Sandbox mode.</strong> Verified reports dispatch through Africa’s Talking Sandbox; airtime lands in the simulator, not on a real handset."
        : "<strong>Simulator mode.</strong> Rewards are recorded for demonstration only; no airtime was transferred.";
  return `${pageHead("Community rewards", "Airtime goes to whoever reported the incident — community member, guest, guide, or staff — once it is verified.", can && incidents().some((i) => i.status === "VERIFIED") ? '<button class="btn btn-primary" data-action="reward">◇ Record review</button>' : "")}<div class="offline-banner">${banner}</div>${stats(
    [
      ["Transactions", list.length, "All recorded airtime rewards", "◇"],
      ["Dispatched", sent, "Sent or simulated", "↗"],
      [
        "Eligible reports",
        incidents().filter((x) => x.status === "VERIFIED").length,
        "Verification is required",
        "✓",
      ],
      ["Default amount", `UGX ${Number(list[0]?.amount || 5000).toLocaleString()}`, "Set with AT_AIRTIME_REWARD_AMOUNT", "⚙"],
    ],
  )}<article class="card table-wrap"><table class="table"><thead><tr><th>Reference</th><th>Reporter</th><th>Airtime phone</th><th>Verified report</th><th>Reward</th><th>Status</th><th>Date</th><th>Actions</th></tr></thead><tbody>${list.map((x) => `<tr><td>${esc(x.reference || x.id)}</td><td>${esc(x.reporter)}</td><td>${esc(x.phone || "—")}</td><td>${esc(x.incidentId)}</td><td>${Number(x.amount).toLocaleString()} ${esc(x.currency)}</td><td>${badge(x.status)}${x.error ? `<div class="small-muted">${esc(x.error)}</div>` : ""}</td><td>${new Date(x.createdAt).toLocaleString()}</td><td>${!["SENT", "SIMULATED"].includes(x.status) && can ? `<button class="btn btn-primary btn-small" data-action="approve-reward" data-id="${esc(x.id)}">Approve &amp; Dispatch</button>` : ""}</td></tr>`).join("")}</tbody></table>${list.length ? "" : '<div class="empty">No reward transactions yet. Verify an incident to send airtime to its reporter.</div>'}</article>`;
}

function accessPage() {
  const guest = isGuest()
    ? (data().guests || []).find((g) => g.id === state.guestId) || {}
    : null;
  const guestZones = guest ? allZonesForPark(guest.park) : [];
  const guestLodges = guestZones.filter((z) => z.type === "lodge");
  const guestLodgingChoices = guestLodges.length ? guestLodges : guestZones;
  let opts = [
    [
      "deaf",
      "Deaf / hard-of-hearing visual-first alerts",
      "Strengthen alert borders, contrast, and pulse animation on critical notices. No sound is required.",
    ],
    [
      "contrast",
      "High contrast",
      "Increase contrast across text, borders, and controls.",
    ],
    [
      "large",
      "Large text",
      "Use a larger text scale throughout the interface.",
    ],
    ["motion", "Reduced motion", "Reduce interface transitions and movement."],
  ];
  const guestProfile = guest ? `<article class="card" style="margin-bottom:14px"><div class="card-title">Tell lodge staff about your access needs</div><p class="card-sub">This is shared with lodge staff and helps create a physical door-knock task when a verified hazard is within 5 km of your lodging.</p><div class="form-group" style="margin-top:12px"><label style="display:flex;align-items:center;gap:9px"><input id="guest-deaf-profile" type="checkbox" ${guest.accessibility ? "checked" : ""}> I am Deaf or hard of hearing</label></div><div class="form-group" style="margin-top:12px"><label for="guest-lodging-zone">My lodging zone</label><select id="guest-lodging-zone" class="field"><option value="">Choose your lodge or lodging zone</option>${guestLodgingChoices.map((z) => `<option value="${esc(z.zone)}" ${z.zone === guest.lodgingZone ? "selected" : ""}>${esc(z.zone)}</option>`).join("")}</select></div><button class="btn btn-primary" style="margin-top:12px" data-action="save-guest-accessibility">Save profile for lodge staff</button><div class="helper" style="margin-top:8px">Your profile currently ${guest.accessibility ? "tells staff that you need visual alerts and nearby physical assistance." : "does not list Deaf/HoH access needs."}</div></article>` : "";
  const visibleOpts = isGuest() ? opts.filter(([key]) => key !== "deaf") : opts;
  return `${pageHead("Accessibility profile", "Configure clear, visual-first safety information for this device.")}${guestProfile}<article class="card"><div class="card-title">Notification and display preferences</div>${visibleOpts.map(([key, title, desc]) => `<div class="setting-row"><div><div class="row-title">${title}</div><div class="row-meta">${desc}</div></div><input class="toggle access-toggle" aria-label="${title}" type="checkbox" data-key="${key}" ${state.access[key] ? "checked" : ""}></div>`).join("")}</article><article class="card" style="margin-top:14px"><div class="card-title">Visual emergency preview</div><div class="big-alert" style="margin-top:14px"><h3>⚠ HIGH · Wildlife near Kasenyi Track</h3><p>Elephants have been verified near the southern junction. Avoid the track and follow ranger instructions. Ask lodge reception for assistance.</p><button class="btn btn-outline btn-small" data-action="ack">Acknowledge</button> <button class="btn btn-danger btn-small" data-page="SOS">Request assistance</button></div><div class="helper">SMS can provide readable alert details. Voice is never the only channel. Lodge staff must follow a configured physical assistance process when a guest requests it.</div></article>`;
}

function messagesPage() {
  const notes = (data().notifications || []).filter(
    (n) => ["SMS", "VOICE"].includes(n.channel) || n.status === "SIMULATED",
  );
  const inbound = (data().smsLog || []).filter((s) => s.from && s.text && s.type !== "delivery_callback");
  const maskedTargets = (note) => (note.providerResults || []).map((result) => {
    const to = String(result.to || "");
    const apiCode = result.result?.SMSMessageData?.Recipients?.[0]?.statusCode;
    return `${to ? `••••${to.slice(-4)}` : "recipient"}${apiCode ? ` · API ${apiCode}` : ""}`;
  }).join(", ");
  return `${pageHead("Messages", "Records received through Africa’s Talking. Read-only — this is an audit view of what the provider actually returned.")}
  <div class="offline-banner"><strong>Submission is not delivery:</strong> SMS status <b>SUBMITTED_TO_PROVIDER</b> means Africa’s Talking accepted the message for routing; it does not confirm that the recipient saw it. A delivery receipt appears when the SMS Delivery Reports callback is configured and reaches this server. Sandbox SMS appears in a logged-in simulator session, not on a real handset.</div>
  <article class="card"><div class="card-title">Outbound (SMS + Voice)</div>
    ${notes.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Channel</th><th>To / recipients</th><th>Submission</th><th>Delivery receipt</th><th>Recorded</th></tr></thead><tbody>${notes.map((n) => `<tr><td>${esc(n.channel)}${n.simulated ? '<div class="small-muted">Sandbox</div>' : ""}</td><td>${esc((n.recipients || []).join(", ") || n.to || "—")}${maskedTargets(n) ? `<div class="small-muted">${esc(maskedTargets(n))}</div>` : ""}</td><td>${badge(n.status)}</td><td>${n.channel === "SMS" ? esc(n.deliveryStatus || (n.status === "SUBMITTED_TO_PROVIDER" || n.status === "PARTIALLY_SUBMITTED" ? "Awaiting delivery report" : "—")) : "—"}</td><td>${new Date(n.createdAt).toLocaleString()}</td></tr>`).join("")}</tbody></table></div>` : '<div class="empty">No outbound records yet. Verifying an incident creates one; sending an SMS/Voice from Integration creates another.</div>'}
  </article>
  <article class="card" style="margin-top:14px"><div class="card-title">Inbound SMS</div>
    ${inbound.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>From</th><th>Message</th><th>Received</th></tr></thead><tbody>${inbound.map((s) => `<tr><td>${esc(s.from)}</td><td>${esc(s.text)}</td><td>${new Date(s.at).toLocaleString()}</td></tr>`).join("")}</tbody></table></div>` : '<div class="empty">No inbound SMS.</div>'}
  </article>
  <article class="card" style="margin-top:14px"><div class="card-head"><div><div class="card-title">USSD activity and guest feedback</div><div class="card-sub">Each row shows what the person entered, WildGuard’s exact reply, and whether a record was saved. This table refreshes automatically.</div></div></div>
    <div id="ussd-activity-table">${ussdActivityTable(data().ussdActivity || [], data().checkins || [], data().sos || [], data().incidents || [])}</div>
  </article>`;
}

function ussdActivityTable(activity, checkins, sos, incidents) {
  const rows = [...(activity || [])];
  const loggedRecords = new Set(rows.map((item) => item.recordId).filter(Boolean));
  const savedRecords = [
    ...(checkins || []).filter((item) => item.channel === "USSD").map((item) => ({
      id: `saved-checkin-${item.id}`, recordId: item.id, sessionId: "", phoneNumber: item.user,
      source: "Saved USSD record", stage: "Guest check-in", input: item.room ? `Room ${item.room}` : "SAFE check-in",
      response: "SAFE check-in saved to WildGuard. The original callback reply was not archived.",
      outcome: `${item.status} · ${item.id}`, createdAt: item.createdAt,
    })),
    ...(sos || []).filter((item) => item.channel === "USSD").map((item) => ({
      id: `saved-sos-${item.id}`, recordId: item.id, sessionId: "", phoneNumber: item.name,
      source: "Saved USSD record", stage: "SOS request", input: item.room ? `Room ${item.room}` : item.category,
      response: "SOS request saved to WildGuard. The original callback reply was not archived.",
      outcome: `${item.status} · ${item.id}`, createdAt: item.createdAt,
    })),
    ...(incidents || []).filter((item) => item.channel === "USSD").map((item) => ({
      id: `saved-incident-${item.id}`, recordId: item.id, sessionId: "", phoneNumber: item.reporter,
      source: "Saved USSD record", stage: "Incident report", input: `${item.type} · ${item.zone || item.park || "location not set"}`,
      response: "Incident report saved and queued for verification. The original callback reply was not archived.",
      outcome: `${item.status} · ${item.id}`, createdAt: item.createdAt,
    })),
  ].filter((item) => !loggedRecords.has(item.recordId));
  rows.push(...savedRecords);
  rows.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const visibleRows = rows.slice(0, 100);
  return visibleRows.length
    ? `<div class="table-wrap"><table class="table ussd-activity-table"><thead><tr><th>Time</th><th>Source / step</th><th>Phone / guest</th><th>Input</th><th>WildGuard reply</th><th>Recorded outcome</th></tr></thead><tbody>${visibleRows.map((item) => `<tr><td>${new Date(item.createdAt).toLocaleString()}</td><td>${esc(item.source || "Africa’s Talking")}<div class="small-muted">${esc(item.stage || "")}</div></td><td>${esc(item.phoneNumber || "—")}</td><td>${esc(item.input || "—")}</td><td><span class="ussd-response-tag">${esc(item.response || "—").replaceAll("\n", "<br>")}</span></td><td>${esc(item.outcome || "—")}</td></tr>`).join("")}</tbody></table></div>`
    : '<div class="empty">No USSD activity yet. When someone submits a menu choice, this table will show their input and the reply sent back. A completed SAFE check-in will say “SAFE check-in recorded” here.</div>';
}

function integrationPage() {
  return `${pageHead("Africa’s Talking channels", "Use Sandbox callbacks or configure Live SMS and Voice APIs.")}<div class="offline-banner"><strong>Know which environment is active.</strong> AT Sandbox USSD/SMS use the AT web or Android simulator, not real handset delivery. Africa’s Talking currently reports Voice Sandbox is not operational; use the browser voice preview or an approved live Voice test number for an actual phone call.</div><article class="card"><div class="card-head"><div><div class="card-title">Server integration status</div><div class="card-sub">Credentials stay on the server; this page displays configuration status only.</div></div><button class="btn btn-outline btn-small" data-action="at-refresh">Refresh</button></div><div id="at-status"><div class="helper">Loading integration configuration…</div></div><div class="form-group" style="margin-top:14px"><label for="live-control-token">Live action token</label><input id="live-control-token" class="field" type="password" autocomplete="off" placeholder="Enter AT_LIVE_CONTROL_TOKEN"><span class="helper">Kept in this tab memory only; required for live sends and configured automatic alerts.</span></div></article><div class="grid-main" style="margin-top:14px"><article class="card"><div class="card-head"><div><div class="card-title">USSD simulator</div><div class="card-sub">Local test tool; AT USSD callbacks use the same menu handler.</div></div></div><div class="form-group"><label>Demo phone number</label><input id="ussd-phone" class="field" placeholder="+2567XXXXXXXX"></div><div id="ussd-log" class="ussd-log" aria-live="polite"><div class="ussd-message">Welcome. Start a session to see the WildGuard menu.</div></div><div class="actions" style="margin-top:12px"><input id="ussd-choice" class="field" style="max-width:90px" inputmode="numeric" placeholder="Choice"><button class="btn btn-primary" data-action="ussd-send">Send</button><button class="btn btn-outline" data-action="ussd-reset">Restart</button></div></article><article class="card"><div class="card-head"><div><div class="card-title">Inbound SMS command simulator</div><div class="card-sub">The public /callbacks/sms/incoming webhook accepts Africa’s Talking form posts.</div></div></div><div class="form-group"><label>Sender number</label><input id="sms-from" class="field" placeholder="+2567XXXXXXXX"></div><div class="form-group" style="margin-top:10px"><label>Message</label><input id="sms-text" class="field" placeholder="VERIFY WG-2402"></div><button class="btn btn-primary" style="margin-top:11px" data-action="sms-send">Simulate inbound SMS</button><div id="sms-reply" class="helper" style="margin-top:12px"></div><p class="helper">For AT Sandbox two-way SMS, configure its incoming-message callback and set <code>AT_AUTO_REPLY=true</code> on the server to send the command reply back into its simulator.</p></article></div><div class="grid-main"><article class="card"><div class="card-title">Send an Africa’s Talking SMS</div><p class="card-sub">Sandbox messages go to the simulator; Live messages can reach real phones and may incur charges.</p><form id="at-sms-form"><div class="form-group" style="margin-top:12px"><label>Recipient number, international format</label><input class="field" name="to" placeholder="+2567XXXXXXXX" required></div><div class="form-group" style="margin-top:10px"><label>Approved sender ID / shortcode (if assigned)</label><input class="field" name="from" maxlength="20" placeholder="Optional; use only an AT-approved sender"></div><div class="form-group" style="margin-top:10px"><label>Message</label><textarea class="field" name="message" maxlength="500" required>WildGuard demo alert: test message only.</textarea></div><button class="btn btn-primary" style="margin-top:11px">Send using configured AT mode</button></form><div id="at-sms-result" class="helper" style="margin-top:10px"></div></article><article class="card"><div class="card-title">Voice demo</div><p class="card-sub">Preview speech on this device or place a live test call to an authorized number.</p><button class="btn btn-outline" data-action="voice-preview">▶ Play browser voice preview</button><p class="helper">This preview uses the device’s built-in speech engine. It is not an Africa’s Talking call.</p><form id="at-voice-form"><div class="form-group" style="margin-top:12px"><label>Handset number (E.164)</label><input class="field" name="to" placeholder="+2567XXXXXXXX" required></div><div class="form-group" style="margin-top:10px"><label>Spoken safety message</label><textarea class="field" name="message" maxlength="500">WildGuard safety alert. Please check your safety instructions and contact lodge reception if you need help.</textarea></div><button class="btn btn-danger" style="margin-top:11px">Place configured live Voice call</button></form><div id="at-voice-result" class="helper" style="margin-top:10px"></div></article></div><article class="card" style="margin-top:14px"><div class="card-title">Connect the Africa’s Talking simulator</div><ol class="helper" style="line-height:1.9"><li>Run this server and expose it at a public HTTPS URL so Africa’s Talking can reach its webhooks.</li><li>In your AT Sandbox app, set the USSD channel callback to the displayed USSD URL; set the two-way SMS incoming callback to the SMS URL.</li><li>Use the AT web/Android simulator and its registered virtual numbers. USSD reports and SMS commands write to this same dashboard database.</li><li>For a real handset, use an approved Uganda live USSD code/shortcode and real SMS service. This may involve provider approval and charges.</li><li>For real Voice calls, request/configure an AT Voice test number, switch server mode to live, and use only a handset whose owner agreed to the test.</li></ol><p class="helper">USSD/SMS callback traffic requires cellular service in deployment. Sandbox simulator interaction uses the AT simulator rather than delivering messages to a handset.</p></article>`;
}

function render() {
  layout();
  let c = $("#content");
  if (!c) return;
  let views = {
    Overview: dashboard,
    Incidents: incidentsPage,
    "Safety map": mapPage,
    Alerts: alertsPage,
    SOS: sosPage,
    "Check-in": checkinPage,
    Rewards: rewardsPage,
    Accessibility: accessPage,
    Messages: messagesPage,
    Integration: integrationPage,
  };
  c.innerHTML = (views[state.page] || dashboard)();
  disableNativeValidation(c);
  wire();
  checkDeafAlerts();
}

function wire() {
  $("#g-park")?.addEventListener("change", (e) => {
    const zones = allZonesForPark(e.target.value);
    const lodgingZones = zones.filter((z) => z.type === "lodge");
    const choices = lodgingZones.length ? lodgingZones : zones;
    $("#g-lodging-zone").innerHTML = `<option value="">Choose lodging zone</option>${choices.map((z) => `<option value="${esc(z.zone)}">${esc(z.zone)}</option>`).join("")}`;
  });
  $("#search")?.addEventListener("input", (e) => {
    state.search = e.target.value;
    const pos = e.target.selectionStart;
    render();
    $("#search")?.focus();
    $("#search")?.setSelectionRange(pos, pos);
  });
  $("#ifilter")?.addEventListener("change", (e) => {
    state.incidentFilter = e.target.value;
    render();
  });
  document.querySelectorAll(".access-toggle").forEach(
    (x) =>
      (x.onchange = () => {
        state.access[x.dataset.key] = x.checked;
        localStorage.wgAccess = JSON.stringify(state.access);
        render();
      }),
  );
  document.querySelectorAll(".sos-status").forEach(
    (x) =>
      (x.onchange = async () => {
        try {
          await q("/api/sos/update", {
            method: "POST",
            body: JSON.stringify({
              id: x.dataset.id,
              status: x.value,
              actor: roleNames[state.role],
            }),
          });
          toast("Response status recorded.");
          refresh();
        } catch (e) {
          sayErr(e);
        }
      }),
  );
  $("#mapPark")?.addEventListener("change", (e) => {
    state.mapParkForGuest = e.target.value;
    render();
  });
  $("#mapZone")?.addEventListener("change", (e) => {
    state.mapZone = e.target.value;
    render();
  });
  $("#mapStatus")?.addEventListener("change", (e) => {
    state.mapStatus = e.target.value;
    render();
  });
  if (state.page === "Integration") {
    const tokenField = $("#live-control-token");
    if (tokenField) {
      tokenField.value = state.liveControlToken;
      tokenField.oninput = (e) => {
        state.liveControlToken = e.target.value;
      };
    }
    loadAtStatus();
    $("#at-sms-form")?.addEventListener("submit", sendAtSms);
    $("#at-voice-form")?.addEventListener("submit", sendAtVoice);
  }
}
function modal(title, content) {
  document.body.classList.add("modal-open");
  modal._prevFocus = document.activeElement;
  $("#modal-root").innerHTML =
    `<div class="modal-backdrop" id="backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><h2 id="modal-title">${title}</h2><button class="x" data-close aria-label="Close">✕</button></div>${content}</section></div>`;
  disableNativeValidation($("#modal-root"));
  $("#backdrop").onclick = (e) => {
    if (e.target.id === "backdrop") closeModal();
  };
  $("[data-close]").onclick = closeModal;
  const focusable = () =>
    [
      ...document.querySelectorAll(
        ".modal button, .modal input, .modal select, .modal textarea, .modal a[href]",
      ),
    ].filter((x) => !x.disabled);
  const first = focusable()[0];
  if (first) setTimeout(() => first.focus(), 30);
  $(".modal").addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const f = focusable();
    if (!f.length) return;
    const a = f[0],
      z = f[f.length - 1];
    if (e.shiftKey && document.activeElement === a) {
      e.preventDefault();
      z.focus();
    } else if (!e.shiftKey && document.activeElement === z) {
      e.preventDefault();
      a.focus();
    }
  });
}
function closeModal() {
  document.body.classList.remove("modal-open");
  $("#modal-root").innerHTML = "";
  try {
    modal._prevFocus?.focus();
  } catch {}
}
function parkSelectHTML(name, selected = "") {
  const parks = [
    ...new Set((data().zones || []).map((z) => z.park).filter(Boolean)),
  ];
  if (!parks.length)
    return `<select class="field" name="${name}" disabled><option value="">No parks configured</option></select>`;
  return `<select class="field" name="${name}">${parks.map((p) => `<option ${p === selected ? "selected" : ""}>${esc(p)}</option>`).join("")}</select>`;
}
function reportModal() {
  const isPublic = !state.user;
  const zones = data().zones || [],
    parks = [...new Set(zones.map((z) => z.park).filter(Boolean))],
    park = state.park || parks[0] || "",
    noZones = !zones.length,
    myGuest = (data().guests || []).find((g) => g.id === state.guestId);
  const zoneOptions = zones
    .filter((z) => z.park === park)
    .map((z) => `<option>${esc(z.zone)}</option>`)
    .join("");
  modal(
    "Report a safety incident",
    `${isPublic ? '<div class="offline-banner"><strong>No account needed.</strong> Add your name and phone so a responder can verify the report and send your airtime reward.</div>' : ""}${noZones ? '<div class="offline-banner"><strong>No zones configured.</strong> Ask the administrator to set up <code>config/zones.json</code>.</div>' : ""}<form id="report-form"><div class="form-grid"><div class="form-group"><label>Report type *</label><select name="type" class="field" required><option>Dangerous wildlife encounter</option><option>Wildlife near lodge</option><option>Wildlife near settlement</option><option>Dangerous road crossing</option><option>Trail obstruction</option><option>Flooding</option><option>Damaged infrastructure</option><option>Environmental hazard</option><option>General emergency</option><option>Wildlife sighting</option></select></div><div class="form-group"><label>Severity</label><select name="severity" class="field"><option>MEDIUM</option><option>LOW</option><option>HIGH</option><option>CRITICAL</option></select></div><div class="form-group"><label>Park *</label>${parkSelectHTML("park", park).replace("<select ", '<select id="park-select" ')}</div><div class="form-group"><label>Zone *</label><select name="zone" id="zone-select" class="field" required ${noZones ? "disabled" : ""}>${zoneOptions || '<option value="">No zones</option>'}</select></div><div class="form-group"><label>Wildlife species, if known</label><input name="species" class="field" placeholder="e.g. elephant"></div><div class="form-group"><label>${isPublic ? "Your name *" : "Reporter display name"}</label><input name="reporter" class="field" ${isPublic ? "required" : ""}></div><div class="form-group"><label>Your phone for airtime reward${isPublic ? " *" : ""}</label><input name="reporterPhone" class="field" type="tel" placeholder="+2567XXXXXXXX" value="${esc(state.user?.phone || myGuest?.contact || "")}" ${isPublic ? "required" : ""}><span class="helper">${isPublic ? "Required so we can send airtime when a responder verifies your report." : "Anyone who reports receives airtime when a responder verifies it. Leave blank to use your account phone."}</span></div><div class="form-group full"><label>Description *</label><textarea name="description" class="field" required maxlength="1000" placeholder="What did you observe? Share practical details without approaching wildlife."></textarea><span class="helper">Do not approach animals or enter restricted areas to collect evidence.</span></div><div class="form-group full"><label>Location permission</label><button type="button" class="btn btn-outline btn-small" id="gps-btn">⌖ Use my location</button><span class="helper" id="gps-note">Optional. Uses device GPS only after you grant permission.</span><input type="hidden" name="lat"><input type="hidden" name="lng"></div></div><div class="form-actions"><button type="button" class="btn btn-outline" data-close>Cancel</button><button class="btn btn-primary" type="submit" ${noZones ? "disabled" : ""}>Save report</button></div></form>`,
  );
  $("#park-select").onchange = () => {
    $("#zone-select").innerHTML =
      zones
        .filter((z) => z.park === $("#park-select").value)
        .map((z) => `<option>${esc(z.zone)}</option>`)
        .join("") || '<option value="">No zones</option>';
  };
  $("#gps-btn").onclick = () => {
    if (!navigator.geolocation) {
      $("#gps-note").textContent = "GPS is not available on this device.";
      return;
    }
    $("#gps-note").textContent = "Requesting location permission…";
    navigator.geolocation.getCurrentPosition(
      (p) => {
        $("[name=lat]").value = p.coords.latitude;
        $("[name=lng]").value = p.coords.longitude;
        $("#gps-note").textContent = "Location added to this report.";
      },
      (e) =>
        ($("#gps-note").textContent =
          e.code === 1
            ? "Location permission denied. You can still select a zone."
            : "Could not get location. You can still select a zone."),
      { timeout: 8000 },
    );
  };
  $("#report-form").onsubmit = async (e) => {
    e.preventDefault();
    const p = Object.fromEntries(new FormData(e.target));
    p.lat = p.lat ? +p.lat : null;
    p.lng = p.lng ? +p.lng : null;
    p.clientId = uuid();
    p.guestId = isPublic ? null : state.guestId || null;
    p.channel = isPublic ? "PWA_PUBLIC" : "PWA";
    const b = e.target.querySelector("[type=submit]");
    b.disabled = true;
    b.textContent = state.online ? "Submitting…" : "Saving offline…";
    try {
      if (!navigator.onLine) throw new TypeError("offline");
      const d = await q(isPublic ? "/api/public/incidents" : "/api/incidents", {
        method: "POST",
        body: JSON.stringify(p),
      });
      closeModal();
      toast(
        isPublic
          ? `Report received · ${d.incident.id}. A responder will review it.`
          : `Report received by server · ${d.incident.id}`,
      );
      if (!isPublic) await refresh();
    } catch (err) {
      if (!navigator.onLine || err instanceof TypeError) {
        if (isPublic) {
          b.disabled = false;
          b.textContent = "Submit report";
          toast("No connection. Reconnect to submit, or use USSD/SMS to report.");
        } else {
          await queueItem({ kind: "incident", payload: p });
          closeModal();
          toast(`Saved locally as PENDING_SYNC · ${p.clientId.slice(0, 8)}`);
          render();
        }
      } else {
        b.disabled = false;
        b.textContent = "Save report";
        sayErr(err);
      }
    }
  };
}
function sosModal() {
  modal(
    "Request emergency assistance",
    `<div class="offline-banner"><strong>${state.online ? "Connected" : "Offline"}:</strong> ${state.online ? "Your SOS is sent to the shared responder queue after you submit." : "This request stays on this device until sync; responders have not received it."}</div><form id="sos-form"><div class="form-grid"><div class="form-group"><label>Your name / room (optional)</label><input class="field" name="name" placeholder="Guest · Room 12"></div><div class="form-group"><label>Park</label>${parkSelectHTML("park", state.park)}</div><div class="form-group"><label>Zone / lodge</label><input class="field" name="zone" placeholder="Your current area"></div><div class="form-group"><label>Type of assistance</label><select class="field" name="category"><option>Urgent assistance needed</option><option>Medical assistance</option><option>Wildlife safety concern</option><option>Physical reception assistance requested</option><option>Other emergency</option></select></div></div><p class="helper">WildGuard supports coordination and does not replace official emergency services or trained responders.</p><div class="form-actions"><button type="button" class="btn btn-outline" data-close>Cancel</button><button class="btn btn-danger" type="submit">Send SOS request</button></div></form>`,
  );
  $("#sos-form").onsubmit = async (e) => {
    e.preventDefault();
    const p = Object.fromEntries(new FormData(e.target));
    p.channel = "PWA";
    p.clientId = uuid();
    const b = e.target.querySelector("[type=submit]");
    b.disabled = true;
    b.textContent = "Sending…";
    try {
      if (navigator.geolocation) {
        const pos = await new Promise((resolve) =>
          navigator.geolocation.getCurrentPosition(
            resolve,
            () => resolve(null),
            { timeout: 3500 },
          ),
        );
        if (pos) {
          p.lat = pos.coords.latitude;
          p.lng = pos.coords.longitude;
        }
      }
      if (!navigator.onLine) throw new TypeError("offline");
      const d = await q("/api/sos", {
        method: "POST",
        body: JSON.stringify(p),
      });
      closeModal();
      toast(`SOS received by server · ${d.sos.id}`);
      await refresh();
    } catch (err) {
      if (!navigator.onLine || err instanceof TypeError) {
        await queueItem({ kind: "sos", payload: p });
        closeModal();
        toast(
          "SOS saved locally as PENDING_SYNC. It has not reached responders.",
        );
        await refresh();
      } else {
        b.disabled = false;
        b.textContent = "Send SOS request";
        sayErr(err);
      }
    }
  };
}
async function submitCheckin(status) {
  const guest = (data().guests || []).find((g) => g.id === state.guestId) || {};
  const payload = {
    status,
    user: guest.name || `Room ${guest.room || "—"}`,
    guestId: state.guestId || null,
    park: guest.park || state.park,
    room: guest.room || "",
    role: isGuest() ? "guest" : "staff",
    channel: "PWA",
    clientId: uuid(),
    zone: guest.lodgingZone || guest.park || state.park || "",
  };
  try {
    if (!navigator.onLine) throw new TypeError("offline");
    await q("/api/checkins", { method: "POST", body: JSON.stringify(payload) });
    await refresh();
    toast(
      status === "NEED_HELP" ? "Help request submitted." : "Check-in recorded.",
    );
  } catch (err) {
    if (!navigator.onLine || err instanceof TypeError) {
      await queueItem({ kind: "checkin", payload });
      toast(
        status === "NEED_HELP"
          ? "Help request saved locally; it has not reached responders."
          : "Check-in saved locally; it has not reached responders.",
      );
    } else sayErr(err);
  }
}

async function act(kind, id) {
  if (kind === "toggle-day") {
    const day = id;
    if (!day) return;
    if (state._pendingDays.has(day)) state._pendingDays.delete(day);
    else state._pendingDays.add(day);
    const calendar = document
      .querySelector('[data-action="toggle-day"]')
      ?.closest(".calendar");
    if (calendar)
      calendar.outerHTML = dayCalendarHTML(new Date(), state._pendingDays);
    return;
  }

    if (kind === "complete-door-knock") {
    try {
      await q("/api/doorknocks/complete", {
        method: "POST",
        body: JSON.stringify({ id: id, actor: roleNames[state.role] })
      });
      toast("Door-knock confirmed.");
      await refresh();
    } catch (e) { sayErr(e); }
    return;
  }

  if (kind === "save-guest-accessibility") {
    const guest = (data().guests || []).find((g) => g.id === state.guestId);
    if (!guest) return toast("Your guest profile could not be found. Ask lodge staff for help.");
    const accessibility = $("#guest-deaf-profile").checked;
    const lodgingZone = $("#guest-lodging-zone").value;
    if (accessibility && !lodgingZone)
      return toast("Choose your lodging zone so nearby alerts reach the right staff.");
    try {
      await q(`/api/guests/${encodeURIComponent(guest.id)}/accessibility`, {
        method: "PATCH",
        headers: { "X-Demo-Role": "guest" },
        body: JSON.stringify({ accessibility, lodgingZone }),
      });
      localStorage.wgDeafMode = accessibility ? "true" : "false";
      state.access.deaf = accessibility;
      localStorage.wgAccess = JSON.stringify(state.access);
      toast("Your access needs were shared with lodge staff.");
      await refresh();
    } catch (e) { sayErr(e); }
    return;
  }
  
  if (kind === "approve-reward") {
    const reward = (data().rewards || []).find((x) => x.id === id);
    let phone = reward?.phone || "";
    if (!phone) {
      phone = window.prompt("Enter the reporter's phone number for this airtime reward (+256…)")?.trim() || "";
      if (!phone) return;
    }
    try {
      const d = await q("/api/rewards/approve", {
        method: "POST",
        body: JSON.stringify({ id: id, actor: roleNames[state.role], phone })
      });
      toast(d.alreadyDispatched ? "Reward was already dispatched." : `Reward ${String(d.reward.status).toLowerCase()}.`);
      await refresh();
    } catch (e) { sayErr(e); }
    return;
  }
  
  if (kind === "register-guest") {
    const name = $("#g-name").value.trim();
    const park = $("#g-park").value;
    const room = $("#g-room").value.trim();
    const contact = $("#g-contact")?.value.trim();
    const lodgingZone = $("#g-lodging-zone")?.value || "";
    const isDeaf = $("#g-deaf")?.checked;

    if (!name || !room) return toast("Enter guest name and room number.");
    try {
      await q("/api/guests", {
        method: "POST",
        headers: { "X-Demo-Role": state.role },
        body: JSON.stringify({
          name,
          park,
          room,
          contact,
          lodgingZone,
          days: [...state._pendingDays],
          actor: roleNames[state.role],
          accessibility: isDeaf,
        }),
      });
      state._pendingDays = new Set();
      toast("Tourist registered and room allocated.");
      await refresh();
    } catch (e) {
      sayErr(e);
    }
    return;
  }
  if (kind === "switch-park") {
    state.park = null;
    state.mapParkForGuest = "ALL";
    state.mapZone = "ALL";
    delete localStorage.wgPark;
    render();
    return;
  }
  if (kind === "switch-role") {
    try { await q("/api/auth/logout", { method: "POST", body: "{}" }); } catch {}
    state.user = null;
    state.role = null;
    state.park = null;
    state.guestId = null;
    state.stayType = null;
    state.mapParkForGuest = "ALL";
    state.mapZone = "ALL";
    state.showSignIn = false;
    localStorage.removeItem("wgRole");
    localStorage.removeItem("wgPark");
    localStorage.removeItem("wgGuestId");
    localStorage.removeItem("wgStayType");
    render();
    return;
  }
  if (kind === "home") {
    state.role = null;
    state.park = null;
    state.guestId = null;
    state.stayType = null;
    state.showSignIn = false;
    localStorage.removeItem("wgRole");
    localStorage.removeItem("wgPark");
    localStorage.removeItem("wgGuestId");
    localStorage.removeItem("wgStayType");
    render();
    return;
  }

  if (kind === "report") return reportModal();
  if (kind === "sos") return sosModal();
  if (kind === "voice-preview") return localVoicePreview();
  if (kind === "at-refresh") return loadAtStatus();
  if (kind === "needhelp") {
    return submitCheckin("NEED_HELP");
  }
  if (kind === "checkin") {
    return submitCheckin("I AM SAFE");
  }
  if (kind === "sync") return syncQueue();
  if (["verify", "reject", "escalate", "resolve", "ack"].includes(kind)) {
    if (!navigator.onLine) {
      toast("Responder actions need a connection.");
      return;
    }
    try {
      if (kind === "ack") {
        toast("Alert acknowledged in this demo view.");
        return;
      }
      const result = await q(`/api/incidents/${encodeURIComponent(id)}/${kind}`, {
        method: "POST",
        body: JSON.stringify({ actor: roleNames[state.role] }),
        headers: liveActionHeaders(),
      });
      toast(result.notificationWarning || (result.notificationQueued
        ? `Incident ${kind} action recorded; alerts are dispatching.`
        : `Incident ${kind} action recorded.`));
      await refresh();
    } catch (e) {
      sayErr(e);
    }
    return;
  }
  if (kind === "details") {
    let i = incidents().find((x) => x.id === id);
    if (i)
      modal(
        esc(i.type),
        `<div class="helper">${badge(i.status)} &nbsp; ${badge(i.severity)}</div><p><b>${esc(i.id)}</b> · ${esc(i.park)} / ${esc(i.zone)}</p><p>${esc(i.description)}</p><p class="helper">Reporter: ${esc(i.reporter)} · Channel: ${esc(i.channel)}<br>Submitted: ${new Date(i.createdAt).toLocaleString()}<br>${i.verifiedBy ? `Verified by ${esc(i.verifiedBy)}` : "Awaiting authorized verification"}</p>${i.verificationNotes ? `<div class="offline-banner">${esc(i.verificationNotes)}</div>` : ""}<div class="form-actions"><button class="btn btn-outline" data-close>Close</button></div>`,
      );
    return;
  }
  if (kind === "reward") return rewardModal();
  if (kind === "ussd-send") return ussdSend();
  if (kind === "ussd-reset") {
    ussdReset();
    return;
  }
  if (kind === "sms-send") return smsSend();
}
function rewardModal() {
  let options = incidents().filter((i) => i.status === "VERIFIED");
  if (!options.length) {
    toast("There are no verified reports available for review.");
    return;
  }
  modal(
    "Review an airtime reward",
    `<div class="offline-banner"><strong>Manual review only.</strong> Airtime is sent automatically when the report is verified. Use this only if the automatic reward did not run.</div><form id="reward-form"><div class="form-group"><label>Verified report *</label><select class="field" name="incidentId">${options.map((i) => `<option value="${esc(i.id)}">${esc(i.id)} · ${esc(i.type)} · ${esc(i.zone)}</option>`).join("")}</select></div><div class="form-group" style="margin-top:12px"><label>Proposed amount (UGX)</label><input class="field" type="number" name="amount" min="0" max="50000" value="5000"></div><div class="form-actions"><button type="button" class="btn btn-outline" data-close>Cancel</button><button class="btn btn-primary">Queue for review</button></div></form>`,
  );
  $("#reward-form").onsubmit = async (e) => {
    e.preventDefault();
    try {
      let d = await q("/api/rewards", {
        method: "POST",
        body: JSON.stringify({
          ...Object.fromEntries(new FormData(e.target)),
          actor: roleNames[state.role],
        }),
      });
      closeModal();
      toast(d.deduped ? `Reward already recorded · ${d.transaction.reference}` : `Reward recorded · ${d.transaction.reference}`);
      await refresh();
    } catch (e) {
      sayErr(e);
    }
  };
}
let ussdSession = uuid(),
  ussdText = "",
  ussdEnded = false;
function ussdReset() {
  ussdSession = uuid();
  ussdText = "";
  ussdEnded = false;
  $("#ussd-log").innerHTML =
    '<div class="ussd-message">Welcome. Start a session to see the WildGuard menu.</div>';
  $("#ussd-choice").value = "";
}
async function ussdSend() {
  let input = $("#ussd-choice"),
    v = input.value.trim();
  if (!v && !ussdText) {
    v = "";
  } else if (!v) {
    toast("Enter a menu choice or response.");
    return;
  }
  let next = ussdText ? `${ussdText}*${v}` : v;
  let log = $("#ussd-log");
  log.innerHTML += `<div class="ussd-user">${esc(v || "Dial session")}</div>`;
  input.value = "";
  try {
    let d = await q("/api/ussd", {
      method: "POST",
      body: JSON.stringify({
        sessionId: ussdSession,
        phoneNumber: $("#ussd-phone").value,
        text: next,
      }),
    });
    const resp = String(d.response || "");
    const cont = resp.startsWith("CON");
    const out = cont
      ? resp.slice(4)
      : resp.startsWith("END")
        ? resp.slice(4)
        : resp;
    log.innerHTML += `<div class="ussd-message">${esc(out).replaceAll("\n", "<br>")}</div>`;
    log.scrollTop = log.scrollHeight;
    ussdText = cont ? next : "";
    ussdEnded = !cont;
    if (!cont) toast("USSD session ended. Restart for another session.");
  } catch (e) {
    sayErr(e);
  }
}
async function smsSend() {
  try {
    let d = await q("/api/sms/inbound", {
      method: "POST",
      body: JSON.stringify({
        from: $("#sms-from").value,
        text: $("#sms-text").value,
      }),
    });
    $("#sms-reply").textContent =
      `${d.simulated ? "[SIMULATED] " : ""}${d.reply}`;
    await refresh();
  } catch (e) {
    sayErr(e);
  }
}
async function loadAtStatus() {
  let root = $("#at-status");
  if (!root) return;
  try {
    let s = await q("/api/integrations/status");
    const callbacks = s.callbacks;
    root.innerHTML = `<div class="stats" style="margin:0 0 12px"><div class="stat"><div class="stat-top">Server mode</div><div class="stat-value" style="font-size:20px">${esc(s.mode.toUpperCase())}</div><div class="stat-note">${s.mode === "live" ? "Live provider APIs may incur charges." : "No live handset traffic in Sandbox."}</div></div><div class="stat"><div class="stat-top">Active credentials</div><div class="stat-value" style="font-size:20px">${s.configured ? "Ready" : "Missing"}</div><div class="stat-note">${s.configured ? `Username: ${esc(s.username)}` : "Configure credentials for the selected mode"}</div></div><div class="stat"><div class="stat-top">Voice test number</div><div class="stat-value" style="font-size:17px">${esc(s.voiceNumber || "Not set")}</div><div class="stat-note">Required for real handset calls</div></div><div class="stat"><div class="stat-top">Callback protection</div><div class="stat-value" style="font-size:17px">${s.callbackTokenConfigured ? "Token set" : "No token"}</div><div class="stat-note">Use a random callback token in public deployment</div></div></div><div class="helper"><b>Credential readiness:</b> Sandbox ${s.sandboxConfigured ? "ready" : "missing"} · Live ${s.liveConfigured ? "ready" : "missing"}<br><b>Automatic live SMS alerts:</b> ${s.liveAutoNotify ? "enabled" : "disabled"} · ${s.liveRecipientCount} valid live recipient(s)<br><b>Automatic live Voice alerts:</b> ${s.liveAutoVoice ? "enabled" : "disabled"}<br><b>Live action token:</b> ${s.liveControlConfigured ? "configured" : "missing"}<br><b>Auto SMS reply:</b> ${s.autoReply ? "enabled" : "disabled"}<br><br><b>Callback URLs</b><br>${Object.entries(
      callbacks,
    )
      .map(
        ([k, v]) =>
          `${esc(k)}: <code>${esc(v || "Set PUBLIC_BASE_URL to display")}</code>`,
      )
      .join("<br>")}</div>`;
  } catch (e) {
    root.textContent = e.message;
  }
}
async function sendAtSms(e) {
  e.preventDefault();
  let target = $("#at-sms-result");
  if (
    String(state.data?.mode || "").toLowerCase() === "live" &&
    !confirm(
      "Send a real SMS through the Live Africa’s Talking account? The recipient may receive it and charges may apply.",
    )
  )
    return;
  try {
    target.textContent =
      "Submitting to the configured Africa’s Talking environment…";
    let result = await q("/api/integrations/sms/send", {
      method: "POST",
      body: JSON.stringify(Object.fromEntries(new FormData(e.target))),
      headers: liveActionHeaders(),
    });
    target.textContent = `${result.mode.toUpperCase()} · ${result.warning} Provider response: ${JSON.stringify(result.providerResult)}`;
    toast("SMS request received a provider response.");
  } catch (err) {
    target.textContent = err.message;
  }
}
async function sendAtVoice(e) {
  e.preventDefault();
  let target = $("#at-voice-result");
  if (
    String(state.data?.mode || "").toLowerCase() === "live" &&
    !confirm(
      "Place a Voice call using the configured Africa’s Talking live account? The recipient may receive a real call and provider charges may apply.",
    )
  )
    return;
  try {
    target.textContent = "Submitting the call request…";
    let result = await q("/api/integrations/voice/call", {
      method: "POST",
      body: JSON.stringify(Object.fromEntries(new FormData(e.target))),
      headers: liveActionHeaders(),
    });
    target.textContent = `${result.warning} Provider response: ${JSON.stringify(result.providerResult)}`;
    toast("Voice API request accepted for processing.");
  } catch (err) {
    target.textContent = err.message;
  }
}
function localVoicePreview() {
  let message =
    "WildGuard safety alert. Please check your safety instructions and contact lodge reception if you need help.";
  if (!("speechSynthesis" in window)) {
    toast("This device does not provide browser speech.");
    return;
  }
  speechSynthesis.cancel();
  speechSynthesis.speak(new SpeechSynthesisUtterance(message));
  toast("Playing on-device preview; no phone call was placed.");
}
let queueCount = 0;
const openDB = () =>
  new Promise((resolve, reject) => {
    let r = indexedDB.open("wildguard-offline", 1);
    r.onupgradeneeded = () =>
      r.result.createObjectStore("queue", { keyPath: "id" });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
async function queueItem(item) {
  let dbi = await openDB();
  let tx = dbi.transaction("queue", "readwrite");
  tx.objectStore("queue").put({
    id: item.payload.clientId || uuid(),
    ...item,
    queuedAt: new Date().toISOString(),
  });
  await new Promise((res, rej) => {
    tx.oncomplete = res;
    tx.onerror = () => rej(tx.error);
  });
  await updateQueueCount();
}
async function getQueue() {
  let dbi = await openDB();
  return new Promise((res, rej) => {
    let r = dbi.transaction("queue").objectStore("queue").getAll();
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function deleteQueue(id) {
  let dbi = await openDB();
  return new Promise((res, rej) => {
    let tx = dbi.transaction("queue", "readwrite");
    tx.objectStore("queue").delete(id);
    tx.oncomplete = res;
    tx.onerror = () => rej(tx.error);
  });
}
async function updateQueueCount() {
  try {
    queueCount = (await getQueue()).length;
  } catch {
    queueCount = 0;
  }
}
async function syncQueue() {
  if (!navigator.onLine) {
    toast("Still offline. Queued reports remain on this device.");
    return;
  }
  let list = await getQueue();
  if (!list.length) {
    toast("No pending items to synchronize.");
    return;
  }
  let ok = 0,
    fail = 0;
  for (const item of list) {
    try {
      const payload = {
        ...item.payload,
        clientId: item.payload.clientId || item.id,
      };
      if (item.kind === "incident")
        await q("/api/incidents", {
          method: "POST",
          body: JSON.stringify(payload),
        });
      else if (item.kind === "sos")
        await q("/api/sos", { method: "POST", body: JSON.stringify(payload) });
      else if (item.kind === "checkin")
        await q("/api/checkins", {
          method: "POST",
          body: JSON.stringify(payload),
        });
      await deleteQueue(item.id);
      ok++;
    } catch {
      fail++;
    }
  }
  await updateQueueCount();
  await refresh();
  toast(
    `${ok} item${ok === 1 ? "" : "s"} confirmed by server${fail ? `; ${fail} still pending` : ""}.`,
  );
}
document.addEventListener("click", (e) => {
  const close = e.target.closest("[data-close]"),
    page = e.target.closest("[data-page]"),
    action = e.target.closest("[data-action]");
  if (close) {
    e.preventDefault();
    closeModal();
  } else if (page) {
    e.preventDefault();
    go(page.dataset.page);
  } else if (action) {
    e.preventDefault();
    act(action.dataset.action, action.dataset.id || action.dataset.day);
  }
});
window.addEventListener("online", () => {
  state.online = true;
  syncQueue();
});
window.addEventListener("offline", () => {
  state.online = false;
  render();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeModal();
});
async function init() {
  await updateQueueCount();
  try {
    const { user } = await q("/api/auth/me");
    setSignedInUser(user);
  } catch {
    state.user = null;
    state.role = null;
    state.park = null;
    localStorage.removeItem("wgRole");
    localStorage.removeItem("wgPark");
  }
  try {
    const options = await q("/api/auth/options");
    state.data = {
      ...(state.data || {}),
      parks: options.parks || [],
      zones: options.zones || [],
    };
  } catch {}
  if (state.user) await refresh();
  else render();
  window.setInterval(pollDashboardLivePanels, 5000);
  if ("serviceWorker" in navigator)
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  if (navigator.onLine && queueCount && state.user) syncQueue();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && navigator.onLine) {
      if (queueCount) syncQueue();
      pollDashboardLivePanels();
    }
  });
}
init();
