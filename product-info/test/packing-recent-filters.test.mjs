import test from "node:test";
import assert from "node:assert/strict";
import {
  VERSION,
  PACKING_RECENT_LIST_LIMIT,
  packingBangkokYmd,
  packingYmdAddDays,
  packingBangkokDayBounds,
  packingParseDisplayDateMs,
  packingBoxCreatedMs,
  packingListDateBounds,
  packingRecentStatusMatch,
  filterPackingRecentBoxes,
  packingRecentFilterFacets,
  packingComboboxFilter,
  packingPlaceComboItems,
  packingShortFrom,
  packingActiveFilterCount,
  packingActiveFilterChips,
  packingClearFilterKey,
  packingListRowWhen,
} from "../lib/catalog-core.mjs";

test("packing recent filters: APP_VER lockstep + list limit", () => {
  assert.equal(VERSION, "20261212b");
  assert.equal(PACKING_RECENT_LIST_LIMIT, 1000);
});

test("packingShortFrom: code + trimmed brand/place", () => {
  assert.equal(
    packingShortFrom(
      "MM HOLIDAY Animation at Fashion Hall Siam Paragon : 060 28 Nov - 6 Dec 2026"
    ),
    "060 MM HOLIDAY Siam Paragon"
  );
  assert.equal(packingShortFrom("PRESTIGE PRODUCTS : 001"), "001 PRESTIGE PRODUCTS");
  assert.equal(packingShortFrom(""), "");
});

test("packingActiveFilterCount + chips + clear key", () => {
  assert.equal(packingActiveFilterCount({ datePreset: "all", status: "all" }), 0);
  assert.equal(
    packingActiveFilterCount({
      datePreset: "today",
      counter: "PRESTIGE PRODUCTS : 001",
      status: "open",
    }),
    3
  );
  var chips = packingActiveFilterChips({
    datePreset: "today",
    shipTo: "Pullback to Warehouse",
    status: "closed",
  });
  assert.equal(chips.length, 3);
  assert.equal(chips[0].key, "date");
  assert.equal(chips[1].key, "shipTo");
  assert.equal(chips[2].key, "status");
  var cleared = packingClearFilterKey(
    { datePreset: "today", shipTo: "X", status: "open", counter: "C" },
    "date"
  );
  assert.equal(cleared.datePreset, "all");
  assert.equal(cleared.fromYmd, "");
  assert.equal(cleared.shipTo, "X");
  assert.equal(packingClearFilterKey(cleared, "shipTo").shipTo, "");
  assert.equal(packingClearFilterKey({ status: "open" }, "status").status, "all");
});

test("packingListRowWhen formats dd/MM HH:mm Bangkok", () => {
  assert.equal(
    packingListRowWhen({ createdTs: Date.parse("2026-12-09T14:05:00+07:00") }),
    "09/12 14:05"
  );
});

test("Bangkok day bounds and ymd helpers", () => {
  // Fixed instant: 2026-12-09 10:00 Bangkok = 2026-12-09 03:00 UTC
  var ms = Date.parse("2026-12-09T03:00:00Z");
  assert.equal(packingBangkokYmd(ms), "2026-12-09");
  assert.equal(packingYmdAddDays("2026-12-09", -1), "2026-12-08");
  var day = packingBangkokDayBounds("2026-12-09");
  assert.equal(day.startMs, Date.parse("2026-12-09T00:00:00+07:00"));
  assert.equal(day.endMs, Date.parse("2026-12-09T00:00:00+07:00") + 86400000 - 1);
  var today = packingListDateBounds("today", { nowMs: ms });
  assert.equal(today.preset, "today");
  assert.equal(today.startMs, day.startMs);
  var yest = packingListDateBounds("yesterday", { nowMs: ms });
  assert.equal(yest.startMs, packingBangkokDayBounds("2026-12-08").startMs);
  var last7 = packingListDateBounds("last7", { nowMs: ms });
  assert.equal(last7.startMs, packingBangkokDayBounds("2026-12-03").startMs);
  assert.equal(last7.endMs, day.endMs);
  var custom = packingListDateBounds("custom", {
    fromYmd: "2026-12-01",
    toYmd: "2026-12-05",
  });
  assert.equal(custom.startMs, packingBangkokDayBounds("2026-12-01").startMs);
  assert.equal(custom.endMs, packingBangkokDayBounds("2026-12-05").endMs);
  assert.equal(packingListDateBounds("all").startMs, null);
});

test("packingParseDisplayDateMs + packingBoxCreatedMs", () => {
  var ms = packingParseDisplayDateMs("09/12/2026 14:30");
  assert.equal(ms, Date.parse("2026-12-09T14:30:00+07:00"));
  assert.equal(packingBoxCreatedMs({ createdTs: 1700000000000 }), 1700000000000);
  assert.equal(
    packingBoxCreatedMs({ created: "09/12/2026 08:00" }),
    Date.parse("2026-12-09T08:00:00+07:00")
  );
});

