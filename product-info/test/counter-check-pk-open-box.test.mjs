import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  VERSION as CORE_VERSION,
  formatDisplayBoxNo,
  counterCheckBuildPkOverview,
} from "../lib/catalog-core.mjs";
import { VERSION as GRF_VERSION } from "../lib/grf-export.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PRODUCT_DIR = join(__dirname, "..");
const REPO_ROOT = join(PRODUCT_DIR, "..");
const HTML = readFileSync(join(PRODUCT_DIR, "index.html"), "utf8");
const ROOT_HTML = readFileSync(join(REPO_ROOT, "index.html"), "utf8");
const VERSION_JSON = JSON.parse(readFileSync(join(PRODUCT_DIR, "version.json"), "utf8"));

function extractBetween(src, startNeedle, endNeedle) {
  const s = src.indexOf(startNeedle);
  assert.notEqual(s, -1, "Missing start needle: " + startNeedle);
  const e = src.indexOf(endNeedle, s + startNeedle.length);
  assert.notEqual(e, -1, "Missing end needle: " + endNeedle);
  return src.slice(s, e);
}

test("counter-check-pk-open-box: lockstep 20270101a", () => {
  assert.equal(VERSION_JSON.ver, "20270101a");
  assert.equal(CORE_VERSION, "20270101a");
  assert.equal(GRF_VERSION, "20270101a");
  assert.match(HTML, /var APP_VER="20270101a";/);
  assert.match(ROOT_HTML, /var APP_VER="20270101a";/);
  const queryVers = [...HTML.matchAll(/lib\/[a-z0-9-]+\.mjs\?v=([0-9a-z]+)/g)].map((m) => m[1]);
  assert.ok(queryVers.length >= 15);
  for (const v of queryVers) assert.equal(v, "20270101a");
});

test("By-PK view binds full box_no on data-open-pk-box (header + row) and keeps SKU view untouched", () => {
  const pkViewSrc = extractBetween(HTML, "function ctrCheckPkViewHtml(){", "\n  function paintResult()");
  const statusSrc = extractBetween(HTML, "function ctrCheckRowStatusMeta(r){", "\n  function ctrCheckPctHtml");
  const esc = (s) =>
    String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const state = {
    q: "",
    brand: "",
    typeCat: "ALL",
    pkOnlyIssues: false,
    openPkCards: {
      "PK-HQPR-261228-006": true,
      "PK-261228-002": true,
    },
    pkOverview: [
      {
        boxNo: "PK-HQPR-261228-006",
        isOpen: false,
        lineCount: 2,
        totalPcs: 5,
        issueCount: 1,
        overCount: 1,
        missingCount: 0,
        nimCount: 1,
        swappedCount: 0,
        items: [
          {
            rowKey: "SKU001",
            sku: "SKU001",
            barcode: "3614273760157",
            desc: "Prada Paradoxe 50ml",
            brand: "PRADA",
            type: "STOCK",
            qty: 3,
            soh: 2,
            packed: 3,
            diff: 1,
            status: "over",
            notInMaster: false,
          },
          {
            rowKey: "NIM:8850001112223",
            sku: "-",
            barcode: "8850001112223",
            desc: "Unknown item",
            brand: "",
            type: "OTHER",
            qty: 2,
            soh: 0,
            packed: 2,
            diff: 2,
            status: "missing",
            notInMaster: true,
          },
        ],
      },
      {
        boxNo: "PK-261228-002",
        isOpen: false,
        lineCount: 1,
        totalPcs: 1,
        issueCount: 0,
        overCount: 0,
        missingCount: 0,
        nimCount: 0,
        swappedCount: 0,
        items: [
          {
            rowKey: "SKU002",
            sku: "SKU002",
            barcode: "1112223334445",
            desc: "Legacy item",
            brand: "PRADA",
            type: "STOCK",
            qty: 1,
            soh: 1,
            packed: 1,
            diff: 0,
            status: "done",
            notInMaster: false,
          },
        ],
      },
    ],
  };

  const renderPk = new Function(
    "deps",
    `
    var state = deps.state;
    var esc = deps.esc;
    var pkDisplayBoxNo = deps.formatDisplayBoxNo;
    ${statusSrc}
    ${pkViewSrc}
    return ctrCheckPkViewHtml();
    `
  );
  const out = renderPk({ state, esc, formatDisplayBoxNo });

  // Header shows stripped display boxNo, but binds FULL boxNo on data-open-pk-box (sibling, not nested inside toggle button)
  assert.match(out, /<span class="ctr-pk-no">📦 PK-261228-006<\/span>/);
  assert.match(
    out,
    /<button type="button" class="ctr-pack-go ctr-pk-hd-open" data-open-pk-box="PK-HQPR-261228-006"[^>]*>เปิดกล่อง<\/button>/
  );
  assert.match(
    out,
    /<button type="button" class="ctr-pack-go ctr-pk-hd-open" data-open-pk-box="PK-261228-002"[^>]*>เปิดกล่อง<\/button>/
  );
  // Table row buttons bind full boxNo + SKU (or barcode fallback for NIM) and do NOT use data-pack-go
  assert.match(
    out,
    /<button type="button" class="ctr-pack-go ctr-pk-open-btn" data-open-pk-box="PK-HQPR-261228-006" data-open-pk-sku="SKU001">เปิดกล่อง<\/button>/
  );
  assert.match(
    out,
    /<button type="button" class="ctr-pack-go ctr-pk-open-btn" data-open-pk-box="PK-HQPR-261228-006" data-open-pk-sku="8850001112223">เปิดกล่อง<\/button>/
  );
  assert.match(
    out,
    /<button type="button" class="ctr-pack-go ctr-pk-open-btn" data-open-pk-box="PK-261228-002" data-open-pk-sku="SKU002">เปิดกล่อง<\/button>/
  );
  assert.doesNotMatch(out, /data-pack-go=/);
  // Ensure no invalid <button> nested inside <button>
  assert.doesNotMatch(out, /<button[^>]*data-pk-card-tog[^>]*>(?:(?!<\/button>).)*<button/);

  // SKU list view still keeps data-pack-go and jumpToPackRow untouched
  const skuViewSrc = extractBetween(HTML, "function ctrCheckItemHtml(r, inWrap){", "\n  function ctrCheckPkViewHtml()");
  assert.match(skuViewSrc, /data-pack-go=/);
  assert.match(skuViewSrc, /\+ แพ็ค/);
  assert.match(skuViewSrc, /ไปค้นหา/);
});

