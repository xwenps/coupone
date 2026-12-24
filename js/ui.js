import { state, saveState, resetState } from "./state.js";
import { todayStr, norm, fmtShort, daysUntil, money, getActiveInstances, getYearInstances } from "./periods.js";
import { hasAccessToken, clearAccessToken, setSync, connectGoogle, pullFromSheet, pushUsageLog, syncLogEntry } from "./sheets.js";

let currentTab = "now";
let nowFilter = "all"; // all | soon | cal | by | ot | rl
let historyYear = new Date().getFullYear();
let activeEdit = null;
let lastUndo = null;
let lastUndoLogId = null;
let toastTimer = null;

const tabScroll = {};

export function setTab(tab) {
  if (tab === currentTab) {
    tabScroll[tab] = 0;
    window.scrollTo({ top: 0, behavior: "smooth" });
    return;
  }
  tabScroll[currentTab] = window.scrollY;
  currentTab = tab;
  render();
  window.scrollTo(0, tabScroll[tab] || 0);
}

export function handleConnectClick() {
  if (!state.config.GOOGLE_CLIENT_ID || state.config.GOOGLE_CLIENT_ID.includes("YOUR_CLIENT_ID")) {
    setTab("settings");
  } else {
    connectGoogle(render);
  }
}

function showToast(msg, undoFn, logId = null) {
  document.getElementById("toastMsg").textContent = msg;
  lastUndo = undoFn;
  lastUndoLogId = logId;
  const el = document.getElementById("toast");
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 4000);
}

export function applyUndo() {
  if (!lastUndo) return;
  const logId = lastUndoLogId;
  lastUndo();
  lastUndo = null;
  lastUndoLogId = null;
  document.getElementById("toast").classList.remove("show");
  saveState();
  render();
  if (hasAccessToken() && logId) syncLogEntry(logId);
}

function toggleQuickUse(item) {
  const prev = state.logs[item.log_id] ? { ...state.logs[item.log_id] } : null;
  if (item.status === "used") {
    delete state.logs[item.log_id];
    showToast(`Unchecked ${item.rule.benefit_name}`, () => {
      if (prev) state.logs[item.log_id] = prev;
    }, item.log_id);
  } else {
    state.logs[item.log_id] = {
      log_id: item.log_id,
      benefit_id: item.rule.benefit_id,
      card_id: item.card.card_id,
      period_key: item.period_key,
      period_start: item.period_start,
      period_end: item.period_end,
      amount_used: item.value,
      status: "used",
      used_date: todayStr(),
      note: prev?.note || ""
    };
    showToast(`Marked ${item.rule.benefit_name} used`, () => {
      if (prev) state.logs[item.log_id] = prev; else delete state.logs[item.log_id];
    }, item.log_id);
  }
  saveState();
  render();
  if (hasAccessToken()) syncLogEntry(item.log_id);
}

function openEditModal(item) {
  activeEdit = item;
  document.getElementById("mTitle").textContent = item.rule.benefit_name;
  const endText = item.isRolling && !item.inCooldown ? "No expiry (starts cooldown on use)" : `Ends ${fmtShort(item.period_end)}`;
  document.getElementById("mSub").textContent = `${item.card.card_name} • ${item.label} • ${endText}`;
  document.getElementById("mRuleNote").textContent = item.rule.action_note ? `Note: ${item.rule.action_note}` : "";
  document.getElementById("mStatus").value = item.status;
  document.getElementById("mAmount").value = item.status === "not_started" ? item.value : item.amount_used;
  document.getElementById("mDate").value = item.log?.used_date || todayStr();
  document.getElementById("mNote").value = item.log?.note || "";
  document.getElementById("modalBackdrop").classList.add("open");
}

export function closeModal() {
  document.getElementById("modalBackdrop").classList.remove("open");
  activeEdit = null;
}

export function saveModal() {
  if (!activeEdit) return;
  const status = norm(document.getElementById("mStatus").value);
  const amount = Number(document.getElementById("mAmount").value || 0);
  const used_date = document.getElementById("mDate").value || todayStr();
  const note = document.getElementById("mNote").value.trim();

  if (status === "not_started") {
    delete state.logs[activeEdit.log_id];
  } else {
    state.logs[activeEdit.log_id] = {
      log_id: activeEdit.log_id,
      benefit_id: activeEdit.rule.benefit_id,
      card_id: activeEdit.card.card_id,
      period_key: activeEdit.period_key,
      period_start: activeEdit.period_start,
      period_end: activeEdit.period_end,
      amount_used: status === "skipped" ? 0 : amount,
      status,
      used_date,
      note
    };
  }
  const logId = activeEdit.log_id;
  saveState();
  closeModal();
  render();
  if (hasAccessToken()) syncLogEntry(logId);
}

