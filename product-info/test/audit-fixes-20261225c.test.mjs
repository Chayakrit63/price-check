import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as CatalogCore from "../lib/catalog-core.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HTML = readFileSync(join(ROOT, "index.html"), "utf8");

function extractFn(name) {
  const startRe = new RegExp(`function ${name}\\([^)]*\\)\\{`);
  const m = startRe.exec(HTML);
  assert.ok(m, `Could not locate function ${name} in product-info/index.html`);
  let depth = 0;
  let i = m.index + m[0].length - 1;
  let inStr = null;
  let escaped = false;
  for (; i < HTML.length; i++) {
    const ch = HTML[i];
    if (inStr) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = ch;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) return HTML.slice(m.index, i + 1);
    }
  }
  throw new Error(`Unterminated function ${name}`);
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function flushMicrotasks() {
  return new Promise((r) => setTimeout(r, 15));
}

function makeFakeEl(id = "") {
  const listeners = {};
  const attrs = {};
  const classes = new Set();
  const el = {
    id,
    value: "",
    textContent: "",
    innerHTML: "",
    disabled: false,
    style: {},
    children: [],
    classList: {
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      toggle: (c, force) => {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c);
          else classes.add(c);
        } else if (force) classes.add(c);
        else classes.delete(c);
      },
      contains: (c) => classes.has(c),
    },
    setAttribute: (k, v) => {
      attrs[k] = String(v);
    },
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    hasAttribute: (k) => k in attrs,
    addEventListener: (ev, fn) => {
      (listeners[ev] ||= []).push(fn);
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    contains: () => true,
    focus: () => {},
  };
  return el;
}

// ---------------------------------------------------------------------------
// Bug #1: PK_SOH.local must not override fresh Supabase SOH while online
// ---------------------------------------------------------------------------
function createSohSandbox(opts = {}) {
  const storage = Object.assign(Object.create(null), opts.storage || {});
  const apiGetCalls = [];
  const apiPostCalls = [];
  const toasts = [];
  const PK_SOH = {
    cache: {},
    local: {},
    list: [],
    imp: opts.imp || null,
    backendOk: opts.backendOk !== undefined ? opts.backendOk : null,
    last: null,
    lineFilter: null,
  };
  const elMap = Object.create(null);
  if (opts.sohCtrVal != null) {
    const el = makeFakeEl("soh-ctr");
    el.value = opts.sohCtrVal;
    elMap["soh-ctr"] = el;
  }

  const fnCode = [
    extractFn("pkSohNormEntry"),
    extractFn("pkSohForFrom"),
    extractFn("pkSohClearLocal"),
    extractFn("pkSohPutCache"),
    extractFn("pkSohStoreLocal"),
    extractFn("pkEnsureSohForBox"),
    extractFn("pkFetchSoh"),
    extractFn("pkSohUpload"),
  ].join("\n");

  const factory = new Function(
    "deps",
    `
    var PK_SOH = deps.PK_SOH;
    var PKSOHLOCAL = "productInfo.posSoh.local";
    var localStorage = deps.localStorage;
    var sohMapFromRowsFn = deps.sohMapFromRows;
    var pkSohIsUnknownApi = function(res){ return !!(res && res.unknownApi); };
    var pkSohLoadLocalStore = function(){
      try { PK_SOH.local = JSON.parse(localStorage.getItem(PKSOHLOCAL) || "{}") || {}; }
      catch(e){ PK_SOH.local = {}; }
    };
    var pkSaveSohLocalStore = function(){
      try {
        localStorage.setItem(PKSOHLOCAL, JSON.stringify(PK_SOH.local || {}));
        return true;
      } catch(e){ return false; }
    };
    var pkSohSaveLocalStore = function(){
      if(!pkSaveSohLocalStore()) toast("บันทึกแคช SOH ในเครื่องไม่ได้ · Storage full","warn");
    };
    var apiGet = deps.apiGet;
    var apiPost = deps.apiPost;
    var pkFetchCounterPacked = function(){ return Promise.resolve(null); };
    var pkRenderSohChip = function(){};
    var pkRenderSohLast = function(){};
    var pkRenderSohSummary = function(){};
    var pkRenderSohUi = function(){ deps.onRenderUi && deps.onRenderUi(); };
    var pkRenderLines = function(){};
    var pkSohRememberMap = function(){};
    var pkSohRenderList = function(){};
    var pkSohRefreshList = function(){};
    var show = function(){};
    var toast = function(m, t){ deps.toasts.push({ m: m, t: t }); };
    var $ = function(id){ return deps.elMap[id] || null; };
    ${fnCode}
    return {
      pkSohNormEntry: pkSohNormEntry,
      pkSohForFrom: pkSohForFrom,
      pkSohClearLocal: pkSohClearLocal,
      pkSohPutCache: pkSohPutCache,
      pkSohStoreLocal: pkSohStoreLocal,
      pkEnsureSohForBox: pkEnsureSohForBox,
      pkFetchSoh: pkFetchSoh,
      pkSohUpload: pkSohUpload,
    };
    `
  );

  const localStorageMock = {
    getItem: (k) => (k in storage ? storage[k] : null),
    setItem: (k, v) => {
      if (opts.storageWriteThrows) throw new Error("QuotaExceededError");
      storage[k] = String(v);
    },
    removeItem: (k) => {
      if (opts.storageWriteThrows) throw new Error("SecurityError");
      delete storage[k];
    },
  };

  const api = factory({
    PK_SOH,
    localStorage: localStorageMock,
    sohMapFromRows: CatalogCore.sohMapFromRows,
    apiGet: (params) => {
      apiGetCalls.push(params);
      return opts.apiGet ? opts.apiGet(params) : Promise.resolve({ ok: true, rows: [] });
    },
    apiPost: (body) => {
      apiPostCalls.push(body);
      return opts.apiPost ? opts.apiPost(body) : Promise.resolve({ ok: true });
    },
    toasts,
    elMap,
    onRenderUi: opts.onRenderUi,
  });

  return { api, PK_SOH, storage, apiGetCalls, apiPostCalls, toasts };
}

