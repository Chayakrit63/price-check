import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  VERSION,
  PK_ACTIVE_COUNTER_KEY,
  PK_ACTIVE_COUNTER_ALL,
  normalizePackingCounterKey,
  extractPackingCounterCode,
  packingCounterMatches,
  filterBoxesByActiveCounter,
  readActiveCounter,
  writeActiveCounter,
  clearActiveCounter,
  shouldShowCounterPicker,
  activeCounterBarLabel,
  activeCounterForNewForm,
  resolveCounterCheckSeed,
  packingRecentIsOpenStatus,
  sortPackingRecentPriority,
  filterActiveCounterPickerItems,
} from "../lib/packing-active-counter.mjs";
import { pickOpenPlaceSeed } from "../lib/catalog-core.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HTML = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
const ROOT_HTML = fs.readFileSync(path.join(__dirname, "../../index.html"), "utf8");

function memStorage(seed) {
  var map = Object.assign({}, seed || {});
  return {
    getItem: function (k) {
      return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null;
    },
    setItem: function (k, v) {
      map[k] = String(v);
    },
    removeItem: function (k) {
      delete map[k];
    },
    _map: map,
  };
}

test("PackingActiveCounter VERSION lockstep 20261226f", () => {
  assert.equal(VERSION, "20261226f");
  assert.equal(PK_ACTIVE_COUNTER_KEY, "productInfo.pk.activeCounter.v1");
  assert.equal(PK_ACTIVE_COUNTER_ALL, "__ALL__");
});

test("normalize + extract counter code", () => {
  assert.equal(normalizePackingCounterKey("  Prestige Products : 001 "), "prestige products : 001");
  assert.equal(extractPackingCounterCode("PRESTIGE PRODUCTS : 001"), "001");
  assert.equal(
    extractPackingCounterCode(
      "MM HOLIDAY Animation at Fashion Hall Siam Paragon : 060 28 Nov - 6 Dec 2026"
    ),
    "060"
  );
  assert.equal(extractPackingCounterCode("001 PRESTIGE PRODUCTS"), "001");
  assert.equal(extractPackingCounterCode("054"), "054");
  assert.equal(extractPackingCounterCode(""), "");
});

test("packingCounterMatches: full label + code sides", () => {
  var full = "PRESTIGE PRODUCTS : 001";
  assert.equal(packingCounterMatches(full, full), true);
  assert.equal(packingCounterMatches("prestige products : 001", full), true);
  assert.equal(packingCounterMatches("PRESTIGE PRODUCTS : 001", "001"), true);
  assert.equal(packingCounterMatches("001", full), true);
  assert.equal(packingCounterMatches("ICONSIAM - NICHE ADP", full), false);
  assert.equal(packingCounterMatches("", full), false);
  assert.equal(packingCounterMatches(full, PK_ACTIVE_COUNTER_ALL), true);
  assert.equal(
    packingCounterMatches(
      { toString: () => "x" },
      "Kilian Paris Cocktail & Festive Pop-up : 054 at Thara Hall"
    ),
    false
  );
  assert.equal(
    packingCounterMatches(
      "Kilian Paris Cocktail & Festive Pop-up : 054 at Thara Hall, ICONSIAM (4-11 Dec 26)",
      "Kilian Paris Cocktail & Festive Pop-up : 054 at Thara Hall, ICONSIAM (4-11 Dec 26)"
    ),
    true
  );
  // Same POS code, slightly different label tails
  assert.equal(
    packingCounterMatches(
      "Kilian Paris : 054 something",
      "Other Kilian : 054 elsewhere"
    ),
    true
  );
});

test("filterBoxesByActiveCounter respects from / from_counter", () => {
  var boxes = [
    { boxNo: "PK-1", from: "PRESTIGE PRODUCTS : 001" },
    { boxNo: "PK-2", from_counter: "ICONSIAM - NICHE ADP" },
    { boxNo: "PK-3", fromCounter: "PRESTIGE PRODUCTS : 001" },
    { boxNo: "PK-4", from: "001" },
    { boxNo: "PK-5" },
  ];
  assert.deepEqual(
    filterBoxesByActiveCounter(boxes, PK_ACTIVE_COUNTER_ALL).map((b) => b.boxNo),
    ["PK-1", "PK-2", "PK-3", "PK-4", "PK-5"]
  );
  assert.deepEqual(
    filterBoxesByActiveCounter(boxes, null).map((b) => b.boxNo),
    ["PK-1", "PK-2", "PK-3", "PK-4", "PK-5"]
  );
  assert.deepEqual(
    filterBoxesByActiveCounter(boxes, "PRESTIGE PRODUCTS : 001").map((b) => b.boxNo),
    ["PK-1", "PK-3", "PK-4"]
  );
});

