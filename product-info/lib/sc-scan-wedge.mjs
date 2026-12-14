/**
 * USB keyboard-wedge scan helpers (pure). Bump VERSION with APP_VER.
 */
export var VERSION = "20261214d";

/** Max ms between digit keys to treat as one wedge burst. */
export var SC_WEDGE_BURST_GAP_MS = 80;

/** Min digits in a document-level wedge burst before Enter commits. */
export var SC_WEDGE_BURST_MIN_LEN = 4;

/** Max ms from first digit to Enter for document-level wedge capture. */
export var SC_WEDGE_BURST_MAX_MS = 500;

/**
 * Fine-pointer / desktop preference for auto-focus (#q wedge).
 * @param {{matchMedia?:function}} [env]
 */
export function keepScanFocusPreferred(env) {
  env = env || {};
  try {
    var mm = env.matchMedia || (typeof matchMedia !== "undefined" ? matchMedia : null);
    if (mm) {
      if (mm("(pointer: fine)").matches) return true;
      if (mm("(pointer: coarse)").matches) return false;
    }
  } catch (e) {
    /* ignore */
  }
  if (env.ontouchstart === true) return false;
  return true;
}

export function isEditableFocused(el) {
  if (!el || el === document.body) return false;
  var tag = String(el.tagName || "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el.isContentEditable) return true;
  return false;
}

export function isWedgeDigitKey(key) {
  return /^[0-9]$/.test(String(key || ""));
}

/**
 * @returns {{chars:string,t0:number,last:number}}
 */
export function scWedgeBurstInitial() {
  return { chars: "", t0: 0, last: 0 };
}

/**
 * Update burst buffer on a digit key; resets if gap too large.
 * @param {{chars:string,t0:number,last:number}} state
 * @param {string} digit
 * @param {number} nowMs
 */
export function scWedgeBurstPushDigit(state, digit, nowMs) {
  state = state || scWedgeBurstInitial();
  digit = String(digit || "");
  if (!isWedgeDigitKey(digit)) return state;
  var now = Number(nowMs) || 0;
  if (!state.chars || now - state.last > SC_WEDGE_BURST_GAP_MS) {
    state.chars = digit;
    state.t0 = now;
  } else {
    state.chars += digit;
  }
  state.last = now;
  return state;
}

/**
 * @param {{chars:string,t0:number,last:number}} state
 * @param {number} nowMs
 */
export function scWedgeBurstCommitText(state, nowMs) {
  state = state || scWedgeBurstInitial();
  var now = Number(nowMs) || 0;
  if (
    !state.chars ||
    state.chars.length < SC_WEDGE_BURST_MIN_LEN ||
    now - state.t0 > SC_WEDGE_BURST_MAX_MS
  ) {
    return "";
  }
  return state.chars;
}

export function scWedgeBurstReset(state) {
  if (!state) return scWedgeBurstInitial();
  state.chars = "";
  state.t0 = 0;
  state.last = 0;
  return state;
}

/** Document-level burst commits use manual scan semantics (no scIsDup / scScanLock camera path). */
export var SC_WEDGE_BURST_SCAN_MANUAL = true;

/**
 * Whether to call focus() on #q after a count-tab scan (desktop wedge only).
 * @param {{scanReady?:boolean,sheetOpen?:boolean,keepFocusPreferred?:boolean,qValue?:string,activeIsQ?:boolean,otherEditableFocused?:boolean}} o
 */
export function shouldRefocusScScanInput(o) {
  o = o || {};
  if (!o.scanReady || o.sheetOpen || !o.keepFocusPreferred) return false;
  if (String(o.qValue || "").trim()) return false;
  if (o.otherEditableFocused && !o.activeIsQ) return false;
  return true;
}

/** Never selectAll on #q when it already has characters (wedge in progress). */
export function shouldSelectQOnRefocus(qValue) {
  return !String(qValue || "").trim();
}

var ScScanWedge = {
  VERSION: VERSION,
  SC_WEDGE_BURST_GAP_MS: SC_WEDGE_BURST_GAP_MS,
  SC_WEDGE_BURST_MIN_LEN: SC_WEDGE_BURST_MIN_LEN,
  SC_WEDGE_BURST_MAX_MS: SC_WEDGE_BURST_MAX_MS,
  keepScanFocusPreferred: keepScanFocusPreferred,
  isEditableFocused: isEditableFocused,
  isWedgeDigitKey: isWedgeDigitKey,
  scWedgeBurstInitial: scWedgeBurstInitial,
  scWedgeBurstPushDigit: scWedgeBurstPushDigit,
  scWedgeBurstCommitText: scWedgeBurstCommitText,
  scWedgeBurstReset: scWedgeBurstReset,
  SC_WEDGE_BURST_SCAN_MANUAL: SC_WEDGE_BURST_SCAN_MANUAL,
  shouldRefocusScScanInput: shouldRefocusScScanInput,
  shouldSelectQOnRefocus: shouldSelectQOnRefocus,
};

if (typeof globalThis !== "undefined") {
  globalThis.ScScanWedge = ScScanWedge;
}

export default ScScanWedge;