test("Bug #1: pkFetchSoh online ignores stale PK_SOH.local, uses Supabase, and clears PK_SOH.local", async () => {
  const ctr = "GAYSORN - DR. VRANJES";
  const staleLocal = {
    [ctr.toLowerCase()]: {
      counter: ctr,
      asOf: "24/12/2026",
      rows: [{ sku: "OLD1", qty: 649, desc: "Old" }],
      skuCount: 1,
      pcs: 649,
      local: true,
    },
  };

  const sb = createSohSandbox({
    storage: { "productInfo.posSoh.local": JSON.stringify(staleLocal) },
    apiGet: async () => ({
      ok: true,
      counter: ctr,
      asOf: "25/12/2026",
      rows: [{ sku: "NEW1", qty: 421, desc: "Fresh" }],
      skuCount: 1,
      pcs: 421,
    }),
  });

  // Prime RAM cache with local entry via synchronous pkSohForFrom (just like UI render does)
  const syncLocal = sb.api.pkSohForFrom(ctr);
  assert.equal(syncLocal.pcs, 649);
  assert.equal(syncLocal.local, true);

  // Online pkFetchSoh MUST NOT short-circuit on cached.local === true
  const fetched = await sb.api.pkFetchSoh(ctr);
  assert.equal(sb.apiGetCalls.length, 1);
  assert.equal(fetched.pcs, 421);
  assert.equal(fetched.local, false);
  assert.equal(fetched.map.NEW1.qty, 421);
  assert.equal(fetched.map.OLD1, undefined);

  // PK_SOH.local must be cleared in memory and removed from localStorage when empty
  assert.equal(sb.PK_SOH.local[ctr.toLowerCase()], undefined);
  assert.equal(sb.storage["productInfo.posSoh.local"], undefined);

  // Second call uses RAM server cache (!cached.local) without redundant RPC
  const cachedAgain = await sb.api.pkFetchSoh(ctr);
  assert.equal(sb.apiGetCalls.length, 1);
  assert.equal(cachedAgain.pcs, 421);
});

test("Bug #1: pkFetchSoh falls back to PK_SOH.local when offline (catch or backendOk === false)", async () => {
  const ctr = "GAYSORN - DR. VRANJES";
  const localSeed = {
    [ctr.toLowerCase()]: {
      counter: ctr,
      asOf: "24/12/2026",
      rows: [{ sku: "OFF1", qty: 12, desc: "Offline item" }],
      skuCount: 1,
      pcs: 12,
      local: true,
    },
  };

  // Case A: network error (catch)
  const sbNetErr = createSohSandbox({
    storage: { "productInfo.posSoh.local": JSON.stringify(localSeed) },
    apiGet: async () => {
      throw new Error("Failed to fetch");
    },
  });
  const fb1 = await sbNetErr.api.pkFetchSoh(ctr);
  assert.equal(fb1.pcs, 12);
  assert.equal(fb1.local, true);
  assert.equal(sbNetErr.PK_SOH.backendOk, false);
  // Stale local must NOT be deleted on offline failure
  assert.ok(JSON.parse(sbNetErr.storage["productInfo.posSoh.local"])[ctr.toLowerCase()]);

  // Case B: backendOk === false skips network and returns local fallback
  const sbOffline = createSohSandbox({
    backendOk: false,
    storage: { "productInfo.posSoh.local": JSON.stringify(localSeed) },
    apiGet: async () => {
      throw new Error("should not be called");
    },
  });
  const fb2 = await sbOffline.api.pkFetchSoh(ctr);
  assert.equal(sbOffline.apiGetCalls.length, 0);
  assert.equal(fb2.pcs, 12);
  assert.equal(fb2.local, true);
});

test("Bug #1: pkSohUpload clears PK_SOH.local on Supabase success and caches server copy", async () => {
  const ctr = "GAYSORN - DR. VRANJES";
  const staleLocal = {
    [ctr.toLowerCase()]: {
      counter: ctr,
      asOf: "24/12/2026",
      rows: [{ sku: "OLD1", qty: 649 }],
      skuCount: 1,
      pcs: 649,
      local: true,
    },
  };
  const sb = createSohSandbox({
    storage: { "productInfo.posSoh.local": JSON.stringify(staleLocal) },
    sohCtrVal: ctr,
    imp: {
      reportName: "Inv",
      fileName: "new.xls",
      asOf: "25/12/2026",
      rows: [{ sku: "NEW1", qty: 627, desc: "New" }],
      skuCount: 1,
      pcs: 627,
    },
    apiPost: async () => ({ ok: true, skuCount: 1 }),
  });

  sb.api.pkSohUpload(false);
  await flushMicrotasks();

  assert.equal(sb.apiPostCalls.length, 1);
  assert.equal(sb.PK_SOH.cache[ctr.toLowerCase()].pcs, 627);
  assert.equal(sb.PK_SOH.cache[ctr.toLowerCase()].local, false);
  assert.equal(sb.PK_SOH.local[ctr.toLowerCase()], undefined);
  assert.equal(sb.storage["productInfo.posSoh.local"], undefined);
});