test("localStorage persistence + clear", () => {
  var s = memStorage();
  assert.equal(readActiveCounter(s), null);
  assert.equal(writeActiveCounter(s, "PRESTIGE PRODUCTS : 001"), "PRESTIGE PRODUCTS : 001");
  assert.equal(readActiveCounter(s), "PRESTIGE PRODUCTS : 001");
  assert.equal(s.getItem(PK_ACTIVE_COUNTER_KEY), "PRESTIGE PRODUCTS : 001");
  assert.equal(writeActiveCounter(s, PK_ACTIVE_COUNTER_ALL), PK_ACTIVE_COUNTER_ALL);
  assert.equal(readActiveCounter(s), PK_ACTIVE_COUNTER_ALL);
  assert.equal(clearActiveCounter(s), null);
  assert.equal(readActiveCounter(s), null);
  assert.equal(s.getItem(PK_ACTIVE_COUNTER_KEY), null);
  assert.equal(readActiveCounter(null), null);
  assert.equal(writeActiveCounter(null, "x"), null);
});

test("shouldShowCounterPicker gate rules", () => {
  assert.equal(shouldShowCounterPicker({}), true);
  assert.equal(shouldShowCounterPicker({ savedCounter: null }), true);
  assert.equal(shouldShowCounterPicker({ savedCounter: "" }), true);
  assert.equal(shouldShowCounterPicker({ savedCounter: "PRESTIGE PRODUCTS : 001" }), false);
  assert.equal(shouldShowCounterPicker({ savedCounter: PK_ACTIVE_COUNTER_ALL }), false);
  assert.equal(shouldShowCounterPicker({ hasOpenDraft: true }), false);
  assert.equal(shouldShowCounterPicker({ deepLinkBox: "PK-261211-001" }), false);
  assert.equal(
    shouldShowCounterPicker({
      savedCounter: "X",
      forceChange: true,
    }),
    true
  );
  assert.equal(
    shouldShowCounterPicker({
      hasOpenDraft: true,
      forceChange: true,
    }),
    true
  );
});

test("activeCounterBarLabel + new-form autofill", () => {
  assert.equal(activeCounterBarLabel(null), "ทุกเคาน์เตอร์ · All counters");
  assert.equal(activeCounterBarLabel(PK_ACTIVE_COUNTER_ALL), "ทุกเคาน์เตอร์ · All counters");
  assert.equal(
    activeCounterBarLabel("PRESTIGE PRODUCTS : 001"),
    "เคาน์เตอร์ · PRESTIGE PRODUCTS : 001"
  );
  assert.equal(activeCounterForNewForm(PK_ACTIVE_COUNTER_ALL), "");
  assert.equal(activeCounterForNewForm(null), "");
  assert.equal(activeCounterForNewForm("PRESTIGE PRODUCTS : 001"), "PRESTIGE PRODUCTS : 001");
});

test("sortPackingRecentPriority: Open then Today then newer", () => {
  var now = Date.parse("2026-12-11T10:00:00+07:00");
  var day = 86400000;
  var boxes = [
    { boxNo: "OLD-CLOSED", status: "Closed", createdTs: now - 3 * day },
    { boxNo: "TODAY-CLOSED", status: "Closed", createdTs: now - 3600000 },
    { boxNo: "OLD-OPEN", status: "Open", createdTs: now - 2 * day },
    { boxNo: "TODAY-OPEN", status: "Edited", createdTs: now - 1000 },
    { boxNo: "YEST-CLOSED", status: "Closed", createdTs: now - day },
  ];
  assert.deepEqual(
    sortPackingRecentPriority(boxes, { nowMs: now }).map((b) => b.boxNo),
    ["TODAY-OPEN", "OLD-OPEN", "TODAY-CLOSED", "YEST-CLOSED", "OLD-CLOSED"]
  );
  assert.equal(packingRecentIsOpenStatus("Open"), true);
  assert.equal(packingRecentIsOpenStatus("Draft"), true);
  assert.equal(packingRecentIsOpenStatus("Closed"), false);
  assert.equal(packingRecentIsOpenStatus("Deleted"), false);
});

test("filterActiveCounterPickerItems keeps order + searches code/name", () => {
  var items = [
    { value: "MM HOLIDAY", name: "MM HOLIDAY", code: "060", label: "060 · MM HOLIDAY" },
    { value: "PRESTIGE PRODUCTS : 001", name: "PRESTIGE PRODUCTS : 001", code: "001", label: "001 · PRESTIGE PRODUCTS : 001" },
    { value: "ICONSIAM - NICHE ADP", name: "ICONSIAM - NICHE ADP", code: "ADP", label: "ADP · ICONSIAM - NICHE ADP" },
  ];
  assert.deepEqual(
    filterActiveCounterPickerItems(items, "").map((x) => x.code),
    ["060", "001", "ADP"]
  );
  assert.equal(filterActiveCounterPickerItems(items, "001").length, 1);
  assert.equal(filterActiveCounterPickerItems(items, "prestige")[0].code, "001");
  assert.equal(filterActiveCounterPickerItems(items, "zzz").length, 0);
});