test("openPkBoxFromCounterCheck routes full box_no to pkOpenView and virtual open draft to exact draft", () => {
  const fnSrc = extractBetween(
    HTML,
    "function openPkBoxFromCounterCheck(boxNo, focusSku, draftId){",
    "\n  function ensureCtrResultShell"
  );
  const calls = [];
  const state = { counter: "SIAM PARAGON - PRADA" };
  const PK = {
    cur: "",
    drafts: {
      d1: { id: "d1", boxNo: "", from: "SIAM PARAGON - PRADA", lines: [] },
      d2: { id: "d2", boxNo: "", from: "SIAM PARAGON - PRADA", lines: [] },
      saved1: { id: "saved1", boxNo: "PK-HQPR-261228-006", from: "SIAM PARAGON - PRADA", status: "Closed", lines: [] },
    },
  };
  const openPk = new Function(
    "deps",
    `
    var MODE = "info";
    var state = deps.state;
    var PK = deps.PK;
    var closeSheet = function(x){ deps.calls.push(["closeSheet", x]); };
    var setTab = function(t, noShow){ MODE = t; deps.calls.push(["setTab", t, noShow]); };
    var pkOpenView = function(no, seq, opts){ deps.calls.push(["pkOpenView", no, seq, opts]); };
    var curBox = function(){ return PK.cur ? PK.drafts[PK.cur] : null; };
    var pkPersist = function(){ deps.calls.push(["pkPersist"]); };
    var pkShow = function(v){ deps.calls.push(["pkShow", v]); };
    var toast = function(m, k){ deps.calls.push(["toast", m, k]); };
    ${fnSrc}
    return openPkBoxFromCounterCheck;
    `
  )({ state, PK, calls });

  // 1) Full per-counter boxNo with SKU focus
  openPk("PK-HQPR-261228-006", "SKU001", "");
  assert.deepEqual(calls, [
    ["closeSheet", false],
    ["setTab", "pack", true],
    ["pkOpenView", "PK-HQPR-261228-006", 0, { focusSku: "SKU001" }],
  ]);

  // 2) Legacy boxNo without SKU focus (card header button)
  calls.length = 0;
  openPk("PK-261228-002", "", "");
  assert.deepEqual(calls, [
    ["closeSheet", false],
    ["pkOpenView", "PK-261228-002", 0, null],
  ]);

  // 3) Two unsaved drafts (d1 = (เปิดอยู่), d2 = (เปิดอยู่ #2)):
  //    Clicking (เปิดอยู่ #2) when PK.cur is d1 MUST open d2 (both with draftId and via ordinal fallback)
  PK.cur = "d1";
  calls.length = 0;
  openPk("(เปิดอยู่ #2)", "SKU001", "d2");
  assert.equal(PK.cur, "d2");
  assert.deepEqual(calls, [
    ["closeSheet", false],
    ["pkPersist"],
    ["pkShow", "box"],
  ]);

  // Also works when PK.cur is empty and draftId is omitted (ordinal #2 -> d2)
  PK.cur = "";
  calls.length = 0;
  openPk("(เปิดอยู่ #2)", "SKU001", "");
  assert.equal(PK.cur, "d2");
  assert.deepEqual(calls, [
    ["closeSheet", false],
    ["pkPersist"],
    ["pkShow", "box"],
  ]);

  // 4) Stale (เปิดอยู่) card when unsaved drafts are gone and PK.cur is a saved box (boxNo non-empty):
  //    MUST NOT fall back to curBox() / saved box — routes safely to home + toast
  delete PK.drafts.d1;
  delete PK.drafts.d2;
  PK.cur = "saved1";
  calls.length = 0;
  openPk("(เปิดอยู่)", "SKU001", "d1");
  assert.equal(PK.cur, "saved1");
  assert.ok(calls.some((c) => c[0] === "toast"));
  assert.ok(calls.some((c) => c[0] === "pkShow" && c[1] === "home"));
  assert.ok(!calls.some((c) => c[0] === "pkShow" && c[1] === "box"));
  assert.ok(!calls.some((c) => c[0] === "pkOpenView"));

  // Even without draftId when no unsaved drafts exist, never falls back to saved PK.cur
  calls.length = 0;
  openPk("(เปิดอยู่)", "SKU001", "");
  assert.ok(calls.some((c) => c[0] === "pkShow" && c[1] === "home"));
  assert.ok(!calls.some((c) => c[0] === "pkShow" && c[1] === "box"));
});