test("Bug #1: pkEnsureSohForBox refreshes local-only SOH online unless keepLocal is set", async () => {
  const ctr = "GAYSORN - DR. VRANJES";
  const staleLocal = {
    [ctr.toLowerCase()]: {
      counter: ctr,
      asOf: "24/12/2026",
      rows: [{ sku: "OLD1", qty: 10 }],
      skuCount: 1,
      pcs: 10,
      local: true,
    },
  };

  // Without keepLocal -> fetches fresh server SOH
  const sb1 = createSohSandbox({
    storage: { "productInfo.posSoh.local": JSON.stringify(staleLocal) },
    apiGet: async () => ({
      ok: true,
      counter: ctr,
      asOf: "25/12/2026",
      rows: [{ sku: "NEW1", qty: 20 }],
      skuCount: 1,
      pcs: 20,
    }),
  });
  sb1.api.pkEnsureSohForBox({ from: ctr, boxNo: "PK-1" });
  await flushMicrotasks();
  assert.equal(sb1.apiGetCalls.length, 1);
  assert.equal(sb1.PK_SOH.cache[ctr.toLowerCase()].pcs, 20);
  assert.equal(sb1.PK_SOH.cache[ctr.toLowerCase()].local, false);

  // With keepLocal:true (deviceOnly import) -> keeps local SOH without overwriting from server
  const sb2 = createSohSandbox({
    storage: { "productInfo.posSoh.local": JSON.stringify(staleLocal) },
    apiGet: async () => ({
      ok: true,
      counter: ctr,
      rows: [{ sku: "SRV", qty: 99 }],
      skuCount: 1,
      pcs: 99,
    }),
  });
  sb2.api.pkEnsureSohForBox({ from: ctr, boxNo: "PK-1" }, { keepLocal: true });
  await flushMicrotasks();
  assert.equal(sb2.apiGetCalls.length, 0);
  assert.equal(sb2.PK_SOH.cache[ctr.toLowerCase()].pcs, 10);
});

// ---------------------------------------------------------------------------
// Bugs #2, #4, #6: Counter Check run() reqSeq race guard, unsaved open box,
// and NOT IN MASTER tap/brand handling
// ---------------------------------------------------------------------------
function createCounterCheckHarness(opts = {}) {
  const elMap = Object.create(null);
  const qEl = makeFakeEl("q");
  const shP = makeFakeEl("sh-p");
  const bodyEl = makeFakeEl("sheet-body");
  const ctrInput = makeFakeEl("ctr-check-ctr");
  const runBtn = makeFakeEl("ctr-check-run");
  const refreshBtn = makeFakeEl("ctr-check-refresh");
  const copyBtn = makeFakeEl("ctr-check-copy");
  const xlsxBtn = makeFakeEl("ctr-check-xlsx");
  const bodyHost = makeFakeEl("ctr-check-body");
  const listEl = makeFakeEl("ctr-check-list");
  const qSearch = makeFakeEl("ctr-check-q");
  const metaEl = makeFakeEl("ctr-check-meta");
  const dashEl = makeFakeEl("ctr-check-dash");
  const typesEl = makeFakeEl("ctr-check-types");
  const issuesEl = makeFakeEl("ctr-check-issues");
  const brandsEl = makeFakeEl("ctr-check-brands");
  const filtEl = makeFakeEl("ctr-check-filt");
  const chartsTog = makeFakeEl("ctr-check-charts-tog");

  Object.assign(elMap, {
    q: qEl,
    "sh-p": shP,
    "ctr-check-ctr": ctrInput,
    "ctr-check-run": runBtn,
    "ctr-check-refresh": refreshBtn,
    "ctr-check-copy": copyBtn,
    "ctr-check-xlsx": xlsxBtn,
    "ctr-check-body": bodyHost,
    "ctr-check-list": listEl,
    "ctr-check-q": qSearch,
    "ctr-check-meta": metaEl,
    "ctr-check-dash": dashEl,
    "ctr-check-types": typesEl,
    "ctr-check-issues": issuesEl,
    "ctr-check-brands": brandsEl,
    "ctr-check-filt": filtEl,
    "ctr-check-charts-tog": chartsTog,
  });

  let shellMounted = false;
  bodyHost.querySelector = (sel) => {
    if (sel === "#ctr-check-q") return shellMounted ? qSearch : null;
    if (sel === "#ctr-check-list") return shellMounted ? listEl : null;
    return null;
  };
  Object.defineProperty(bodyHost, "innerHTML", {
    get() {
      return this._html || "";
    },
    set(v) {
      this._html = String(v);
      shellMounted = this._html.includes('id="ctr-check-list"');
    },
  });

  const storage = Object.assign(Object.create(null), opts.storage || {});
  const localStorageMock = {
    getItem: (k) => (k in storage ? storage[k] : null),
    setItem: (k, v) => {
      storage[k] = String(v);
    },
    removeItem: (k) => {
      delete storage[k];
    },
  };

  let currentBox = opts.curBox || null;
  const exportedPayloads = [];
  const PK_SOH = { cache: {}, local: {}, list: [], backendOk: null };

  const fnCode = [
    extractFn("pkSohNormEntry"),
    extractFn("pkSohForFrom"),
    extractFn("pkSohClearLocal"),
    extractFn("pkSohPutCache"),
    extractFn("pkFetchSoh"),
    extractFn("pkSohBrandOf"),
    extractFn("pkMergeOpenDraftIntoBundles"),
    extractFn("pkCounterCheckShareText"),
    extractFn("pkOpenCounterCheck"),
  ].join("\n");

  const factory = new Function(
    "deps",
    `
    var PackingActiveCounter = {};
    var window = { CatalogCore: deps.CatalogCore, PackingActiveCounter: PackingActiveCounter };
    var CatalogCore = deps.CatalogCore;
    var PK_SOH = deps.PK_SOH;
    var PKSOHLOCAL = "productInfo.posSoh.local";
    var localStorage = deps.localStorage;
    var CSV_COLS = CatalogCore.PK_EXPORT_CSV_COLS;
    var MODE = "pack";
    var PKVIEW = "box";
    var pkCounters = [];
    var $ = function(id){ return deps.elMap[id] || null; };
    var esc = function(s){ return String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); };
    var openSheet = function(){ return deps.bodyEl; };
    var closeSheet = function(){};
    var setTab = function(t){ MODE = t; };
    var pkShow = function(v){ PKVIEW = v; };
    var hideSug = function(){};
    var runSuggest = function(){};
    var toast = function(){};
    var lookup = deps.lookup || function(){ return null; };
    var curBox = function(){ return deps.getCurBox(); };
    var packItemList = function(b){ return (b && b.lines) || []; };
    var boxSeqOf = function(l){ return (l && l.boxSeq) || 1; };
    var pkSavedActiveCounter = function(){ return ""; };
    var pkEffectivePinned = function(){ return []; };
    var pkFilterClosedFrom = function(a){ return a || []; };
    var pkComboBind = function(){};
    var ctrCheckChartsCollapsedRead = function(){ return false; };
    var ctrCheckChartsCollapsedWrite = function(){};
    var ctrCheckDashboardHtml = function(){ return ""; };
    var ctrCheckTypeDefs = function(){ return []; };
    var ctrCheckIssueDefs = function(){ return []; };
    var ctrCheckChipBtnHtml = function(){ return ""; };
    var pkCatalogCoreStale = function(){ return false; };
    var pkStaleCoreHtml = function(){ return ""; };
    var pkReloadFresh = function(){};
    var pkSohIsUnknownApi = function(r){ return !!(r && r.unknownApi); };
    var pkSohLoadLocalStore = function(){
      try { PK_SOH.local = JSON.parse(localStorage.getItem(PKSOHLOCAL) || "{}") || {}; }
      catch(e){ PK_SOH.local = {}; }
    };
    var pkSaveSohLocalStore = function(){
      try {
        localStorage.setItem(PKSOHLOCAL, JSON.stringify(PK_SOH.local || {}));
        return true;
      } catch(e){ return false; }
    };
    var pkSohSaveLocalStore = function(){
      if(!pkSaveSohLocalStore()) toast("บันทึกแคช SOH ในเครื่องไม่ได้ · Storage full","warn");
    };
    var sohMapFromRowsFn = CatalogCore.sohMapFromRows;
    var pkExportRowsToLines = function(res){ return CatalogCore.pkExportRowsToLines(res, CSV_COLS); };
    var packingCounterCheckFn = CatalogCore.packingCounterCheck;
    var enrichCounterCheckFn = CatalogCore.enrichCounterCheck;
    var filterCounterCheckRowsFn = CatalogCore.filterCounterCheckRows;
    var counterCheckIssueCountsFn = CatalogCore.counterCheckIssueCounts;
    var counterCheckTypeCountsFn = CatalogCore.counterCheckTypeCounts;
    var counterCheckRowStatsFn = CatalogCore.counterCheckRowStats;
    var apiGet = deps.apiGet;
    var pkBatchExportNos = deps.pkBatchExportNos;
    var pkExportCounterCheckXlsx = function(payload){
      deps.exportedPayloads.push(payload);
      return Promise.resolve({ fileName: "test.xlsx" });
    };
    ${fnCode}
    return {
      pkMergeOpenDraftIntoBundles: pkMergeOpenDraftIntoBundles,
      pkOpenCounterCheck: pkOpenCounterCheck,
    };
    `
  );

  const api = factory({
    CatalogCore,
    PK_SOH,
    localStorage: localStorageMock,
    elMap,
    bodyEl,
    lookup: opts.lookup,
    getCurBox: () => currentBox,
    apiGet: opts.apiGet,
    pkBatchExportNos: opts.pkBatchExportNos,
    exportedPayloads,
  });

  return {
    api,
    elMap,
    PK_SOH,
    storage,
    exportedPayloads,
    setCurBox: (b) => {
      currentBox = b;
    },
  };
}