test("resolveCounterCheckSeed: active counter wins over boxFrom and available[0]", () => {
  var available = ["ICONSIAM - NICHE ADP", "CENTRAL CHIDLOM - PRADA"];
  var seed = resolveCounterCheckSeed({
    activeCounter: "CENTRAL CHIDLOM - PRADA",
    filterCounter: "",
    boxFrom: "ICONSIAM - NICHE ADP",
    hiddenCounters: [],
    availableCounters: available,
    pickOpenPlaceSeed: pickOpenPlaceSeed,
  });
  assert.equal(seed, "CENTRAL CHIDLOM - PRADA");
});

test("resolveCounterCheckSeed: __ALL__ falls back filter then box then available[0]", () => {
  var available = ["ICONSIAM - NICHE ADP", "CENTRAL CHIDLOM - PRADA"];
  assert.equal(
    resolveCounterCheckSeed({
      activeCounter: PK_ACTIVE_COUNTER_ALL,
      filterCounter: "CENTRAL CHIDLOM - PRADA",
      boxFrom: "ICONSIAM - NICHE ADP",
      hiddenCounters: [],
      availableCounters: available,
      pickOpenPlaceSeed: pickOpenPlaceSeed,
    }),
    "CENTRAL CHIDLOM - PRADA"
  );
  assert.equal(
    resolveCounterCheckSeed({
      activeCounter: "",
      filterCounter: "",
      boxFrom: "CENTRAL CHIDLOM - PRADA",
      hiddenCounters: [],
      availableCounters: available,
      pickOpenPlaceSeed: pickOpenPlaceSeed,
    }),
    "CENTRAL CHIDLOM - PRADA"
  );
  assert.equal(
    resolveCounterCheckSeed({
      activeCounter: PK_ACTIVE_COUNTER_ALL,
      filterCounter: "",
      boxFrom: "",
      hiddenCounters: [],
      availableCounters: available,
      pickOpenPlaceSeed: pickOpenPlaceSeed,
    }),
    "ICONSIAM - NICHE ADP"
  );
});

test("resolveCounterCheckSeed: hidden candidate skipped", () => {
  var available = ["ICONSIAM - NICHE ADP", "CENTRAL CHIDLOM - PRADA"];
  assert.equal(
    resolveCounterCheckSeed({
      activeCounter: "CENTRAL CHIDLOM - PRADA",
      filterCounter: "",
      boxFrom: "",
      hiddenCounters: ["CENTRAL CHIDLOM - PRADA"],
      availableCounters: available,
      pickOpenPlaceSeed: pickOpenPlaceSeed,
    }),
    "ICONSIAM - NICHE ADP"
  );
});

test("pkOpenCounterCheck explicit seedCounter still wins (contract)", () => {
  assert.match(
    HTML,
    /function pkOpenCounterCheck\(seedCounter\)\{[\s\S]*?var seed=String\(seedCounter\|\|""\)\.trim\(\)/
  );
  assert.match(HTML, /pkOpenCounterCheck\(b&&b\.from\)/);
  assert.match(HTML, /pkOpenCounterCheck\(b\.from\)/);
});

test("index.html wires counter-first Packing UX + APP_VER 20261226f", () => {
  assert.match(HTML, /APP_VER="20261226f"/);
  assert.match(HTML, /lib\/packing-active-counter\.mjs\?v=20261226f/);
  assert.match(HTML, /resolveCounterCheckSeed/);
  assert.match(HTML, /id="pk-ctr-gate"/);
  assert.match(HTML, /id="pk-ctr-bar"/);
  assert.match(HTML, /id="pk-ctr-change"/);
  assert.match(HTML, /id="pk-ctr-pick-q"/);
  assert.match(HTML, /id="pk-ctr-pick-list"/);
  assert.match(HTML, /id="pk-ctr-pick-all"/);
  assert.match(HTML, /เลือกเคาน์เตอร์ · Choose your counter/);
  assert.match(HTML, /ทุกเคาน์เตอร์ · All counters \(HQ\)/);
  assert.match(HTML, /เปลี่ยน · Change/);
  assert.match(HTML, /PK_ACTIVE_COUNTER_KEY|productInfo\.pk\.activeCounter\.v1/);
  assert.match(HTML, /shouldShowCounterPicker|PackingActiveCounter/);
  assert.match(HTML, /filterBoxesByActiveCounter|sortPackingRecentPriority/);
  assert.match(HTML, /activeCounterForNewForm/);
  assert.match(HTML, /bx-from/);
  // No duplicate ids for new nodes
  assert.equal((HTML.match(/id="pk-ctr-gate"/g) || []).length, 1);
  assert.equal((HTML.match(/id="pk-ctr-bar"/g) || []).length, 1);
  assert.equal((HTML.match(/id="pk-ctr-pick-all"/g) || []).length, 1);
  assert.match(HTML, /id="pk-ctr-admin-open"/);
  assert.match(HTML, /id="pk-admin-mgr-sheet"/);
  assert.match(ROOT_HTML, /APP_VER="20261226f"/);
});