function renderEmptyState(root) {
  root.innerHTML = `
    <div class="empty-state">
      <h3>No Sheet Data Loaded</h3>
      <p>Connect your Google Sheet to pull in your cards, anniversary dates, and benefits.</p>
      <button class="btn" id="emptyConnectBtn">Connect Google Sheet</button>
    </div>
  `;
  root.querySelector("#emptyConnectBtn").onclick = handleConnectClick;
}

function renderBenefitRow(item) {
  const isRolling = Boolean(item.isRolling);
  const days = daysUntil(item.period_end);
  const isDone = item.status === "used" || item.status === "skipped";
  const rem = Math.max(0, item.value - item.amount_used);
  let urg = "";
  if (isRolling) {
    urg = item.inCooldown
      ? `<span class="badge rl">Eligible ${fmtShort(item.nextEligible)}</span>`
      : `<span class="badge ok">Ready</span>`;
  } else if (!isDone) {
    if (days <= 7) urg = `<span class="badge crit">${days <= 0 ? "Today!" : days + "d left"}</span>`;
    else if (days <= 30) urg = `<span class="badge warn">${days}d left</span>`;
  } else {
    urg = `<span class="badge ok">${item.status === "skipped" ? "Skipped" : "Used"}</span>`;
  }
  const rt = norm(item.rule.reset_type);
  const freq = norm(item.rule.frequency);
  let cycleBadge = `<span class="badge by">BY</span>`;
  if (isRolling) {
    cycleBadge = `<span class="badge rl">${item.rollingYears}Y ROLL</span>`;
  } else if (rt === "one_time" || freq === "one_time") {
    cycleBadge = `<span class="badge ot">1x</span>`;
  } else if (rt === "calendar_year") {
    cycleBadge = `<span class="badge cal">CAL</span>`;
  }

  const dateMeta = isRolling
    ? (item.inCooldown ? `Used ${fmtShort(item.log.used_date)}` : `Starts ${item.rollingYears}y clock on use`)
    : `Ends ${fmtShort(item.period_end)}`;

  const row = document.createElement("div");
  row.className = "benefit-row" + (isDone ? " done" : "") + (item.inCooldown ? " cooldown" : "");
  row.innerHTML = `
    <button class="check-btn ${item.status}" aria-label="Toggle used">${item.status === "used" ? "&#10003;" : item.status === "partial" ? "~" : ""}</button>
    <div class="b-main">
      <div class="b-title">${item.rule.benefit_name}</div>
      <div class="b-meta">
        <span>${item.card.card_name}</span>
        ${cycleBadge}
        ${urg}
        <span>${dateMeta}</span>
      </div>
      ${item.rule.action_note ? `<div class="b-note">${item.rule.action_note}</div>` : ""}
    </div>
    <div class="b-amt">
      <div class="b-val">${money(item.value)}</div>
      <div class="b-rem">${isDone ? (item.status === "used" ? "Done" : "Skip") : money(rem) + " left"}</div>
    </div>
  `;
  row.querySelector(".check-btn").onclick = (e) => { e.stopPropagation(); toggleQuickUse(item); };
  row.querySelector(".b-main").onclick = () => openEditModal(item);
  return row;
}

