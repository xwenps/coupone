import { DEFAULT_CONFIG, STORAGE_KEY } from "./config.js";

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        config: { ...DEFAULT_CONFIG, ...(parsed.config || {}) },
        cards: Array.isArray(parsed.cards) ? parsed.cards : [],
        rules: Array.isArray(parsed.rules) ? parsed.rules : [],
        logs: parsed.logs && typeof parsed.logs === "object" ? parsed.logs : {}
      };
    }
  } catch (e) {}
  return {
    config: { ...DEFAULT_CONFIG },
    cards: [],
    rules: [],
    logs: {}
  };
}

export const state = loadState();

export function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

export function resetState() {
  localStorage.removeItem(STORAGE_KEY);
  const fresh = loadState();
  state.config = fresh.config;
  state.cards = fresh.cards;
  state.rules = fresh.rules;
  state.logs = fresh.logs;
}
