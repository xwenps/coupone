import { SHEETS_SCOPE } from "./config.js";
import { state, saveState } from "./state.js";

let accessToken = null;
let tokenClient = null;

export const hasAccessToken = () => Boolean(accessToken);
export const clearAccessToken = () => { accessToken = null; };

export function setSync(status, text) {
  document.getElementById("syncDot").className = "dot " + status;
  document.getElementById("syncText").textContent = text;
  const banner = document.getElementById("disconnectedBanner");
  if (banner) banner.classList.toggle("hidden", status === "ok");
}

export function connectGoogle(onSynced) {
  const cid = state.config.GOOGLE_CLIENT_ID;
  if (!cid || cid.includes("YOUR_CLIENT_ID")) {
    alert("Please enter your Google OAuth Client ID first.");
    return;
  }
  if (!window.google?.accounts?.oauth2) {
    alert("Google Identity script still loading. Try again in a moment.");
    return;
  }
  tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: cid,
    scope: SHEETS_SCOPE,
    callback: (resp) => {
      if (resp.error) { setSync("err", "Auth failed"); return; }
      accessToken = resp.access_token;
      setSync("ok", "Connected");
      pullFromSheet(onSynced);
    }
  });
  tokenClient.requestAccessToken({ prompt: "consent" });
}

async function sheetsFetch(path, opts = {}) {
  const sid = state.config.SPREADSHEET_ID;
  const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sid}${path}`, {
    ...opts,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      ...(opts.headers || {})
    }
  });
  if (!res.ok) throw new Error("Sheets API error " + res.status);
  return res.json();
}

export async function pullFromSheet(onSynced) {
  if (!accessToken) { connectGoogle(onSynced); return; }
  try {
    setSync("sync", "Pulling…");
    const data = await sheetsFetch(`/values:batchGet?ranges=Cards!A1:G200&ranges=BenefitRules!A1:I500&ranges=UsageLog!A1:J5000`);
    const toObjs = (vr) => {
      const rows = vr?.values || [];
      if (rows.length < 2) return [];
      const h = rows[0].map(k => String(k || "").trim());
      return rows.slice(1).map(r => Object.fromEntries(h.map((k, i) => [k, r[i] ?? ""])));
    };
    const cards = toObjs(data.valueRanges[0]);
    const rules = toObjs(data.valueRanges[1]);
    const logsArr = toObjs(data.valueRanges[2]);
    state.cards = cards
      .filter(c => String(c.card_id || "").trim())
      .map(c => ({ ...c, card_id: String(c.card_id).trim(), annual_fee: Number(c.annual_fee || 0) }));
    state.rules = rules
      .filter(r => String(r.benefit_id || "").trim())
      .map(r => ({ ...r, benefit_id: String(r.benefit_id).trim(), card_id: String(r.card_id || "").trim(), value_usd: Number(r.value_usd || 0) }));
    state.logs = {};
    logsArr.forEach(l => {
      const id = String(l.log_id || "").trim();
      if (id) state.logs[id] = { ...l, log_id: id, amount_used: Number(l.amount_used || 0) };
    });
    saveState();
    if (onSynced) onSynced();
    setSync("ok", "Synced");
  } catch (e) {
    console.error(e);
    setSync("err", "Pull failed");
  }
}

export async function pushUsageLog() {
  if (!accessToken) return;
  try {
    setSync("sync", "Syncing…");
    const header = ["log_id", "benefit_id", "card_id", "period_key", "period_start", "period_end", "amount_used", "status", "used_date", "note"];
    const rows = [header, ...Object.values(state.logs).map(l => header.map(k => l[k] ?? ""))];
    await sheetsFetch(`/values/UsageLog!A1:J5000:clear`, { method: "POST", body: JSON.stringify({}) });
    await sheetsFetch(`/values/UsageLog!A1?valueInputOption=USER_ENTERED`, {
      method: "PUT",
      body: JSON.stringify({ values: rows })
    });
    setSync("ok", "Synced");
  } catch (e) {
    console.error(e);
    setSync("err", "Push failed");
  }
}
