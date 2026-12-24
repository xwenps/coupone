import { state } from "./state.js";

// Local-timezone safe helpers (prevents UTC rollover bugs in EST/PST)
const pad2 = (n) => String(n).padStart(2, "0");
const fmtDate = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
export const todayStr = () => fmtDate(new Date());
const parseDate = (s) => {
  const [y, m, d] = String(s || "").split("-").map(Number);
  return new Date(y || 1970, (m || 1) - 1, d || 1);
};
export const norm = (v) => String(v || "").trim().toLowerCase();
export const fmtShort = (s) => parseDate(s).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
export const daysUntil = (endStr) => Math.ceil((parseDate(endStr) - parseDate(todayStr())) / 86400000);
export const money = (n) => "$" + Number(n || 0).toFixed(Number(n) % 1 === 0 ? 0 : 2);

function parseRollingYears(rule) {
  const rt = norm(rule.reset_type);
  const m = rt.match(/^rolling_(\d+)y$/);
  if (m) return Math.max(1, Number(m[1]));
  if (rt === "rolling") {
    const fm = norm(rule.frequency).match(/(\d+)/);
    return fm ? Math.max(1, Number(fm[1])) : 4;
  }
  return null;
}

function addYearsStr(dateStr, years) {
  const d = parseDate(dateStr);
  const origDay = d.getDate();
  d.setFullYear(d.getFullYear() + years);
  if (d.getDate() < origDay) d.setDate(0);
  return fmtDate(d);
}

function getLatestRuleLog(benefitId) {
  return Object.values(state.logs)
    .filter(l => {
      const st = norm(l.status);
      return l.benefit_id === benefitId && (st === "used" || st === "partial") && l.used_date;
    })
    .sort((a, b) => String(b.used_date).localeCompare(String(a.used_date)))[0] || null;
}

function wrapWithLog(rule, card, p) {
  const log_id = `${rule.benefit_id}|${p.period_key}`;
  const log = state.logs[log_id] || null;
  return {
    ...p,
    log_id,
    rule,
    card,
    log,
    amount_used: log ? Number(log.amount_used || 0) : 0,
    status: log ? norm(log.status) : "not_started"
  };
}

function getRollingInstance(rule, card) {
  const years = parseRollingYears(rule);
  const today = todayStr();
  const latest = getLatestRuleLog(rule.benefit_id);
  if (latest) {
    const nextEligible = addYearsStr(latest.used_date, years);
    if (today < nextEligible) {
      return {
        period_key: latest.period_key,
        label: `Every ${years}y`,
        period_start: latest.period_start || latest.used_date,
        period_end: nextEligible,
        value: Number(rule.value_usd),
        log_id: latest.log_id,
        rule,
        card,
        log: latest,
        amount_used: Number(latest.amount_used || 0),
        status: norm(latest.status),
        isRolling: true,
        rollingYears: years,
        inCooldown: true,
        nextEligible
      };
    }
    return wrapWithLog(rule, card, {
      period_key: `ROLLING_${nextEligible}`,
      label: `Every ${years}y`,
      period_start: nextEligible,
      period_end: rule.effective_end || "2099-12-31",
      value: Number(rule.value_usd),
      isRolling: true,
      rollingYears: years,
      inCooldown: false
    });
  }
  return wrapWithLog(rule, card, {
    period_key: "ROLLING_ACTIVE",
    label: `Every ${years}y`,
    period_start: rule.effective_start || today,
    period_end: rule.effective_end || "2099-12-31",
    value: Number(rule.value_usd),
    isRolling: true,
    rollingYears: years,
    inCooldown: false
  });
}