test("counterCheckBuildPkOverview preserves draftId and isOpen=true for numbered (เปิดอยู่ #2)", () => {
  const overview = counterCheckBuildPkOverview(
    [
      { boxNo: "(เปิดอยู่)", draftId: "d1", lines: [{ sku: "SKU1", qty: 1, desc: "A" }] },
      { boxNo: "(เปิดอยู่ #2)", draftId: "d2", lines: [{ sku: "SKU2", qty: 2, desc: "B" }] },
    ],
    { rows: [] },
    {}
  );
  assert.equal(overview.length, 2);
  const o1 = overview.find((x) => x.boxNo === "(เปิดอยู่)");
  const o2 = overview.find((x) => x.boxNo === "(เปิดอยู่ #2)");
  assert.equal(o1.isOpen, true);
  assert.equal(o1.draftId, "d1");
  assert.equal(o2.isOpen, true);
  assert.equal(o2.draftId, "d2");
});

test("pkOpenView ignores stale async GET responses when another box is opened before the first resolves", async () => {
  const matchSrc = extractBetween(HTML, "function pkLineMatchesFocusSku(line, focusSku){", "\nfunction pkOpenView(");
  const openSrc = extractBetween(HTML, "function pkOpenView(no, seq, opts){", "\nfunction kvRow(");
  const deferreds = {};
  const rendered = [];
  const state = { PKVIEW: "home", pkViewBox: null, pkViewFocusSku: "" };
  const els = {
    "v-title": { textContent: "" },
    "v-body": { innerHTML: "" },
    "v-act": {},
  };

  const runOpen = new Function(
    "deps",
    `
    var PKVIEW = "home";
    var pkViewBox = null;
    var pkViewFocusSku = "";
    var $ = function(id){ return deps.els[id] || { textContent: "", innerHTML: "" }; };
    var show = function(){};
    var esc = function(s){ return String(s||""); };
    var pkDisplayBoxNo = deps.formatDisplayBoxNo;
    var pkShow = function(v){ PKVIEW = v; deps.state.PKVIEW = v; };
    var pkNormalizeServerBox = function(r){ return r && r.box; };
    var normalizeDoc = function(b){ return b; };
    var boxCountOf = function(){ return 1; };
    var boxSeqOf = function(){ return 1; };
    var localDraftByNo = function(){ return null; };
    var pkRenderView = function(){ deps.rendered.push({ boxNo: pkViewBox && pkViewBox.boxNo, focusSku: pkViewFocusSku }); deps.state.pkViewBox = pkViewBox; };
    var apiGet = function(params){
      return new Promise(function(resolve, reject){
        deps.deferreds[params.no] = { resolve: resolve, reject: reject };
      });
    };
    ${matchSrc}
    ${openSrc}
    return pkOpenView;
    `
  )({ els, deferreds, rendered, state, formatDisplayBoxNo });

  // Open Box A, then rapidly open Box B before Box A resolves
  runOpen("PK-HQPR-261228-006", 0, { focusSku: "SKU_A" });
  runOpen("PK-261228-002", 0, { focusSku: "SKU_B" });

  // Box B resolves first -> renders Box B with SKU_B
  deferreds["PK-261228-002"].resolve({ ok: true, box: { boxNo: "PK-261228-002", items: [] } });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(rendered.length, 1);
  assert.equal(rendered[0].boxNo, "PK-261228-002");
  assert.equal(rendered[0].focusSku, "SKU_B");

  // Slow stale response from Box A arrives later -> MUST be ignored
  deferreds["PK-HQPR-261228-006"].resolve({ ok: true, box: { boxNo: "PK-HQPR-261228-006", items: [] } });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(rendered.length, 1);
  assert.equal(state.pkViewBox.boxNo, "PK-261228-002");
});