test("filterPackingRecentBoxes AND + status + text", () => {
  var now = Date.parse("2026-12-09T10:00:00+07:00");
  var boxes = [
    { boxNo: "PK-1", status: "Open", from: "PRESTIGE PRODUCTS : 001", shipTo: "Pullback to Warehouse", packedBy: "Ann", createdTs: now },
    { boxNo: "PK-2", status: "Closed", from: "PRESTIGE PRODUCTS : 001", shipTo: "Pullback to Office", packedBy: "Bob", createdTs: now - 86400000 },
    { boxNo: "PK-3", status: "Open", from: "ICONSIAM - NICHE ADP", shipTo: "Pullback to Warehouse", packedBy: "Ann", createdTs: now - 3 * 86400000 },
    { boxNo: "PK-4", status: "Deleted", from: "PRESTIGE PRODUCTS : 001", shipTo: "X", packedBy: "Ann", createdTs: now },
    { boxNo: "PK-5", status: "Open", from: "PRESTIGE PRODUCTS : 001", shipTo: "Pullback to Warehouse", packedBy: "Ann", createdTs: now - 10 * 86400000 },
  ];
  assert.equal(filterPackingRecentBoxes(boxes, { datePreset: "all" }).length, 4);
  assert.equal(filterPackingRecentBoxes(boxes, { datePreset: "today", nowMs: now }).map((b) => b.boxNo).join(","), "PK-1");
  assert.equal(filterPackingRecentBoxes(boxes, { datePreset: "yesterday", nowMs: now }).map((b) => b.boxNo).join(","), "PK-2");
  assert.deepEqual(
    filterPackingRecentBoxes(boxes, { datePreset: "last7", nowMs: now }).map((b) => b.boxNo),
    ["PK-1", "PK-2", "PK-3"]
  );
  assert.equal(
    filterPackingRecentBoxes(boxes, {
      datePreset: "all",
      counter: "PRESTIGE PRODUCTS : 001",
      shipTo: "Pullback to Warehouse",
      packedBy: "Ann",
      status: "open",
    }).map((b) => b.boxNo).join(","),
    "PK-1,PK-5"
  );
  assert.equal(
    filterPackingRecentBoxes(boxes, { q: "office", datePreset: "all" }).map((b) => b.boxNo).join(","),
    "PK-2"
  );
  assert.equal(packingRecentStatusMatch("Open", "open"), true);
  assert.equal(packingRecentStatusMatch("Closed", "open"), false);
  assert.equal(packingRecentStatusMatch("Closed", "closed"), true);
  assert.equal(packingRecentStatusMatch("Edited", "open"), true);
});

test("packingRecentFilterFacets builds counter/ship/packer lists", () => {
  var facets = packingRecentFilterFacets(
    [
      { boxNo: "A", status: "Open", from: "PRESTIGE PRODUCTS : 001", shipTo: "Pullback to Warehouse", packedBy: "Ann" },
      { boxNo: "B", status: "Closed", from: "PRESTIGE PRODUCTS : 001", shipTo: "Pullback to Office", packedBy: "Bob" },
      { boxNo: "C", status: "Deleted", from: "X", shipTo: "Y", packedBy: "Z" },
    ],
    [{ code: "001", name: "PRESTIGE PRODUCTS : 001" }]
  );
  assert.equal(facets.counters.length, 1);
  assert.match(facets.counters[0].label, /001/);
  assert.deepEqual(facets.shipTos, ["Pullback to Office", "Pullback to Warehouse"]);
  assert.deepEqual(facets.packers, ["Ann", "Bob"]);
});

test("packingComboboxFilter: pinned order + query on code/name", () => {
  var pinned = [
    "MM HOLIDAY Animation at Fashion Hall Siam Paragon : 060 28 Nov - 6 Dec 2026",
    "Kilian Paris Cocktail & Festive Pop-up : 054 at Thara Hall, ICONSIAM (4-11 Dec 26)",
    "PRESTIGE PRODUCTS : 001",
  ];
  var items = [
    { value: "ICONSIAM - NICHE ADP", name: "ICONSIAM - NICHE ADP", code: "ADP", label: "ADP · ICONSIAM - NICHE ADP" },
    { value: pinned[2], name: pinned[2], code: "001", label: "001 · " + pinned[2] },
    { value: pinned[0], name: pinned[0], code: "060", label: "060 · " + pinned[0] },
    { value: pinned[1], name: pinned[1], code: "054", label: "054 · " + pinned[1] },
  ];
  var ordered = packingComboboxFilter(items, "", pinned);
  assert.deepEqual(
    ordered.map((x) => x.code),
    ["060", "054", "001", "ADP"]
  );
  var q060 = packingComboboxFilter(items, "060", pinned);
  assert.equal(q060.length, 1);
  assert.equal(q060[0].code, "060");
  var qKilian = packingComboboxFilter(items, "kilian", pinned);
  assert.equal(qKilian.length, 1);
  assert.equal(qKilian[0].code, "054");
});

test("packingPlaceComboItems excludes hidden and pins first", () => {
  var counters = [
    { code: "001", name: "PRESTIGE PRODUCTS : 001", pinned: true, pin_order: 3, hidden: false },
    { code: "060", name: "MM HOLIDAY", pinned: true, pin_order: 1, hidden: false },
    { code: "054", name: "Kilian 054", pinned: true, pin_order: 2, hidden: false },
    { code: "FM", name: "FM CLOSED", pinned: false, hidden: true },
    { code: "ADP", name: "ICONSIAM - NICHE ADP", pinned: false, hidden: false },
  ];
  var rows = packingPlaceComboItems(counters, ["Extra Hist"], null, ["FM CLOSED"]);
  assert.equal(rows[0].name, "MM HOLIDAY");
  assert.equal(rows[1].name, "Kilian 054");
  assert.equal(rows[2].name, "PRESTIGE PRODUCTS : 001");
  assert.ok(!rows.some((r) => /FM CLOSED/i.test(r.value)));
  assert.ok(rows.some((r) => r.value === "Extra Hist"));
  assert.ok(rows.some((r) => r.name === "ICONSIAM - NICHE ADP"));
});
