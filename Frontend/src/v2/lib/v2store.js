/**
 * Shared state for the Noctus 2 shell: my apps (for the sidebar's Recent
 * list and the launcher), Indy's panel, and which app is open (so Indy can
 * act inside it).
 */
import { create } from 'zustand';
import { appsApi } from './appsApi.js';

export const useV2 = create((set, get) => ({
  myApps: [],
  myAppsLoaded: false,
  refreshMyApps: async () => {
    try {
      const { apps } = await appsApi.mine();
      set({ myApps: apps, myAppsLoaded: true });
    } catch {
      set({ myAppsLoaded: true });
    }
  },

  // Which app page is open — Indy reads it to run commands in the right app.
  current: null,           // { instanceId, name }
  setCurrent: (current) => set({ current }),

  indyOpen: false,
  setIndyOpen: (indyOpen) => set({ indyOpen }),
  // Open Indy with a sentence started for the user to finish ("Change Order Drafter: ").
  indyDraft: null,
  openIndyWith: (text) => set({ indyOpen: true, indyDraft: text }),
  indyLog: [],             // [{ role: 'user'|'assistant'|'action'|'error', content, retry? }]
  pushIndy: (msg) => set(s => ({ indyLog: [...s.indyLog, msg].slice(-40) })),
  updateIndy: (fn) => set(s => ({ indyLog: fn(s.indyLog) })),
}));

/**
 * Indy (and anything else) can ask the open app page to do something. The
 * app page subscribes; nothing is lost if no app is open — the caller checks
 * `current` first.
 */
export const APP_EVENT = 'v2:app-action';
export const sendToApp = (detail) => window.dispatchEvent(new CustomEvent(APP_EVENT, { detail }));
