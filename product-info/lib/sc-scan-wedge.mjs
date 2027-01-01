/**
 * USB keyboard-wedge scan helpers (pure). Bump VERSION with APP_VER.
 */
export var VERSION = "20270101b";

/** Max ms between digit keys to treat as one wedge burst. */
export var SC_WEDGE_BURST_GAP_MS = 80;

/** Min digits in a document-level wedge burst before Enter commits. */
export var SC_WEDGE_BURST_MIN_LEN = 4;

/** Max ms from first key to Enter for document-level wedge capture (~25 QR chars @ 35ms/key). */
export var SC_WEDGE_BURST_MAX_MS = 950;

/** Ms after a lone batch-picker digit with no following key → human pick. */
export var SC_BATCH_PICKER_HUMAN_GAP_MS = 140;

/** Fast keys in batch picker before we treat input as a wedge scan. */
export var SC_BATCH_PICKER_BURST_MIN = 3;

/** Stock Count #q Enter debounce lock (packing uses the same value). */
export var SC_ENTER_LOCK_MS = 120;

/** Key-qty mode: hard max quantity. */
export var SC_QTY_MAX = 99999;

/** Key-qty mode: reject more than this many digits without confirm path in UI. */
export var SC_QTY_MAX_DIGITS = 5;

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

/** Barcode / SKU characters allowed in document-level wedge bursts. */
export function isWedgeBarcodeCharKey(key) {
  return /^[A-Za-z0-9-]$/.test(String(key || ""));
}

/** Separators in Prestige sticker QR — never append to burst text. */
export function isWedgeAlwaysSeparatorCharKey(key) {
  return /^[+\s|;,]$/.test(String(key || ""));
}

/** `/` only — swallow mid-burst for sticker dates; `-` stays in hyphenated SKUs. */
export function isWedgeBurstSeparatorCharKey(key, state, nowMs) {
  key = String(key || "");
  if (isWedgeAlwaysSeparatorCharKey(key)) return true;
  if (key !== "/") return false;
  state = state || scWedgeBurstInitial();
  var now = Number(nowMs) || 0;
  return !!(state.chars && now - state.last <= SC_WEDGE_BURST_GAP_MS);
}

/**
 * Document / #q wedge keydown: append SKU chars, swallow date separators, reset on stray keys.
 * @returns {{state:object,action:"append"|"ignore"|"reset"|"none"}}
 */
function scWedgeBurstInGap(state, nowMs) {
  state = state || scWedgeBurstInitial();
  var now = Number(nowMs) || 0;
  return !!(state.chars && now - state.last <= SC_WEDGE_BURST_GAP_MS);
}

export function scWedgeBurstHandleKey(state, key, nowMs) {
  state = state || scWedgeBurstInitial();
  key = String(key || "");
  var now = Number(nowMs) || 0;
  var inGap = scWedgeBurstInGap(state, now);

  if (isWedgeAlwaysSeparatorCharKey(key)) {
    if (state.chars && inGap) {
      if (key === "+" && !(state.plusLen > 0)) {
        state.plusLen = state.chars.length;
        state.plusNoise = state.burstNoise || 0;
      }
      state.last = now;
      return { state: state, action: "ignore" };
    }
    return { state: state, action: "none" };
  }
  if (key === "/" && state.chars && inGap) {
    state.last = now;
    return { state: state, action: "ignore" };
  }
  if (isWedgeBarcodeCharKey(key)) {
    return { state: scWedgeBurstPushChar(state, key, now), action: "append" };
  }
  if (key.length === 1) {
    if (state.chars && inGap) {
      state.last = now;
      state.burstNoise = (state.burstNoise || 0) + 1;
      return { state: state, action: "ignore" };
    }
    return { state: scWedgeBurstReset(state), action: "reset" };
  }
  return { state: state, action: "none" };
}

/**
 * Reject truncated tail commits after Thai-layout / noise mid-burst (e.g. lone "2026").
 */
export function scWedgeBurstCommitSuspicious(text, state) {
  var t = String(text || "").trim();
  state = state || scWedgeBurstInitial();
  if (!t) return true;
  if ((state.burstNoise || 0) > 0) {
    if (/^\d{1,7}$/.test(t)) return true;
    if (
      !/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/i.test(t) &&
      /20\d{2}$/.test(t) &&
      t.length < 22
    ) {
      return true;
    }
  }
  return false;
}