test("Bug #2: Counter Check run() ignores stale responses and late errors via reqSeq", async () => {
  const dSohA = deferred();
  const dBoxesA = deferred();
  const dSohB = deferred();
  const dBoxesB = deferred();

  const h = createCounterCheckHarness({
    apiGet: (p) => {
      if (p.api === "possoh" && p.counter === "Counter A") return dSohA.promise;
      if (p.api === "boxes" && p.q === "Counter A") return dBoxesA.promise;
      if (p.api === "possoh" && p.counter === "Counter B") return dSohB.promise;
      if (p.api === "boxes" && p.q === "Counter B") return dBoxesB.promise;
      return Promise.resolve({ ok: true, rows: [], boxes: [] });
    },
    pkBatchExportNos: async () => ({ cols: CatalogCore.PK_EXPORT_CSV_COLS, rows: [], ok: true }),
  });

  // Open on Counter A (triggers run(false) #1)
  h.api.pkOpenCounterCheck("Counter A");

  // Switch to Counter B before A finishes (triggers run(false) #2)
  h.elMap["ctr-check-ctr"].value = "Counter B";
  h.elMap["ctr-check-run"].onclick();

  // Resolve Counter B first
  dSohB.resolve({
    ok: true,
    counter: "Counter B",
    asOf: "25/12/2026",
    rows: [{ sku: "SKU-B", qty: 5, desc: "BrandB Product" }],
    skuCount: 1,
    pcs: 5,
  });
  dBoxesB.resolve({ ok: true, boxes: [] });
  await flushMicrotasks();

  // Trigger Excel export to capture Counter B state
  h.elMap["ctr-check-xlsx"].onclick();
  await flushMicrotasks();
  assert.equal(h.exportedPayloads.length, 1);
  assert.equal(h.exportedPayloads[0].counter, "Counter B");
  assert.equal(h.exportedPayloads[0].asOf, "25/12/2026");
  assert.ok(h.exportedPayloads[0].sohMap["SKU-B"]);

  // Now resolve stale Counter A late — MUST NOT overwrite Counter B
  dSohA.resolve({
    ok: true,
    counter: "Counter A",
    asOf: "01/01/2020",
    rows: [{ sku: "SKU-A", qty: 99, desc: "BrandA Stale" }],
    skuCount: 1,
    pcs: 99,
  });
  dBoxesA.resolve({ ok: true, boxes: [] });
  await flushMicrotasks();

  h.elMap["ctr-check-xlsx"].onclick();
  await flushMicrotasks();
  assert.equal(h.exportedPayloads.length, 2);
  assert.equal(h.exportedPayloads[1].counter, "Counter B");
  assert.equal(h.exportedPayloads[1].asOf, "25/12/2026");
  assert.ok(h.exportedPayloads[1].sohMap["SKU-B"]);
  assert.equal(h.exportedPayloads[1].sohMap["SKU-A"], undefined);
  assert.match(h.elMap["ctr-check-list"].innerHTML, /SKU-B/);
  assert.doesNotMatch(h.elMap["ctr-check-list"].innerHTML, /SKU-A/);
});