function renderNow(root) {
  if (!state.cards.length) { renderEmptyState(root); return; }
  const items = getActiveInstances();
  const soonVal = items.filter(i => !i.isRolling && i.status !== "used" && i.status !== "skipped" && daysUntil(i.period_end) <= 30).reduce((s, i) => s + Math.max(0, i.value - i.amount_used), 0);
  const usedVal = items.reduce((s, i) => s + i.amount_used, 0);
  const remVal = items.filter(i => i.status !== "skipped" && !i.inCooldown).reduce((s, i) => s + Math.max(0, i.value - i.amount_used), 0);

  root.innerHTML = `
    <div class="summary-strip">
      <div class="stat crit"><div class="stat-label">Expiring ≤30d</div><div class="stat-val">${money(soonVal)}</div></div>
      <div class="stat"><div class="stat-label">Remaining</div><div class="stat-val">${money(remVal)}</div></div>
      <div class="stat ok"><div class="stat-label">Captured</div><div class="stat-val">${money(usedVal)}</div></div>
    </div>
    <div class="filter-chips">
      <button class="chip ${nowFilter === "all" ? "active" : ""}" data-f="all">All Active</button>
      <button class="chip ${nowFilter === "soon" ? "active" : ""}" data-f="soon">Expiring ≤30d</button>
      <button class="chip ${nowFilter === "cal" ? "active" : ""}" data-f="cal">Calendar Year</button>
      <button class="chip ${nowFilter === "by" ? "active" : ""}" data-f="by">Benefit Year</button>
      <button class="chip ${nowFilter === "ot" ? "active" : ""}" data-f="ot">One-Time</button>
      <button class="chip ${nowFilter === "rl" ? "active" : ""}" data-f="rl">Rolling</button>
    </div>
  `;
  root.querySelectorAll(".chip").forEach(c => c.onclick = () => { nowFilter = c.dataset.f; render(); });

  const filtered = items.filter(i => {
    const rt = norm(i.rule.reset_type);
    const freq = norm(i.rule.frequency);
    if (nowFilter === "soon") return !i.isRolling && i.status !== "used" && i.status !== "skipped" && daysUntil(i.period_end) <= 30;
    if (nowFilter === "cal") return rt === "calendar_year";
    if (nowFilter === "by") return rt === "benefit_year";
    if (nowFilter === "ot") return rt === "one_time" || freq === "one_time";
    if (nowFilter === "rl") return Boolean(i.isRolling);
    return true;
  });

  const todo = filtered.filter(i => i.status !== "used" && i.status !== "skipped" && !i.inCooldown);
  const done = filtered.filter(i => i.status === "used" || i.status === "skipped" || i.inCooldown);

  if (todo.length) {
    const t = document.createElement("div");
    t.className = "section-title"; t.innerHTML = `<span>To Use (${todo.length})</span><span>Sorted by expiry</span>`;
    root.appendChild(t);
    const box = document.createElement("div"); box.className = "card";
    todo.forEach(i => box.appendChild(renderBenefitRow(i)));
    root.appendChild(box);
  }
  if (done.length) {
    const t = document.createElement("div");
    t.className = "section-title"; t.innerHTML = `<span>Completed / Cooldown (${done.length})</span>`;
    root.appendChild(t);
    const box = document.createElement("div"); box.className = "card";
    done.forEach(i => box.appendChild(renderBenefitRow(i)));
    root.appendChild(box);
  }
}

function renderCards(root) {
  if (!state.cards.length) { renderEmptyState(root); return; }
  const items = getActiveInstances();
  for (const card of state.cards) {
    const cItems = items.filter(i => i.card.card_id === card.card_id);
    const captured = cItems.reduce((s, i) => s + i.amount_used, 0);
    const box = document.createElement("div");
    box.className = "card";
    box.innerHTML = `
      <div class="card-header">
        <div>
          <div class="card-title">${card.card_name}</div>
          <div class="card-sub">Fee ${money(card.annual_fee)} • Anniv: ${card.anniversary_date}</div>
        </div>
        <div style="text-align:right">
          <div style="font-weight:700;font-size:0.9rem;color:var(--ok)">${money(captured)} used</div>
          <div class="card-sub">${card.issuer}</div>
        </div>
      </div>
    `;
    cItems.forEach(i => box.appendChild(renderBenefitRow(i)));
    root.appendChild(box);
  }
}