test("pkLineMatchesFocusSku matches SKU or barcode case-insensitively and ignores dash/blank", () => {
  const fnSrc = extractBetween(HTML, "function pkLineMatchesFocusSku(line, focusSku){", "\nfunction pkOpenView(");
  const match = new Function(`${fnSrc}; return pkLineMatchesFocusSku;`)();
  assert.equal(match({ sku: "SKU001", ean: "3614273760157" }, "sku001"), true);
  assert.equal(match({ sku: "-", ean: "8850001112223" }, "8850001112223"), true);
  assert.equal(match({ sku: "-", ean: "8850001112223" }, "-"), false);
  assert.equal(match({ sku: "SKU001", ean: "3614273760157" }, ""), false);
  assert.equal(match({ sku: "SKU002", ean: "111" }, "SKU001"), false);
});

test("Click delegation checks data-open-pk-box before data-pk-card-tog and Light/Dark CSS exists", () => {
  const listHandler = extractBetween(HTML, "if(list) list.onclick=function(ev){", "\n    return true;");
  const openIdx = listHandler.indexOf('[data-open-pk-box]');
  const togIdx = listHandler.indexOf('[data-pk-card-tog]');
  assert.ok(openIdx !== -1 && togIdx !== -1 && openIdx < togIdx, "data-open-pk-box must be handled before data-pk-card-tog");
  assert.match(listHandler, /ev\.stopPropagation\(\)/);

  assert.match(HTML, /\.ctr-pk-card-hd-row\{/);
  assert.match(HTML, /\.ctr-pk-hd-open\{/);
  assert.match(HTML, /\.vt tr\.vt-focus td\{/);
  assert.match(HTML, /html\[data-theme="dark"\] \.vt tr\.vt-focus td\{/);
  assert.match(HTML, /prefers-reduced-motion:reduce\)\{\.vt tr\.vt-focus td\{animation:none\}\}/);
});