test("Bug #2: Counter Check stale request rejection does not overwrite newer counter state", async () => {
  const dSohA = deferred();
  const dBoxesA = deferred();
  const dSohB = deferred();
  const dBoxesB = deferred();

  const h = createCounterCheckHarness({
    apiGet: (p) => {
      if (p.api === "possoh" && p.counter === "Counter A") return dSohA.promise;
      if (p.api === "boxes" && p.q === "Counter A") return dBoxesA.promise;
      if (p.api === "possoh" && p.counter === "Counter B") return dSohB.promise;
      if (p.api === "boxes" && p.q === "Counter B") return dBoxesB.promise;
      return Promise.resolve({ ok: true, rows: [], boxes: [] });
    },
    pkBatchExportNos: async () => ({ cols: CatalogCore.PK_EXPORT_CSV_COLS, rows: [], ok: true }),
  });

  h.api.pkOpenCounterCheck("Counter A");
  h.elMap["ctr-check-ctr"].value = "Counter B";
  h.elMap["ctr-check-run"].onclick();

  dSohB.resolve({
    ok: true,
    counter: "Counter B",
    asOf: "25/12/2026",
    rows: [{ sku: "SKU-B", qty: 2, desc: "Item B" }],
    skuCount: 1,
    pcs: 2,
  });
  dBoxesB.resolve({ ok: true, boxes: [] });
  await flushMicrotasks();

  // Reject stale Counter A late
  dSohA.reject(new Error("timeout"));
  dBoxesA.reject(new Error("timeout"));
  await flushMicrotasks();

  assert.equal(h.elMap["ctr-check-xlsx"].disabled, false);
  assert.match(h.elMap["ctr-check-list"].innerHTML, /SKU-B/);
  assert.doesNotMatch(h.elMap["ctr-check-body"].innerHTML, /ctr-check-err/);
});

test("Bug #4: saved & synced open box (boxNo set, dirty=false) is NOT tagged ยังไม่บันทึก", async () => {
  const ctr = "GAYSORN - DR. VRANJES";
  const serverRow = [
    "PK-261225-018",
    "",
    "",
    "WH",
    ctr,
    "",
    "Beam",
    "Open",
    "1/1",
    "1",
    "1",
    "SKU1",
    "88500001",
    "Perfume A",
    "DRV",
    "2",
    "",
  ];

  // 1) Open box ALREADY synced to server (boxNo present, dirty: false)
  const hSaved = createCounterCheckHarness({
    curBox: {
      boxNo: "PK-261225-018",
      from: ctr,
      dirty: false,
      lines: [{ sku: "SKU1", qty: 2, ean: "88500001", desc: "Perfume A", brand: "DRV", flag: "", boxSeq: 1 }],
    },
    apiGet: async (p) => {
      if (p.api === "possoh") {
        return { ok: true, counter: ctr, asOf: "25/12/2026", rows: [{ sku: "SKU1", qty: 5, desc: "Perfume A" }], skuCount: 1, pcs: 5 };
      }
      return { ok: true, boxes: [{ boxNo: "PK-261225-018", from: ctr, status: "Open" }] };
    },
    pkBatchExportNos: async () => ({ cols: CatalogCore.PK_EXPORT_CSV_COLS, rows: [serverRow], ok: true }),
  });

  const mergedSaved = hSaved.api.pkMergeOpenDraftIntoBundles(ctr, {
    "PK-261225-018": { boxNo: "PK-261225-018", lines: [{ sku: "SKU1", qty: 2 }] },
  });
  assert.equal(mergedSaved.includedOpen, false);

  hSaved.api.pkOpenCounterCheck(ctr);
  await flushMicrotasks();
  hSaved.elMap["ctr-check-xlsx"].onclick();
  await flushMicrotasks();

  const savedExport = hSaved.exportedPayloads[0];
  assert.equal(savedExport.includedOpen, false);
  assert.equal(savedExport.check.totals.unsavedSku, 0);
  assert.equal(savedExport.check.totals.unsavedPcs, 0);
  assert.equal(savedExport.check.rows[0].draftPacked, 0);

  // 2) Reopened box WITH unsaved edits (dirty: true) -> MUST be tagged ยังไม่บันทึก
  const hDirty = createCounterCheckHarness({
    curBox: {
      boxNo: "PK-261225-018",
      from: ctr,
      dirty: true,
      lines: [{ sku: "SKU1", qty: 3, ean: "88500001", desc: "Perfume A", brand: "DRV", flag: "", boxSeq: 1 }],
    },
    apiGet: async (p) => {
      if (p.api === "possoh") {
        return { ok: true, counter: ctr, asOf: "25/12/2026", rows: [{ sku: "SKU1", qty: 5, desc: "Perfume A" }], skuCount: 1, pcs: 5 };
      }
      return { ok: true, boxes: [{ boxNo: "PK-261225-018", from: ctr, status: "Open" }] };
    },
    pkBatchExportNos: async () => ({ cols: CatalogCore.PK_EXPORT_CSV_COLS, rows: [serverRow], ok: true }),
  });

  hDirty.api.pkOpenCounterCheck(ctr);
  await flushMicrotasks();
  hDirty.elMap["ctr-check-xlsx"].onclick();
  await flushMicrotasks();

  const dirtyExport = hDirty.exportedPayloads[0];
  assert.equal(dirtyExport.includedOpen, true);
  assert.equal(dirtyExport.check.totals.unsavedSku, 1);
  assert.equal(dirtyExport.check.totals.unsavedPcs, 3);
  assert.equal(dirtyExport.check.rows[0].packed, 3);

  // 3) Brand-new local draft (!boxNo) -> MUST be tagged ยังไม่บันทึก
  const hNew = createCounterCheckHarness({
    curBox: {
      boxNo: "",
      from: ctr,
      dirty: false,
      lines: [{ sku: "SKU1", qty: 1, ean: "88500001", desc: "Perfume A", brand: "DRV", flag: "", boxSeq: 1 }],
    },
    apiGet: async (p) => {
      if (p.api === "possoh") {
        return { ok: true, counter: ctr, asOf: "25/12/2026", rows: [{ sku: "SKU1", qty: 5, desc: "Perfume A" }], skuCount: 1, pcs: 5 };
      }
      return { ok: true, boxes: [] };
    },
    pkBatchExportNos: async () => ({ cols: CatalogCore.PK_EXPORT_CSV_COLS, rows: [], ok: true }),
  });

  hNew.api.pkOpenCounterCheck(ctr);
  await flushMicrotasks();
  hNew.elMap["ctr-check-xlsx"].onclick();
  await flushMicrotasks();

  const newExport = hNew.exportedPayloads[0];
  assert.equal(newExport.includedOpen, true);
  assert.equal(newExport.check.totals.unsavedSku, 1);
  assert.equal(newExport.check.totals.unsavedPcs, 1);
});

