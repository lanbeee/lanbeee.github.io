// ─────────────────────────────────────────────────────────────────────────
// storage.js — Persistence adapter.
//
// The single place that knows about the browser localStorage backend. Every
// other module talks to this `Storage` object, not to localStorage directly.
// When the app is ported to React Native this file becomes a 5-line MMKV
// wrapper and every consumer keeps working unchanged.
//
// RN port target: src/data/storage.ts
//   import { MMKV } from 'react-native-mmkv'
//   const kv = new MMKV()
//   export const Storage = {
//     read: (key) => { const v = kv.getString(key); return v ? JSON.parse(v) : null },
//     write: (key, value) => kv.set(key, JSON.stringify(value)),
//   }
//
// IMPORTANT: loaded before data.js. See index.html script order.
// ─────────────────────────────────────────────────────────────────────────

// Disposable previews must never crowd out a saved edit or cause log pruning.
const DETAIL_SUMMARY_STORAGE_KEY = 'tings_detail_summaries_v1';
const CALENDAR_TONES_KEY = 'tings_calendar_tones_v1';
function previewFingerprint(value){
  let hash=2166136261;
  for(let i=0;i<value.length;i++)hash=Math.imul(hash ^ value.charCodeAt(i),16777619);
  return value.length + ':' + hash;
}
function previewWhenIdle(fn){
  if(typeof requestIdleCallback === 'function')requestIdleCallback(fn,{timeout:800});
  else setTimeout(fn,32);
}

function writeLocalValue(key,json){
  try{ localStorage.setItem(key,json); }
  catch(error){
    if(error.name !== 'QuotaExceededError' || key === CALENDAR_TONES_KEY)throw error;
    localStorage.removeItem(CALENDAR_TONES_KEY);
    if(key !== DETAIL_SUMMARY_STORAGE_KEY)localStorage.removeItem(DETAIL_SUMMARY_STORAGE_KEY);
    localStorage.setItem(key,json);
  }
}

const Storage = {
  /**
   * Read and JSON-parse a key. Returns null if the key is missing or invalid.
   * @param {string} key
   * @returns {any}
   */
  read(key){
    try { return JSON.parse(localStorage.getItem(key) ?? 'null'); }
    catch { return null; }
  },
  /**
   * Serialize and write a value. Callers that need to measure byte size
   * before writing (see data.js save()) should call writeRaw instead.
   * @param {string} key
   * @param {any} value
   */
  write(key, value){
    writeLocalValue(key,JSON.stringify(value));
  },
  /**
   * Write an already-stringified value. Used by data.js save() which
   * pre-measures the JSON to enforce the storage quota.
   * @param {string} key
   * @param {string} json
   */
  writeRaw(key, json){
    writeLocalValue(key,json);
  },
};