function buildPeriodsForYear(rule, card, year) {
  const periods = [];
  const effStart = String(rule.effective_start || "").trim();
  const effEnd = String(rule.effective_end || "").trim();
  const rt = norm(rule.reset_type);
  const freq = norm(rule.frequency);

  const rollingYears = parseRollingYears(rule);
  if (rollingYears !== null) {
    const yearLogs = Object.values(state.logs)
      .filter(l => l.benefit_id === rule.benefit_id && l.used_date && Number(String(l.used_date).slice(0, 4)) === year);
    return yearLogs.map(l => {
      const nextEligible = addYearsStr(l.used_date, rollingYears);
      return {
        period_key: l.period_key,
        label: `Every ${rollingYears}y`,
        period_start: l.period_start || l.used_date,
        period_end: nextEligible,
        value: Number(rule.value_usd),
        log_id: l.log_id,
        rule,
        card,
        log: l,
        amount_used: Number(l.amount_used || 0),
        status: norm(l.status),
        isRolling: true,
        rollingYears,
        inCooldown: todayStr() < nextEligible,
        nextEligible
      };
    });
  }

  if (rt === "one_time" || freq === "one_time") {
    const pStart = effStart || `${year}-01-01`;
    const pEnd = effEnd || `${year}-12-31`;
    if (Number(pEnd.slice(0, 4)) === year) {
      periods.push({
        period_key: "ONE_TIME",
        label: "One-Time",
        period_start: pStart,
        period_end: pEnd,
        value: Number(rule.value_usd)
      });
    }
    return periods.map(p => wrapWithLog(rule, card, p));
  }

  const anniv = String(card.anniversary_date || `${year}-01-01`).trim();
  const [, aM, aD] = anniv.split("-").map(Number);

  if (rt === "calendar_year") {
    if (freq === "monthly") {
      for (let m = 1; m <= 12; m++) {
        const start = new Date(year, m - 1, 1);
        const end = new Date(year, m, 0);
        let val = Number(rule.value_usd);
        if (norm(rule.benefit_id) === "amex_plat_uber" && m === 12) val = 35;
        if (norm(rule.benefit_id) === "united_biz_rideshare" && m === 12) val = 12;
        periods.push({
          period_key: `${year}-${pad2(m)}`,
          label: start.toLocaleDateString(undefined, { month: "short", year: "numeric" }),
          period_start: fmtDate(start),
          period_end: fmtDate(end),
          value: val
        });
      }
    } else if (freq === "quarterly") {
      const qs = [
        { q: "Q1", s: `${year}-01-01`, e: `${year}-03-31` },
        { q: "Q2", s: `${year}-04-01`, e: `${year}-06-30` },
        { q: "Q3", s: `${year}-07-01`, e: `${year}-09-30` },
        { q: "Q4", s: `${year}-10-01`, e: `${year}-12-31` }
      ];
      qs.forEach(item => {
        periods.push({
          period_key: `${year}-${item.q}`,
          label: `${item.q} ${year}`,
          period_start: item.s,
          period_end: item.e,
          value: Number(rule.value_usd)
        });
      });
    } else if (freq === "semi_annual") {
      periods.push({ period_key: `${year}-H1`, label: `H1 ${year}`, period_start: `${year}-01-01`, period_end: `${year}-06-30`, value: Number(rule.value_usd) });
      periods.push({ period_key: `${year}-H2`, label: `H2 ${year}`, period_start: `${year}-07-01`, period_end: `${year}-12-31`, value: Number(rule.value_usd) });
    } else {
      periods.push({ period_key: `${year}`, label: `CY ${year}`, period_start: `${year}-01-01`, period_end: `${year}-12-31`, value: Number(rule.value_usd) });
    }
  } else {
    const start = new Date(year, (aM || 1) - 1, aD || 1);
    const end = new Date(year + 1, (aM || 1) - 1, (aD || 1) - 1);
    periods.push({
      period_key: `BY${year}-${year + 1}`,
      label: `BY ${String(year).slice(2)}–${String(year + 1).slice(2)}`,
      period_start: fmtDate(start),
      period_end: fmtDate(end),
      value: Number(rule.value_usd)
    });
  }

  return periods
    .filter(p => (!effStart || p.period_end >= effStart) && (!effEnd || p.period_start <= effEnd))
    .map(p => wrapWithLog(rule, card, p));
}

export function getActiveInstances() {
  const today = todayStr();
  const y = new Date().getFullYear();
  const list = [];
  for (const card of state.cards.filter(c => norm(c.status || "active") === "active")) {
    for (const rule of state.rules.filter(r => r.card_id === card.card_id)) {
      if (parseRollingYears(rule) !== null) {
        list.push(getRollingInstance(rule, card));
        continue;
      }
      const rt = norm(rule.reset_type);
      const freq = norm(rule.frequency);
      if (rt === "one_time" || freq === "one_time") {
        const pStart = String(rule.effective_start || "").trim() || `${y}-01-01`;
        const pEnd = String(rule.effective_end || "").trim() || `${y}-12-31`;
        if (pStart <= today && pEnd >= today) {
          list.push(wrapWithLog(rule, card, {
            period_key: "ONE_TIME",
            label: "One-Time",
            period_start: pStart,
            period_end: pEnd,
            value: Number(rule.value_usd)
          }));
        }
        continue;
      }
      const candidates = [
        ...buildPeriodsForYear(rule, card, y - 1),
        ...buildPeriodsForYear(rule, card, y)
      ];
      for (const item of candidates) {
        if (item.period_start <= today && item.period_end >= today) {
          list.push(item);
        }
      }
    }
  }
  return list.sort((a, b) => String(a.period_end).localeCompare(String(b.period_end)));
}

export function getYearInstances(year) {
  const list = [];
  for (const card of state.cards) {
    for (const rule of state.rules.filter(r => r.card_id === card.card_id)) {
      list.push(...buildPeriodsForYear(rule, card, year));
    }
  }
  return list;
}