// ---------------------------------------------------------------------------
// Bug #5: No duplicate "+" in Stock Count Spotlight Hero Card
// ---------------------------------------------------------------------------
test("Bug #5: scRenderSpotlight shows single + on positive delta while stockCountFormatLastScanDelta stays untouched", () => {
  // CatalogCore.stockCountFormatLastScanDelta must remain untouched
  assert.equal(CatalogCore.stockCountFormatLastScanDelta(1), "+1");
  assert.equal(CatalogCore.stockCountFormatLastScanDelta(5), "+5");
  assert.equal(CatalogCore.stockCountFormatLastScanDelta(-2), "\u22122");
  assert.equal(CatalogCore.stockCountFormatLastScanDelta(0), "0");

  const spotEl = makeFakeEl("sc-spotlight");
  const fnCode = extractFn("scRenderSpotlight");

  const runSpot = new Function(
    "deps",
    `
    var SC = deps.SC;
    var scSpotFlashSeq = 1, scSpotFlashedSeq = 0;
    var $ = function(id){ return id === "sc-spotlight" ? deps.spotEl : null; };
    var show = function(){};
    var esc = function(s){ return String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); };
    var scNetLookup = function(net, k){ return net[k] || null; };
    var scSohRowForNet = function(){ return { sku: "3111101", barcode: "805", desc: "Sample EDP", brand: "SMN", qty: 10 }; };
    var scSohRecForSku = function(){ return null; };
    var scRowCode = function(n, k){ return (n && n.sku) || k; };
    var scPosForNet = function(){ return 10; };
    var scRowBucket = function(){ return "STOCK"; };
    var scBrandOf = function(){ return "SMN"; };
    var scPassFilters = function(){ return true; };
    var scSohStatusFor = function(){ return { className: "ok", text: "POS 10 · นับแล้ว 4 · เหลือ 6" }; };
    var scFormatLastScanDelta = deps.formatDelta;
    var scSpotTimeLabel = function(){ return "12:00:00"; };
    var scBatchBadge = function(){ return ""; };
    ${fnCode}
    scRenderSpotlight(deps.net);
    return deps.spotEl.innerHTML;
    `
  );

  // Positive delta (+1): trail must have exactly one "+" and no sc-spot-op span
  const htmlPos = runSpot({
    SC: { mode: "scan", lastScan: { key: "3111101", sku: "3111101", prevQty: 3, delta: 1, newQty: 4, scannedAt: 1000, mode: "scan" } },
    net: { "3111101": { sku: "3111101", qty: 4, desc: "Sample EDP" } },
    spotEl,
    formatDelta: CatalogCore.stockCountFormatLastScanDelta,
  });
  assert.doesNotMatch(htmlPos, /sc-spot-op/);
  const trailMatch = htmlPos.match(/<div class="sc-spot-trail">[\s\S]*?<\/div><div class="sc-spot-acts">/);
  assert.ok(trailMatch, "trail block present");
  assert.equal((trailMatch[0].match(/\+/g) || []).length, 1, "expected exactly one '+' in trail");
  assert.match(trailMatch[0], /sc-spot-delta-val">\+1</);

  // Negative delta (-2)
  const htmlNeg = runSpot({
    SC: { mode: "scan", lastScan: { key: "3111101", sku: "3111101", prevQty: 5, delta: -2, newQty: 3, scannedAt: 1000, mode: "edit" } },
    net: { "3111101": { sku: "3111101", qty: 3, desc: "Sample EDP" } },
    spotEl,
    formatDelta: CatalogCore.stockCountFormatLastScanDelta,
  });
  assert.match(htmlNeg, /ปรับครั้งนี้/);
  assert.match(htmlNeg, /sc-spot-delta-val is-neg">\u22122</);

  // Zero delta (0)
  const htmlZero = runSpot({
    SC: { mode: "scan", lastScan: { key: "3111101", sku: "3111101", prevQty: 3, delta: 0, newQty: 3, scannedAt: 1000, mode: "edit" } },
    net: { "3111101": { sku: "3111101", qty: 3, desc: "Sample EDP" } },
    spotEl,
    formatDelta: CatalogCore.stockCountFormatLastScanDelta,
  });
  assert.match(htmlZero, /sc-spot-delta-val is-zero">0</);
});

// ---------------------------------------------------------------------------
// Bug #6: NOT IN MASTER tap fill without barcode + no fake Brand from desc
// ---------------------------------------------------------------------------
test("Bug #6: NOT IN MASTER without barcode fills desc/empty on tap and never infers brand from desc", async () => {
  const ctr = "GAYSORN - DR. VRANJES";
  const exportRows = [
    // NIM with desc only (no barcode, no brand)
    ["PK-1", "", "", "WH", ctr, "", "Beam", "Closed", "1/1", "1", "1", "-", "", "Mystery Box Item", "", "2", "NOT IN MASTER"],
    // NIM with barcode + desc (no brand)
    ["PK-1", "", "", "WH", ctr, "", "Beam", "Closed", "1/1", "1", "2", "-", "9998887776661", "Barcode Only Nim", "", "1", "NOT IN MASTER"],
    // NIM with explicit brand
    ["PK-1", "", "", "WH", ctr, "", "Beam", "Closed", "1/1", "1", "3", "-", "9998887776662", "Branded Nim", "DIPTYQUE", "1", "NOT IN MASTER"],
    // NIM with neither barcode nor desc
    ["PK-1", "", "", "WH", ctr, "", "Beam", "Closed", "1/1", "1", "4", "-", "", "", "", "1", "NOT IN MASTER"],
  ];

  const h = createCounterCheckHarness({
    apiGet: async (p) => {
      if (p.api === "possoh") {
        return {
          ok: true,
          counter: ctr,
          asOf: "25/12/2026",
          rows: [{ sku: "REAL-1", qty: 3, desc: "DIPTYQUE EDP 75ML" }],
          skuCount: 1,
          pcs: 3,
        };
      }
      return { ok: true, boxes: [{ boxNo: "PK-1", from: ctr, status: "Closed" }] };
    },
    pkBatchExportNos: async () => ({ cols: CatalogCore.PK_EXPORT_CSV_COLS, rows: exportRows, ok: true }),
  });

  h.api.pkOpenCounterCheck(ctr);
  await flushMicrotasks();

  // Switch issueCat to ALL so all rows are rendered, and capture check via xlsx export
  h.elMap["ctr-check-xlsx"].onclick();
  await flushMicrotasks();
  const rows = h.exportedPayloads[0].check.rows;

  const nimDescOnly = rows.find((r) => r.desc === "Mystery Box Item");
  const nimWithBc = rows.find((r) => r.barcode === "9998887776661");
  const nimBranded = rows.find((r) => r.barcode === "9998887776662");
  const nimEmpty = rows.find((r) => r.notInMaster && !r.barcode && !r.desc);
  const realRow = rows.find((r) => r.sku === "REAL-1");

  assert.ok(nimDescOnly && nimWithBc && nimBranded && nimEmpty && realRow);

  // Bug #6b: NIM rows without explicit brand must NOT infer first word of desc as brand
  assert.equal(nimDescOnly.brand, "");
  assert.equal(nimWithBc.brand, "");
  assert.equal(nimEmpty.brand, "");
  // NIM row with explicit brand keeps it
  assert.equal(nimBranded.brand, "DIPTYQUE");
  // Real POS SKU row still gets brand enrichment via pkSohBrandOf
  assert.equal(realRow.brand, "DIPTYQUE");
  // Brand filter chips must NOT include "Mystery" or "Barcode"
  assert.doesNotMatch(h.elMap["ctr-check-brands"].innerHTML, /Mystery|Barcode/);

  // Bug #6a: tapping NIM rows in #ctr-check-list fills $("q").value properly
  function tapRow(row) {
    const fakeBtn = {
      getAttribute: (k) => (k === "data-sku" ? row.rowKey : k === "data-st" ? row.status : null),
    };
    h.elMap["ctr-check-list"].onclick({
      target: { closest: (sel) => (sel === ".ctr-check-item" ? fakeBtn : null) },
    });
    return h.elMap.q.value;
  }

  assert.equal(tapRow(nimDescOnly), "Mystery Box Item");
  assert.equal(tapRow(nimEmpty), "");
  assert.equal(tapRow(nimWithBc), "9998887776661");
  assert.equal(tapRow(realRow), "REAL-1");
});

test("Bug #1: Counter Check refresh (fetchSohFresh) clears stale PK_SOH.local online and falls back offline", async () => {
  const ctr = "GAYSORN - DR. VRANJES";
  const staleLocal = {
    [ctr.toLowerCase()]: {
      counter: ctr,
      asOf: "24/12/2026",
      rows: [{ sku: "OLD1", qty: 649, desc: "Old" }],
      skuCount: 1,
      pcs: 649,
      local: true,
    },
  };

  // Online refresh clears stale PK_SOH.local
  const hOnline = createCounterCheckHarness({
    storage: { "productInfo.posSoh.local": JSON.stringify(staleLocal) },
    apiGet: async (p) => {
      if (p.api === "possoh") {
        return { ok: true, counter: ctr, asOf: "25/12/2026", rows: [{ sku: "NEW1", qty: 421, desc: "Fresh" }], skuCount: 1, pcs: 421 };
      }
      return { ok: true, boxes: [] };
    },
    pkBatchExportNos: async () => ({ cols: CatalogCore.PK_EXPORT_CSV_COLS, rows: [], ok: true }),
  });
  hOnline.api.pkOpenCounterCheck("");
  hOnline.elMap["ctr-check-ctr"].value = ctr;
  hOnline.elMap["ctr-check-refresh"].onclick();
  await flushMicrotasks();

  hOnline.elMap["ctr-check-xlsx"].onclick();
  await flushMicrotasks();
  assert.equal(hOnline.exportedPayloads[0].check.totals.sohPcs, 421);
  assert.equal(hOnline.PK_SOH.local[ctr.toLowerCase()], undefined);
  assert.equal(hOnline.storage["productInfo.posSoh.local"], undefined);

  // Offline refresh falls back to PK_SOH.local without deleting it
  const hOffline = createCounterCheckHarness({
    storage: { "productInfo.posSoh.local": JSON.stringify(staleLocal) },
    apiGet: async (p) => {
      if (p.api === "possoh") throw new Error("Failed to fetch");
      return { ok: true, boxes: [] };
    },
    pkBatchExportNos: async () => ({ cols: CatalogCore.PK_EXPORT_CSV_COLS, rows: [], ok: true }),
  });
  hOffline.api.pkOpenCounterCheck("");
  hOffline.elMap["ctr-check-ctr"].value = ctr;
  hOffline.elMap["ctr-check-refresh"].onclick();
  await flushMicrotasks();

  hOffline.elMap["ctr-check-xlsx"].onclick();
  await flushMicrotasks();
  assert.equal(hOffline.exportedPayloads[0].check.totals.sohPcs, 649);
  assert.ok(JSON.parse(hOffline.storage["productInfo.posSoh.local"])[ctr.toLowerCase()]);
});

test("Bug #1 (review fix): pkFetchSoh recovers online when backendOk === false and no PK_SOH.local exists", async () => {
  const ctr = "PARAGON - DIPTYQUE";
  const sb = createSohSandbox({
    backendOk: false,
    storage: {},
    apiGet: async () => ({
      ok: true,
      counter: ctr,
      asOf: "25/12/2026",
      rows: [{ sku: "DIP1", qty: 7, desc: "Diptyque Candle" }],
      skuCount: 1,
      pcs: 7,
    }),
  });

  const res = await sb.api.pkFetchSoh(ctr);
  assert.equal(sb.apiGetCalls.length, 1, "must retry Supabase when no local fallback exists");
  assert.equal(sb.PK_SOH.backendOk, true, "backendOk must self-heal to true");
  assert.equal(res.pcs, 7);
  assert.equal(res.local, false);
});

test("Bug #1 (review fix): pkSohClearLocal matches mixed-case legacy keys, removes empty key, and stays silent on storage write error", () => {
  const legacyMixed = {
    "Gaysorn - Dr. Vranjes": {
      counter: "Gaysorn - Dr. Vranjes",
      rows: [{ sku: "OLD", qty: 10 }],
      pcs: 10,
      local: true,
    },
    "paragon - diptyque": {
      counter: "PARAGON - DIPTYQUE",
      rows: [{ sku: "KEEP", qty: 5 }],
      pcs: 5,
      local: true,
    },
  };

  // Mixed-case lookup & clear keeps sibling counter intact
  const sb1 = createSohSandbox({
    storage: { "productInfo.posSoh.local": JSON.stringify(legacyMixed) },
  });
  const found = sb1.api.pkSohForFrom("GAYSORN - DR. VRANJES");
  assert.equal(found.pcs, 10);
  assert.equal(found.local, true);

  sb1.api.pkSohClearLocal("GAYSORN - DR. VRANJES");
  assert.equal(sb1.PK_SOH.local["Gaysorn - Dr. Vranjes"], undefined);
  assert.ok(sb1.PK_SOH.local["paragon - diptyque"]);
  assert.equal(Object.keys(JSON.parse(sb1.storage["productInfo.posSoh.local"])).length, 1);

  // Clearing last entry calls removeItem instead of writing "{}"
  sb1.api.pkSohClearLocal("PARAGON - DIPTYQUE");
  assert.equal(sb1.storage["productInfo.posSoh.local"], undefined);
  assert.equal(sb1.toasts.length, 0);

  // Read-only / full localStorage must never throw or pop a "Storage full" toast during clear
  const sb2 = createSohSandbox({
    storage: { "productInfo.posSoh.local": JSON.stringify(legacyMixed) },
    storageWriteThrows: true,
  });
  assert.doesNotThrow(() => sb2.api.pkSohClearLocal("GAYSORN - DR. VRANJES"));
  assert.equal(sb2.toasts.length, 0);
  assert.doesNotThrow(() => sb2.api.pkSohClearLocal("PARAGON - DIPTYQUE"));
  assert.equal(sb2.toasts.length, 0);
});

test("Bug #2: clearing counter input invalidates in-flight Counter Check run()", async () => {
  const dSohA = deferred();
  const dBoxesA = deferred();

  const h = createCounterCheckHarness({
    apiGet: (p) => {
      if (p.api === "possoh") return dSohA.promise;
      return dBoxesA.promise;
    },
    pkBatchExportNos: async () => ({ cols: CatalogCore.PK_EXPORT_CSV_COLS, rows: [], ok: true }),
  });

  h.api.pkOpenCounterCheck("Counter A");
  h.elMap["ctr-check-ctr"].value = "";
  h.elMap["ctr-check-run"].onclick();

  dSohA.resolve({ ok: true, counter: "Counter A", asOf: "25/12/2026", rows: [{ sku: "SKU-A", qty: 4 }], skuCount: 1, pcs: 4 });
  dBoxesA.resolve({ ok: true, boxes: [] });
  await flushMicrotasks();

  assert.match(h.elMap["ctr-check-body"].innerHTML, /เลือกเคาน์เตอร์ก่อน/);
  assert.equal(h.elMap["ctr-check-xlsx"].disabled, true);
});

test("Bug #2 (review fix): reopening Counter Check sheet invalidates previous sheet's in-flight run()", async () => {
  const dSohA = deferred();
  const dBoxesA = deferred();

  const h = createCounterCheckHarness({
    apiGet: (p) => {
      if (p.api === "possoh") return dSohA.promise;
      return dBoxesA.promise;
    },
    pkBatchExportNos: async () => ({ cols: CatalogCore.PK_EXPORT_CSV_COLS, rows: [], ok: true }),
  });

  // Sheet #1 opens on Counter A (slow)
  h.api.pkOpenCounterCheck("Counter A");
  // User closes and reopens Sheet #2 with empty counter
  h.api.pkOpenCounterCheck("");

  // Sheet #1 resolves late — MUST NOT paint Counter A into Sheet #2
  dSohA.resolve({ ok: true, counter: "Counter A", asOf: "25/12/2026", rows: [{ sku: "STALE-A", qty: 9 }], skuCount: 1, pcs: 9 });
  dBoxesA.resolve({ ok: true, boxes: [] });
  await flushMicrotasks();

  assert.doesNotMatch(h.elMap["ctr-check-list"].innerHTML, /STALE-A/);
  assert.equal(h.elMap["ctr-check-xlsx"].disabled, true);
});

test("Stability guard: packingSkuQtyMap stays SKU-only (item #3 intentionally untouched)", () => {
  const map = CatalogCore.packingSkuQtyMap([
    { sku: "REAL1", qty: 2 },
    { sku: "-", barcode: "EDP0071B-TST", qty: 1, flag: "NOT IN MASTER" },
  ]);
  assert.deepEqual(map, { REAL1: 2 });
});