function renderHistory(root) {
  if (!state.cards.length) { renderEmptyState(root); return; }
  const list = getYearInstances(historyYear);
  const totalFees = state.cards.reduce((s, c) => s + Number(c.annual_fee || 0), 0);
  const captured = list.reduce((s, i) => s + i.amount_used, 0);
  const totalVal = list.reduce((s, i) => s + i.value, 0);
  const effFee = totalFees - captured;

  root.innerHTML = `
    <div class="year-bar">
      <button class="btn secondary small" id="prevY">&larr; ${historyYear - 1}</button>
      <div style="font-weight:700">${historyYear} Overview</div>
      <button class="btn secondary small" id="nextY">${historyYear + 1} &rarr;</button>
    </div>
    <div class="summary-strip">
      <div class="stat ok"><div class="stat-label">Captured</div><div class="stat-val">${money(captured)}</div></div>
      <div class="stat"><div class="stat-label">Potential</div><div class="stat-val">${money(totalVal)}</div></div>
      <div class="stat"><div class="stat-label">Eff. Fee</div><div class="stat-val">${money(effFee)}</div></div>
    </div>
  `;
  root.querySelector("#prevY").onclick = () => { historyYear--; render(); };
  root.querySelector("#nextY").onclick = () => { historyYear++; render(); };

  const calList = list.filter(i => norm(i.rule.reset_type) === "calendar_year");
  const byList = list.filter(i => norm(i.rule.reset_type) === "benefit_year");
  const otList = list.filter(i => norm(i.rule.reset_type) === "one_time" || norm(i.rule.frequency) === "one_time");
  const rlList = list.filter(i => Boolean(i.isRolling));

  const appendGroup = (title, arr) => {
    if (!arr.length) return;
    const t = document.createElement("div"); t.className = "section-title"; t.textContent = title;
    const b = document.createElement("div"); b.className = "card";
    arr.forEach(i => b.appendChild(renderBenefitRow(i)));
    root.append(t, b);
  };

  appendGroup(`Calendar Year (${historyYear})`, calList);
  appendGroup(`Benefit Years Starting in ${historyYear}`, byList);
  appendGroup(`One-Time Offers Ending in ${historyYear}`, otList);
  appendGroup(`Rolling Credits Used in ${historyYear}`, rlList);
}

function renderSettings(root) {
  root.innerHTML = `
    <div class="section-title">Google Sheets OAuth Sync</div>
    <div class="card" style="padding:14px;">
      <div class="form-group">
        <label>Google OAuth Client ID</label>
        <input type="text" id="cfgClient" value="${state.config.GOOGLE_CLIENT_ID || ""}" placeholder="...apps.googleusercontent.com" />
      </div>
      <div class="form-group">
        <label>Google Sheet ID</label>
        <input type="text" id="cfgSheet" value="${state.config.SPREADSHEET_ID || ""}" placeholder="Paste ID from Sheet URL" />
      </div>
      <div class="btn-row">
        <button class="btn" id="btnSaveCfg">Save Config</button>
        <button class="btn secondary" id="btnConnect">Connect Google Sheet</button>
        <button class="btn secondary" id="btnPull">Pull</button>
        <button class="btn secondary" id="btnPush">Push</button>
      </div>
    </div>

    <div class="section-title">Card Anniversary Dates (Benefit Years)</div>
    <div class="card" style="padding:14px;" id="cardDates"></div>

    <div class="section-title">Cache & Backup</div>
    <div class="card" style="padding:14px;">
      <div class="btn-row" style="margin-top:0;">
        <button class="btn secondary" id="btnExport">Export JSON</button>
        <button class="btn secondary" id="btnReset">Clear Local Cache</button>
      </div>
    </div>
  `;

  const cd = root.querySelector("#cardDates");
  if (!state.cards.length) {
    cd.innerHTML = `<div class="card-sub">No cards loaded yet. Connect your Google Sheet and pull.</div>`;
  } else {
    state.cards.forEach((c, idx) => {
      const g = document.createElement("div");
      g.className = "form-group";
      g.innerHTML = `<label>${c.card_name} (Annual Fee: ${money(c.annual_fee)})</label>
        <input type="date" data-idx="${idx}" value="${c.anniversary_date}" />`;
      g.querySelector("input").onchange = (e) => {
        state.cards[idx].anniversary_date = e.target.value;
        saveState();
        showToast("Updated anniversary date", () => {});
      };
      cd.appendChild(g);
    });
  }

  root.querySelector("#btnSaveCfg").onclick = () => {
    state.config.GOOGLE_CLIENT_ID = root.querySelector("#cfgClient").value.trim();
    state.config.SPREADSHEET_ID = root.querySelector("#cfgSheet").value.trim();
    saveState();
    showToast("Config saved", () => {});
  };
  root.querySelector("#btnConnect").onclick = () => connectGoogle(render);
  root.querySelector("#btnPull").onclick = () => pullFromSheet(render);
  root.querySelector("#btnPush").onclick = pushUsageLog;
  root.querySelector("#btnExport").onclick = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "coupone-backup.json";
    a.click();
  };
  root.querySelector("#btnReset").onclick = () => {
    clearAccessToken();
    resetState();
    setSync("err", "Disconnected");
    render();
  };
}

export function render() {
  const root = document.getElementById("app");
  root.innerHTML = "";
  document.querySelectorAll(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.tab === currentTab));
  if (currentTab === "now") renderNow(root);
  else if (currentTab === "cards") renderCards(root);
  else if (currentTab === "history") renderHistory(root);
  else renderSettings(root);
}