/**
 * @returns {{chars:string,t0:number,last:number,burstNoise:number,plusLen:number,plusNoise:number}}
 */
export function scWedgeBurstInitial() {
  return { chars: "", t0: 0, last: 0, burstNoise: 0, plusLen: -1, plusNoise: 0 };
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
  return scWedgeBurstPushChar(state, digit, nowMs);
}

/**
 * Update burst buffer on a scanner character; resets if gap too large.
 * @param {{chars:string,t0:number,last:number}} state
 * @param {string} ch
 * @param {number} nowMs
 */
export function scWedgeBurstPushChar(state, ch, nowMs) {
  state = state || scWedgeBurstInitial();
  ch = String(ch || "");
  if (!isWedgeBarcodeCharKey(ch)) return state;
  var now = Number(nowMs) || 0;
  if (!state.chars || now - state.last > SC_WEDGE_BURST_GAP_MS) {
    state.chars = ch;
    state.t0 = now;
    state.burstNoise = 0;
    state.plusLen = -1;
    state.plusNoise = 0;
  } else {
    state.chars += ch;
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
  if (state.plusLen > 0 && state.plusLen <= state.chars.length) {
    return state.plusLen < SC_WEDGE_BURST_MIN_LEN ? "" : state.chars.slice(0, state.plusLen);
  }
  return state.chars;
}

export function scWedgeBurstReset(state) {
  if (!state) return scWedgeBurstInitial();
  state.chars = "";
  state.t0 = 0;
  state.last = 0;
  state.burstNoise = 0;
  state.plusLen = -1;
  state.plusNoise = 0;
  return state;
}

/**
 * Enter or Tab after a fast wedge burst (for #q / document wedge).
 * @param {{chars:string,t0:number,last:number}} state
 * @param {string} key Enter|Tab
 * @param {number} nowMs
 */
export function scWedgeTerminatorCommit(state, key, nowMs) {
  key = String(key || "");
  if (key !== "Enter" && key !== "Tab") {
    return { commit: false, text: "", slowTab: false };
  }
  var text = scWedgeBurstCommitText(state, nowMs);
  var raw = state && state.chars ? state.chars : text;
  var textState = state && state.plusLen > 0 ? { burstNoise: state.plusNoise || 0 } : state;
  if (
    !text ||
    scWedgeBurstCommitSuspicious(raw, state) ||
    scWedgeBurstCommitSuspicious(text, textState)
  ) {
    return { commit: false, text: "", slowTab: key === "Tab" };
  }
  return { commit: true, text: text, slowTab: false };
}

/** Whether inter-key gaps in timestamped events are all within wedge burst gap. */
export function scWedgeKeyEventsAllFast(events) {
  var ev = events || [];
  if (ev.length < 2) return true;
  for (var i = 1; i < ev.length; i++) {
    if (ev[i].t - ev[i - 1].t > SC_WEDGE_BURST_GAP_MS) return false;
  }
  return true;
}

/**
 * Scanner-style burst in a list of {key,t} events.
 * @param {{key:string,t:number}[]} events
 * @param {boolean} [withTerminator] true when last event is Enter/Tab
 */
export function scWedgeKeyEventsIsScannerBurst(events, withTerminator) {
  events = events || [];
  var printables = events.filter(function (e) {
    var k = String(e.key || "");
    return k.length === 1;
  });
  if (printables.length < 2) return false;
  if (!scWedgeKeyEventsAllFast(events)) return false;
  if (withTerminator) return printables.length >= 2;
  return printables.length >= SC_BATCH_PICKER_BURST_MIN;
}

/** @returns {{events:{key:string,t:number}[]}} */
export function batchPickerBufInitial() {
  return { events: [] };
}

export function batchPickerResetBuf(state) {
  state = state || batchPickerBufInitial();
  state.events = [];
  return state;
}

export function batchPickerShouldSwallowKey(key) {
  key = String(key || "");
  if (key === "Enter" || key === "Tab") return true;
  return key.length === 1;
}

export function batchPickerPushKey(state, key, nowMs) {
  state = state || batchPickerBufInitial();
  key = String(key || "");
  if (!batchPickerShouldSwallowKey(key)) return state;
  state.events = (state.events || []).slice();
  state.events.push({ key: key, t: Number(nowMs) || 0 });
  return state;
}

/**
 * Immediate reaction to a batch-picker key (burst reject / clear on Enter).
 * Human digit pick is finalized via batchPickerHumanPickAfterGap.
 * @param {{events:{key:string,t:number}[]}} state
 * @returns {{state:object,rejectBurst:boolean}}
 */
export function batchPickerEvaluateKey(state, key, nowMs) {
  state = batchPickerPushKey(state, key, nowMs);
  if (key === "Enter" || key === "Tab") {
    var burstEnd = scWedgeKeyEventsIsScannerBurst(state.events, true);
    return { state: batchPickerResetBuf(state), rejectBurst: burstEnd };
  }
  if (scWedgeKeyEventsIsScannerBurst(state.events, false)) {
    return { state: batchPickerResetBuf(state), rejectBurst: true };
  }
  return { state: state, rejectBurst: false };
}

/**
 * After SC_BATCH_PICKER_HUMAN_GAP_MS with no new keys, commit a lone 1–9 digit.
 * @param {string[]} batches
 */
export function batchPickerHumanPickAfterGap(state, nowMs, batches) {
  state = state || batchPickerBufInitial();
  var ev = state.events || [];
  if (ev.length !== 1) return { state: batchPickerResetBuf(state), batch: null };
  var e = ev[0];
  if (Number(nowMs) - e.t < SC_BATCH_PICKER_HUMAN_GAP_MS) {
    return { state: state, batch: null };
  }
  if (!/^[1-9]$/.test(e.key)) return { state: batchPickerResetBuf(state), batch: null };
  var d = Number(e.key);
  var list = batches || [];
  if (d < 1 || d > list.length) return { state: batchPickerResetBuf(state), batch: null };
  return { state: batchPickerResetBuf(state), batch: list[d - 1] };
}

/**
 * Count tab: block wedge / #q while a sheet is open.
 */
export function scCountSheetShouldBlockScan(mode, scView, sheetOpen) {
  if (String(mode || "") !== "count") return false;
  if (String(scView || "") !== "work") return false;
  return !!sheetOpen;
}

/**
 * #q Enter lock — queue a full code instead of dropping Enter and leaving digits in the field.
 */
export function scEnterLockHandleEnter(nowMs, lockUntil, fieldValue) {
  var now = Number(nowMs) || 0;
  var until = Number(lockUntil) || 0;
  if (now < until) {
    var v = String(fieldValue || "").trim();
    return { proceed: false, enqueue: v || null, nextLockUntil: until };
  }
  return { proceed: true, enqueue: null, nextLockUntil: now + SC_ENTER_LOCK_MS };
}

/** Human-speed gap before latch expires and qty field accepts commit again. */
export var SC_QTY_BURST_HUMAN_GAP_MS = SC_BATCH_PICKER_HUMAN_GAP_MS;

/** @returns {{burst:object,preBurstValue:string,wedgeActive:boolean,swallowTerminatorsUntil:number,lastBurstKeyAt:number}} */
export function scQtyBurstSessionInitial() {
  return {
    burst: scWedgeBurstInitial(),
    preBurstValue: "",
    wedgeActive: false,
    swallowTerminatorsUntil: 0,
    lastBurstKeyAt: -1,
  };
}

export function scQtyBurstSessionReset(session) {
  session = session || scQtyBurstSessionInitial();
  scWedgeBurstReset(session.burst || scWedgeBurstInitial());
  session.preBurstValue = "";
  session.wedgeActive = false;
  session.swallowTerminatorsUntil = 0;
  session.lastBurstKeyAt = -1;
  return session;
}

function scQtyBurstInSwallowWindow(session, nowMs) {
  var until = session.swallowTerminatorsUntil || 0;
  return until > 0 && Number(nowMs) <= until;
}

export function scQtyBurstIsTerminatorKey(key) {
  key = String(key || "");
  return key === "Enter" || key === "Tab" || key === "NumpadEnter";
}

/** Drop latch after human gap so the next slow typing starts clean. */
export function scQtyBurstMaybeExpireSession(session, nowMs) {
  session = session || scQtyBurstSessionInitial();
  var now = Number(nowMs) || 0;
  if ((session.swallowTerminatorsUntil || 0) > 0 && now > session.swallowTerminatorsUntil) {
    return scQtyBurstSessionReset(session);
  }
  return session;
}

function scQtyBurstExtendSwallowWindow(session, nowMs) {
  var now = Number(nowMs) || 0;
  var until = Math.max(session.lastBurstKeyAt || 0, now) + SC_QTY_BURST_HUMAN_GAP_MS;
  session.swallowTerminatorsUntil = Math.max(session.swallowTerminatorsUntil || 0, until);
  session.wedgeActive = true;
  return session;
}

function scWedgeBurstIsNewKey(burst, nowMs) {
  burst = burst || scWedgeBurstInitial();
  var now = Number(nowMs) || 0;
  return !burst.chars || now - burst.last > SC_WEDGE_BURST_GAP_MS;
}

/**
 * Key-qty #sc-qty: printable key (digit or alnum wedge char).
 * @param {string} fieldValue value in the input before this keydown (default action not applied).
 */
export function scQtyBurstOnPrintableKey(session, key, nowMs, fieldValue) {
  session = session || scQtyBurstSessionInitial();
  key = String(key || "");
  var now = Number(nowMs) || 0;
  session = scQtyBurstMaybeExpireSession(session, now);

  if (key.length !== 1 || !isWedgeBarcodeCharKey(key)) {
    return {
      session: session,
      preventDefault: false,
      restoreValue: null,
      rejectBurst: false,
    };
  }

  var field = String(fieldValue == null ? "" : fieldValue);
  var burst = session.burst || scWedgeBurstInitial();
  var gapSinceLatch = session.lastBurstKeyAt >= 0 ? now - session.lastBurstKeyAt : Infinity;
  var inSwallowWindow = scQtyBurstInSwallowWindow(session, now);
  var fastContinuation =
    inSwallowWindow || session.wedgeActive || gapSinceLatch <= SC_WEDGE_BURST_GAP_MS;

  if (!fastContinuation && gapSinceLatch >= SC_QTY_BURST_HUMAN_GAP_MS) {
    session = scQtyBurstSessionReset(session);
    burst = session.burst;
  }

  if (scWedgeBurstIsNewKey(burst, now)) {
    session.preBurstValue = field;
  }
  scWedgeBurstPushChar(burst, key, now);
  session.burst = burst;
  session.lastBurstKeyAt = now;

  var fastRun = burst.chars.length >= 2 && scWedgeKeyEventsAllFastFromBurst(burst);
  if (fastRun || (fastContinuation && (session.wedgeActive || inSwallowWindow))) {
    session = scQtyBurstExtendSwallowWindow(session, now);
    return {
      session: session,
      preventDefault: true,
      restoreValue: session.preBurstValue,
      rejectBurst: true,
    };
  }

  return {
    session: session,
    preventDefault: false,
    restoreValue: null,
    rejectBurst: false,
  };
}

/**
 * Key-qty #sc-qty: detect wedge on 2nd fast digit; restore field to pre-burst value.
 * @param {string} fieldValue value in the input before this keydown (default action not applied).
 */
export function scQtyBurstOnDigitKey(session, digitKey, nowMs, fieldValue) {
  return scQtyBurstOnPrintableKey(session, digitKey, nowMs, fieldValue);
}

/**
 * Swallow Enter / Tab / second CRLF Enter while qty burst latch is active.
 */
export function scQtyBurstOnTerminator(session, key, nowMs) {
  session = session || scQtyBurstSessionInitial();
  var now = Number(nowMs) || 0;
  session = scQtyBurstMaybeExpireSession(session, now);
  var burst = session.burst || scWedgeBurstInitial();
  var fastRun = burst.chars.length >= 2 && scWedgeKeyEventsAllFastFromBurst(burst);
  var latched =
    session.wedgeActive || fastRun || scQtyBurstInSwallowWindow(session, now);
  if (latched) {
    var restore = session.preBurstValue != null ? session.preBurstValue : "";
    session = scQtyBurstExtendSwallowWindow(session, now);
    scWedgeBurstReset(session.burst || scWedgeBurstInitial());
    return {
      session: session,
      swallow: true,
      restoreValue: restore,
      rejectBurst: true,
    };
  }
  return {
    session: scQtyBurstSessionReset(session),
    swallow: false,
    restoreValue: null,
    rejectBurst: false,
  };
}

/** @deprecated use scQtyBurstOnTerminator */
export function scQtyBurstOnEnter(session, nowMs) {
  return scQtyBurstOnTerminator(session, "Enter", nowMs);
}

/**
 * @param {{chars:string,t0:number,last:number}} burstState
 */
export function scQtyFieldWedgeBurstReject(burstState, nowMs) {
  burstState = burstState || scWedgeBurstInitial();
  var now = Number(nowMs) || 0;
  if (burstState.chars && burstState.chars.length >= SC_WEDGE_BURST_MIN_LEN) {
    var committed = scWedgeBurstCommitText(burstState, now);
    if (committed) return { reject: true };
  }
  if (burstState.chars && burstState.chars.length >= SC_BATCH_PICKER_BURST_MIN) {
    if (now - burstState.t0 <= SC_WEDGE_BURST_MAX_MS && scWedgeKeyEventsAllFastFromBurst(burstState)) {
      return { reject: true };
    }
  }
  return { reject: false };
}

function scWedgeKeyEventsAllFastFromBurst(state) {
  if (!state.chars || state.chars.length < 2) return true;
  var span = state.last - state.t0;
  var avg = span / (state.chars.length - 1);
  return avg <= SC_WEDGE_BURST_GAP_MS;
}

/** @param {unknown} raw field value */
export function scQtyCommitValidate(raw) {
  var s = String(raw == null ? "" : raw).trim();
  var n = Number(s);
  if (!isFinite(n) || n === 0) return { ok: false, code: "zero" };
  var digits = String(Math.abs(Math.round(n)));
  if (n > SC_QTY_MAX || digits.length > SC_QTY_MAX_DIGITS) return { ok: false, code: "max" };
  return { ok: true, qty: n };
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

/**
 * Packing tab: whether global USB wedge capture is eligible (box open, no sheet/modal, not saving).
 * @param {{mode?:string,pkView?:string,hasCurBox?:boolean,sheetOpen?:boolean,modalOpen?:boolean,saving?:boolean}} o
 */
export function pkPackWedgeScanReady(o) {
  o = o || {};
  if (String(o.mode || "") !== "pack") return false;
  if (String(o.pkView || "") !== "box") return false;
  if (!o.hasCurBox) return false;
  if (o.sheetOpen || o.modalOpen || o.saving) return false;
  return true;
}

/**
 * Shared document capture-phase USB wedge state machine (Stock Count & Packing).
 * @param {object} buf
 * @param {{key?:string,ctrlKey?:boolean,metaKey?:boolean,altKey?:boolean,isComposing?:boolean,keyCode?:number,nowMs?:number}} ev
 * @param {{target?:string,editableFocused?:boolean}} ctx
 */
export function scDocWedgeHandleEvent(buf, ev, ctx) {
  buf = buf || scWedgeBurstInitial();
  ev = ev || {};
  ctx = ctx || {};
  var target = String(ctx.target || "");
  if (!target) return { action: "ignore" };
  if (ctx.editableFocused) return { action: "ignore" };
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return { action: "ignore" };
  if (ev.isComposing || ev.keyCode === 229) return { action: "ignore" };
  var key = String(ev.key || "");
  var now = ev.nowMs != null ? Number(ev.nowMs) : Date.now();
  if (key === "Enter" || key === "Tab") {
    var term = scWedgeTerminatorCommit(buf, key, now);
    if (term.commit && term.text) {
      scWedgeBurstReset(buf);
      return {
        action: "commit",
        target: target,
        text: term.text,
        preventDefault: true,
        stopPropagation: true,
      };
    }
    if (key === "Enter" || !term.slowTab) scWedgeBurstReset(buf);
    return { action: "noop" };
  }
  var hk = scWedgeBurstHandleKey(buf, key, now);
  if (hk.action === "append") return { action: "buffer" };
  if (hk.action === "ignore") {
    if (key === " ") {
      return { action: "buffer", preventDefault: true, stopPropagation: true };
    }
    return { action: "buffer" };
  }
  if (hk.action === "reset") {
    scWedgeBurstReset(buf);
    return { action: "reset" };
  }
  if (key.length === 1) {
    scWedgeBurstReset(buf);
    return { action: "reset" };
  }
  return { action: "noop" };
}

var ScScanWedge = {
  VERSION: VERSION,
  SC_WEDGE_BURST_GAP_MS: SC_WEDGE_BURST_GAP_MS,
  SC_WEDGE_BURST_MIN_LEN: SC_WEDGE_BURST_MIN_LEN,
  SC_WEDGE_BURST_MAX_MS: SC_WEDGE_BURST_MAX_MS,
  SC_BATCH_PICKER_HUMAN_GAP_MS: SC_BATCH_PICKER_HUMAN_GAP_MS,
  SC_BATCH_PICKER_BURST_MIN: SC_BATCH_PICKER_BURST_MIN,
  SC_ENTER_LOCK_MS: SC_ENTER_LOCK_MS,
  SC_QTY_MAX: SC_QTY_MAX,
  SC_QTY_MAX_DIGITS: SC_QTY_MAX_DIGITS,
  keepScanFocusPreferred: keepScanFocusPreferred,
  isEditableFocused: isEditableFocused,
  isWedgeDigitKey: isWedgeDigitKey,
  isWedgeBarcodeCharKey: isWedgeBarcodeCharKey,
  isWedgeAlwaysSeparatorCharKey: isWedgeAlwaysSeparatorCharKey,
  isWedgeBurstSeparatorCharKey: isWedgeBurstSeparatorCharKey,
  scWedgeBurstHandleKey: scWedgeBurstHandleKey,
  scWedgeBurstCommitSuspicious: scWedgeBurstCommitSuspicious,
  scWedgeBurstInitial: scWedgeBurstInitial,
  scWedgeBurstPushDigit: scWedgeBurstPushDigit,
  scWedgeBurstPushChar: scWedgeBurstPushChar,
  scWedgeBurstCommitText: scWedgeBurstCommitText,
  scWedgeBurstReset: scWedgeBurstReset,
  scWedgeTerminatorCommit: scWedgeTerminatorCommit,
  scWedgeKeyEventsAllFast: scWedgeKeyEventsAllFast,
  scWedgeKeyEventsIsScannerBurst: scWedgeKeyEventsIsScannerBurst,
  batchPickerBufInitial: batchPickerBufInitial,
  batchPickerResetBuf: batchPickerResetBuf,
  batchPickerShouldSwallowKey: batchPickerShouldSwallowKey,
  batchPickerPushKey: batchPickerPushKey,
  batchPickerEvaluateKey: batchPickerEvaluateKey,
  batchPickerHumanPickAfterGap: batchPickerHumanPickAfterGap,
  scCountSheetShouldBlockScan: scCountSheetShouldBlockScan,
  pkPackWedgeScanReady: pkPackWedgeScanReady,
  scDocWedgeHandleEvent: scDocWedgeHandleEvent,
  scEnterLockHandleEnter: scEnterLockHandleEnter,
  SC_QTY_BURST_HUMAN_GAP_MS: SC_QTY_BURST_HUMAN_GAP_MS,
  scQtyBurstSessionInitial: scQtyBurstSessionInitial,
  scQtyBurstSessionReset: scQtyBurstSessionReset,
  scQtyBurstMaybeExpireSession: scQtyBurstMaybeExpireSession,
  scQtyBurstIsTerminatorKey: scQtyBurstIsTerminatorKey,
  scQtyBurstOnPrintableKey: scQtyBurstOnPrintableKey,
  scQtyBurstOnDigitKey: scQtyBurstOnDigitKey,
  scQtyBurstOnTerminator: scQtyBurstOnTerminator,
  scQtyBurstOnEnter: scQtyBurstOnEnter,
  scQtyFieldWedgeBurstReject: scQtyFieldWedgeBurstReject,
  scQtyCommitValidate: scQtyCommitValidate,
  SC_WEDGE_BURST_SCAN_MANUAL: SC_WEDGE_BURST_SCAN_MANUAL,
  shouldRefocusScScanInput: shouldRefocusScScanInput,
  shouldSelectQOnRefocus: shouldSelectQOnRefocus,
};

if (typeof globalThis !== "undefined") {
  globalThis.ScScanWedge = ScScanWedge;
}

export default ScScanWedge;