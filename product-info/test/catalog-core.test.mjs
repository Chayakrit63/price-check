import test from "node:test";
import assert from "node:assert/strict";
import {
  VERSION,
  itemTypeBucket,
  rowTypeBucket,
  lookupMasterForSohRow,
  preferItemMasterFields,
  applyItemMasterToSohRow,
  parseSearchQty,
  searchQueryOnly,
  searchCatalog,
  editDistance,
  filterRowsByType,
  counterNamesDeduped,
  mergePinnedPlaceNames,
  placeNamePosId,
  suggestCounterFromReportName,
  isClosedPlaceName,
  filterClosedPlaceNames,
  pickOpenPlaceSeed,
  stripPlaceListLabel,
  packingLookupAction,
  sortPackingLinesForDisplay,
  packingIsBigQty,
  packingTypeSummary,
  packingBigQtyLines,
  buildPackingReviewRows,
  filterPackingReviewRows,
  packingReviewTypeCounts,
  packingReviewStatusCounts,
  packingReviewFilterTotals,
  packingReviewStatusLabel,
  normalizePackingReviewTypeCat,
  normalizePackingReviewStatusCat,
  PACKING_REVIEW_STATUS_DEFS,
  sortPickRowsInBoxFirst,
  packingUndoResult,
  PK_BIG_QTY,
  infoBackListDecision,
  stripLeadingTick,
  extractPosSohMeta,
  parsePosInventoryAoa,
  parseStockCountSohAoa,
  buildSohLookupIndex,
  findSohInIndex,
  priceCheckFindSoh,
  priceCheckSohDisplay,
  parseSessionSortMs,
  pickNewestSohSession,
  sohCacheIsFresh,
  formatRootPriceCheckSoh,
  slimSessionSohCache,
  formatSohAsOfDisplay,
  formatRootSohFooterLine,
  stripLeadingZerosNumeric,
  barcodeIndexKeys,
  barcodeLookupKeys,
  hasProductCodeCandidate,
  isUrlLikeScan,
  isProductCodeCandidate,
  priceCheckCloseMatches,
  priceCheckPriceMode,
  priceCheckPrimaryAmount,
  buildItemMasterIndex,
  findInItemMasterIndex,
  ROOT_SOH_CACHE_MAX_AGE_MS,
  fixedWindowThrottleAction,
  stockCountFlushNeedsRetry,
  stockCountBrandPassesFilter,
  stockCountReconcileDiffStatus,
  stockCountLineKey,
  stockCountRowCode,
  stockCountNotInMasterBarcode,
  stockCountNetFromLines,
  stockCountNetLookup,
  stockCountVoidEvent,
  stockCountParseTsMs,
  shouldScrollPinAfterScan,
  shouldScrollCameraIntoViewAfterScan,
  stockCountDisplayRowsNewestFirst,
  elementIsOffScreen,
  stockCountFormatLogClock,
  stockCountModeLabel,
  stockCountAnnotateLogLines,
  stockCountVoidMakesNetNegative,
  stockCountSortLogNewestFirst,
  stockCountFilterLogRows,
  stockCountBuildLogView,
  stockCountCodeHistory,
  stockCountPerEventVoid,
  stockCountPerEventEdit,
  stockCountCountedMap,
  stockCountApplyCountedDelta,
  formatStockCountSohStatus,
  stockCheckLookup,
  stockCheckPushHistory,
  smartNorm,
  smartTokens,
  smartSplitAlnumQuery,
  smartStockTier,
  buildSmartSearchIndex,
  smartSearchApplySoh,
  smartExactIdHit,
  smartSearch,
  smartSearchFilterByType,
  isBarcodeShapedQuery,
  isCodeLikeSearchQuery,
  infoAllowEnterSuggestion,
  stockCountImportTypeCounts,
  filterStockCountImportRows,
  packingSkuQtyMap,
  sohMapFromRows,
  packingSohCheck,
  packingSohMismatches,
  packingSohLeftover,
  formatSohChip,
  formatPackingSohLine,
  packingSohLineInfo,
  formatSohPosBadge,
  formatPackingSohLastStatus,
  packingSohSummary,
  filterSohLeftover,
  sohLeftoverTypeCounts,
  packingCounterCheck,
  packingCounterCheckStatusLabel,
  packingCounterCheckIssueLabel,
  packingCounterCheckShortName,
  packingCounterCheckExportStamp,
  buildCounterCheckExcelData,
  parseItemSize,
  descsVerySimilar,
  detectCounterCheckSwaps,
  enrichCounterCheck,
  counterCheckTypeCounts,
  counterCheckIssueCounts,
  counterCheckCreditedPackedQty,
  counterCheckRowsCompletionPacked,
  counterCheckPcsCompletionPct,
  counterCheckProgressTone,
  counterCheckDonutSegments,
  counterCheckDonutArcs,
  counterCheckGroupBars,
  counterCheckRowStats,
  counterCheckRowFlags,
  counterCheckRowMatchesIssue,
  formatCounterCheckChipLines,
  normalizeCounterCheckIssueCat,
  COUNTER_CHECK_ISSUE_DEFS,
  filterCounterCheckRows,
  SHADE_ABBREV,
  textMatchesQuery,
  shadePhraseInHay,
  buildShadeMatchPlan,
  parseShadeAbbrevToken,
  applyPackingOps,
  packingStaleVersion,
  PACKING_SAVE_POST_TIMEOUT_MS,
  PACKING_SAVE_MAX_ATTEMPTS,
  packingIsTransientSaveError,
  packingSaveRetryDelayMs,
  packingSaveShouldRetry,
  packingEnsureSaveId,
  packingLineQtyMap,
  packingSaveLinesMatch,
  packingSaveMetaMatch,
  packingSaveAlreadyApplied,
  packingSaveMaxWaitMs,
  packingFlushStartAction,
  packingAppendOpsIsUnknownApi,
  packingFlushShouldDropQueuedOps,
  packingFlushBackoffMs,
  packingNormalizeServerBox,
  PACKING_PRESENCE_INTERVAL_MS,
  PACKING_PRESENCE_IDLE_MS,
  PACKING_POLL_INTERVAL_MS,
  PACKING_POLL_MAX_INTERVAL_MS,
  PACKING_POLL_SLOW_MS,
  PACKING_FLUSH_DEBOUNCE_MS,
  packingBoxIsOpenStatus,
  packingPresenceShouldSend,
  packingPollNextIntervalMs,
  packingPollShouldRun,
  packingActivePeers,
  packingPeerBannerText,
  buildPackingDeltaOp,
  packingLineKey,
  packingShouldApplyServerBox,
  packingShouldDeferServerBoxApply,
  packingPendingOpsForApply,
  packingIsStorageQuotaError,
  packingLocalStorageEvictKeys,
  packingTrySetLocalStorage,
  PACKING_LS_CATALOG_KEY_RE,
  PACKING_LS_DRAFT_PREFIX,
  packingSeedDeltaPartials,
  formatPackingSohLineDetailed,
  packingSohLineInfoDetailed,
  packingCounterPackedMap,
  packingMergeCounterPacked,
  packingSohSummaryFromPacked,
  stripBrandFromPackDesc,
  clipPackQrDesc,
  formatPackQrLine,
  buildPackQrText,
  utf8ByteLen,
  PACK_QR_MAX,
  PACK_QR_DESC_CLIP,
} from "../lib/catalog-core.mjs";

test("CatalogCore VERSION is a non-empty release id", () => {
  assert.equal(typeof VERSION, "string");
  assert.ok(VERSION.length >= 4);
  assert.equal(typeof packingCounterCheck, "function");
  assert.equal(typeof buildCounterCheckExcelData, "function");
  assert.equal(typeof applyPackingOps, "function");
  assert.equal(typeof formatPackingSohLineDetailed, "function");
  assert.equal(typeof buildPackQrText, "function");
});

const SAMPLE_ROWS = [
  {
    sku: "EXT0029",
    brand: "NISHANE",
    line: "HACIVAT",
    desc: "NISHANE HACIVAT EXTRAIT DE PARFUM 100ML UNISEX",
    group: "STOCK",
    av: "Active",
    eans: ["8681008055180"],
    codesU: ["EXT0029"],
    hay: "nishane hacivat extrait de parfum 100ml unisex",
  },
  {
    sku: "T-EXT0029",
    brand: "NISHANE",
    line: "HACIVAT",
    desc: "NISHANE HACIVAT EXTRAIT DE PARFUM TESTER 100ML UNISEX",
    group: "TESTER",
    av: "Active",
    eans: ["8681008055364"],
    codesU: ["T-EXT0029"],
    hay: "nishane hacivat extrait de parfum tester 100ml unisex",
  },
  {
    sku: "1800103",
    brand: "CREED",
    desc: "CREED CNY 2026 GIFT BAG POSM MEDIUM",
    group: "OTH",
    av: "Active",
    eans: [],
    codesU: ["1800103"],
    hay: "creed cny 2026 gift bag posm medium",
  },
  {
    sku: "3111601-TRG",
    brand: "SMN",
    desc: "SANTA MARIA NOVELLA ACQUA EDP TRAINING 100ML",
    group: "OTH",
    av: "Active",
    eans: [],
    codesU: ["3111601-TRG"],
    hay: "santa maria novella acqua edp training 100ml",
  },
  {
    sku: "GWP1",
    brand: "X",
    desc: "MINI CREAM",
    group: "SAMP",
    av: "Active",
    eans: [],
    codesU: ["GWP1"],
    hay: "mini cream",
  },
];

test("itemTypeBucket classifier", () => {
  assert.equal(VERSION, "20261226f");
  assert.equal(itemTypeBucket("EXT0029", "", "STOCK", ""), "STOCK");
  assert.equal(itemTypeBucket("T-EXT0029", "TESTER 100ML", "TESTER", ""), "TESTER");
  assert.equal(itemTypeBucket("1800103", "GIFT BAG POSM", "OTH", ""), "OTH"); // master OTH wins
  assert.equal(itemTypeBucket("3111601-TRG", "TRAINING", "OTH", ""), "OTH");
  assert.equal(itemTypeBucket("X", "", "SAMP", ""), "GWPS");
  assert.equal(itemTypeBucket("X", "", "GWP", ""), "GWPS");
  assert.equal(itemTypeBucket("X", "", "MINI", ""), "GWPS");
  assert.equal(itemTypeBucket("X", "", "PR GIFT", ""), "GWPS");
  assert.equal(itemTypeBucket("X", "", "OTH", "STOCK"), "STOCK");
  // Derive from description when master group empty (Prestige warehouse examples)
  assert.equal(itemTypeBucket("GWP001", "RED TOTE BAG GWP LARGE", "", ""), "GWPS");
  assert.equal(itemTypeBucket("POSM01", "WOVEN BAG POSM MEDIUM", "", ""), "GWPS");
  assert.equal(itemTypeBucket("SAMP01", "EDP SAMPLE 2ML", "", ""), "GWPS");
  assert.equal(itemTypeBucket("L3720002", "CACHAREL ANAIS ANAIS EDT 50ML", "", ""), "STOCK");
  assert.equal(itemTypeBucket("T3720002", "CACHAREL ANAIS ANAIS EDT 50ML TESTER", "", ""), "TESTER");
  assert.equal(itemTypeBucket("TRG1", "STAFF TRAINING KIT", "", ""), "OTH");

  // Strong tester signals override master STOCK
  assert.equal(
    itemTypeBucket(
      "F8638900-TST",
      "Prada LC5 Reveal Mesh Blue Cushion Ltd Ed Found. TST",
      "STOCK",
      ""
    ),
    "TESTER"
  );
  assert.equal(
    itemTypeBucket(
      "F8639000-TST",
      "Prada LN10 Reveal Mesh Blue Cushion Ltd Ed Found. TS…",
      "STOCK",
      ""
    ),
    "TESTER"
  );
  assert.equal(itemTypeBucket("LE032000-TST", "any desc", "STOCK", ""), "TESTER");
  assert.equal(
    itemTypeBucket("PRADA1", "PRADA AMBER POUR HOMME EDT TESTER 100ML", "STOCK", ""),
    "TESTER"
  );
  assert.equal(
    itemTypeBucket("L3720002", "CACHAREL ANAIS ANAIS EDT 50ML", "STOCK", ""),
    "STOCK"
  );
  assert.equal(itemTypeBucket("X1", "TSTUDIO BAG 30ML", "STOCK", ""), "STOCK");
  assert.equal(itemTypeBucket("X2", "Found. TST", "STOCK", ""), "TESTER");
  assert.equal(itemTypeBucket("X3", "TST 30ML", "", ""), "TESTER");
  // GWPS master wins over -TST
  assert.equal(itemTypeBucket("GWP-TST", "GIFT BAG", "GWP", ""), "GWPS");
  assert.equal(itemTypeBucket("SAMP-TST", "SAMPLE", "SAMP", ""), "GWPS");
  assert.equal(
    itemTypeBucket("F8638900-TST", "Found. TST", "STOCK", "STOCK"),
    "STOCK"
  );
  assert.equal(
    rowTypeBucket({
      sku: "F8638900-TST",
      desc: "Prada LC5 Reveal Mesh Blue Cushion Ltd Ed Found. TST",
      group: "STOCK",
    }),
    "TESTER"
  );
});

test("prefer Item Master group over POS STOCK (Counter check / SOH)", () => {
  // Real bug: POS SOH carries group=STOCK + truncated desc; Item Master has TESTER
  var sohRow = {
    sku: "F8638900-TST",
    desc: "Prada LC5 Reveal Mesh Blue Cushion Ltd Ed Found. TST…",
    group: "STOCK",
    barcode: "3614273961234",
  };
  var master = {
    sku: "F8638900-TST",
    group: "TESTER",
    desc: "PRADA LC5 REVEAL MESH BLUE CUSHION LTD ED FOUNDATION TESTER 12G",
    brand: "PRADA FACE",
  };
  var merged = preferItemMasterFields(sohRow, master);
  assert.equal(merged.group, "TESTER");
  assert.equal(merged.type, "TESTER");
  // display desc kept from POS when present (only fill when empty)
  assert.match(merged.desc, /Found\. TST/);

  // masterBySku path used by enrichCounterCheck
  var check = enrichCounterCheck(
    packingCounterCheck(
      sohMapFromRows([{ sku: "F8638900-TST", qty: 2, desc: sohRow.desc, group: "STOCK" }]),
      []
    ),
    { masterBySku: { "F8638900-TST": master } }
  );
  assert.equal(check.rows.length, 1);
  assert.equal(check.rows[0].group, "TESTER");
  assert.equal(check.rows[0].type, "TESTER");

  // lookupMaster: SKU miss → barcode hit
  var byEan = {
    "3614273961234": master,
  };
  var viaBc = applyItemMasterToSohRow(
    { sku: "UNKNOWN-SKU", barcode: "3614273961234", desc: sohRow.desc, group: "STOCK" },
    {
      lookupMaster: function (code) {
        var k = String(code || "").trim().toUpperCase();
        return byEan[k] ? [byEan[k]] : null;
      },
    }
  );
  assert.equal(viaBc.type, "TESTER");
  assert.equal(viaBc.group, "TESTER");

  // no master → POS STOCK kept (then -TST safety net still yields TESTER)
  var noMaster = preferItemMasterFields(sohRow, null);
  assert.equal(noMaster.group, "STOCK");
  assert.equal(noMaster.type, "TESTER"); // -TST / whole-word TST safety net

  // POS STOCK must not override master GWPS
  assert.equal(
    preferItemMasterFields(
      { sku: "G1", desc: "bag", group: "STOCK" },
      { sku: "G1", group: "GWP", desc: "TOTE" }
    ).type,
    "GWPS"
  );

  assert.equal(typeof lookupMasterForSohRow, "function");
});

test("filterSohLeftover typeCat + sohLeftoverTypeCounts", () => {
  var rows = [
    { sku: "A", desc: "Saleable EDT 50ML", brand: "DIOR", left: 3, type: "STOCK" },
    { sku: "T1", desc: "EDT TESTER 100ML", brand: "DIOR", left: 1, type: "TESTER" },
    { sku: "G1", desc: "RED TOTE BAG GWP LARGE", brand: "DIOR", left: 5, type: "GWPS" },
    { sku: "O1", desc: "TRAINING", brand: "OTHER", left: 2, type: "OTH" },
  ];
  var counts = sohLeftoverTypeCounts(rows);
  assert.equal(counts.ALL.sku, 4);
  assert.equal(counts.ALL.qty, 11);
  assert.equal(counts.STOCK.sku, 1);
  assert.equal(counts.STOCK.qty, 3);
  assert.equal(counts.TESTER.sku, 1);
  assert.equal(counts.GWPS.qty, 5);
  assert.equal(counts.OTH.sku, 1);

  assert.equal(filterSohLeftover(rows, "", "", "STOCK").length, 1);
  assert.equal(filterSohLeftover(rows, "", "", "GWPS")[0].sku, "G1");
  assert.equal(filterSohLeftover(rows, "tote", "", "ALL").length, 1);
  assert.equal(filterSohLeftover(rows, "tote", "", "STOCK").length, 0); // type + search
  assert.equal(filterSohLeftover(rows, "", "dior", "TESTER").length, 1);
  // Derive type from desc when row.type missing
  assert.equal(
    filterSohLeftover([{ sku: "X", desc: "WOVEN BAG POSM MEDIUM", left: 1 }], "", "", "GWPS")
      .length,
    1
  );
});

test("parseSearchQty", () => {
  assert.deepEqual(parseSearchQty("ext0029*6"), { query: "ext0029", qty: 6 });
  assert.deepEqual(parseSearchQty("ext0029 x6"), { query: "ext0029", qty: 6 });
  assert.deepEqual(parseSearchQty("foo"), { query: "foo", qty: 1 });
  assert.equal(searchQueryOnly("3360374507206*3"), "3360374507206");
});

test("searchCatalog multi-word and fuzzy", () => {
  var r = searchCatalog(SAMPLE_ROWS, "nishane 100 tester", { limit: 5 });
  assert.ok(r.hits.some((h) => h.row.sku === "T-EXT0029"));
  r = searchCatalog(SAMPLE_ROWS, "ext29", { limit: 5 });
  assert.equal(r.hits[0].row.sku, "EXT0029");
  r = searchCatalog(SAMPLE_ROWS, "hacivt", { limit: 5 });
  assert.ok(r.hits.some((h) => /HACIVAT/i.test(h.row.desc)));
});

test("shade abbrevs from catalog (MW/MC/LN) + number boundaries", () => {
  assert.equal(SHADE_ABBREV.MW, "MEDIUM WARM");
  assert.equal(SHADE_ABBREV.LN, "LIGHT NEUTRAL");
  assert.equal(SHADE_ABBREV.DN, "DARK NEUTRAL");
  assert.ok(!SHADE_ABBREV.LP); // LIGHT PINK pouch is not a shade

  assert.equal(
    shadePhraseInHay("REVEAL SKIN OPTIMIZING MEDIUM WARM 40 FOUNDATION REFILL TESTER 30ML", "medium warm", "40"),
    true
  );
  assert.equal(
    shadePhraseInHay("REVEAL SKIN OPTIMIZING MEDIUM WARM  55  FOUNDATION REFILL TESTER 30ML", "medium warm", "55"),
    true
  );
  assert.equal(
    shadePhraseInHay("REVEAL SKIN OPTIMIZING MEDIUM WARM 45 FOUNDATION", "medium warm", "40"),
    false
  );
  assert.equal(
    shadePhraseInHay("REVEAL SKIN OPTIMIZING MEDIUM WARM 140 FOUNDATION", "medium warm", "40"),
    false
  );
  assert.equal(buildShadeMatchPlan("mw-40").hasShadeNum, true);
  assert.equal(buildShadeMatchPlan("MW 40").expanded[0].phrase, "medium warm");

  var shadeRows = [
    {
      sku: "LD978700",
      brand: "PRADA",
      desc: "PRADA REVEAL SKIN OPTIMIZING MEDIUM WARM 40 FOUNDATION REFILL 30ML",
      eans: [],
      codesU: ["LD978700"],
    },
    {
      sku: "LD978800",
      brand: "PRADA",
      desc: "PRADA REVEAL SKIN OPTIMIZING MEDIUM WARM 55  FOUNDATION REFILL TESTER 30ML",
      eans: [],
      codesU: ["LD978800"],
    },
    {
      sku: "LD571202",
      brand: "PRADA",
      desc: "PRADA REVEAL SKIN OPTIMIZING MEDIUM COOL 45 FOUNDATION 30ML",
      eans: [],
      codesU: ["LD571202"],
    },
    {
      sku: "TLD00305",
      brand: "PRADA",
      desc: "PRADA REVEAL MESH CUSHION LIGHT NEUTRAL 5 FOUNDATION TESTER",
      eans: [],
      codesU: ["TLD00305"],
    },
    {
      sku: "TLD00306",
      brand: "PRADA",
      desc: "PRADA REVEAL MESH CUSHION LIGHT NEUTRAL 10 FOUNDATION TESTER",
      eans: [],
      codesU: ["TLD00306"],
    },
    {
      sku: "LE032200",
      brand: "PRADA",
      desc: "PRADA ROUGE MONOCHROME HYPER MATTE ARGILE B01 LIPSTICK",
      eans: [],
      codesU: ["LE032200", "B01"],
    },
  ];
  shadeRows.forEach(function (r) {
    r.hay = (r.sku + " " + r.brand + " " + r.desc).toLowerCase();
  });

  function skus(q) {
    return searchCatalog(shadeRows, q, { limit: 20 }).hits.map((h) => h.row.sku).sort();
  }

  assert.deepEqual(skus("MW 40"), ["LD978700"]);
  assert.deepEqual(skus("mw40"), ["LD978700"]);
  assert.deepEqual(skus("MW-40"), ["LD978700"]);
  assert.deepEqual(skus("reveal mw 40"), ["LD978700"]);
  assert.deepEqual(skus("MC45"), ["LD571202"]);
  assert.deepEqual(skus("mc 45"), ["LD571202"]);
  assert.deepEqual(skus("LN").sort(), ["TLD00305", "TLD00306"]);
  assert.ok(skus("reveal").includes("LD978700"));
  assert.ok(skus("reveal").includes("LD571202"));

  // Remaining / counter-check filter path
  var left = shadeRows.map((r) => ({ sku: r.sku, desc: r.desc, brand: r.brand, barcode: "", left: 1 }));
  assert.equal(filterSohLeftover(left, "MW 40", "", "ALL").map((r) => r.sku).join(), "LD978700");
  assert.equal(filterSohLeftover(left, "LN", "", "ALL").length, 2);
  assert.equal(textMatchesQuery(shadeRows[0].desc, "mw 40"), true);
  assert.equal(textMatchesQuery(shadeRows[1].desc, "mw 40"), false);

  // Literal lipstick codes still work (not treated as shade abbrev)
  assert.ok(skus("B01").includes("LE032200"));
  assert.equal(parseShadeAbbrevToken("B01"), null);
});

test("filterRowsByType", () => {
  var stock = filterRowsByType(SAMPLE_ROWS, "STOCK", rowTypeBucket);
  assert.ok(stock.every((r) => rowTypeBucket(r) === "STOCK"));
});

test("editDistance", () => {
  assert.equal(editDistance("hacivat", "hacivt"), 1);
});

test("packing from datalist labels", () => {
  var sample = [
    { code: "ICON-ADP", name: "ICONSIAM - NICHE ADP" },
    { code: "CC002-CLOM", name: "CENTRAL CHIDLOM - NICHE ADP" },
    { code: "CC002-CLOM", name: "CENTRAL CHIDLOM - NISHANE" },
  ];
  assert.deepEqual(counterNamesDeduped(sample), [
    "ICONSIAM - NICHE ADP",
    "CENTRAL CHIDLOM - NICHE ADP",
    "CENTRAL CHIDLOM - NISHANE",
  ]);
  assert.equal(stripPlaceListLabel("ICON-ADP · ICONSIAM - NICHE ADP"), "ICONSIAM - NICHE ADP");
  assert.equal(stripPlaceListLabel("Pullback to Office"), "Pullback to Office");
  var pinned = ["FM x GD POPUP at Fashion Hall, Siam Paragon 12-22 NOV 2026"];
  assert.deepEqual(mergePinnedPlaceNames(pinned, ["ICONSIAM - NICHE ADP", pinned[0]]), [
    pinned[0],
    "ICONSIAM - NICHE ADP",
  ]);

  // Prestige HQ POS (not on Counters sheet) — pin + dedupe if API returns same
  var prestige = "PRESTIGE PRODUCTS : 001";
  var kilian =
    "Kilian Paris Cocktail & Festive Pop-up : 054 at Thara Hall, ICONSIAM (4-11 Dec 26)";
  assert.deepEqual(
    mergePinnedPlaceNames([kilian, prestige], [
      "ICONSIAM - NICHE ADP",
      prestige,
      "prestige products : 001",
      kilian,
    ]),
    [kilian, prestige, "ICONSIAM - NICHE ADP"]
  );
  assert.equal(stripPlaceListLabel(prestige), prestige);
  assert.equal(stripPlaceListLabel(kilian), kilian);
  assert.equal(placeNamePosId(prestige), "001");
  assert.equal(placeNamePosId(kilian), "054");
  assert.equal(
    filterClosedPlaceNames(
      mergePinnedPlaceNames([kilian, prestige], ["ICONSIAM - NICHE ADP"]),
      ["FM x GD POPUP at Fashion Hall, Siam Paragon 12-22 NOV 2026"]
    )[0],
    kilian
  );
  assert.equal(
    suggestCounterFromReportName("PRESTIGE PRODUCTS", [kilian, prestige, "ICONSIAM - NICHE ADP"]),
    prestige
  );
  assert.equal(suggestCounterFromReportName(prestige, [prestige]), prestige);
  assert.equal(
    suggestCounterFromReportName("PRESTIGE", [prestige, "PRESTIGE FRAGRANCE : 002"]),
    ""
  );
  assert.equal(
    suggestCounterFromReportName("Kilian Paris Cocktail & Festive Pop-up", [kilian, prestige]),
    kilian
  );
  assert.equal(suggestCounterFromReportName(kilian, [kilian, prestige]), kilian);
  // encodeURIComponent keeps &, :, (), -, spaces usable as api=possoh&counter=…
  assert.equal(decodeURIComponent(encodeURIComponent(prestige)), prestige);
  assert.equal(decodeURIComponent(encodeURIComponent(kilian)), kilian);
  assert.ok(encodeURIComponent(kilian).indexOf("&") === -1);
  assert.ok(encodeURIComponent(kilian).indexOf(" ") === -1);
});

test("filterClosedPlaceNames hides closed counters case-insensitively", () => {
  var closed = ["FM x GD POPUP at Fashion Hall, Siam Paragon 12-22 NOV 2026"];
  var mmHoliday =
    "MM HOLIDAY Animation at Fashion Hall Siam Paragon : 060 28 Nov - 6 Dec 2026";
  assert.equal(isClosedPlaceName(closed[0], closed), true);
  assert.equal(
    isClosedPlaceName("  fm x gd popup at fashion hall, siam paragon 12-22 nov 2026 ", closed),
    true
  );
  assert.equal(isClosedPlaceName("ICONSIAM - NICHE ADP", closed), false);
  // Same venue wording ≠ closed exact match — MM HOLIDAY stays pinned/visible
  assert.equal(isClosedPlaceName(mmHoliday, closed), false);
  assert.deepEqual(
    filterClosedPlaceNames(
      [mmHoliday, "Kilian Paris Cocktail & Festive Pop-up : 054 at Thara Hall, ICONSIAM (4-11 Dec 26)", "PRESTIGE PRODUCTS : 001", closed[0]],
      closed
    ),
    [mmHoliday, "Kilian Paris Cocktail & Festive Pop-up : 054 at Thara Hall, ICONSIAM (4-11 Dec 26)", "PRESTIGE PRODUCTS : 001"]
  );

  var merged = mergePinnedPlaceNames(closed, [
    "ICONSIAM - NICHE ADP",
    closed[0],
    "CENTRAL CHIDLOM - PRADA",
  ]);
  assert.deepEqual(filterClosedPlaceNames(merged, closed), [
    "ICONSIAM - NICHE ADP",
    "CENTRAL CHIDLOM - PRADA",
  ]);
  assert.deepEqual(
    filterClosedPlaceNames(
      ["FM-POP · " + closed[0], "ICON-ADP · ICONSIAM - NICHE ADP"],
      closed
    ),
    ["ICON-ADP · ICONSIAM - NICHE ADP"]
  );

  assert.equal(
    pickOpenPlaceSeed(closed[0], closed, ["ICONSIAM - NICHE ADP", closed[0]]),
    "ICONSIAM - NICHE ADP"
  );
  assert.equal(
    pickOpenPlaceSeed("CENTRAL CHIDLOM - PRADA", closed, ["ICONSIAM - NICHE ADP"]),
    "CENTRAL CHIDLOM - PRADA"
  );
  assert.equal(pickOpenPlaceSeed(closed[0], closed, [closed[0]]), "");
});

test("packingLookupAction always picks on multi-SKU", () => {
  assert.equal(packingLookupAction(0), "miss");
  assert.equal(packingLookupAction(1), "add");
  assert.equal(packingLookupAction(2), "pick");
  assert.equal(packingLookupAction(5), "pick");
});

test("sortPackingLinesForDisplay newest touched first", () => {
  var lines = [
    { k: "S:A", touched: 1 },
    { k: "S:B" },
    { k: "S:C", touched: 3 },
    { k: "S:D" },
  ];
  assert.deepEqual(
    sortPackingLinesForDisplay(lines).map((l) => l.k),
    ["S:C", "S:A", "S:D", "S:B"]
  );
  assert.deepEqual(
    sortPackingLinesForDisplay([{ k: "1" }, { k: "2" }, { k: "3" }]).map((l) => l.k),
    ["3", "2", "1"]
  );
});

test("infoBackListDecision", () => {
  assert.equal(infoBackListDecision([{ sku: "A" }]).showBack, false);
  assert.equal(infoBackListDecision([{ sku: "A" }]).action, "search");
  var d = infoBackListDecision([{ sku: "A" }, { sku: "B" }], { q: "hacivat", typeCat: "TESTER" });
  assert.equal(d.showBack, true);
  assert.equal(d.action, "list");
  assert.equal(d.q, "hacivat");
  assert.equal(d.typeCat, "TESTER");
  assert.equal(d.hits.length, 2);
});

test("packing big qty + type summary + undo + pick sort", () => {
  assert.equal(PK_BIG_QTY, 20);
  assert.equal(packingIsBigQty(20), false);
  assert.equal(packingIsBigQty(21), true);
  var lines = [
    { sku: "A", qty: 2, group: "STOCK" },
    { sku: "T-A", qty: 1, group: "TESTER" },
    { sku: "G1", qty: 25, group: "GWP" },
  ];
  var sum = packingTypeSummary(lines, rowTypeBucket);
  assert.equal(sum.totalLines, 3);
  assert.equal(sum.totalQty, 28);
  assert.equal(sum.STOCK.qty, 2);
  assert.equal(sum.TESTER.qty, 1);
  assert.equal(sum.GWPS.qty, 25);
  assert.equal(packingBigQtyLines(lines).length, 1);
  assert.deepEqual(packingUndoResult(5, 2, false), { remove: false, nextQty: 3 });
  assert.deepEqual(packingUndoResult(2, 2, true), { remove: true, nextQty: 0 });
  assert.deepEqual(packingUndoResult(6, 1, true), { remove: false, nextQty: 5 });
  var pick = sortPickRowsInBoxFirst(
    [{ sku: "X" }, { sku: "Y" }, { sku: "Z" }],
    { Y: 1 }
  );
  assert.deepEqual(
    pick.map((r) => r.sku),
    ["Y", "X", "Z"]
  );
});

test("packing review sheet filter: type + status + search (view-only rows)", () => {
  assert.equal(normalizePackingReviewTypeCat("other"), "OTH");
  assert.equal(normalizePackingReviewStatusCat("leftover"), "notPacked");
  assert.equal(PACKING_REVIEW_STATUS_DEFS.length >= 5, true);
  assert.match(packingReviewStatusLabel("partial"), /แพ็คบางส่วน/);

  var soh = sohMapFromRows([
    { sku: "STOCK1", qty: 10, desc: "Saleable EDT", group: "STOCK" },
    { sku: "T-TEST", qty: 3, desc: "EDT TESTER", group: "TESTER" },
    { sku: "LEFT0", qty: 5, desc: "Not started", group: "STOCK" },
    { sku: "PART1", qty: 4, desc: "Partial stock", group: "STOCK" },
  ]);
  var lines = [
    { sku: "STOCK1", qty: 10, desc: "Saleable EDT", group: "STOCK" },
    { sku: "T-TEST", qty: 1, desc: "EDT TESTER", group: "TESTER" },
    { sku: "PART1", qty: 2, desc: "Partial stock", group: "STOCK" },
    { sku: "BIG1", qty: 25, desc: "Big stock line", group: "STOCK" },
    { sku: "MISS1", qty: 2, desc: "Not in POS", group: "STOCK" },
  ];
  var rows = buildPackingReviewRows(lines, soh, { bucketFn: rowTypeBucket });
  var by = {};
  rows.forEach(function (r) {
    by[r.sku] = r;
  });
  assert.ok(by.STOCK1);
  assert.ok(by.STOCK1.statuses.indexOf("packed") >= 0);
  assert.ok(by.LEFT0);
  assert.ok(by.LEFT0.statuses.indexOf("notPacked") >= 0);
  assert.equal(by.LEFT0.packed, 0);
  assert.equal(by.LEFT0.left, 5);
  assert.ok(by.PART1.statuses.indexOf("partial") >= 0);
  assert.ok(by.PART1.statuses.indexOf("packed") >= 0);
  assert.ok(by.BIG1.statuses.indexOf("bigQty") >= 0);
  assert.ok(by.MISS1.statuses.indexOf("mismatch") >= 0);
  assert.equal(by["T-TEST"].type, "TESTER");

  // Master group preferred via bucketFn (simulate applyItemMaster)
  var masterBucket = function (r) {
    if (String(r.sku).toUpperCase() === "STOCK1") {
      return itemTypeBucket(r.sku, r.desc, "TESTER", "");
    }
    return rowTypeBucket(r);
  };
  var withMaster = buildPackingReviewRows(lines, soh, { bucketFn: masterBucket });
  assert.equal(
    withMaster.filter(function (r) {
      return r.sku === "STOCK1";
    })[0].type,
    "TESTER"
  );

  var typed = filterPackingReviewRows(rows, { typeCat: "TESTER", statusCat: "ALL" });
  assert.ok(typed.every(function (r) {
    return r.type === "TESTER";
  }));
  assert.equal(typed.length, 1);

  var notPacked = filterPackingReviewRows(rows, { statusCat: "notPacked" });
  assert.ok(notPacked.some(function (r) {
    return r.sku === "LEFT0";
  }));
  assert.ok(
    notPacked.every(function (r) {
      return r.statuses.indexOf("notPacked") >= 0;
    })
  );

  var partial = filterPackingReviewRows(rows, { statusCat: "partial" });
  assert.deepEqual(
    partial.map(function (r) {
      return r.sku;
    }),
    ["PART1", "T-TEST"]
  );

  var searched = filterPackingReviewRows(rows, { query: "partial" });
  assert.equal(searched.length, 1);
  assert.equal(searched[0].sku, "PART1");

  var tc = packingReviewTypeCounts(rows);
  assert.ok(tc.ALL.sku >= 5);
  assert.ok(tc.TESTER.sku >= 1);
  var sc = packingReviewStatusCounts(rows);
  assert.ok(sc.notPacked.sku >= 1);
  assert.ok(sc.bigQty.sku >= 1);
  assert.ok(sc.mismatch.sku >= 1);

  var tot = packingReviewFilterTotals(
    filterPackingReviewRows(rows, { statusCat: "packed" })
  );
  assert.ok(tot.sku >= 4);
  assert.ok(tot.packed >= 10);
});

test("POS SOH parse: apostrophe strip, qty!=0, header/as-of", () => {
  assert.equal(stripLeadingTick("'H0D7010000"), "H0D7010000");
  assert.equal(stripLeadingTick("\u20183700135021143"), "3700135021143");
  assert.equal(stripLeadingTick("ABC"), "ABC");
  var meta = extractPosSohMeta(
    [
      "รายงานสินค้าคงคลัง : at Fashion Hall, Siam Paragon 12-22 NOV 2026 22/11/2026",
      "",
      "",
      "",
      "22/11/2026 15:35",
    ],
    "22/11/2026 15:35"
  );
  assert.equal(meta.asOf, "22/11/2026 15:35");
  assert.match(meta.reportName, /Fashion Hall, Siam Paragon/);
  assert.equal(formatSohChip("22/11/2026 15:35", 110), "SOH ณ 22/11 15:35 · 110 SKU");

  var aoa = [
    [
      "รายงานสินค้าคงคลัง : at Fashion Hall, Siam Paragon 12-22 NOV 2026 22/11/2026",
      "",
      "",
      "",
      "22/11/2026 15:35",
    ],
    ["รหัสสินค้า", "รหัสบาร์โค้ด", "ชื่อสินค้า", "จำนวนสินค้าคงเหลือ", "ราคาทุนเฉลี่ย", "มูลค่ารวม"],
    ["'H0D7010000", "'3700135021143", "Item A", "3", "10", "30"],
    ["'ZERO001", "'111", "Zero", "0", "1", "0"],
    ["'H0D7020000", "'3700135021143", "Item B shared bc", "2", "5", "10"],
    ["", "", "", "", "", ""],
  ];
  var r = parsePosInventoryAoa(aoa, "export_inventory_summary_all_20261122.xlsx");
  assert.equal(r.ok, true);
  assert.equal(r.asOf, "22/11/2026 15:35");
  assert.equal(r.skuCount, 2);
  assert.equal(r.pcs, 5);
  assert.equal(r.zeroSkipped, 1);
  assert.equal(r.rows[0].sku, "H0D7010000");
  assert.equal(r.rows[0].barcode, "3700135021143");
  assert.equal(r.rows[1].sku, "H0D7020000");
});

test("English POS2U Inventory Summary: Item ID / Quantity Balance (Packing + Stock Count)", () => {
  var aoa = [
    ["Inventory Summary : Prestige Products : 001 11/12/2026", "", "", "", "11/12/2026 14:20"],
    [
      "Item ID",
      "Barcode ID",
      "Item Name",
      "Quantity Balance",
      "Cost Price Average",
      "Total",
    ],
    ["'06128I", "'8011003612802", "English Item With Barcode", "4", "10", "40"],
    ["'BLANKBC", "", "In-stock blank Barcode ID", "7", "2", "14"],
    ["'ZEROEN", "'999", "Zero skip", "0", "1", "0"],
    // Loose "code" must not steal Barcode ID as SKU — barcode-only row still needs Item ID
    ["'ONLYSKU", "'8011003999999", "Still maps Item ID as sku", "1", "5", "5"],
  ];

  var pack = parsePosInventoryAoa(aoa, "export_inventory_summary_all_en.xlsx");
  assert.equal(pack.ok, true, pack.error || "pack ok");
  assert.equal(pack.map.sku, 0, "Item ID → sku");
  assert.equal(pack.map.barcode, 1, "Barcode ID → barcode (not sku)");
  assert.equal(pack.map.desc, 2);
  assert.equal(pack.map.qty, 3, "Quantity Balance → qty");
  assert.equal(pack.zeroSkipped, 1);
  assert.equal(pack.skuCount, 3);
  assert.equal(pack.pcs, 4 + 7 + 1);
  assert.equal(pack.rows[0].sku, "06128I");
  assert.equal(pack.rows[0].barcode, "8011003612802");
  assert.equal(pack.rows[1].sku, "BLANKBC");
  assert.equal(pack.rows[1].barcode, "");
  assert.equal(pack.rows[1].qty, 7);
  assert.ok(
    pack.rows.every(function (x) {
      return x.sku && x.sku !== "8011003612802" && x.sku !== "8011003999999";
    }),
    "barcodes never stored as sku"
  );

  var sc = parseStockCountSohAoa(aoa, "export_inventory_summary_all_en.xlsx");
  assert.equal(sc.ok, true, sc.error || "sc ok");
  assert.equal(sc.map.sku, 0);
  assert.equal(sc.map.barcode, 1);
  assert.equal(sc.map.qty, 3);
  assert.equal(sc.zeroSkipped, 1);
  assert.equal(sc.skuCount, 3);
  assert.equal(sc.pcs, 4 + 7 + 1);
  assert.equal(sc.rows[1].sku, "BLANKBC");
  assert.equal(sc.rows[1].barcode, "");
  assert.equal(sc.rows[1].qty, 7);
});

test("English POS2U header detection rejects cost/total-only rows; SKU|Barcode|Qty still works", () => {
  var legacy = parsePosInventoryAoa(
    [
      ["SKU", "Barcode", "Item Name", "Qty"],
      ["'A1", "'111", "Legacy EN", "2"],
    ],
    "legacy_sku_qty.csv"
  );
  assert.equal(legacy.ok, true);
  assert.equal(legacy.map.sku, 0);
  assert.equal(legacy.map.barcode, 1);
  assert.equal(legacy.rows[0].sku, "A1");
  assert.equal(legacy.rows[0].qty, 2);

  var noHeader = parsePosInventoryAoa(
    [
      ["Cost Price Average", "Total", "Amount"],
      ["10", "20", "30"],
    ],
    "not_inventory.xlsx"
  );
  assert.equal(noHeader.ok, false);
  assert.match(String(noHeader.error || ""), /ไม่พบแถวหัวตาราง/);
});

test("Stock Count SOH: drop zeros keep negatives, as-of, index, realtime status", () => {
  var aoa = [
    ["รายงานสินค้าคงคลัง : 30/11/2026", "", "", "", "30/11/2026 13:26"],
    ["รหัสสินค้า", "รหัสบาร์โค้ด", "ชื่อสินค้า", "จำนวนสินค้าคงเหลือ", "ราคาทุนเฉลี่ย", "มูลค่ารวม"],
    ["'SKU1", "'111", "Saleable EDT", "5", "1", "5"],
    ["'SKU0", "'000", "Zero row", "0", "1", "0"],
    ["'SKU-NEG", "'999", "Neg POS", "-2", "1", "-2"],
    ["'T-SKU", "'222", "EDT TESTER 50ML", "3", "1", "3"],
    ["'GWP1", "'333", "TOTE BAG GWP", "10", "1", "10"],
  ];
  var r = parseStockCountSohAoa(aoa, "export_inventory_summary_all_20261130.xlsx");
  assert.equal(r.ok, true);
  assert.equal(r.asOf, "30/11/2026 13:26");
  assert.equal(r.zeroSkipped, 1);
  assert.equal(r.skuCount, 4);
  assert.equal(r.pcs, 5 + -2 + 3 + 10);
  assert.ok(r.rows.every(function (x) {
    return x.qty !== 0;
  }));
  assert.equal(r.rows.filter(function (x) {
    return x.sku === "SKU-NEG";
  })[0].qty, -2);
  assert.equal(r.rows[0].sku, "SKU1");

  // Assign types like the UI
  r.rows.forEach(function (x) {
    x.type = itemTypeBucket(x.sku, x.desc, /TESTER/.test(x.desc) ? "TESTER" : /GWP/.test(x.desc) ? "GWP" : "STOCK", "");
  });
  var counts = stockCountImportTypeCounts(r.rows);
  assert.equal(counts.ALL.sku, 4);
  assert.ok(counts.TESTER.sku >= 1);
  assert.ok(counts.GWPS.sku >= 1);
  assert.ok(counts.STOCK.sku >= 1);

  var testers = filterStockCountImportRows(r.rows, { typeCat: "TESTER" });
  assert.ok(testers.every(function (x) {
    return x.type === "TESTER";
  }));
  assert.equal(testers.length, counts.TESTER.sku);

  var idx = buildSohLookupIndex(r.rows);
  assert.equal(findSohInIndex(idx, "SKU1", "").qty, 5);
  assert.equal(findSohInIndex(idx, "", "222").sku, "T-SKU");
  assert.equal(findSohInIndex(idx, "MISSING", "000"), null);

  // Price Check: non-empty SKU → SKU only (no barcode fallback); empty SKU → barcode
  assert.equal(priceCheckFindSoh(idx, "'SKU1", []).qty, 5);
  assert.equal(priceCheckFindSoh(idx, "MISSING", ["'222"]), null);
  assert.equal(priceCheckFindSoh(idx, "MISSING", ["000"]), null);
  assert.equal(priceCheckFindSoh(idx, "SKU1", ["222"]).sku, "SKU1");
  assert.equal(priceCheckFindSoh(idx, "", ["'222"]).sku, "T-SKU");
  // Shared EAN: tester SKU missing must not inherit stock qty
  var sharedIdx = buildSohLookupIndex([
    { sku: "L3720002", barcode: "3360374507206", qty: 8, desc: "STOCK" },
  ]);
  assert.equal(
    priceCheckFindSoh(sharedIdx, "T3720002", ["3360374507206"]),
    null
  );
  assert.equal(
    priceCheckFindSoh(sharedIdx, "", ["3360374507206"]).sku,
    "L3720002"
  );
  var hide = priceCheckSohDisplay({ hasSessionSoh: false });
  assert.equal(hide, null);
  var hit = priceCheckSohDisplay({
    hasSessionSoh: true,
    sohRow: { sku: "SKU1", qty: 5 },
    counted: 2,
    sessionNo: "SC-261201-003",
    counter: "WHS",
    sohAsOf: "02/12/2026",
  });
  assert.equal(hit.qtyText, "5");
  assert.equal(hit.missingNote, "");
  assert.equal(hit.countedText, "นับแล้ว 2");
  assert.equal(hit.metaLine, "SC-261201-003 · WHS · ณ 02/12/2026");
  var missDisp = priceCheckSohDisplay({
    hasSessionSoh: true,
    sohRow: null,
    counted: 0,
    sessionNo: "SC-261201-003",
    counter: "WHS",
    sohAsOf: "02/12/2026",
  });
  assert.equal(missDisp.qtyText, "—");
  assert.equal(missDisp.missingNote, "ไม่อยู่ใน SOH");
  assert.equal(missDisp.countedText, "");
  var zeroQty = priceCheckSohDisplay({
    hasSessionSoh: true,
    sohRow: { sku: "Z", qty: 0 },
    counted: 0,
    sessionNo: "SC-1",
    counter: "A",
    sohAsOf: "",
  });
  assert.equal(zeroQty.qtyText, "0");
  assert.equal(zeroQty.metaLine, "SC-1 · A");

  // POS2U all-type import (no brand col) still parses and indexes
  var pos2u = parseStockCountSohAoa([
    ["รายงานสินค้าคงคลัง : 02/12/2026", "", "", "", "02/12/2026"],
    ["รหัสสินค้า", "รหัสบาร์โค้ด", "ชื่อสินค้า", "จำนวนสินค้าคงเหลือ", "ราคาทุนเฉลี่ย", "มูลค่ารวม"],
    ["'ABC001", "'8850001", "Saleable EDT", "12", "100", "1200"],
    ["'ABC000", "'8850000", "Zero skip", "0", "1", "0"],
    ["'T-ABC", "'8850002", "EDT TESTER", "1", "50", "50"],
  ], "pos2u_inventory.xlsx");
  assert.equal(pos2u.ok, true);
  assert.equal(pos2u.asOf, "02/12/2026");
  assert.equal(pos2u.zeroSkipped, 1);
  assert.equal(pos2u.skuCount, 2);
  assert.ok(pos2u.rows.every(function (x) { return !x.brand; }));
  var posIdx = buildSohLookupIndex(pos2u.rows);
  assert.equal(priceCheckFindSoh(posIdx, "ABC001", []).qty, 12);
  assert.equal(priceCheckFindSoh(posIdx, "", ["'8850002"]).sku, "T-ABC");

  var counted = stockCountCountedMap([
    { sku: "SKU1", qty: 2 },
    { sku: "SKU1", qty: 1 },
    { sku: "MISS", qty: 4 },
    { sku: "SKU1", qty: -1, kind: "void" },
  ]);
  assert.equal(counted.SKU1, 2);
  assert.equal(counted.MISS, 4);
  stockCountApplyCountedDelta(counted, { sku: "SKU1", qty: 1 });
  assert.equal(counted.SKU1, 3);

  // NOT IN MASTER / empty-SKU delete+edit regression
  // Legacy UI bug: data-sku = sku||barcode only → blank when only `scanned` was set
  function legacyDataSku(row) {
    return String(row.sku || row.barcode || "");
  }
  var nimScannedOnly = {
    sku: "",
    barcode: "",
    scanned: "8850123456789",
    desc: "",
    qty: 2,
    flag: "NOT IN MASTER",
  };
  assert.equal(legacyDataSku(nimScannedOnly), ""); // bug: แก้/ลบ looked up net[""]
  assert.equal(stockCountLineKey(nimScannedOnly), "8850123456789");
  assert.equal(
    stockCountRowCode(nimScannedOnly, stockCountLineKey(nimScannedOnly)),
    "8850123456789"
  );
  assert.equal(
    stockCountNotInMasterBarcode("8850123456789", ""),
    "8850123456789"
  );
  // Apostrophe / tick on raw scan must still yield a barcode for display
  assert.equal(
    stockCountNotInMasterBarcode("8850123456789", ""),
    "8850123456789"
  );

  var nimLines = [
    {
      eventId: "e1",
      kind: "count",
      sku: "",
      scanned: "8850123456789",
      barcode: "",
      qty: 1,
      flag: "NOT IN MASTER",
      location: "Shelf",
    },
    {
      eventId: "e2",
      kind: "count",
      sku: "",
      scanned: "8850123456789",
      barcode: "",
      qty: 1,
      flag: "NOT IN MASTER",
      location: "Shelf",
    },
    // empty sku+scanned+barcode must not invent a net row
    { eventId: "e0", kind: "count", sku: "", scanned: "", barcode: "", qty: 9 },
    // normal SKU still aggregates
    {
      eventId: "e3",
      kind: "count",
      sku: "FRV00490DNEEU",
      scanned: "FRV00490DNEEU",
      barcode: "8031705060500",
      qty: 1,
      desc: "DR VRANJES",
    },
  ];
  var net = stockCountNetFromLines(nimLines);
  assert.equal(Object.keys(net).sort().join(","), "8850123456789,FRV00490DNEEU");
  assert.equal(net["8850123456789"].qty, 2);
  assert.equal(net["8850123456789"].flag, "NOT IN MASTER");
  // Net fills barcode from scanned so the title/data-sku is never blank
  assert.equal(net["8850123456789"].barcode, "8850123456789");
  var nimCode = stockCountRowCode(net["8850123456789"], "8850123456789");
  assert.equal(nimCode, "8850123456789");
  assert.ok(stockCountNetLookup(net, nimCode));
  assert.ok(stockCountNetLookup(net, "frv00490dneeu"));
  assert.equal(stockCountNetLookup(net, ""), null);

  // ลบ: void nets to 0 and stays 0 after "reload" rebuild (same lines + void)
  var voidEv = stockCountVoidEvent(net["8850123456789"], "8850123456789", {
    location: "Shelf",
    user: "A",
  });
  assert.equal(voidEv.kind, "void");
  assert.equal(voidEv.qty, -2);
  assert.equal(voidEv.sku, "");
  assert.equal(voidEv.scanned, "8850123456789");
  assert.equal(voidEv.barcode, "8850123456789");
  var afterDel = stockCountNetFromLines(nimLines.concat([voidEv]));
  assert.equal(afterDel["8850123456789"].qty, 0);
  assert.equal(afterDel.FRV00490DNEEU.qty, 1);
  // Counted map agrees (totals / SOH chip)
  var cmap = stockCountCountedMap(nimLines.concat([voidEv]));
  assert.equal(cmap["8850123456789"], 0);
  assert.equal(cmap.FRV00490DNEEU, 1);

  // แก้: void-all + new count (same identity)
  var editVoid = stockCountVoidEvent(net.FRV00490DNEEU, "FRV00490DNEEU", {});
  var editNew = {
    kind: "count",
    sku: "FRV00490DNEEU",
    scanned: "FRV00490DNEEU",
    barcode: "8031705060500",
    desc: "DR VRANJES",
    qty: 5,
  };
  var afterEdit = stockCountNetFromLines(
    nimLines.concat([voidEv, editVoid, editNew])
  );
  assert.equal(afterEdit.FRV00490DNEEU.qty, 5);

  // Empty-code pathological line: barcode-only identity (no sku/scanned on event)
  var emptySkuLines = [
    { kind: "count", sku: "", scanned: "", barcode: "000111222333", qty: 1, flag: "NOT IN MASTER" },
  ];
  assert.equal(stockCountLineKey(emptySkuLines[0]), "000111222333");
  var emptyNet = stockCountNetFromLines(emptySkuLines);
  var emptyCode = stockCountRowCode(emptyNet["000111222333"], "000111222333");
  assert.equal(emptyCode, "000111222333");
  var emptyVoid = stockCountVoidEvent(emptyNet["000111222333"], emptyCode, {});
  assert.equal(stockCountNetFromLines(emptySkuLines.concat([emptyVoid]))["000111222333"].qty, 0);

  // >60-char QR: truncated barcode ≠ net key — lookup must use key, not rowCode
  var longRaw = "https://example.com/qr/" + "X".repeat(60);
  var longBc = stockCountNotInMasterBarcode(longRaw, "");
  assert.equal(longBc.length, 60);
  assert.ok(longRaw.length > 60);
  var longLines = [
    {
      kind: "count",
      sku: "",
      scanned: longRaw,
      barcode: longBc,
      qty: 2,
      flag: "NOT IN MASTER",
    },
  ];
  var longKey = stockCountLineKey(longLines[0]);
  assert.equal(longKey, longRaw.toUpperCase());
  var longNet = stockCountNetFromLines(longLines);
  assert.equal(longNet[longKey].qty, 2);
  var longDisplay = stockCountRowCode(longNet[longKey], longKey);
  // Display prefers full scanned; truncated barcode must NOT be the lookup id
  assert.equal(longDisplay, longRaw);
  assert.notEqual(longBc.toUpperCase(), longKey);
  // Lookup uppercases, so full display/scanned resolves; truncated barcode does not
  assert.ok(stockCountNetLookup(longNet, longDisplay));
  assert.ok(stockCountNetLookup(longNet, longKey));
  assert.equal(stockCountNetLookup(longNet, longBc), null);
  // Simulate pre-fix UI bug: data-sku = rowCode when rowCode preferred truncated barcode
  function legacyRowCodeBarcodeFirst(entry, key) {
    var sku = String((entry && entry.sku) || "").trim();
    if (sku) return sku;
    var bc = String((entry && entry.barcode) || "").trim();
    if (bc) return bc;
    var scanned = String((entry && entry.scanned) || "").trim();
    if (scanned) return scanned;
    return String(key || "").trim();
  }
  assert.equal(
    stockCountNetLookup(
      longNet,
      legacyRowCodeBarcodeFirst(longNet[longKey], longKey)
    ),
    null
  );
  // ลบ + แก้ via exact key
  var longVoid = stockCountVoidEvent(longNet[longKey], longKey, {});
  assert.equal(longVoid.qty, -2);
  assert.equal(stockCountLineKey(longVoid), longKey);
  assert.equal(stockCountNetFromLines(longLines.concat([longVoid]))[longKey].qty, 0);
  var longEditVoid = stockCountVoidEvent(longNet[longKey], longKey, {});
  var longEditNew = {
    kind: "count",
    sku: "",
    scanned: longRaw,
    barcode: longBc,
    qty: 5,
    flag: "NOT IN MASTER",
  };
  assert.equal(
    stockCountNetFromLines(longLines.concat([longEditVoid, longEditNew]))[longKey].qty,
    5
  );

  // Surrounding spaces on scan: trim into key / barcode
  var spacedRaw = "  8850999888776  ";
  var spacedTrim = spacedRaw.trim();
  var spacedBc = stockCountNotInMasterBarcode(spacedTrim, "");
  assert.equal(spacedBc, "8850999888776");
  var spacedLines = [
    {
      kind: "count",
      sku: "",
      scanned: spacedTrim,
      barcode: spacedBc,
      qty: 1,
      flag: "NOT IN MASTER",
    },
  ];
  var spacedKey = stockCountLineKey(spacedLines[0]);
  assert.equal(spacedKey, "8850999888776");
  var spacedNet = stockCountNetFromLines(spacedLines);
  assert.ok(stockCountNetLookup(spacedNet, spacedKey));
  var spacedVoid = stockCountVoidEvent(spacedNet[spacedKey], spacedKey, {});
  assert.equal(stockCountNetFromLines(spacedLines.concat([spacedVoid]))[spacedKey].qty, 0);

  // —— Count list display: newest-first + no scroll while camera live ——
  assert.equal(shouldScrollPinAfterScan({ cameraLive: true, rowOffScreen: true }), false);
  assert.equal(shouldScrollPinAfterScan({ cameraLive: false, rowOffScreen: true }), true);
  assert.equal(shouldScrollPinAfterScan({ cameraLive: false, rowOffScreen: false }), false);
  assert.equal(
    shouldScrollCameraIntoViewAfterScan({ cameraLive: true, cameraOffScreen: true }),
    true
  );
  assert.equal(
    shouldScrollCameraIntoViewAfterScan({ cameraLive: true, cameraOffScreen: false }),
    false
  );
  assert.equal(
    shouldScrollCameraIntoViewAfterScan({ cameraLive: false, cameraOffScreen: true }),
    false
  );
  var disp = stockCountDisplayRowsNewestFirst(
    [
      { key: "AAA", sku: "AAA", ts: "11/12/2026 10:00:01" },
      { key: "BBB", sku: "BBB", ts: "11/12/2026 10:00:05" },
      { key: "CCC", sku: "CCC", ts: "11/12/2026 10:00:03" },
    ],
    "CCC"
  );
  assert.equal(disp[0].key, "CCC");
  assert.equal(disp[1].key, "BBB");
  assert.equal(disp[2].key, "AAA");
  var disp2 = stockCountDisplayRowsNewestFirst(
    [
      { key: "AAA", sku: "AAA", ts: "11/12/2026 10:00:01" },
      { key: "BBB", sku: "BBB", ts: "11/12/2026 10:00:05" },
    ],
    ""
  );
  assert.equal(disp2[0].key, "BBB");
  assert.equal(elementIsOffScreen(null), false);

  // —— Scan log: newest-first, per-event void/edit, filters ——
  assert.ok(stockCountParseTsMs("04/12/2026 14:00:05") > stockCountParseTsMs("04/12/2026 14:00:01"));
  assert.equal(
    stockCountFormatLogClock("04/12/2026 14:05:09", new Date(2026, 11, 4, 18, 0, 0)),
    "14:05:09"
  );
  assert.equal(
    stockCountFormatLogClock("03/12/2026 09:01:02", new Date(2026, 11, 4, 18, 0, 0)),
    "03/12 09:01:02"
  );
  assert.equal(stockCountModeLabel("scan"), "scan +1");
  assert.equal(stockCountModeLabel("key"), "key qty");

  // Batch session: void / annotate keys are SKU+batch (other batches untouched)
  var batchVoidNet = {
    sku: "S1",
    batch: "B1",
    scanned: "S1",
    qty: 2,
    desc: "d",
  };
  var batchVoidEv = stockCountVoidEvent(batchVoidNet, "S1\x1eB1", {});
  assert.equal(batchVoidEv.batch, "B1");
  assert.equal(batchVoidEv.qty, -2);
  var batchLines = [
    { eventId: "bc1", kind: "count", sku: "S1", batch: "B1", scanned: "S1", qty: 2, ts: "04/12/2026 09:00:01" },
    { eventId: "bc2", kind: "count", sku: "S1", batch: "B2", scanned: "S1", qty: 3, ts: "04/12/2026 09:00:02" },
    Object.assign({ eventId: "bv1", ts: "04/12/2026 09:00:03" }, batchVoidEv),
  ];
  var batchAnn = stockCountAnnotateLogLines(batchLines);
  assert.equal(batchAnn.find(function (r) { return r.line.eventId === "bc1"; }).isVoided, true);
  assert.equal(batchAnn.find(function (r) { return r.line.eventId === "bc2"; }).isVoided, false);

  var batchOffLines = [
    { eventId: "o1", kind: "count", sku: "S1", batch: "B1", scanned: "S1", qty: 4, ts: "04/12/2026 09:00:01" },
    { eventId: "o2", kind: "count", sku: "S1", batch: "B2", scanned: "S1", qty: 1, ts: "04/12/2026 09:00:02" },
    { eventId: "ov", kind: "void", sku: "S1", scanned: "S1", refEventId: "", qty: -5, ts: "04/12/2026 09:00:03" },
  ];
  var batchOffAnn = stockCountAnnotateLogLines(batchOffLines, { useBatch: false });
  assert.equal(batchOffAnn.find(function (r) { return r.line.eventId === "o1"; }).isVoided, true);
  assert.equal(batchOffAnn.find(function (r) { return r.line.eventId === "o2"; }).isVoided, true);

  var editSkuLines = [
    { eventId: "o1", kind: "count", sku: "S1", batch: "B1", scanned: "S1", qty: 4, ts: "1" },
    { eventId: "o2", kind: "count", sku: "S1", batch: "B2", scanned: "S1", qty: 1, ts: "2" },
    { eventId: "ov", kind: "void", sku: "S1", scanned: "S1", refEventId: "o2", qty: -5, ts: "3" },
    { eventId: "ne", kind: "count", sku: "S1", scanned: "S1", refEventId: "ov", qty: 20, ts: "4" },
  ];
  var editAnn = stockCountAnnotateLogLines(editSkuLines, { useBatch: false });
  assert.equal(editAnn.find(function (r) { return r.line.eventId === "o1"; }).isVoided, true);
  assert.equal(editAnn.find(function (r) { return r.line.eventId === "ne"; }).isVoided, false);
  assert.equal(stockCountCountedMap(editSkuLines).S1, 20);
  assert.equal(
    stockCountVoidMakesNetNegative(
      editSkuLines,
      editSkuLines.find(function (l) { return l.eventId === "o1"; }),
      { useBatch: false }
    ),
    false
  );
  assert.equal(
    stockCountAnnotateLogLines(batchLines, { useBatch: true }).find(function (r) {
      return r.line.eventId === "bc2";
    }).isVoided,
    false
  );

  var logLines = [
    { eventId: "a1", kind: "count", sku: "SKU1", scanned: "SKU1", qty: 1, ts: "04/12/2026 10:00:01", user: "Ann", location: "Shelf", mode: "scan", flag: "" },
    { eventId: "a2", kind: "count", sku: "SKU1", scanned: "SKU1", qty: 1, ts: "04/12/2026 10:00:02", user: "Ann", location: "Shelf", mode: "scan", flag: "" },
    { eventId: "a3", kind: "count", sku: "SKU1", scanned: "SKU1", qty: 1, ts: "04/12/2026 10:00:02", user: "Bob", location: "Stock room", mode: "key", flag: "" },
    { eventId: "n1", kind: "count", sku: "", scanned: "999888777666", barcode: "999888777666", qty: 1, ts: "04/12/2026 10:00:03", user: "Ann", location: "Shelf", mode: "scan", flag: "NOT IN MASTER" },
  ];
  // Same-second a2 then a3: later insert index first
  var sorted = stockCountSortLogNewestFirst(stockCountAnnotateLogLines(logLines));
  assert.equal(sorted[0].line.eventId, "n1");
  assert.equal(sorted[1].line.eventId, "a3");
  assert.equal(sorted[2].line.eventId, "a2");
  assert.equal(sorted[3].line.eventId, "a1");

  // Later-appended line with earlier ts → still sorted by ts, not array reverse alone
  var tsOrder = [
    { eventId: "noon", kind: "count", sku: "T", scanned: "T", qty: 1, ts: "04/12/2026 12:00:00" },
    { eventId: "early", kind: "count", sku: "T", scanned: "T", qty: 1, ts: "04/12/2026 08:00:00" },
  ];
  var tsSorted = stockCountSortLogNewestFirst(stockCountAnnotateLogLines(tsOrder));
  assert.equal(tsSorted[0].line.eventId, "noon");
  assert.equal(tsSorted[1].line.eventId, "early");

  // Whole-row void (empty ref, qty −net) marks all prior counts ยกเลิกแล้ว
  var wholeVoidLines = [
    { eventId: "e1", kind: "count", sku: "A", scanned: "A", qty: 1, ts: "04/12/2026 10:00:01" },
    { eventId: "e2", kind: "count", sku: "A", scanned: "A", qty: 1, ts: "04/12/2026 10:00:02" },
    { eventId: "e3", kind: "count", sku: "A", scanned: "A", qty: 1, ts: "04/12/2026 10:00:03" },
    { eventId: "v1", kind: "void", sku: "A", scanned: "A", refEventId: "", qty: -3, ts: "04/12/2026 10:00:04" },
  ];
  var wholeView = stockCountBuildLogView(wholeVoidLines, {});
  ["e1", "e2", "e3"].forEach(function (id) {
    var row = wholeView.rows.find(function (r) { return r.line.eventId === id; });
    assert.ok(row, id);
    assert.equal(row.isVoided, true, id + " voided");
    assert.equal(row.canFix, false, id + " not fixable");
  });
  assert.equal(stockCountCountedMap(wholeVoidLines).A, 0);
  // Guard: voiding e1 again would make net negative
  assert.equal(
    stockCountVoidMakesNetNegative(
      wholeVoidLines,
      wholeVoidLines.find(function (l) { return l.eventId === "e1"; })
    ),
    true
  );

  // Whole-row edit 3→2 (void refs last event but qty −3): e1..e3 voided, +2 fixable
  var wholeEditLines = [
    { eventId: "e1", kind: "count", sku: "A", scanned: "A", qty: 1, ts: "04/12/2026 11:00:01" },
    { eventId: "e2", kind: "count", sku: "A", scanned: "A", qty: 1, ts: "04/12/2026 11:00:02" },
    { eventId: "e3", kind: "count", sku: "A", scanned: "A", qty: 1, ts: "04/12/2026 11:00:03" },
    { eventId: "ve", kind: "void", sku: "A", scanned: "A", refEventId: "e3", qty: -3, ts: "04/12/2026 11:00:04" },
    { eventId: "ne", kind: "count", sku: "A", scanned: "A", refEventId: "ve", qty: 2, ts: "04/12/2026 11:00:05" },
  ];
  var wholeEditAnn = stockCountAnnotateLogLines(wholeEditLines);
  ["e1", "e2", "e3"].forEach(function (id) {
    var row = wholeEditAnn.find(function (r) { return r.line.eventId === id; });
    assert.equal(row.isVoided, true, id + " voided after whole edit");
    assert.equal(row.canFix, false);
  });
  var ne = wholeEditAnn.find(function (r) { return r.line.eventId === "ne"; });
  assert.equal(ne.isVoided, false);
  assert.equal(ne.canFix, true);
  assert.equal(ne.editLabel, "แก้ 3 → 2");
  assert.equal(stockCountCountedMap(wholeEditLines).A, 2);
  assert.equal(stockCountVoidMakesNetNegative(wholeEditLines, ne.line), false);

  // Per-event void one of three → net 2
  var voidOne = stockCountPerEventVoid(logLines[1], { user: "Ann", mode: "key" });
  assert.equal(voidOne.refEventId, "a2");
  assert.equal(voidOne.qty, -1);
  var afterOne = logLines.concat([Object.assign({ eventId: "v1", ts: "04/12/2026 10:01:00" }, voidOne)]);
  assert.equal(stockCountCountedMap(afterOne).SKU1, 2);
  var ann = stockCountAnnotateLogLines(afterOne);
  var a2row = ann.find(function (r) { return r.line.eventId === "a2"; });
  assert.equal(a2row.isVoided, true);
  assert.equal(a2row.canFix, false);
  var a1row = ann.find(function (r) { return r.line.eventId === "a1"; });
  assert.equal(a1row.canFix, true);

  // Per-event edit a1: 1 → 5
  var editPack = stockCountPerEventEdit(logLines[0], 5, {
    user: "Ann",
    mode: "key",
    voidEventId: "v2",
    newEventId: "c2",
  });
  assert.equal(editPack.voidEvent.qty, -1);
  assert.equal(editPack.voidEvent.refEventId, "a1");
  assert.equal(editPack.countEvent.qty, 5);
  assert.equal(editPack.countEvent.refEventId, "v2");
  var afterEdit = afterOne.concat([
    Object.assign({ ts: "04/12/2026 10:02:00" }, editPack.voidEvent),
    Object.assign({ ts: "04/12/2026 10:02:01" }, editPack.countEvent),
  ]);
  assert.equal(stockCountCountedMap(afterEdit).SKU1, 6); // a2 voided, a3=1, edit 5
  var editedAnn = stockCountAnnotateLogLines(afterEdit);
  var c2 = editedAnn.find(function (r) { return r.line.eventId === "c2"; });
  assert.equal(c2.editLabel, "แก้ 1 → 5");
  assert.equal(
    editedAnn.find(function (r) { return r.line.eventId === "a1"; }).isVoided,
    true
  );

  // Filters
  var viewNim = stockCountBuildLogView(afterEdit, { onlyNim: true }, { limit: 80 });
  assert.equal(viewNim.total, 1);
  assert.equal(viewNim.rows[0].line.flag, "NOT IN MASTER");
  var viewFixes = stockCountBuildLogView(afterEdit, { onlyFixes: true }, { limit: 80 });
  assert.ok(viewFixes.total >= 3); // voided a1/a2 + voids + edit result
  var viewUser = stockCountBuildLogView(afterEdit, { user: "bob" }, { limit: 80 });
  assert.ok(viewUser.rows.every(function (r) {
    return String(r.line.user).toLowerCase().indexOf("bob") >= 0;
  }));
  var viewQ = stockCountBuildLogView(afterEdit, { q: "999888" }, { limit: 80 });
  assert.equal(viewQ.total, 1);
  var viewCap = stockCountBuildLogView(afterEdit, {}, { limit: 2 });
  assert.equal(viewCap.rows.length, 2);
  assert.equal(viewCap.hasMore, true);

  // Code history running total
  var hist = stockCountCodeHistory(afterEdit, "SKU1");
  assert.ok(hist.length >= 4);
  assert.equal(hist[hist.length - 1].running, 6);

  var partial = formatStockCountSohStatus(5, 3);
  assert.equal(partial.status, "ok");
  assert.match(partial.text, /เหลือ 2/);
  assert.equal(partial.className, "ok");

  var done = formatStockCountSohStatus(5, 5);
  assert.equal(done.status, "done");
  assert.equal(done.className, "done");

  var over = formatStockCountSohStatus(5, 7);
  assert.equal(over.status, "over");
  assert.match(over.text, /เกิน 2/);
  assert.equal(over.className, "over");

  var miss = formatStockCountSohStatus(0, 4, { missing: true });
  assert.equal(miss.status, "missing");
  assert.match(miss.text, /ไม่มีใน POS/);
  assert.equal(miss.className, "miss");

  // Negative POS uncounted → amber label, not red "เกิน"
  var neg0 = formatStockCountSohStatus(-2, 0);
  assert.equal(neg0.status, "neg");
  assert.equal(neg0.className, "miss");
  assert.equal(neg0.text, "POS \u22122 (ติดลบ)");
  assert.equal(neg0.over, 2); // counted - pos = +2
  assert.ok(!/เกิน/.test(neg0.text));

  var negOver = formatStockCountSohStatus(-2, 3);
  assert.equal(negOver.status, "over");
  assert.equal(negOver.over, 5); // 3 - (−2) = +5
  assert.match(negOver.text, /ติดลบ/);
  assert.match(negOver.text, /เกิน 5/);

  // Lightweight payload: only non-zero rows (616-like vs 14404)
  assert.ok(r.zeroSkipped + r.skuCount === 5);
  assert.ok(Array.isArray(r.rawRows) && r.rawRows.length >= 5);
});

test("reconcile: neg POS diff = counted - pos (matches scOverSum)", () => {
  var a = stockCountReconcileDiffStatus(-2, 3, true);
  assert.equal(a.diff, 5);
  assert.equal(a.status, "Over");
  var b = stockCountReconcileDiffStatus(-2, 0, true);
  assert.equal(b.diff, 2);
  assert.equal(b.status, "Over"); // flagged, not Not counted
  var c = stockCountReconcileDiffStatus(5, 0, true);
  assert.equal(c.diff, -5);
  assert.equal(c.status, "Not counted");
  var d = stockCountReconcileDiffStatus(0, 4, false);
  assert.equal(d.diff, 4);
  assert.equal(d.status, "Not in POS");
  var e = stockCountReconcileDiffStatus(5, 5, true);
  assert.equal(e.diff, 0);
  assert.equal(e.status, "Match");
});

test("fixed-window throttle: pending timer never restarts", () => {
  assert.equal(fixedWindowThrottleAction(false, false), "schedule");
  assert.equal(fixedWindowThrottleAction(true, false), "skip");
  assert.equal(fixedWindowThrottleAction(true, true), "write-now");
  assert.equal(fixedWindowThrottleAction(false, true), "write-now");
  // Steady scanning: first schedules, subsequent skip until fire
  var pending = false;
  assert.equal(fixedWindowThrottleAction(pending, false), "schedule");
  pending = true;
  assert.equal(fixedWindowThrottleAction(pending, false), "skip");
  assert.equal(fixedWindowThrottleAction(pending, false), "skip");
  assert.equal(fixedWindowThrottleAction(pending, true), "write-now");
});

test("flush retry: reschedule when queue or pendingSoh remains", () => {
  assert.equal(stockCountFlushNeedsRetry([], null), false);
  assert.equal(stockCountFlushNeedsRetry([{ sessionNo: "1", lines: [] }], null), false);
  assert.equal(stockCountFlushNeedsRetry([{ sessionNo: "1", lines: [{ sku: "A" }] }], null), true);
  assert.equal(stockCountFlushNeedsRetry([], { type: "soh", rows: [] }), true);
  assert.equal(
    stockCountFlushNeedsRetry([{ sessionNo: "1", lines: [{ sku: "B" }] }], { type: "soh" }),
    true
  );
});

test("SC brand filter: blank brand excluded when JA selected; included on ทั้งหมด", () => {
  var ja = ["JEANNE ARTHES"];
  assert.equal(stockCountBrandPassesFilter(ja, "JEANNE ARTHES"), true);
  assert.equal(stockCountBrandPassesFilter(ja, ""), false);
  assert.equal(stockCountBrandPassesFilter(ja, null), false);
  assert.equal(stockCountBrandPassesFilter(ja, undefined), false);
  assert.equal(stockCountBrandPassesFilter(ja, "CREED"), false);
  // ทั้งหมด / no brand selected
  assert.equal(stockCountBrandPassesFilter([], ""), true);
  assert.equal(stockCountBrandPassesFilter([], "JEANNE ARTHES"), true);
  assert.equal(stockCountBrandPassesFilter(null, ""), true);

  // Type-chip count shape: filter rows the same way scTypeCountsForFilt does
  var rows = [
    { brand: "JEANNE ARTHES", sku: "JA1" },
    { brand: "", sku: "FRV1" },
    { brand: "CREED", sku: "CR1" },
  ];
  var withJa = rows.filter(function (r) {
    return stockCountBrandPassesFilter(ja, r.brand);
  });
  assert.deepEqual(
    withJa.map(function (r) {
      return r.sku;
    }),
    ["JA1"]
  );
  var all = rows.filter(function (r) {
    return stockCountBrandPassesFilter([], r.brand);
  });
  assert.equal(all.length, 3);
});

test("smartSearch: exact, prefix, token-order, typo, POS-first ranking", () => {
  assert.equal(smartNorm("AB-12 34"), "ab1234");
  assert.deepEqual(smartTokens("Creed  Aventus"), ["creed", "aventus"]);
  assert.equal(smartStockTier(5, true), 0);
  assert.equal(smartStockTier(null, false), 1);
  assert.equal(smartStockTier(0, true), 1);
  assert.equal(smartStockTier(-2, true), 2);

  var catalog = [
    { sku: "H0D7010000", brand: "CREED", desc: "CREED AVENTUS EDP 50ML", group: "STOCK", eans: ["3508441001111"] },
    { sku: "H0D7020000", brand: "CREED", desc: "CREED SILVER MOUNTAIN WATER", group: "STOCK", eans: ["3508441002222"] },
    { sku: "L2941300", brand: "DIOR", desc: "DIOR SAUVAGE EDT 7 X 2ML", group: "STOCK", eans: ["3614273264565"] },
    { sku: "L2941301", brand: "DIOR", desc: "DIOR SAUVAGE PARFUM", group: "STOCK", eans: ["3614273264565"] },
    { sku: "NOSTOCK1", brand: "ACME", desc: "ACME SAMPLE NO STOCK", group: "STOCK", eans: [] },
    { sku: "TYPOTEST", brand: "BRAND", desc: "LAVENDER MIST SPRAY", group: "STOCK", eans: [] },
    { sku: "CACH001", brand: "CACHAREL", desc: "CACHAREL ANAIS ANAIS EDT", group: "STOCK", eans: ["3360374507206"] },
    { sku: "CACH002", brand: "CACHAREL", desc: "CACHAREL YES EDT", group: "STOCK", eans: [] },
    { sku: "VR-SPICE", brand: "VIKTOR&ROLF", desc: "VIKTOR&ROLF SPICEBOMB EDT", group: "STOCK", eans: ["3349668515653"] },
  ];
  var soh = [
    { sku: "H0D7020000", barcode: "3508441002222", desc: "CREED SILVER MOUNTAIN WATER", qty: 8, brand: "CREED", group: "STOCK" },
    { sku: "L2941300", barcode: "3614273264565", desc: "DIOR SAUVAGE EDT 7 X 2ML", qty: -2, brand: "DIOR", group: "STOCK" },
    { sku: "H0D7010000", barcode: "3508441001111", desc: "CREED AVENTUS EDP 50ML", qty: 3, brand: "CREED", group: "STOCK" },
    { sku: "VR-SPICE", barcode: "3349668515653", qty: 5 },
  ];
  var idx = buildSmartSearchIndex(catalog, soh);
  assert.ok(idx.size >= 5);

  // Exact SKU
  var exact = smartSearch(idx, "H0D7010000", { limit: 5 });
  assert.equal(exact[0].sku, "H0D7010000");
  assert.equal(exact[0].rank, 0);

  // Exact barcode
  var bc = smartSearch(idx, "3508441002222", { limit: 5 });
  assert.equal(bc[0].sku, "H0D7020000");
  assert.equal(bc[0].rank, 0);

  // Prefix SKU
  var pref = smartSearch(idx, "H0D70", { limit: 10 });
  assert.ok(pref.every(function (h) {
    return String(h.sku).toUpperCase().indexOf("H0D70") === 0;
  }));
  assert.ok(pref[0].rank <= 1);

  // Token any order: "aventus creed" matches CREED AVENTUS
  var tok = smartSearch(idx, "aventus creed", { limit: 10 });
  assert.ok(tok.some(function (h) {
    return h.sku === "H0D7010000";
  }));

  // Typo: lavendar → lavender (edit distance 1, token ≥4)
  var typo = smartSearch(idx, "lavendar", { limit: 10 });
  assert.ok(typo.some(function (h) {
    return h.sku === "TYPOTEST";
  }));

  // Short product words must NOT prefix-match junk queries
  assert.equal(smartSearch(idx, "xyzqq", { limit: 20 }).length, 0);

  // Fuzzy brand typo → CACHAREL
  var cach = smartSearch(idx, "cacharle", { limit: 10 });
  assert.ok(cach.length >= 1);
  assert.ok(cach.every(function (h) {
    return /CACHAREL/i.test(h.brand + " " + h.desc);
  }));

  // spicebmb → SPICEBOMB
  var spice = smartSearch(idx, "spicebmb", { limit: 10 });
  assert.ok(spice.some(function (h) {
    return h.sku === "VR-SPICE";
  }));

  // Exact SKU Enter path helper
  var exactHit = smartExactIdHit(idx, "L2941301");
  assert.ok(exactHit);
  assert.equal(exactHit.entries[0].sku, "L2941301");

  // Exact pinned at top even without POS, ahead of on-hand non-exact
  var pinned = smartSearch(idx, "L2941301", { limit: 10 });
  assert.equal(pinned[0].sku, "L2941301");
  assert.equal(pinned[0].rank, 0);

  // Apply SOH without rebuilding tokens
  smartSearchApplySoh(idx, [{ sku: "L2941301", qty: 7 }]);
  assert.equal(idx.bySku["L2941301"].pos, 7);

  // POS > 0 before missing before negative
  var orderIdx = buildSmartSearchIndex(
    [
      { sku: "AAA-EXACT", brand: "X", desc: "WIDGET ALPHA", group: "STOCK", eans: [] },
      { sku: "BBB-POS", brand: "X", desc: "WIDGET BETA HAS STOCK", group: "STOCK", eans: [] },
      { sku: "CCC-NEG", brand: "X", desc: "WIDGET GAMMA NEG", group: "STOCK", eans: [] },
      { sku: "DDD-MISS", brand: "X", desc: "WIDGET DELTA NONE", group: "STOCK", eans: [] },
    ],
    [
      { sku: "BBB-POS", qty: 12, desc: "WIDGET BETA HAS STOCK" },
      { sku: "CCC-NEG", qty: -3, desc: "WIDGET GAMMA NEG" },
    ]
  );
  var ordered = smartSearch(orderIdx, "widget", { limit: 20 });
  assert.equal(ordered.length, 4);
  assert.equal(ordered[0].sku, "BBB-POS");
  var skus = ordered.map(function (h) {
    return h.sku;
  });
  assert.ok(skus.indexOf("BBB-POS") < skus.indexOf("AAA-EXACT"));
  assert.ok(skus.indexOf("DDD-MISS") < skus.indexOf("CCC-NEG"));
  assert.equal(ordered[ordered.length - 1].sku, "CCC-NEG");

  // Perf smoke: 18k rows, query under 10ms (allow warm-up slack in CI)
  var big = [];
  for (var i = 0; i < 18000; i++) {
    big.push({
      sku: "SKU" + i,
      brand: i % 50 === 0 ? "CACHAREL" : "BRAND" + (i % 200),
      desc: (i % 17 === 0 ? "SPICEBOMB " : "") + "ITEM " + i + " 7 X 2ML EDT",
      group: "STOCK",
      eans: ["390" + String(i).padStart(10, "0")],
    });
  }
  var bigIdx = buildSmartSearchIndex(big, [{ sku: "SKU100", qty: 4 }]);
  var t0 = Date.now();
  var r1 = smartSearch(bigIdx, "spicebmb", { limit: 20 });
  var r2 = smartSearch(bigIdx, "xyzqq", { limit: 20 });
  var r3 = smartSearch(bigIdx, "SKU12345", { limit: 20 });
  var ms = Date.now() - t0;
  assert.equal(r2.length, 0);
  assert.ok(r3[0] && r3[0].sku === "SKU12345");
  assert.ok(r1.some(function (h) {
    return /SPICEBOMB/i.test(h.desc);
  }));
  assert.ok(ms < 80, "3 queries on 18k should be snappy, got " + ms + "ms");
});

test("smartSearchApplySoh: SOH-only shells searchable; prior shells cleared", () => {
  var catalog = [
    { sku: "INCAT1", brand: "CREED", desc: "IN CATALOG ITEM", group: "STOCK", eans: ["111"] },
  ];
  var soh1 = [
    { sku: "7021693", barcode: "8900001", desc: "SOH ONLY ONE", brand: "BRANDX", qty: 2, group: "STOCK" },
    { sku: "CRP01-R71", barcode: "8900002", desc: "CREED REFILL R71", brand: "CREED", qty: 1, group: "STOCK" },
    { sku: "FRV00490DNEEU", barcode: "8900003", desc: "FRV SAMPLE DNEEU", brand: "FRV", qty: 3, group: "STOCK" },
    { sku: "ZEROONLY", barcode: "8900004", desc: "ZERO QTY SKIP", brand: "Z", qty: 0, group: "STOCK" },
    { sku: "INCAT1", barcode: "111", desc: "IN CATALOG ITEM", brand: "CREED", qty: 5, group: "STOCK" },
  ];
  var idx = buildSmartSearchIndex(catalog, soh1);
  assert.equal(idx.bySku["INCAT1"].sohShell, false);
  assert.equal(idx.bySku["INCAT1"].pos, 5);
  assert.equal(idx.bySku["ZEROONLY"], undefined, "qty==0 must not create a shell");
  ["7021693", "CRP01-R71", "FRV00490DNEEU"].forEach(function (sku) {
    var e = idx.bySku[sku.toUpperCase()];
    assert.ok(e, "shell missing for " + sku);
    assert.equal(e.sohShell, true);
    assert.ok(e.hasPos);
    var hits = smartSearch(idx, sku, { limit: 5 });
    assert.ok(hits.length >= 1 && hits[0].sku === sku, sku + " must appear in suggestions");
  });
  var creedHits = smartSearch(idx, "CRP01", { limit: 10 });
  assert.ok(creedHits.some(function (h) {
    return h.sku === "CRP01-R71";
  }));

  // New SOH: previous shells removed, no stale carry-over
  smartSearchApplySoh(idx, [
    { sku: "NEWSHELL99", barcode: "990099", desc: "NEW SOH ONLY", brand: "NEWB", qty: 4 },
    { sku: "INCAT1", qty: 1 },
  ]);
  assert.equal(idx.bySku["7021693"], undefined);
  assert.equal(idx.bySku["CRP01-R71"], undefined);
  assert.equal(idx.bySku["FRV00490DNEEU"], undefined);
  assert.equal(smartSearch(idx, "7021693", { limit: 5 }).length, 0);
  var neu = idx.bySku["NEWSHELL99"];
  assert.ok(neu && neu.sohShell);
  assert.equal(neu.pos, 4);
  assert.equal(neu.desc, "NEW SOH ONLY");
  assert.equal(idx.bySku["INCAT1"].sohShell, false);
  assert.equal(idx.bySku["INCAT1"].pos, 1);
  assert.ok(smartSearch(idx, "NEWSHELL99", { limit: 5 })[0].sku === "NEWSHELL99");
});

test("smartSearch: uppercase SKU map keeps 12099 vs 120.99 distinct", () => {
  assert.equal(smartNorm("12099"), smartNorm("120.99"));
  var idx = buildSmartSearchIndex(
    [
      { sku: "12099", brand: "A", desc: "PLAIN 12099", group: "STOCK", eans: ["100"] },
      { sku: "120.99", brand: "B", desc: "DOTTED 120.99", group: "STOCK", eans: ["200"] },
      { sku: "T_EXT0026", brand: "C", desc: "UNDERSCORE EXT", group: "STOCK", eans: [] },
      { sku: "T-EXT0026", brand: "D", desc: "DASH EXT", group: "STOCK", eans: [] },
    ],
    [
      { sku: "12099", qty: 5 },
      { sku: "120.99", qty: 9 },
    ]
  );
  assert.ok(idx.bySku["12099"]);
  assert.ok(idx.bySku["120.99"]);
  assert.notEqual(idx.bySku["12099"], idx.bySku["120.99"]);
  assert.equal(idx.bySku["12099"].pos, 5);
  assert.equal(idx.bySku["120.99"].pos, 9);
  assert.equal(idx.bySkuNorm[smartNorm("12099")].length, 2);

  var dotted = smartSearch(idx, "120.99", { limit: 5 });
  assert.equal(dotted[0].sku, "120.99");
  assert.equal(dotted[0].rank, 0);
  assert.equal(dotted[0].pos, 9);

  var plain = smartSearch(idx, "12099", { limit: 5 });
  assert.equal(plain[0].sku, "12099");
  assert.equal(plain[0].rank, 0);
  assert.equal(plain[0].pos, 5);

  assert.equal(smartExactIdHit(idx, "120.99").entries[0].sku, "120.99");
  assert.equal(smartExactIdHit(idx, "12099").entries[0].sku, "12099");
  assert.ok(idx.bySku["T_EXT0026"]);
  assert.ok(idx.bySku["T-EXT0026"]);
  assert.notEqual(idx.bySku["T_EXT0026"], idx.bySku["T-EXT0026"]);
});

test("smartSearchApplySoh: same SOH ref is no-op; 14k re-apply stays fast", () => {
  var catalog = [];
  var i;
  for (i = 0; i < 18000; i++) {
    catalog.push({
      sku: "SKU" + i,
      brand: "BRAND" + (i % 40),
      desc: "ITEM " + i,
      group: "STOCK",
      eans: ["390" + String(i).padStart(10, "0")],
    });
  }
  var soh = [];
  for (i = 0; i < 14000; i++) {
    soh.push({ sku: "SKU" + i, qty: (i % 7) + 1, barcode: "390" + String(i).padStart(10, "0") });
  }
  // A few SOH-only shells + zeros that must be skipped
  for (i = 0; i < 20; i++) {
    soh.push({ sku: "SHELLONLY" + i, qty: 2, desc: "SHELL " + i, brand: "X" });
  }
  soh.push({ sku: "SHELLZERO", qty: 0, desc: "SKIP", brand: "X" });

  var idx = buildSmartSearchIndex(catalog, soh);
  var genAfterBuild = idx._sohGen;
  assert.ok(genAfterBuild >= 1);
  assert.equal(idx.bySku["SHELLZERO"], undefined);
  assert.ok(idx.bySku["SHELLONLY0"] && idx.bySku["SHELLONLY0"].sohShell);

  var t0 = Date.now();
  smartSearchApplySoh(idx, soh);
  var noopMs = Date.now() - t0;
  assert.equal(idx._sohGen, genAfterBuild, "same SOH ref+length must be a no-op");
  assert.ok(noopMs < 5, "no-op apply should be instant, got " + noopMs + "ms");

  var soh2 = soh.slice();
  t0 = Date.now();
  smartSearchApplySoh(idx, soh2);
  var swapMs = Date.now() - t0;
  assert.equal(idx._sohGen, genAfterBuild + 1);
  assert.ok(idx.bySku["SHELLONLY0"] && idx.bySku["SHELLONLY0"].pos === 2);
  assert.equal(idx.bySku["SKU100"].pos, (100 % 7) + 1);
  assert.ok(swapMs < 50, "14k SOH re-apply should be <50ms, got " + swapMs + "ms");
});

test("Info smartSearch: type-chip filter, exact pin, typo brand, no-SOH rank, Thai safe", () => {
  var catalog = [
    { sku: "H0D7010000", brand: "CREED", desc: "CREED AVENTUS EDP 50ML", group: "STOCK", eans: ["3508441001111"] },
    { sku: "H0D7020000", brand: "CREED", desc: "CREED SILVER MOUNTAIN WATER", group: "STOCK", eans: ["3508441002222"] },
    { sku: "TST-CREED-01", brand: "CREED", desc: "CREED AVENTUS TESTER", group: "TESTER", eans: ["3508441999999"] },
    { sku: "GWP-CREED-01", brand: "CREED", desc: "CREED GWP POUCH", group: "GWPS", eans: [] },
    { sku: "CACH001", brand: "CACHAREL", desc: "CACHAREL ANAIS ANAIS EDT", group: "STOCK", eans: ["3360374507206"] },
    { sku: "NOSTOCK1", brand: "ACME", desc: "ACME WIDGET ALPHA", group: "STOCK", eans: [] },
    { sku: "POSONLY1", brand: "ACME", desc: "ACME WIDGET BETA ON HAND", group: "STOCK", eans: [] },
    { sku: "VR-SPICE", brand: "VIKTOR&ROLF", desc: "VIKTOR&ROLF SPICEBOMB EDT", group: "STOCK", eans: [] },
    { sku: "SPICEWOOD", brand: "CREED", desc: "CREED SPICE & WOOD", group: "STOCK", eans: [] },
  ];

  // With SOH: on-hand ranks first among non-exact
  var withSoh = buildSmartSearchIndex(catalog, [
    { sku: "POSONLY1", qty: 8 },
    { sku: "H0D7020000", qty: 3 },
  ]);
  var creedAll = smartSearch(withSoh, "creed", { limit: 20 });
  var stockOnly = smartSearchFilterByType(creedAll, "STOCK", rowTypeBucket);
  var testerOnly = smartSearchFilterByType(creedAll, "TESTER", rowTypeBucket);
  var gwpOnly = smartSearchFilterByType(creedAll, "GWPS", rowTypeBucket);
  assert.ok(stockOnly.every((h) => rowTypeBucket(h) === "STOCK"));
  assert.ok(testerOnly.length >= 1 && testerOnly.every((h) => rowTypeBucket(h) === "TESTER"));
  assert.ok(gwpOnly.length >= 1 && gwpOnly.every((h) => rowTypeBucket(h) === "GWPS"));
  assert.equal(smartSearchFilterByType(creedAll, "ALL").length, creedAll.length);

  // Exact SKU / barcode pinned at top (Info Enter/scan path)
  var exactSku = smartSearch(withSoh, "H0D7010000", { limit: 5 });
  assert.equal(exactSku[0].sku, "H0D7010000");
  assert.equal(exactSku[0].rank, 0);
  var exactBc = smartSearch(withSoh, "3508441001111", { limit: 5 });
  assert.equal(exactBc[0].sku, "H0D7010000");
  assert.equal(exactBc[0].rank, 0);
  assert.ok(smartExactIdHit(withSoh, "H0D7010000"));
  assert.ok(smartExactIdHit(withSoh, "3508441001111"));

  // One-letter brand typo → CACHAREL
  var typo = smartSearch(withSoh, "cacharle", { limit: 10 });
  assert.ok(typo.length >= 1);
  assert.ok(typo.every((h) => /CACHAREL/i.test(h.brand + " " + h.desc)));

  // No SOH: rank by match quality only (no hasPos preference)
  var noSoh = buildSmartSearchIndex(catalog, []);
  var widgets = smartSearch(noSoh, "widget", { limit: 10 });
  assert.equal(widgets.length, 2);
  assert.ok(widgets.every((h) => !h.hasPos));
  assert.ok(widgets.every((h) => h.stockTier === 1));

  // spicebmb: fuzzy Spicebomb beats stem match on SPICE & WOOD
  var spice = smartSearch(noSoh, "spicebmb", { limit: 10 });
  assert.ok(spice.length >= 1);
  assert.equal(spice[0].sku, "VR-SPICE");
  assert.ok(spice[0].rank <= 3);

  // Thai query must not throw; catalog has no Thai names → empty
  assert.doesNotThrow(() => smartSearch(noSoh, "ครีมน้ำหอม", { limit: 10 }));
  assert.equal(smartSearch(noSoh, "ครีมน้ำหอม", { limit: 10 }).length, 0);
  assert.doesNotThrow(() => smartNorm("ครีม"));
  assert.doesNotThrow(() => smartTokens("ครีม น้ำหอม"));
});

test("Info Enter: barcode-shaped not-found; partials list without fuzzy", () => {
  assert.equal(isBarcodeShapedQuery("3700578504648"), true);
  assert.equal(isBarcodeShapedQuery("4011234567890"), true);
  assert.equal(isBarcodeShapedQuery("540"), false); // too short
  assert.equal(isBarcodeShapedQuery("L29413"), false);
  assert.equal(isBarcodeShapedQuery("50ml"), false);
  assert.equal(isBarcodeShapedQuery("edp100"), false);
  assert.equal(isBarcodeShapedQuery("spicebmb"), false);
  assert.equal(isCodeLikeSearchQuery("3700578504648"), true); // alias
  assert.equal(smartSplitAlnumQuery("edp100"), "edp 100");
  assert.equal(smartSplitAlnumQuery("50ml"), "50 ml");

  assert.equal(
    infoAllowEnterSuggestion({ userNavigated: false, hasHighlight: false, topIsExactId: false }),
    false
  );
  assert.equal(
    infoAllowEnterSuggestion({ userNavigated: true, hasHighlight: true, topIsExactId: false }),
    true
  );

  var idx = buildSmartSearchIndex(
    [
      { sku: "NPM0008PT", brand: "NPM", desc: "NEAR BARCODE", group: "STOCK", eans: ["3700578501608"] },
      { sku: "L2941300", brand: "DIOR", desc: "DIOR SAUVAGE EDT", group: "STOCK", eans: [] },
      { sku: "L2941301", brand: "DIOR", desc: "DIOR SAUVAGE PARFUM", group: "STOCK", eans: [] },
      { sku: "X540A", brand: "X", desc: "SIZE 540 ML", group: "STOCK", eans: [] },
      { sku: "Y540B", brand: "Y", desc: "CODE 540 PACK", group: "STOCK", eans: [] },
      { sku: "ML50A", brand: "Z", desc: "CREAM 50ML TUBE", group: "STOCK", eans: [] },
      { sku: "ML50B", brand: "Z", desc: "SERUM 50ML", group: "STOCK", eans: [] },
      { sku: "EDP100A", brand: "W", desc: "EDP100 SPRAY", group: "STOCK", eans: [] },
      { sku: "EDP100B", brand: "W", desc: "BOTTLE EDP100", group: "STOCK", eans: [] },
      { sku: "EDP100ML", brand: "W", desc: "CHANEL EDP 100ML", group: "STOCK", eans: [] },
      { sku: "VR-SPICE", brand: "VIKTOR&ROLF", desc: "VIKTOR&ROLF SPICEBOMB EDT", group: "STOCK", eans: [] },
      { sku: "OTHER1", brand: "X", desc: "UNRELATED ITEM", group: "STOCK", eans: [] },
    ],
    []
  );

  // Mutated 13-digit barcode: not exact → empty noFuzzy; Enter must stay not-found
  assert.equal(smartExactIdHit(idx, "3700578504648"), null);
  var noFzBc = smartSearch(idx, "3700578504648", { limit: 20, noFuzzy: true });
  assert.equal(noFzBc.length, 0, "mutated barcode must not list fuzzy neighbors");
  // Enter gate is barcode-shaped → not-found even if fuzzy neighbors exist
  assert.ok(isBarcodeShapedQuery("3700578504648"));

  // Partials → non-empty noFuzzy lists (Enter shows results, not not-found)
  var l294 = smartSearch(idx, "L29413", { limit: 0, noFuzzy: true });
  assert.ok(l294.length >= 2, "L29413 should list prefix SKUs");
  assert.ok(l294.every((h) => String(h.sku).toUpperCase().indexOf("L29413") === 0));

  var p540 = smartSearch(idx, "540", { limit: 0, noFuzzy: true });
  assert.ok(p540.length >= 2, "540 should list substring/prefix hits");

  var ml50 = smartSearch(idx, "50ml", { limit: 0, noFuzzy: true });
  assert.ok(ml50.length >= 2, "50ml should list desc matches");
  assert.ok(ml50.every((h) => h.rank < 3));

  // edp100 → edp + 100 (alnum split) finds "EDP 100ML" as well as joined EDP100
  var edp = smartSearch(idx, "edp100", { limit: 0, noFuzzy: true });
  assert.ok(edp.length >= 2, "edp100 should list desc matches");
  assert.ok(
    edp.some((h) => /EDP\s*100ML/i.test(h.desc) || h.sku === "EDP100ML"),
    "edp100 Enter list must include an EDP 100ML row"
  );
  assert.ok(edp.every((h) => h.rank < 3), "edp100 Enter path stays exact/prefix (no fuzzy)");

  // Typo Enter: noFuzzy empty → fuzzy list with Spicebomb on top (infoResolveHits fallback)
  var spiceNoFz = smartSearch(idx, "spicebmb", { limit: 30, noFuzzy: true });
  assert.equal(spiceNoFz.length, 0, "spicebmb has no exact/prefix hit");
  var spiceFz = smartSearch(idx, "spicebmb", { limit: 30, noFuzzy: false });
  assert.ok(spiceFz.length >= 1, "spicebmb Enter falls back to fuzzy list");
  assert.ok(/SPICEBOMB/i.test(spiceFz[0].desc), "Spicebomb ranks at top for spicebmb");
  assert.equal(spiceFz[0].sku, "VR-SPICE");
});

test("smartSearch: typeCat filter before limit cut (OTH+byredo)", () => {
  var catalog = [];
  var i;
  for (i = 0; i < 80; i++) {
    catalog.push({
      sku: "BYST" + i,
      brand: "BYREDO",
      desc: "BYREDO STOCK ITEM " + i,
      group: "STOCK",
      eans: [],
    });
  }
  catalog.push({
    sku: "BYOTH1",
    brand: "BYREDO",
    desc: "BYREDO OTH RARE",
    group: "OTH",
    eans: [],
  });
  catalog.push({
    sku: "BYTST1",
    brand: "BYREDO",
    desc: "BYREDO TESTER",
    group: "TESTER",
    eans: [],
  });
  var idx = buildSmartSearchIndex(catalog, []);
  // STOCK chip: only STOCK, never the OTH/TESTER rows
  var stock = smartSearch(idx, "byredo", {
    limit: 30,
    typeCat: "STOCK",
    bucketFn: rowTypeBucket,
  });
  assert.equal(stock.length, 30);
  assert.ok(stock.every((h) => rowTypeBucket(h) === "STOCK"));
  assert.equal(stock.filter((h) => h.sku === "BYOTH1").length, 0);
  // OTH chip: type filter before cut surfaces the rare OTH hit
  var oth = smartSearch(idx, "byredo", {
    limit: 30,
    typeCat: "OTH",
    bucketFn: rowTypeBucket,
  });
  assert.ok(oth.length >= 1);
  assert.ok(oth.some((h) => h.sku === "BYOTH1"));
  assert.ok(oth.every((h) => rowTypeBucket(h) === "OTH"));
  // Unfiltered limit:0 returns all type buckets
  var all = smartSearch(idx, "byredo", { limit: 0 });
  assert.ok(all.some((h) => h.sku === "BYOTH1"));
  assert.ok(all.some((h) => h.sku === "BYTST1"));
  assert.ok(all.length > 30);
});

test("smartSearch: own-SKU map + space SKUs + line tokens", () => {
  var catalog = [
    { sku: "1021202", brand: "A", desc: "PLAIN SKU", group: "STOCK", eans: ["999"] },
    { sku: "1021202T", brand: "A", desc: "TESTER SIBLING", group: "TESTER", eans: ["1021202"] },
    {
      sku: "XJ.SS.UD.SAMPLE 2",
      brand: "XJ",
      desc: "SAMPLE TWO",
      group: "STOCK",
      line: "UD LINEWORD",
      eans: [],
    },
    { sku: "XJ.CM BAL.T", brand: "XJ", desc: "BAL TESTER", group: "TESTER", eans: [] },
    { sku: "LB760500", brand: "B", desc: "OWN SKU ROW", group: "STOCK", eans: ["111"] },
    { sku: "LB686400", brand: "B", desc: "ALT BARCODE ROW", group: "STOCK", eans: ["222", "LB760500"] },
  ];
  var idx = buildSmartSearchIndex(catalog, []);
  assert.ok(idx.bySku["1021202"]);
  assert.ok(idx.bySku["1021202T"]);
  assert.notEqual(idx.bySku["1021202"], idx.bySku["1021202T"]);
  assert.equal(smartSearch(idx, "1021202", { limit: 5 })[0].sku, "1021202");
  assert.equal(smartExactIdHit(idx, "1021202").entries[0].sku, "1021202");

  assert.ok(idx.bySku["XJ.SS.UD.SAMPLE 2"]);
  assert.ok(idx.bySku["XJ.CM BAL.T"]);
  assert.equal(
    smartSearch(idx, "XJ.SS.UD.SAMPLE 2", { limit: 5 })[0].sku,
    "XJ.SS.UD.SAMPLE 2"
  );
  assert.ok(
    smartSearch(idx, "SAMPLE 2", { limit: 10 }).some((h) => h.sku === "XJ.SS.UD.SAMPLE 2")
  );
  // line field is indexed
  assert.ok(
    smartSearch(idx, "LINEWORD", { limit: 10 }).some((h) => h.sku === "XJ.SS.UD.SAMPLE 2")
  );

  // Own-SKU exact ranks above alternate-barcode exact
  var lb = smartSearch(idx, "LB760500", { limit: 5 });
  assert.ok(lb.length >= 2);
  assert.equal(lb[0].sku, "LB760500");
  assert.ok(lb.some((h) => h.sku === "LB686400"));
});

test("smartSearchFilterByType / countByType: selected chip uses full count", () => {
  var catalog = [];
  var i;
  for (i = 0; i < 80; i++) {
    catalog.push({
      sku: "TC" + i,
      brand: "CACHAREL",
      desc: "C ITEM " + i,
      group: "TESTER",
      eans: [],
    });
  }
  for (i = 0; i < 20; i++) {
    catalog.push({
      sku: "SC" + i,
      brand: "CACHAREL",
      desc: "C STOCK " + i,
      group: "STOCK",
      eans: [],
    });
  }
  var idx = buildSmartSearchIndex(catalog, []);
  var all = smartSearch(idx, "c", { limit: 0 });
  var counts = {};
  all.forEach((h) => {
    var b = rowTypeBucket(h);
    counts[b] = (counts[b] || 0) + 1;
  });
  var shown = smartSearch(idx, "c", { limit: 30, typeCat: "TESTER", bucketFn: rowTypeBucket });
  assert.equal(shown.length, 30);
  assert.ok(counts.TESTER > 30, "full TESTER count must exceed capped SUGS");
  assert.equal(shown.length, Math.min(30, counts.TESTER));
  // Chip UI must display counts.TESTER (e.g. 80), never overwrite with SUGS.length (30)
  assert.ok(counts.TESTER >= 80);
});

test("stockCheckLookup: shared barcode + negative POS (read-only check)", () => {
  var rows = [
    { sku: "L2941300", barcode: "3614273264565", desc: "Sibling", brand: "BR", qty: 12, group: "STOCK" },
    { sku: "SKU-NEG", barcode: "999", desc: "Neg", brand: "BR", qty: -2, group: "STOCK" },
    { sku: "JLBBLL102", barcode: "3700135021143", desc: "Lip A", brand: "BR", qty: 10, group: "STOCK" },
    { sku: "JLBBLL102L", barcode: "3700135021143", desc: "Lip B", brand: "BR", qty: 1, group: "STOCK" },
  ];
  var idx = buildSohLookupIndex(rows);
  var counted = { L2941300: 3, "SKU-NEG": 0 };

  // Known SKU — POS from index; counted from map
  var a = stockCheckLookup({
    sohIndex: idx,
    countedMap: counted,
    sku: "L2941300",
    barcode: "3614273264565",
    desc: "Sibling",
    brand: "BR",
    group: "STOCK",
    inMaster: true,
  });
  assert.equal(a.pos, 12);
  assert.equal(a.counted, 3);
  assert.equal(a.inSoh, true);
  assert.equal(a.flag, "");
  assert.equal(a.status.status, "ok");
  assert.match(a.status.text, /เหลือ 9/);

  // Dropped zero-SKU with sibling barcode — must NOT inherit POS 12
  var miss = stockCheckLookup({
    sohIndex: idx,
    countedMap: counted,
    sku: "L2941301",
    barcode: "3614273264565",
    inMaster: true,
  });
  assert.equal(miss.inSoh, false);
  assert.equal(miss.pos, 0);
  assert.equal(miss.status.status, "missing");
  assert.match(miss.status.text, /ไม่มีใน POS/);

  // Negative POS uncounted → amber label
  var neg = stockCheckLookup({
    sohIndex: idx,
    countedMap: counted,
    sku: "SKU-NEG",
    barcode: "999",
    inMaster: true,
  });
  assert.equal(neg.pos, -2);
  assert.equal(neg.status.status, "neg");
  assert.equal(neg.status.className, "miss");
  assert.equal(neg.status.text, "POS \u22122 (ติดลบ)");

  // Barcode-only shared → sharedBarcode, no POS invent
  var shared = stockCheckLookup({
    sohIndex: idx,
    countedMap: {},
    sku: "",
    barcode: "3700135021143",
    inMaster: false,
  });
  assert.equal(shared.sharedBarcode, true);
  assert.equal(shared.inSoh, false);
  assert.equal(shared.status.status, "shared");
  assert.equal(shared.flag, "NOT IN MASTER");

  // Unique barcode, no SKU → SOH hit but NOT IN MASTER
  var bcOnly = stockCheckLookup({
    sohIndex: idx,
    countedMap: {},
    sku: "",
    barcode: "999",
    inMaster: false,
  });
  assert.equal(bcOnly.inSoh, true);
  assert.equal(bcOnly.sku, "SKU-NEG");
  assert.equal(bcOnly.flag, "NOT IN MASTER");
  assert.equal(bcOnly.pos, -2);

  var batchSoh = [
    { sku: "BAT", batch: "B1", qty: 4, brand: "BR", group: "STOCK", desc: "x" },
    { sku: "BAT", batch: "B2", qty: 6, brand: "BR", group: "STOCK", desc: "x" },
  ];
  var batIdx = buildSohLookupIndex(batchSoh);
  var bat = stockCheckLookup({
    sohIndex: batIdx,
    countedMap: { BAT: 5 },
    sku: "BAT",
    inMaster: true,
    useBatch: false,
    sohRows: batchSoh,
  });
  assert.equal(bat.pos, 10);
  assert.match(bat.status.text, /POS 10/);
  assert.match(bat.status.text, /เหลือ 5/);

  var hist = stockCheckPushHistory([], a, 10);
  hist = stockCheckPushHistory(hist, miss, 10);
  assert.equal(hist.length, 2);
  assert.equal(hist[0].sku, "L2941301");
  for (var i = 0; i < 12; i++) hist = stockCheckPushHistory(hist, a, 10);
  assert.equal(hist.length, 10);
});

test("shared barcode: SKU miss must not inherit sibling POS (L2941301/L2941300)", () => {
  // Real-world: POS-0 SKU dropped; shared EAN would wrongly show sibling's 12
  var rows = [
    { sku: "L2941300", barcode: "3614273264565", desc: "Sibling with stock", qty: 12 },
    { sku: "JLBBLL102", barcode: "3700135021143", desc: "Sibling B", qty: 10 },
  ];
  var idx = buildSohLookupIndex(rows);
  assert.ok(Array.isArray(idx.byBarcode["3614273264565"]));
  assert.equal(idx.byBarcode["3614273264565"].length, 1);
  // Dropped zero-SKU with same barcode as L2941300 — looking up by SKU must miss
  assert.equal(findSohInIndex(idx, "L2941301", "3614273264565"), null);
  assert.equal(findSohInIndex(idx, "L2941301", ""), null);
  // Known SKU still resolves
  assert.equal(findSohInIndex(idx, "L2941300", "3614273264565").qty, 12);
  // Barcode-only (no SKU) unique → ok; shared → null
  assert.equal(findSohInIndex(idx, "", "3614273264565").sku, "L2941300");
  // Two SKUs share barcode → barcode-only returns null (picker path)
  rows.push({ sku: "JLBBLL102L", barcode: "3700135021143", desc: "Lip sister dropped-zero twin", qty: 1 });
  idx = buildSohLookupIndex(rows);
  assert.equal(idx.byBarcode["3700135021143"].length, 2);
  assert.equal(findSohInIndex(idx, "JLBBLL102L", "3700135021143").qty, 1);
  assert.equal(findSohInIndex(idx, "MISSING_LIP", "3700135021143"), null);
  assert.equal(findSohInIndex(idx, "", "3700135021143"), null);
});

test("packing SOH mismatch + cumulative qty across boxes", () => {
  var lines = [
    { sku: "A", qty: 2, boxSeq: 1 },
    { sku: "A", qty: 3, boxSeq: 2 },
    { sku: "B", qty: 1, boxSeq: 1 },
    { sku: "MISS", qty: 2, boxSeq: 1 },
  ];
  assert.deepEqual(packingSkuQtyMap(lines), { A: 5, B: 1, MISS: 2 });
  var soh = sohMapFromRows([
    { sku: "A", qty: 3, desc: "Alpha" },
    { sku: "B", qty: 1, desc: "Beta" },
    { sku: "C", qty: 4, desc: "Left" },
  ]);
  assert.equal(packingSohCheck("MISS", 2, soh).status, "missing");
  assert.equal(packingSohCheck("A", 5, soh).status, "over");
  assert.equal(packingSohCheck("A", 5, soh).warn, "แพ็ค 5 / POS มี 3");
  assert.equal(packingSohCheck("B", 1, soh).status, "ok");
  var mm = packingSohMismatches(lines, soh);
  assert.equal(mm.length, 2);
  assert.equal(mm.find((x) => x.sku === "A").packed, 5);
  assert.equal(mm.find((x) => x.sku === "MISS").status, "missing");
  var left = packingSohLeftover(lines, soh);
  assert.equal(left.length, 1);
  assert.equal(left[0].sku, "C");
  assert.equal(left[0].left, 4);
});

test("formatPackingSohLine remaining / done / over", () => {
  var mid = formatPackingSohLine(57, 1);
  assert.equal(mid.status, "ok");
  assert.equal(mid.left, 56);
  assert.equal(mid.over, 0);
  assert.equal(mid.text, "POS 57 · แพ็คแล้ว 1 · เหลือ 56");
  assert.equal(mid.className, "ok");

  var done = formatPackingSohLine(3, 3);
  assert.equal(done.status, "done");
  assert.equal(done.left, 0);
  assert.equal(done.text, "✓ POS 3 · แพ็คแล้ว 3 · เหลือ 0");
  assert.equal(done.className, "done");

  var over = formatPackingSohLine(3, 5);
  assert.equal(over.status, "over");
  assert.equal(over.over, 2);
  assert.equal(over.left, -2); // remaining can go negative when over-packed
  assert.equal(over.text, "POS 3 · แพ็คแล้ว 5 · เกิน 2");
  assert.equal(over.className, "over");

  var zeroPacked = formatPackingSohLine(10, 0);
  assert.equal(zeroPacked.status, "ok");
  assert.equal(zeroPacked.left, 10);
  assert.equal(zeroPacked.text, "POS 10 · แพ็คแล้ว 0 · เหลือ 10");

  var soh = sohMapFromRows([
    { sku: "A", qty: 57 },
    { sku: "B", qty: 3 },
  ]);
  assert.equal(packingSohLineInfo("A", 1, soh).text, "POS 57 · แพ็คแล้ว 1 · เหลือ 56");
  assert.equal(packingSohLineInfo("B", 5, soh).status, "over");
  assert.equal(packingSohLineInfo("MISS", 2, soh).status, "missing");
  assert.equal(packingSohLineInfo("MISS", 2, soh).text, "⚠ ไม่มีใน POS ของ counter นี้");
  assert.equal(packingSohLineInfo("A", 1, null), null);
  assert.equal(formatSohPosBadge("A", soh), "POS 57");
  assert.equal(formatSohPosBadge("MISS", soh), "");
  assert.equal(formatSohPosBadge("A", null), "");

  assert.equal(formatPackingSohLastStatus(mid).text, "แพ็ค 1 / POS 57 · เหลือ 56");
  assert.equal(formatPackingSohLastStatus(done).text, "✓ ครบ");
  assert.equal(formatPackingSohLastStatus(over).text, "แพ็ค 5 / POS 3 · เกิน 2");
  assert.equal(formatPackingSohLastStatus({ status: "missing" }).text, "ไม่มีใน POS");
});

test("packingSohSummary counts + leftover filter", () => {
  var soh = sohMapFromRows([
    { sku: "A", qty: 10, desc: "Alpha", barcode: "111" },
    { sku: "B", qty: 5, desc: "Beta", barcode: "222" },
    { sku: "C", qty: 20, desc: "Gamma", barcode: "333" },
  ]);
  // A exact done, B over, C leftover, MISS not in POS
  var lines = [
    { sku: "A", qty: 10 },
    { sku: "B", qty: 7 },
    { sku: "C", qty: 3 },
    { sku: "MISS", qty: 2 },
  ];
  var sum = packingSohSummary(lines, soh);
  assert.equal(sum.posPcs, 35);
  assert.equal(sum.packedPcs, 20); // A10+B7+C3 — MISS excluded
  assert.equal(sum.sohSkuCount, 3);
  assert.equal(sum.doneSku, 2); // A + B (packed >= soh)
  assert.equal(sum.overSku, 1); // B
  assert.equal(sum.leftoverSku, 1); // C
  assert.equal(sum.leftoverPcs, 17);
  assert.equal(sum.missingSku, 1);
  assert.equal(packingSohSummary(lines, null), null);

  var left = packingSohLeftover(lines, soh).map(function (r) {
    return Object.assign({ brand: r.sku === "C" ? "NISHANE" : "OTHER" }, r);
  });
  assert.equal(left.length, 1);
  assert.equal(left[0].left, 17);
  assert.equal(filterSohLeftover(left, "gam", "").length, 1);
  assert.equal(filterSohLeftover(left, "zzz", "").length, 0);
  assert.equal(filterSohLeftover(left, "", "nishane").length, 1);
  assert.equal(filterSohLeftover(left, "", "other").length, 0);
});

test("packingCounterCheck live POPUP shape (done+leftover+over = 110)", () => {
  // Live expectations: SOH 110/741; 21 PKs; packed 479; done 74; leftover 34/264;
  // over 2/2 (H4GK010000 6→7, H4GR010000 5→6); not-in-POS 0
  var sohRows = [];
  var i;
  sohRows.push({ sku: "H4GK010000", qty: 6, desc: "Over A", barcode: "3700A" });
  sohRows.push({ sku: "H4GR010000", qty: 5, desc: "Over B", barcode: "3700B" });
  for (i = 1; i <= 74; i++) {
    sohRows.push({ sku: "DONE" + String(i).padStart(4, "0"), qty: 5, desc: "Done " + i });
  }
  for (i = 1; i <= 32; i++) {
    sohRows.push({ sku: "LEFT" + String(i).padStart(4, "0"), qty: 7, desc: "Left " + i });
  }
  sohRows.push({ sku: "LEFT0033", qty: 20, desc: "Left 33" });
  sohRows.push({ sku: "LEFT0034", qty: 20, desc: "Left 34" });
  assert.equal(sohRows.length, 110);
  // pcs = 11 + 370 + 224 + 40 = 645; need 741 → +96 into done qtys
  for (i = 0; i < 96; i++) sohRows[2 + (i % 74)].qty += 1;
  assert.equal(
    sohRows.reduce((n, r) => n + r.qty, 0),
    741
  );

  var soh = sohMapFromRows(sohRows);
  var bundles = [];
  bundles.push({
    boxNo: "PK-261122-007",
    lines: [
      { sku: "H4GK010000", qty: 7 },
      { sku: "H4GR010000", qty: 6 },
    ],
  });
  var doneLines = [];
  var packedFromDone = 0;
  for (i = 1; i <= 74; i++) {
    var sku = "DONE" + String(i).padStart(4, "0");
    var q = soh[sku].qty;
    doneLines.push({ sku: sku, qty: q });
    packedFromDone += q;
  }
  assert.equal(packedFromDone + 13, 479);
  var chunk = Math.ceil(doneLines.length / 20);
  for (i = 0; i < 20; i++) {
    bundles.push({
      boxNo: "PK-261122-" + String(8 + i).padStart(3, "0"),
      lines: doneLines.slice(i * chunk, (i + 1) * chunk),
    });
  }
  assert.equal(bundles.length, 21);

  var check = packingCounterCheck(soh, bundles);
  assert.equal(check.totals.sohSkuCount, 110);
  assert.equal(check.totals.sohPcs, 741);
  assert.equal(check.totals.pkCount, 21);
  assert.equal(check.totals.packedPcs, 479);
  assert.equal(check.totals.doneSku, 74);
  assert.equal(check.totals.leftoverSku, 34);
  assert.equal(check.totals.leftoverPcs, 264);
  assert.equal(check.totals.overSku, 2);
  assert.equal(check.totals.overPcs, 2);
  assert.equal(check.totals.missingSku, 0);
  assert.equal(check.over.find((r) => r.sku === "H4GK010000").packed, 7);
  assert.equal(check.over.find((r) => r.sku === "H4GR010000").packed, 6);
  assert.deepEqual(check.over.find((r) => r.sku === "H4GK010000").boxNos, ["PK-261122-007"]);

  var replaced = packingCounterCheck(soh, [
    ...bundles.filter((b) => b.boxNo !== "PK-261122-007"),
    { boxNo: "PK-261122-007", lines: [{ sku: "H4GK010000", qty: 6 }, { sku: "H4GR010000", qty: 5 }] },
  ]);
  assert.equal(replaced.totals.overSku, 0);
  assert.equal(replaced.totals.doneSku, 76);
});

test("buildCounterCheckExcelData Summary + All SKUs + By PK", () => {
  assert.equal(packingCounterCheckStatusLabel("leftover"), "ยังไม่แพ็ค");
  assert.equal(packingCounterCheckStatusLabel("over"), "เกิน");
  assert.equal(packingCounterCheckStatusLabel("missing"), "ไม่มีใน POS");
  assert.equal(packingCounterCheckStatusLabel("done"), "ครบ");
  assert.equal(
    packingCounterCheckShortName(
      "FM x GD POPUP at Fashion Hall, Siam Paragon 12-22 NOV 2026"
    ),
    "FM_x_GD_POPUP"
  );
  assert.match(packingCounterCheckExportStamp(new Date("2026-11-22T12:34:00+07:00")), /^\d{8}-\d{4}$/);

  var soh = sohMapFromRows([
    { sku: "00LEAD", qty: 2, desc: "Lead zero SKU", barcode: "001234" },
    { sku: "OVER1", qty: 1, desc: "Over one", barcode: "9" },
  ]);
  var bundles = [
    {
      boxNo: "PK-261122-007",
      lines: [
        { sku: "00LEAD", qty: 1, barcode: "001234", desc: "Lead zero SKU", brand: "DIOR", boxSeq: 1 },
        { sku: "OVER1", qty: 2, barcode: "9", desc: "Over one", brand: "DIOR" },
      ],
    },
  ];
  var check = packingCounterCheck(soh, bundles);
  var data = buildCounterCheckExcelData({
    counter: "FM x GD POPUP at Fashion Hall, Siam Paragon 12-22 NOV 2026",
    asOf: "22/11/2026 19:04",
    check: check,
    includedOpen: false,
    bundles: bundles,
    stamp: "20261122-1904",
    includeStatusSheets: true,
  });
  assert.ok(data);
  assert.equal(data.fileName, "CounterCheck_FM_x_GD_POPUP_20261122-1904.xlsx");
  assert.equal(data.sheets[0].name, "Summary");
  assert.equal(data.sheets[1].name, "All SKUs");
  assert.equal(data.sheets[2].name, "By PK");
  var summary = Object.fromEntries(data.sheets[0].aoa.slice(1));
  assert.equal(summary.Counter, "FM x GD POPUP at Fashion Hall, Siam Paragon 12-22 NOV 2026");
  assert.equal(summary["SOH as-of"], "22/11/2026 19:04");
  assert.equal(summary["PK count"], 1);
  assert.equal(summary["Packed pcs"], 3);
  assert.equal(summary["Over SKU"], 1);
  assert.equal(summary["Leftover SKU"], 1);
  assert.equal(summary["Included open draft"], "No");

  var allHeader = data.sheets[1].aoa[0];
  assert.deepEqual(allHeader.slice(0, 7), [
    "Status",
    "Group",
    "Issue",
    "Flags",
    "Brand",
    "SKU",
    "Barcode",
  ]);
  assert.ok(data.sheets[1].textCols.includes(5));
  assert.ok(data.sheets[1].textCols.includes(6));
  assert.equal(data.sheets[1].freeze, true);
  assert.equal(data.sheets[1].autofilter, true);

  var allBody = data.sheets[1].aoa.slice(1);
  var lead = allBody.find((r) => r[5] === "00LEAD");
  assert.ok(lead);
  assert.equal(lead[0], "ยังไม่แพ็ค");
  assert.equal(lead[2], "ขาด");
  assert.match(String(lead[3]), /แพ็คบางส่วน/);
  assert.equal(lead[6], "001234");
  assert.equal(typeof lead[5], "string");
  assert.equal(lead[8], 2);
  assert.equal(lead[9], 1);
  assert.equal(lead[10], 1);

  var over = allBody.find((r) => r[5] === "OVER1");
  assert.equal(over[0], "เกิน");
  assert.equal(over[11], 1);
  assert.match(String(over[13]), /PK-261122-007/);

  var byPk = data.sheets[2].aoa;
  assert.equal(byPk[0][0], "PK no");
  assert.deepEqual(byPk[0].slice(6), ["Qty", "POS SOH", "Remaining SOH"]);
  assert.equal(byPk.length, 3); // header + 2 lines
  assert.equal(byPk[1][0], "PK-261122-007");
  assert.equal(byPk[1][2], "00LEAD");
  assert.equal(byPk[1][6], 1);
  assert.equal(byPk[1][7], 2); // POS SOH
  assert.equal(byPk[1][8], 1); // Remaining = Left

  var statusNames = data.sheets.slice(3).map((s) => s.name);
  assert.deepEqual(statusNames, [
    "ยังไม่เริ่ม",
    "แพ็คบางส่วน",
    "ใกล้ครบ",
    "ยังไม่แพ็ค",
    "เกิน",
    "ไม่มีใน POS",
    "ครบ",
    "สลับ",
    "ยังไม่บันทึก",
  ]);
  assert.equal(data.sheets.find((s) => s.name === "เกิน").aoa.length, 2);
  assert.equal(data.sheets.find((s) => s.name === "แพ็คบางส่วน").aoa.length, 2);
  assert.equal(data.sheets.find((s) => s.name === "ใกล้ครบ").aoa.length, 2);
});

test("counter-check Excel: filter does not shrink All SKUs; -TST + done reconcile", () => {
  // Mimics CENTRAL CHIDLOM - PRADA export: Issue=ขาด active, Done SKUs + -TST not-in-POS
  var soh = sohMapFromRows([
    { sku: "STOCK1", qty: 10, desc: "Leftover stock", barcode: "111" },
    { sku: "LD076001", qty: 1, desc: "PRADA AMBER POUR HOMME EDT TESTER 100ML", barcode: "222" },
    { sku: "LG109900", qty: 1, desc: "U002 BANANA YELLOW LIP BALM", barcode: "333" },
    { sku: "LE055101", qty: 1, desc: "ROUGE MONOCHROME HYPER MATTE AMBER O76 LIPSTICK", barcode: "444" },
    // zero-qty SOH entry must not swallow a packed -TST sister SKU
    { sku: "LG100600-TST", qty: 0, desc: "stale zero", barcode: "LG100600-TST" },
  ]);
  var bundles = [
    {
      boxNo: "PK-261127-001",
      lines: [
        { sku: "STOCK1", qty: 2, desc: "Leftover stock", barcode: "111" },
        { sku: "LD076001", qty: 1, desc: "PRADA AMBER POUR HOMME EDT TESTER 100ML", barcode: "222" },
        { sku: "LG109900", qty: 1, desc: "U002 BANANA YELLOW LIP BALM", barcode: "333" },
        { sku: "LE055101", qty: 1, desc: "ROUGE MONOCHROME HYPER MATTE AMBER O76 LIPSTICK", barcode: "444" },
        {
          sku: "LG100600-TST",
          qty: 1,
          desc: "U002 BANANA YELLOW LIP BALM TESTER",
          barcode: "LG100600-TST",
        },
        {
          sku: "LE032000-TST",
          qty: 1,
          desc: "ROUGE MONOCHROME HYPER MATTE AMBER O76 LIPSTICK TESTER",
          barcode: "LE032000-TST",
        },
      ],
    },
  ];
  var check = enrichCounterCheck(packingCounterCheck(soh, bundles));
  assert.equal(check.totals.packedPcs, 7);
  assert.equal(check.totals.doneSku, 3); // LD076001, LG109900, LE055101
  assert.equal(check.totals.leftoverSku, 1); // STOCK1
  assert.equal(check.totals.missingSku, 2); // both -TST
  assert.ok(check.missing.find((r) => r.sku === "LG100600-TST"));
  assert.ok(check.missing.find((r) => r.sku === "LE032000-TST"));
  assert.ok(check.done.find((r) => r.sku === "LD076001"));

  var data = buildCounterCheckExcelData({
    counter: "CENTRAL CHIDLOM - PRADA",
    asOf: "27/11/2026",
    check: check,
    includedOpen: true,
    bundles: bundles,
    stamp: "20261127-1207",
    includeStatusSheets: true,
    filter: { issueCat: "leftover", typeCat: "ALL", query: "", brand: "" },
  });

  var summary = Object.fromEntries(data.sheets[0].aoa.slice(1));
  assert.equal(summary["Packed pcs"], 7);
  assert.equal(summary["Done SKU"], 3);
  assert.equal(summary["Active filters"], "Issue=ขาด");
  assert.equal(summary["Filtered SKU rows"], 1);
  assert.equal(summary["All SKUs rows"], check.rows.length);

  var allBody = data.sheets.find((s) => s.name === "All SKUs").aoa.slice(1);
  assert.equal(allBody.length, check.rows.length);
  var allPacked = allBody.reduce((n, r) => n + (Number(r[9]) || 0), 0);
  assert.equal(allPacked, 7);
  assert.equal(data.byPkPacked, 7);
  assert.equal(data.allPacked, 7);

  // Status sheets stay full despite Issue=ขาด filter
  assert.equal(data.sheets.find((s) => s.name === "ครบ").aoa.length, 1 + 3);
  assert.equal(data.sheets.find((s) => s.name === "ไม่มีใน POS").aoa.length, 1 + 2);
  assert.equal(data.sheets.find((s) => s.name === "ยังไม่แพ็ค").aoa.length, 1 + 1);
  assert.ok(data.sheets.find((s) => s.name === "Filtered"));
  assert.equal(data.sheets.find((s) => s.name === "Filtered").aoa.length, 2); // header + STOCK1

  var byPk = data.sheets.find((s) => s.name === "By PK").aoa;
  assert.deepEqual(byPk[0].slice(6), ["Qty", "POS SOH", "Remaining SOH"]);
  var byPkQty = byPk.slice(1).reduce((n, r) => n + (Number(r[6]) || 0), 0);
  assert.equal(byPkQty, 7);

  var stockLine = byPk.find((r) => r[2] === "STOCK1");
  assert.equal(stockLine[7], 10);
  assert.equal(stockLine[8], 8); // Remaining = All SKUs Left

  var doneLine = byPk.find((r) => r[2] === "LD076001");
  assert.equal(doneLine[7], 1);
  assert.equal(doneLine[8], 0);

  var tstLine = byPk.find((r) => r[2] === "LG100600-TST");
  assert.equal(tstLine[7], ""); // not in POS
  assert.match(String(tstLine[8]), /not in POS/);
  assert.match(String(tstLine[8]), /^-1/);

  // -TST present on All SKUs as ไม่มีใน POS
  var tstAll = allBody.find((r) => r[5] === "LG100600-TST");
  assert.ok(tstAll);
  assert.equal(tstAll[0], "ไม่มีใน POS");
  assert.equal(tstAll[9], 1);
});

test("parseItemSize + detectCounterCheckSwaps (sample barcode pair)", () => {
  assert.deepEqual(parseItemSize("FM L'EAU D'HIVER PERFUME EDT 100ML SPRAY"), {
    value: 100,
    unit: "ML",
    key: "100ML",
  });
  assert.deepEqual(parseItemSize("body cream 50 G"), { value: 50, unit: "G", key: "50G" });
  assert.equal(parseItemSize("no size here"), null);
  assert.equal(
    descsVerySimilar(
      "FM L'EAU D'HIVER PERFUME EDT 100ML SPRAY",
      "FREDERIC MALLE L'EAU D'HIVER ASMB  EDT 100ML"
    ),
    true
  );

  var rows = [
    {
      sku: "H3RH010000",
      desc: "FM L'EAU D'HIVER PERFUME EDT 100ML SPRAY",
      barcode: "3700135001312",
      status: "leftover",
      soh: 2,
      packed: 0,
      left: 2,
      over: 0,
    },
    {
      sku: "H4GR010000",
      desc: "FREDERIC MALLE L'EAU D'HIVER ASMB  EDT 100ML",
      barcode: "3700135001312",
      status: "over",
      soh: 5,
      packed: 6,
      left: 0,
      over: 1,
    },
    {
      sku: "OTHER1",
      desc: "UNRELATED EDT 100ML",
      barcode: "999",
      status: "leftover",
      left: 1,
      over: 0,
    },
  ];
  var pairs = detectCounterCheckSwaps(rows);
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].reason, "barcode");
  assert.equal(pairs[0].size, "100ML");
  var skus = [pairs[0].a.sku, pairs[0].b.sku].sort();
  assert.deepEqual(skus, ["H3RH010000", "H4GR010000"]);

  var soh = sohMapFromRows([
    { sku: "H3RH010000", qty: 2, desc: rows[0].desc, barcode: "3700135001312" },
    { sku: "H4GR010000", qty: 5, desc: rows[1].desc, barcode: "3700135001312" },
  ]);
  var check = enrichCounterCheck(
    packingCounterCheck(soh, [
      { boxNo: "PK1", lines: [{ sku: "H4GR010000", qty: 6, barcode: "3700135001312", desc: rows[1].desc }] },
    ])
  );
  assert.equal(check.totals.swappedSku, 2);
  assert.equal(check.totals.swappedPairs, 1);
  var short = check.rows.find((r) => r.sku === "H3RH010000");
  var overR = check.rows.find((r) => r.sku === "H4GR010000");
  assert.equal(short.status, "leftover");
  assert.equal(overR.status, "over");
  assert.equal(short.swapped, true);
  assert.equal(short.swapWith, "H4GR010000");
  assert.match(short.swapNote, /สลับกับ H4GR010000/);
  assert.equal(overR.swapWith, "H3RH010000");

  var typeCounts = counterCheckTypeCounts(check.rows);
  assert.ok(typeCounts.ALL.sku >= 2);
  assert.ok("packed" in typeCounts.ALL && "remaining" in typeCounts.ALL);
  var issueCounts = counterCheckIssueCounts(check.rows);
  assert.equal(issueCounts.leftover.sku, 1);
  assert.equal(issueCounts.over.sku, 1);
  assert.equal(issueCounts.swapped.sku, 2);
  assert.equal(issueCounts.notStarted.sku, 1); // H3RH packed 0

  assert.equal(filterCounterCheckRows(check.rows, { issueCat: "swapped" }).length, 2);
  assert.equal(filterCounterCheckRows(check.rows, { issueCat: "leftover" }).length, 1);
  assert.equal(filterCounterCheckRows(check.rows, { typeCat: "STOCK", issueCat: "ALL" }).length, 2);
  assert.equal(packingCounterCheckIssueLabel("leftover"), "ขาด");
  assert.equal(packingCounterCheckIssueLabel("missing"), "No POS");
  assert.equal(packingCounterCheckIssueLabel("notStarted"), "ยังไม่เริ่ม");
  assert.equal(packingCounterCheckIssueLabel("partial"), "แพ็คบางส่วน");

  // Similar description, different barcodes — still a swap when sizes match
  var descPairs = detectCounterCheckSwaps([
    {
      sku: "A1",
      desc: "NISHANE HACIVAT EDP 100ML",
      barcode: "111",
      status: "leftover",
      left: 1,
    },
    {
      sku: "B1",
      desc: "NISHANE HACIVAT EXTRAIT 100ML",
      barcode: "222",
      status: "over",
      over: 1,
    },
  ]);
  assert.equal(descPairs.length, 1);
  assert.equal(descPairs[0].reason, "desc");
});

test("counter-check chip stats: packed/remaining + overlapping issue views", () => {
  assert.equal(VERSION, "20261226f");
  assert.ok(COUNTER_CHECK_ISSUE_DEFS.some((d) => d.key === "nearDone"));
  assert.equal(normalizeCounterCheckIssueCat("ยังไม่เริ่ม"), "notStarted");
  assert.equal(normalizeCounterCheckIssueCat("ใกล้ครบ"), "nearDone");

  var soh = sohMapFromRows([
    { sku: "A0", qty: 5, desc: "Not started STOCK", barcode: "a0" },
    { sku: "B1", qty: 10, desc: "Partial STOCK", barcode: "b1" },
    { sku: "C2", qty: 3, desc: "Near done left2", barcode: "c2" },
    { sku: "D3", qty: 4, desc: "Done STOCK", barcode: "d3" },
    { sku: "E4", qty: 2, desc: "Over STOCK", barcode: "e4" },
    { sku: "T1", qty: 8, desc: "TESTER leftover", barcode: "t1" },
  ]);
  var bundles = [
    {
      boxNo: "PK-SAVED",
      lines: [
        { sku: "B1", qty: 3, desc: "Partial STOCK" },
        { sku: "C2", qty: 1, desc: "Near done left2" },
        { sku: "D3", qty: 4, desc: "Done STOCK" },
        { sku: "E4", qty: 5, desc: "Over STOCK" },
        { sku: "T1", qty: 2, desc: "TESTER leftover" },
        { sku: "MISS1", qty: 2, desc: "No POS item" },
      ],
    },
  ];
  var draftPacked = packingSkuQtyMap([
    { sku: "B1", qty: 1 },
    { sku: "A0", qty: 0 }, // ignored
    { sku: "NEW1", qty: 3 }, // draft-only; may not be in check until packed in bundles
  ]);
  // Include draft lines in check totals the way UI merges open draft
  var withDraft = bundles.concat([
    {
      boxNo: "__open__",
      lines: [
        { sku: "B1", qty: 1, desc: "Partial STOCK" },
        { sku: "NEW1", qty: 3, desc: "Draft only" },
      ],
    },
  ]);
  var check = enrichCounterCheck(packingCounterCheck(soh, withDraft), {
    draftPacked: draftPacked,
  });

  // A0 not started; B1 partial (4/10); C2 nearDone (1 packed, left 2); D3 done; E4 over; T1 partial tester; NEW1+MISS1 missing
  var a0 = check.rows.find((r) => r.sku === "A0");
  var b1 = check.rows.find((r) => r.sku === "B1");
  var c2 = check.rows.find((r) => r.sku === "C2");
  assert.equal(a0.status, "leftover");
  assert.equal(a0.packed, 0);
  assert.equal(a0.left, 5);
  assert.ok(counterCheckRowMatchesIssue(a0, "notStarted"));
  assert.equal(counterCheckRowMatchesIssue(a0, "partial"), false);

  assert.equal(b1.packed, 4);
  assert.equal(b1.left, 6);
  assert.ok(counterCheckRowMatchesIssue(b1, "partial"));
  assert.equal(counterCheckRowMatchesIssue(b1, "nearDone"), false);
  assert.equal(b1.draftPacked, 1);
  assert.ok(counterCheckRowMatchesIssue(b1, "unsaved"));

  assert.equal(c2.left, 2);
  assert.ok(counterCheckRowMatchesIssue(c2, "nearDone"));
  assert.ok(counterCheckRowMatchesIssue(c2, "partial"));
  assert.deepEqual(counterCheckRowFlags(c2), ["แพ็คบางส่วน", "ใกล้ครบ"]);

  var issues = counterCheckIssueCounts(check.rows);
  assert.equal(issues.leftover.sku, issues.notStarted.sku + issues.partial.sku);
  assert.equal(issues.notStarted.sku, 1); // A0
  assert.ok(issues.partial.sku >= 2); // B1, C2, T1
  assert.equal(issues.nearDone.sku, 1); // C2 only (left 2, packed>0)
  var new1 = check.rows.find((r) => r.sku === "NEW1");
  assert.ok(new1);
  assert.equal(new1.status, "missing");
  assert.equal(new1.draftPacked, 3);
  assert.equal(issues.unsaved.sku, 2); // B1 + NEW1
  assert.equal(issues.unsaved.packed, 1 + 3); // draft pcs, not total packed
  assert.equal(issues.ALL.packed, check.totals.packedPcs);

  var allStats = counterCheckRowStats(check.rows);
  assert.equal(allStats.packed, check.totals.packedPcs);
  assert.equal(allStats.remaining, check.totals.leftoverPcs);

  var leftoverRows = filterCounterCheckRows(check.rows, { issueCat: "leftover" });
  var leftoverStats = counterCheckRowStats(leftoverRows);
  var lines = formatCounterCheckChipLines("ขาด", leftoverStats);
  assert.match(lines.title, /^ขาด /);
  assert.match(lines.sub, /^แพ็ค \d+ · เหลือ \d+$/);
  assert.equal(leftoverStats.remaining, issues.leftover.remaining);

  // Cross-filter: issue chips within Tester only
  var testerOnly = filterCounterCheckRows(check.rows, {
    typeCat: "TESTER",
    issueCat: "ALL",
  });
  var testerIssues = counterCheckIssueCounts(testerOnly);
  assert.equal(testerIssues.ALL.sku, 1);
  assert.equal(testerIssues.partial.sku, 1);
  assert.equal(testerIssues.notStarted.sku, 0);

  // Group chips within ขาด
  var shortOnly = filterCounterCheckRows(check.rows, {
    typeCat: "ALL",
    issueCat: "leftover",
  });
  var shortTypes = counterCheckTypeCounts(shortOnly);
  assert.equal(shortTypes.ALL.sku, leftoverRows.length);
  assert.ok(shortTypes.TESTER.sku >= 1);
  assert.ok(shortTypes.STOCK.sku >= 1);

  assert.equal(filterCounterCheckRows(check.rows, { issueCat: "ยังไม่เริ่ม" }).length, 1);
  assert.equal(filterCounterCheckRows(check.rows, { issueCat: "ใกล้ครบ" }).length, 1);
  assert.equal(filterCounterCheckRows(check.rows, { issueCat: "unsaved" }).length, 2);

  assert.equal(counterCheckPcsCompletionPct(9, 10), 90);
  assert.equal(counterCheckPcsCompletionPct(0, 0), 0);
  assert.equal(counterCheckPcsCompletionPct(15, 10), 100);
  assert.equal(counterCheckCreditedPackedQty(10, 20), 10);
  assert.equal(counterCheckCreditedPackedQty(10, 4), 4);
  var maskSoh = {
    A: { qty: 10, desc: "A" },
    B: { qty: 10, desc: "B" },
  };
  var maskCheck = packingCounterCheck(maskSoh, [
    { lines: [{ sku: "A", qty: 20 }, { sku: "B", qty: 0 }] },
  ]);
  assert.equal(maskCheck.totals.packedPcs, 20);
  assert.equal(maskCheck.totals.completionPackedPcs, 10);
  assert.equal(maskCheck.totals.sohPcs, 20);
  assert.equal(
    counterCheckPcsCompletionPct(maskCheck.totals.packedPcs, maskCheck.totals.sohPcs),
    100
  );
  assert.equal(
    counterCheckPcsCompletionPct(
      maskCheck.totals.completionPackedPcs,
      maskCheck.totals.sohPcs
    ),
    50
  );
  var maskComp = counterCheckRowsCompletionPacked(maskCheck.rows);
  assert.equal(maskComp.credited, 10);
  assert.equal(maskComp.pos, 20);
  var maskTypes = counterCheckTypeCounts(maskCheck.rows);
  var maskGroups = counterCheckGroupBars(maskTypes, maskCheck.rows);
  var maskStock = maskGroups.find(function (g) {
    return g.key === "STOCK";
  });
  assert.ok(maskStock);
  assert.equal(maskStock.pct, 50);
  assert.equal(maskStock.packed, 20);
  assert.equal(counterCheckProgressTone(90), "ok");
  assert.equal(counterCheckProgressTone(70), "warn");
  assert.equal(counterCheckProgressTone(40), "bad");
  var dashSeg = counterCheckDonutSegments(issues);
  assert.ok(dashSeg.totalSku >= issues.done.sku);
  var arcs = counterCheckDonutArcs(dashSeg.segments);
  var arcLen = arcs.reduce(function (n, a) {
    return n + a.len;
  }, 0);
  assert.ok(arcLen > 0);
  var groups = counterCheckGroupBars(counterCheckTypeCounts(check.rows), check.rows);
  assert.ok(groups.some(function (g) { return g.key === "STOCK"; }));

  var data = buildCounterCheckExcelData({
    counter: "CHIP TEST",
    check: check,
    bundles: withDraft,
    stamp: "20261127-1400",
    includeStatusSheets: true,
  });
  var nearSheet = data.sheets.find((s) => s.name === "ใกล้ครบ");
  assert.ok(nearSheet);
  assert.equal(nearSheet.aoa.length, 2); // header + C2
  var unsavedSheet = data.sheets.find((s) => s.name === "ยังไม่บันทึก");
  assert.equal(unsavedSheet.aoa.length, 1 + 2);
  var flagsIdx = data.sheets.find((s) => s.name === "All SKUs").aoa[0].indexOf("Flags");
  assert.ok(flagsIdx >= 0);
  var c2Excel = data.sheets
    .find((s) => s.name === "All SKUs")
    .aoa.slice(1)
    .find((r) => r[5] === "C2");
  assert.match(String(c2Excel[flagsIdx]), /ใกล้ครบ/);
});

test("applyPackingOps: concurrent deltas merge; duplicate opId ignored; negative deltas", () => {
  var base = [
    { sku: "A", ean: "1", desc: "Item A", brand: "X", qty: 2, boxSeq: 1, k: "S:A" },
  ];
  var opA = buildPackingDeltaOp({
    opId: "dev1-1",
    deviceId: "dev1",
    sku: "A",
    ean: "1",
    desc: "Item A",
    deltaQty: 3,
    boxSeq: 1,
  });
  var opB = buildPackingDeltaOp({
    opId: "dev2-1",
    deviceId: "dev2",
    sku: "B",
    ean: "2",
    desc: "Item B",
    brand: "Y",
    deltaQty: 5,
    boxSeq: 1,
  });
  var merged = applyPackingOps(base, [opA, opB]);
  assert.equal(merged.skippedDup.length, 0);
  assert.equal(merged.applied.length, 2);
  var bySku = Object.fromEntries(merged.lines.map((l) => [l.sku, l.qty]));
  assert.equal(bySku.A, 5);
  assert.equal(bySku.B, 5);

  // Device A retries same opId + another device adds more — no double count
  // (server/client must pass already-seen opIds when replaying)
  var again = applyPackingOps(
    merged.lines,
    [
      opA,
      buildPackingDeltaOp({
        opId: "dev2-2",
        deviceId: "dev2",
        sku: "A",
        deltaQty: 1,
        boxSeq: 1,
        lineKey: "S:A",
      }),
    ],
    { seenOpIds: merged.seenOpIds }
  );
  assert.deepEqual(again.skippedDup, ["dev1-1"]);
  bySku = Object.fromEntries(again.lines.map((l) => [l.sku, l.qty]));
  assert.equal(bySku.A, 6);

  var removed = applyPackingOps(again.lines, [
    buildPackingDeltaOp({
      opId: "dev1-rm",
      deviceId: "dev1",
      sku: "B",
      deltaQty: -5,
      boxSeq: 1,
      lineKey: "S:B",
    }),
  ]);
  assert.ok(!removed.lines.find((l) => l.sku === "B"));
  assert.equal(removed.lines.find((l) => l.sku === "A").qty, 6);

  assert.equal(packingStaleVersion(3, 4), true);
  assert.equal(packingStaleVersion(4, 4), false);
  assert.equal(packingStaleVersion(null, 4), false);
  var peers = packingActivePeers(
    [
      { deviceId: "me", lastSeen: 1000 },
      { deviceId: "other", lastSeen: 900 },
      { deviceId: "stale", lastSeen: 100 },
    ],
    "me",
    1000,
    200
  );
  assert.equal(peers.length, 1);
  assert.equal(peers[0].deviceId, "other");
  assert.equal(packingPeerBannerText(peers), "อีก 1 เครื่องกำลังแพ็คกล่องนี้");
  assert.equal(packingPeerBannerText([{ deviceId: "a" }, { deviceId: "b" }]), "อีก 2 เครื่องกำลังแพ็คกล่องนี้");
});

test("packing save retry/idempotency: transient errors, backoff, saveId, recover", () => {
  assert.ok(PACKING_SAVE_POST_TIMEOUT_MS >= 60000);
  assert.equal(PACKING_SAVE_MAX_ATTEMPTS, 3);
  assert.equal(packingSaveMaxWaitMs(3, 90000), 3 * 90000 + 1500 + 4000);
  assert.equal(packingIsTransientSaveError(new Error("timeout")), true);
  assert.equal(packingIsTransientSaveError(new Error("LOCK_BUSY")), true);
  assert.equal(packingIsTransientSaveError(new Error("Failed to fetch")), true);
  assert.equal(packingIsTransientSaveError(new Error("STALE_VERSION")), false);
  assert.equal(packingIsTransientSaveError(new Error("cancelled — pending ops")), false);
  assert.equal(packingSaveRetryDelayMs(0), 1500);
  assert.equal(packingSaveRetryDelayMs(1), 4000);
  assert.equal(packingSaveRetryDelayMs(2), 8000);
  assert.equal(packingSaveShouldRetry(1, 3, new Error("timeout")), true);
  assert.equal(packingSaveShouldRetry(3, 3, new Error("timeout")), false);
  assert.equal(packingSaveShouldRetry(1, 3, new Error("STALE_VERSION")), false);
  var id1 = packingEnsureSaveId("", 1000, "abc");
  assert.equal(id1, "sv-1000-abc");
  assert.equal(packingEnsureSaveId(id1, 9999, "zzz"), id1);

  var lines6 = [{ sku: "A", qty: 6, boxSeq: 1, k: "S:A" }];
  var lines7 = [{ sku: "A", qty: 7, boxSeq: 1, k: "S:A" }];
  assert.equal(packingSaveLinesMatch(lines6, lines6), true);
  assert.equal(packingSaveLinesMatch(lines6, lines7), false);
  assert.equal(
    packingSaveMetaMatch(
      { from: "POS 3044", shipTo: "WH" },
      { from: "pos 3044", shipTo: "WH" }
    ),
    true
  );
  assert.equal(
    packingSaveMetaMatch({ from: "A", shipTo: "WH" }, { from: "B", shipTo: "WH" }),
    false
  );

  // BLOCKER case: closed earlier, re-edit 6→7, timeout, GET still shows old Closed+6 → NOT applied
  assert.equal(
    packingSaveAlreadyApplied(
      {
        boxNo: "PK-1",
        rev: 2,
        from: "POS 3044",
        shipTo: "WH",
        lines: lines7,
      },
      {
        boxNo: "PK-1",
        status: "Closed",
        rev: 2,
        from: "POS 3044",
        shipTo: "WH",
        lines: lines6,
      }
    ),
    false
  );
  // Matching lines + Closed → applied (old-server path)
  assert.equal(
    packingSaveAlreadyApplied(
      {
        boxNo: "PK-1",
        rev: 2,
        from: "POS 3044",
        shipTo: "WH",
        lines: lines7,
      },
      {
        boxNo: "PK-1",
        status: "Closed",
        rev: 3,
        from: "POS 3044",
        shipTo: "WH",
        lines: lines7,
      }
    ),
    true
  );
  // Closed alone without lines on server → not applied (empty ≠ local)
  assert.equal(
    packingSaveAlreadyApplied(
      { boxNo: "PK-1", rev: 2, lines: lines7, from: "", shipTo: "" },
      { boxNo: "PK-1", status: "Closed", rev: 3, lines: [], from: "", shipTo: "" }
    ),
    false
  );
  // Rev bumped by another device with DIFFERENT lines → not applied
  assert.equal(
    packingSaveAlreadyApplied(
      {
        boxNo: "PK-1",
        rev: 2,
        from: "POS 3044",
        shipTo: "WH",
        lines: lines7,
      },
      {
        boxNo: "PK-1",
        status: "Open",
        rev: 5,
        from: "POS 3044",
        shipTo: "WH",
        lines: lines6,
      }
    ),
    false
  );
  // H5: Open box must NEVER recover as save-applied even when rev bumped and lines match
  assert.equal(
    packingSaveAlreadyApplied(
      {
        boxNo: "PK-1",
        rev: 2,
        from: "POS 3044",
        shipTo: "WH",
        lines: lines7,
      },
      {
        boxNo: "PK-1",
        status: "Open",
        rev: 5,
        from: "POS 3044",
        shipTo: "WH",
        lines: lines7,
      }
    ),
    false
  );
  // Edited + rev bumped + matching lines/meta → applied
  assert.equal(
    packingSaveAlreadyApplied(
      {
        boxNo: "PK-1",
        rev: 2,
        reopened: true,
        from: "POS 3044",
        shipTo: "WH",
        lines: lines7,
      },
      {
        boxNo: "PK-1",
        status: "Edited",
        rev: 5,
        from: "POS 3044",
        shipTo: "WH",
        lines: lines7,
      }
    ),
    true
  );
  assert.equal(
    packingSaveAlreadyApplied(
      { boxNo: "PK-A", rev: 1, lines: lines6, from: "", shipTo: "" },
      { boxNo: "PK-B", status: "Closed", rev: 9, lines: lines6, from: "", shipTo: "" }
    ),
    false
  );

  // Same saveId replay must not double-count when applying ops (opId path)
  var base = [{ sku: "A", qty: 1, boxSeq: 1, k: "S:A" }];
  var op = buildPackingDeltaOp({
    opId: "save-op-1",
    sku: "A",
    deltaQty: 2,
    boxSeq: 1,
    lineKey: "S:A",
  });
  var first = applyPackingOps(base, [op]);
  assert.equal(first.lines.find((l) => l.sku === "A").qty, 3);
  var replay = applyPackingOps(first.lines, [op], { seenOpIds: first.seenOpIds });
  assert.deepEqual(replay.skippedDup, ["save-op-1"]);
  assert.equal(replay.lines.find((l) => l.sku === "A").qty, 3);
  assert.equal(packingFlushStartAction({ boxNo: "PK-1", pendingCount: 2, flushing: false }), "start");
  assert.equal(packingFlushStartAction({ boxNo: "PK-1", pendingCount: 2, flushing: true }), "reuse");
  assert.equal(packingFlushStartAction({ boxNo: "PK-1", pendingCount: 0 }), "empty");
  assert.equal(packingFlushStartAction({ boxNo: "PK-1", pendingCount: 2, disabled: true }), "disabled");
});

test("packing append flush: unknown API vs box not found + normalize supportsDelta", () => {
  assert.equal(packingAppendOpsIsUnknownApi({ ok: false, error: "unknown api" }), true);
  assert.equal(packingAppendOpsIsUnknownApi({ ok: false, error: "box not found" }), false);
  assert.equal(packingAppendOpsIsUnknownApi({ ok: false, error: "NOT FOUND" }), false);
  assert.equal(packingFlushShouldDropQueuedOps({ ok: false, error: "box not found" }), false);
  assert.equal(packingFlushShouldDropQueuedOps({ ok: false, error: "BOX_DELETED" }), true);
  assert.equal(packingFlushShouldDropQueuedOps({ ok: false, error: "box cancelled" }), true);
  assert.equal(packingFlushBackoffMs(0), 3000);
  assert.equal(packingFlushBackoffMs(3), 24000);
  assert.equal(packingFlushBackoffMs(10), 30000);
  var norm = packingNormalizeServerBox({ ok: true, rev: 7, supportsDelta: true }, { supabaseBackend: true });
  assert.equal(norm.rev, 7);
  assert.equal(norm.supportsDelta, true);
  norm = packingNormalizeServerBox({ ok: true, rev: 2 }, { supabaseBackend: true });
  assert.equal(norm.supportsDelta, true);
  norm = packingNormalizeServerBox({ ok: true, rev: 2 }, { supabaseBackend: false });
  assert.equal(norm.supportsDelta, undefined);
  norm = packingNormalizeServerBox({ ok: true, rev: 7 }, { supabaseBackend: true });
  assert.equal(norm.items, undefined);
  assert.equal(norm.lines, undefined);
  norm = packingNormalizeServerBox({ ok: true, items: [{ sku: "X", qty: 1 }] });
  assert.equal(norm.items.length, 1);
});

test("packingSaveShouldRetry retries network flush pending error", () => {
  assert.equal(packingSaveShouldRetry(1, 3, new Error("network flush pending")), true);
  assert.equal(packingSaveShouldRetry(1, 3, new Error("Failed to fetch")), true);
  assert.equal(packingSaveShouldRetry(1, 3, new Error("network flush")), true);
  assert.equal(packingSaveShouldRetry(1, 3, new Error("flush network")), true);
});

test("packing poll/presence throttle helpers", () => {
  assert.equal(PACKING_PRESENCE_INTERVAL_MS, 30000);
  assert.equal(PACKING_PRESENCE_IDLE_MS, 120000);
  assert.equal(PACKING_POLL_INTERVAL_MS, 20000);
  assert.equal(PACKING_POLL_MAX_INTERVAL_MS, 60000);
  assert.equal(PACKING_POLL_SLOW_MS, 10000);
  assert.equal(PACKING_FLUSH_DEBOUNCE_MS, 3000);
  assert.equal(packingBoxIsOpenStatus("Open"), true);
  assert.equal(packingBoxIsOpenStatus("Draft"), true);
  assert.equal(packingBoxIsOpenStatus(""), true);
  assert.equal(packingBoxIsOpenStatus("Closed"), false);
  assert.equal(packingBoxIsOpenStatus("Edited"), false);
  assert.equal(packingBoxIsOpenStatus("Cancelled"), false);

  var base = {
    boxNo: "PK-1",
    status: "Open",
    pageVisible: true,
    onBoxScreen: true,
    saving: false,
    flushing: false,
    lastUserActMs: 100000,
    lastPresenceMs: 0,
    nowMs: 100000,
  };
  assert.equal(packingPresenceShouldSend(base), true);
  assert.equal(packingPresenceShouldSend(Object.assign({}, base, { saving: true })), false);
  assert.equal(packingPresenceShouldSend(Object.assign({}, base, { flushing: true })), false);
  assert.equal(packingPresenceShouldSend(Object.assign({}, base, { pageVisible: false })), false);
  assert.equal(packingPresenceShouldSend(Object.assign({}, base, { onBoxScreen: false })), false);
  assert.equal(packingPresenceShouldSend(Object.assign({}, base, { status: "Closed" })), false);
  assert.equal(
    packingPresenceShouldSend(Object.assign({}, base, { lastUserActMs: 100000 - 120001 })),
    false
  );
  assert.equal(
    packingPresenceShouldSend(Object.assign({}, base, { lastPresenceMs: 100000 - 10000 })),
    false
  );
  assert.equal(
    packingPresenceShouldSend(Object.assign({}, base, { lastPresenceMs: 100000 - 30000 })),
    true
  );

  assert.equal(packingPollNextIntervalMs(20000, 5000, false), 20000);
  assert.equal(packingPollNextIntervalMs(20000, 15000, false), 40000);
  assert.equal(packingPollNextIntervalMs(40000, 15000, false), 60000);
  assert.equal(packingPollNextIntervalMs(60000, 20000, false), 60000);
  assert.equal(packingPollNextIntervalMs(40000, 2000, false), 20000);
  assert.equal(packingPollNextIntervalMs(20000, 1000, true), 40000);

  assert.equal(
    packingPollShouldRun({
      boxNo: "PK-1",
      pageVisible: true,
      onBoxScreen: true,
      saving: false,
      flushing: false,
      pollInFlight: false,
    }),
    true
  );
  assert.equal(
    packingPollShouldRun({
      boxNo: "PK-1",
      pageVisible: true,
      onBoxScreen: true,
      saving: true,
      flushing: false,
      pollInFlight: false,
    }),
    false
  );
  assert.equal(
    packingPollShouldRun({
      boxNo: "PK-1",
      pageVisible: true,
      onBoxScreen: true,
      saving: false,
      flushing: true,
      pollInFlight: false,
    }),
    false
  );
  assert.equal(
    packingPollShouldRun({
      boxNo: "PK-1",
      pageVisible: true,
      onBoxScreen: true,
      saving: false,
      flushing: false,
      pollInFlight: true,
    }),
    false
  );
});

test("packingShouldApplyServerBox: supportsDelta gate + ignore older rev", () => {
  assert.equal(packingShouldApplyServerBox(null, 1), false);
  assert.equal(packingShouldApplyServerBox({}, 1), false);
  assert.equal(packingShouldApplyServerBox({ supportsDelta: false, rev: 5 }, 1), false);
  // v6-shaped box (no supportsDelta) must not wipe local lines
  assert.equal(packingShouldApplyServerBox({ rev: 1, items: [] }, 0), false);
  assert.equal(packingShouldApplyServerBox({ supportsDelta: true, rev: 3 }, 5), false); // server older
  assert.equal(packingShouldApplyServerBox({ supportsDelta: true, rev: 5 }, 5), true);
  assert.equal(packingShouldApplyServerBox({ supportsDelta: true, rev: 6 }, 5), true);
  assert.equal(packingShouldApplyServerBox({ supportsDelta: true }, null), true);
  assert.equal(packingShouldApplyServerBox({ supportsDelta: true, rev: 1 }, null), true);
});

test("in-flight op + concurrent get_box never double-counts (11 stays 11, not 14)", () => {
  // Server snapshot already includes the +3 flush; pending still holds the same opId.
  var serverLines = [{ k: "S:A", sku: "A", qty: 14, boxSeq: 1 }]; // was 11, +3 already applied
  var pending = [
    buildPackingDeltaOp({
      opId: "op-inflight-1",
      deviceId: "phone",
      boxNo: "PK-261211-005",
      lineKey: "S:A",
      sku: "A",
      deltaQty: 3,
      boxSeq: 1,
    }),
  ];
  var inflight = { "op-inflight-1": 1 };
  assert.equal(
    packingShouldDeferServerBoxApply({
      flushing: true,
      flushingBoxNo: "PK-261211-005",
      boxNo: "PK-261211-005",
      source: "poll",
    }),
    true
  );
  assert.equal(
    packingShouldDeferServerBoxApply({
      flushing: true,
      flushingBoxNo: "PK-261211-005",
      boxNo: "PK-261211-005",
      source: "flush",
    }),
    false
  );
  var safePending = packingPendingOpsForApply(pending, { excludeOpIds: inflight });
  assert.equal(safePending.length, 0);
  var merged = applyPackingOps(serverLines, safePending, { seenOpIds: inflight });
  assert.equal(merged.lines.find((l) => l.sku === "A" || l.k === "S:A").qty, 14);
  // Without the guard we would double-count to 17 — prove the bug shape:
  var buggy = applyPackingOps(serverLines, pending);
  assert.equal(buggy.lines.find((l) => l.sku === "A" || l.k === "S:A").qty, 17);
});

test("stale get_box older rev is ignored (never drops displayed qty)", () => {
  // Local already at rev 6 / qty 14; late get_box with rev 5 must not apply
  assert.equal(
    packingShouldApplyServerBox({ supportsDelta: true, rev: 5 }, 6),
    false
  );
  assert.equal(
    packingShouldApplyServerBox({ supportsDelta: true, rev: 6 }, 6),
    true
  );
  assert.equal(
    packingShouldApplyServerBox({ supportsDelta: true, rev: 7 }, 6),
    true
  );
});

test("packingTrySetLocalStorage: quota → evict catalog/stale drafts, keep PKKEY/ops/active mirror", () => {
  assert.equal(PACKING_LS_DRAFT_PREFIX, "productInfo.pack.draft.");
  assert.ok(PACKING_LS_CATALOG_KEY_RE.test("productInfo.catalog.v1"));
  assert.ok(PACKING_LS_CATALOG_KEY_RE.test("priceCheck.cat.v1"));
  assert.ok(packingIsStorageQuotaError({ name: "QuotaExceededError" }));

  var PKKEY = "productInfo.pack.v1";
  var PK_OPS_KEY = "productInfo.pack.ops.v1";
  var activeMirror = "productInfo.pack.draft.PK-261211-005";
  var keys = packingLocalStorageEvictKeys(
    [
      "productInfo.catalog.v1",
      "priceCheck.cat.v1",
      "productInfo.pack.draft.OLD",
      activeMirror,
      PKKEY,
      PK_OPS_KEY,
      "other.stuff",
    ],
    { keepKeys: [PKKEY, PK_OPS_KEY], keepMirrorKey: activeMirror }
  );
  assert.deepEqual(keys, [
    "productInfo.catalog.v1",
    "priceCheck.cat.v1",
    "productInfo.pack.draft.OLD",
  ]);

  var store = {
    data: {
      "productInfo.catalog.v1": "huge-catalog",
      "priceCheck.cat.v1": "huge-pc",
      "productInfo.pack.draft.OLD": "stale",
      [activeMirror]: "active-draft",
      [PKKEY]: "old-pk",
      [PK_OPS_KEY]: "ops",
      "other.stuff": "keep-me",
    },
    throwsLeft: 1,
    get length() {
      return Object.keys(this.data).length;
    },
    key(i) {
      return Object.keys(this.data)[i];
    },
    getItem(k) {
      return Object.prototype.hasOwnProperty.call(this.data, k) ? this.data[k] : null;
    },
    setItem(k, v) {
      if (this.throwsLeft > 0) {
        this.throwsLeft -= 1;
        var err = new Error("The quota has been exceeded.");
        err.name = "QuotaExceededError";
        err.code = 22;
        throw err;
      }
      this.data[k] = String(v);
    },
    removeItem(k) {
      delete this.data[k];
    },
  };

  var res = packingTrySetLocalStorage(store, PKKEY, "new-pk-payload", {
    keepKeys: [PKKEY, PK_OPS_KEY, activeMirror],
    keepMirrorKey: activeMirror,
  });
  assert.equal(res.ok, true);
  assert.equal(res.retried, true);
  assert.ok(res.evicted.indexOf("productInfo.catalog.v1") >= 0);
  assert.ok(res.evicted.indexOf("productInfo.pack.draft.OLD") >= 0);
  assert.equal(res.evicted.indexOf(activeMirror), -1);
  assert.equal(res.evicted.indexOf(PKKEY), -1);
  assert.equal(res.evicted.indexOf(PK_OPS_KEY), -1);
  assert.equal(store.data[PKKEY], "new-pk-payload");
  assert.equal(store.data[PK_OPS_KEY], "ops");
  assert.equal(store.data[activeMirror], "active-draft");
  assert.equal(store.data["other.stuff"], "keep-me");
  assert.equal(store.data["productInfo.catalog.v1"], undefined);
  assert.equal(store.data["productInfo.pack.draft.OLD"], undefined);
});

test("packingLineKey: prefer k; N: strips whitespace like index.html norm", () => {
  assert.equal(packingLineKey({ k: "S:ABC" }), "S:ABC");
  assert.equal(packingLineKey({ sku: "h0d701" }), "S:H0D701");
  assert.equal(packingLineKey({ ean: " 3700 1350 21143 " }), "N:3700135021143");
  assert.equal(packingLineKey({ desc: "foo  bar" }), "N:FOOBAR");
  // server k wins even if sku/ean would differ
  assert.equal(packingLineKey({ k: "N:SERVER", sku: "X", ean: "1" }), "N:SERVER");
});

test("packingSeedDeltaPartials: local excess only; no wipe when server empty", () => {
  var local = [
    { sku: "A", qty: 3, boxSeq: 1, k: "S:A" },
    { ean: "12 34", desc: "no sku", qty: 2, boxSeq: 1 },
  ];
  var empty = packingSeedDeltaPartials(local, []);
  assert.equal(empty.length, 2);
  var byKey = Object.fromEntries(empty.map((p) => [p.lineKey, p.deltaQty]));
  assert.equal(byKey["S:A"], 3);
  assert.equal(byKey["N:1234"], 2); // whitespace stripped

  var partialServer = packingSeedDeltaPartials(local, [
    { sku: "A", qty: 1, boxSeq: 1, k: "S:A" },
  ]);
  byKey = Object.fromEntries(partialServer.map((p) => [p.lineKey, p.deltaQty]));
  assert.equal(byKey["S:A"], 2); // 3-1
  assert.equal(byKey["N:1234"], 2);

  // local already covered — no seed (would double-count)
  assert.deepEqual(
    packingSeedDeltaPartials(
      [{ sku: "A", qty: 1, boxSeq: 1, k: "S:A" }],
      [{ sku: "A", qty: 1, boxSeq: 1, k: "S:A" }]
    ),
    []
  );

  // apply seed on empty server recovers local qty
  var ops = empty.map((p, i) =>
    buildPackingDeltaOp(Object.assign({}, p, { opId: "seed-" + i, deviceId: "me", boxNo: "PK-1" }))
  );
  var merged = applyPackingOps([], ops);
  assert.equal(merged.lines.find((l) => l.k === "S:A" || l.sku === "A").qty, 3);
  assert.equal(merged.lines.find((l) => String(l.k).indexOf("N:") === 0).qty, 2);
});

test("formatPackingSohLineDetailed counter-wide + this-box; over in red", () => {
  var mid = formatPackingSohLineDetailed(6, 3, 1);
  assert.equal(mid.status, "ok");
  assert.equal(mid.left, 3);
  assert.equal(mid.text, "POS 6 · แพ็คแล้ว 3 (กล่องนี้ 1) · เหลือ 3");
  assert.equal(mid.className, "ok");

  var over = formatPackingSohLineDetailed(6, 7, 2);
  assert.equal(over.status, "over");
  assert.equal(over.over, 1);
  assert.equal(over.left, -1);
  assert.equal(over.className, "over");
  assert.match(over.text, /เกิน 1/);
  assert.match(over.text, /กล่องนี้ 2/);

  var info = packingSohLineInfoDetailed(
    "A",
    3,
    1,
    sohMapFromRows([{ sku: "A", qty: 6, desc: "A" }])
  );
  assert.equal(info.text, "POS 6 · แพ็คแล้ว 3 (กล่องนี้ 1) · เหลือ 3");

  // other PKs + this draft
  var other = packingCounterPackedMap([
    { boxNo: "PK-1", lines: [{ sku: "A", qty: 2 }] },
    { boxNo: "PK-2", lines: [{ sku: "A", qty: 1 }, { sku: "B", qty: 4 }] },
  ]);
  assert.deepEqual(other, { A: 3, B: 4 });
  var all = packingMergeCounterPacked(other, { A: 1, C: 2 });
  assert.deepEqual(all, { A: 4, B: 4, C: 2 });
  var sum = packingSohSummaryFromPacked(
    sohMapFromRows([
      { sku: "A", qty: 6 },
      { sku: "B", qty: 4 },
      { sku: "C", qty: 1 },
    ]),
    all
  );
  assert.equal(sum.packedPcs, 10); // A4+B4+C2
  assert.equal(sum.leftoverSku, 1); // A left 2
  assert.equal(sum.doneSku, 2); // B exact + C over counts as done (>=)
  assert.equal(sum.overSku, 1); // C 2>1
});

test("stripBrandFromPackDesc + clipPackQrDesc", () => {
  assert.equal(PACK_QR_DESC_CLIP, 28);
  assert.equal(PACK_QR_MAX, 2000);
  assert.equal(
    stripBrandFromPackDesc("PRADA UNIVERSAL U001 BLUE LIP BALM TESTER 3.8G", "PRADA"),
    "UNIVERSAL U001 BLUE LIP BALM TESTER 3.8G"
  );
  assert.equal(
    stripBrandFromPackDesc(
      "GIORGIO ARMANI SI PASSIONE EDP 100ML",
      "GIORGIO ARMANI"
    ),
    "SI PASSIONE EDP 100ML"
  );
  assert.equal(
    stripBrandFromPackDesc(
      "YVES SAINT LAURENT LIBRE EDP 90ML",
      "YVES SAINT LAURENT"
    ),
    "LIBRE EDP 90ML"
  );
  // brand equals whole desc → keep original (never empty)
  assert.equal(stripBrandFromPackDesc("PRADA", "PRADA"), "PRADA");
  // no brand field → strip leading token
  assert.equal(
    stripBrandFromPackDesc("PRADA UNIVERSAL U001 BLUE LIP BALM", ""),
    "UNIVERSAL U001 BLUE LIP BALM"
  );
  var long =
    "UNIVERSAL U001 BLUE LIP BALM TESTER 3.8G EXTRA WORDS";
  var clipped = clipPackQrDesc(long);
  assert.ok(clipped.length <= 28);
  assert.match(clipped, /…$/);
  assert.equal(
    formatPackQrLine(
      {
        sku: "LE901900",
        qty: 4,
        brand: "PRADA",
        desc: "PRADA UNIVERSAL U001 BLUE LIP BALM TESTER 3.8G",
      },
      "desc"
    ),
    "LE901900 x4 " + clipPackQrDesc("UNIVERSAL U001 BLUE LIP BALM TESTER 3.8G")
  );
  assert.equal(
    formatPackQrLine({ sku: "LE901900", qty: 4, desc: "PRADA FOO", brand: "PRADA" }, "sku"),
    "LE901900 x4"
  );
});

test("buildPackQrText: tiny keeps desc; 63 lines → SKU-only; 400 → +N more", () => {
  assert.equal(VERSION, "20261226f");
  var meta = {
    boxNo: "PK-261127-001",
    boxSeq: 1,
    boxCount: 1,
    shipTo: "CENTRAL CHIDLOM - PRADA",
    from: "WH PRESTIGE",
    refNo: "GRF-1",
  };

  var tiny = [
    {
      sku: "A1",
      qty: 2,
      brand: "PRADA",
      desc: "PRADA UNIVERSAL U001 BLUE LIP BALM TESTER 3.8G",
    },
    {
      sku: "B2",
      qty: 1,
      brand: "GIORGIO ARMANI",
      desc: "GIORGIO ARMANI SI PASSIONE EDP 100ML",
    },
  ];
  var tinyText = buildPackQrText(meta, tiny, PACK_QR_MAX, utf8ByteLen);
  assert.match(tinyText, /^PK-261127-001 BOX 1\/1\n/);
  assert.match(tinyText, /To: CENTRAL CHIDLOM - PRADA/);
  assert.match(tinyText, /From: WH PRESTIGE/);
  assert.match(tinyText, /Ref\/GRF: GRF-1/);
  assert.match(tinyText, /Total 2 SKU \/ 3 pcs/);
  assert.match(tinyText, /A1 x2 UNIVERSAL/);
  assert.match(tinyText, /B2 x1 SI PASSIONE/);
  assert.equal(tinyText.includes("more"), false);
  assert.ok(utf8ByteLen(tinyText) <= PACK_QR_MAX);

  // 63 SKU / 109 pcs — long brand-prefixed descs force SKU-only mode
  var lines63 = [];
  var pcs = 0;
  for (var i = 0; i < 63; i++) {
    var q = i < 46 ? 2 : 1; // 46*2 + 17*1 = 92+17 = 109
    pcs += q;
    var sku = "LE" + String(900000 + i).slice(-6);
    lines63.push({
      sku: sku,
      qty: q,
      brand: "PRADA",
      desc:
        "PRADA UNIVERSAL U00" +
        i +
        " BLUE LIP BALM TESTER 3.8G LONG NAME " +
        i,
    });
  }
  assert.equal(lines63.length, 63);
  assert.equal(pcs, 109);
  var text63 = buildPackQrText(meta, lines63, PACK_QR_MAX, utf8ByteLen);
  assert.ok(utf8ByteLen(text63) <= PACK_QR_MAX);
  assert.match(text63, /Total 63 SKU \/ 109 pcs/);
  assert.equal(text63.includes("more"), false);
  // every SKU present; no descriptions (SKU-only — no space after qty)
  for (var j = 0; j < 63; j++) {
    var id = lines63[j].sku;
    assert.match(text63, new RegExp(id + " x" + lines63[j].qty + "(?:\\n|$)"));
    assert.equal(text63.includes("UNIVERSAL"), false);
    assert.equal(text63.includes("PRADA UNIVERSAL"), false);
  }
  // uniform: no mixed desc lines
  assert.equal(/\nLE\d+ x\d+ \S/.test(text63), false);

  // 400 lines — SKU-only still too big → ...+N more
  var lines400 = [];
  for (var k = 0; k < 400; k++) {
    lines400.push({
      sku: "SKU" + String(k).padStart(4, "0"),
      qty: 1,
      brand: "X",
      desc: "X PRODUCT " + k,
    });
  }
  var text400 = buildPackQrText(
    {
      boxNo: "PK-BIG",
      boxSeq: 1,
      boxCount: 1,
      shipTo: "SOME LONG DESTINATION NAME HERE",
      from: "SOME LONG FROM COUNTER NAME",
    },
    lines400,
    PACK_QR_MAX,
    utf8ByteLen
  );
  assert.ok(utf8ByteLen(text400) <= PACK_QR_MAX);
  assert.match(text400, /\.\.\.\+\d+ more/);
  assert.match(text400, /Total 400 SKU \/ 400 pcs/);
  assert.match(text400, /^PK-BIG BOX 1\/1\n/);
});

test("root SOH: pickNewestSohSession + cache freshness + format", () => {
  assert.ok(parseSessionSortMs("02/12/2026") > parseSessionSortMs("01/12/2026"));
  assert.ok(parseSessionSortMs("02/12/2026 14:00") > parseSessionSortMs("02/12/2026 08:00"));
  assert.equal(parseSessionSortMs(""), 0);

  var picked = pickNewestSohSession([
    { sessionNo: "SC-OLD", sohRows: 10, countDate: "01/12/2026", updated: "2026-12-01T10:00:00Z" },
    { sessionNo: "SC-261201-003", sohRows: 543, countDate: "02/12/2026", counterName: "WHS", updated: "2026-12-02T08:00:00Z" },
    { sessionNo: "SC-EMPTY", sohRows: 0, countDate: "03/12/2026" },
    { sessionNo: "SC-DEL", sohRows: 99, countDate: "04/12/2026", deleted: true },
    { sessionNo: "SC-SAME-DAY", sohRows: 20, countDate: "02/12/2026", updated: "2026-12-02T07:00:00Z" },
  ]);
  assert.equal(picked.sessionNo, "SC-261201-003");

  var sameDay = pickNewestSohSession([
    { sessionNo: "SC-A", sohRows: 5, countDate: "02/12/2026", updated: "2026-12-02T07:00:00Z" },
    { sessionNo: "SC-B", sohRows: 5, countDate: "02/12/2026", updated: "2026-12-02T09:00:00Z" },
  ]);
  assert.equal(sameDay.sessionNo, "SC-B");

  assert.equal(pickNewestSohSession([{ sessionNo: "X", sohRows: 0 }]), null);
  assert.equal(pickNewestSohSession([]), null);

  var now = 1_000_000;
  assert.equal(ROOT_SOH_CACHE_MAX_AGE_MS, 10 * 60 * 1000);
  assert.equal(sohCacheIsFresh(now - 60_000, now), true);
  assert.equal(sohCacheIsFresh(now - 11 * 60_000, now), false);
  assert.equal(sohCacheIsFresh(0, now), false);
  assert.equal(sohCacheIsFresh(now - 1000, now, 500), false);

  var load = formatRootPriceCheckSoh({ loading: true });
  assert.equal(load.state, "loading");
  assert.match(load.qtyLine, /กำลังโหลดยอด/);
  assert.equal(formatRootPriceCheckSoh({ hasSessionSoh: false }), null);
  var hit = formatRootPriceCheckSoh({
    hasSessionSoh: true,
    sohRow: { sku: "A", qty: 12 },
    sessionNo: "SC-261201-003",
    counter: "WHS",
    sohAsOf: "02/12/2026",
  });
  assert.equal(hit.state, "found");
  assert.equal(hit.qty, 12);
  assert.equal(hit.qtyLine, "คงเหลือ 12 ชิ้น");
  assert.equal(hit.metaLine, "SC-261201-003 · WHS · ณ 02/12/2026");
  var miss = formatRootPriceCheckSoh({
    hasSessionSoh: true,
    sohRow: null,
    sessionNo: "SC-261201-003",
    counter: "WHS",
    sohAsOf: "02/12/2026",
  });
  assert.equal(miss.state, "missing");
  assert.match(miss.qtyLine, /ไม่อยู่ใน SOH/);

  var slim = slimSessionSohCache(
    {
      ok: true,
      session: {
        sessionNo: "SC-261201-003",
        counterName: "WHS",
        sohAsOf: "02/12/2026",
      },
      soh: [
        { sku: "L3720002", barcode: "3360374507206", qty: 8, desc: "EDT" },
        { sku: "X", qty: 1 },
      ],
      lines: [{ sku: "L3720002", qty: 1 }, { sku: "Y", qty: 2 }],
    },
    12345
  );
  assert.equal(slim.savedAt, 12345);
  assert.equal(slim.sessionNo, "SC-261201-003");
  assert.equal(slim.counter, "WHS");
  assert.equal(slim.sohAsOf, "02/12/2026");
  assert.equal(slim.soh.length, 2);
  assert.equal(slim.lines, undefined);
  assert.equal(slimSessionSohCache({ ok: true, soh: [] }), null);
  assert.equal(slimSessionSohCache({ ok: false, soh: [{ sku: "A", qty: 1 }] }), null);

  // slim keeps sohAsOf + sessionNo from opts when session payload omits them
  var slimFb = slimSessionSohCache(
    { ok: true, session: {}, soh: [{ sku: "A", qty: 1 }] },
    99,
    { sessionNo: "SC-261201-003", sohAsOf: "2/12/26 10:24", counterName: "WHS" }
  );
  assert.equal(slimFb.sessionNo, "SC-261201-003");
  assert.equal(slimFb.sohAsOf, "2/12/26 10:24");
  assert.equal(slimFb.counter, "WHS");

  assert.equal(formatSohAsOfDisplay("2/12/26 10:24"), "02/12/2026 10:24");
  assert.equal(formatSohAsOfDisplay("02/12/2026"), "02/12/2026 00:00");
  assert.equal(formatSohAsOfDisplay("not-a-date"), "not-a-date");
  assert.equal(formatSohAsOfDisplay(""), "");
  assert.equal(formatRootSohFooterLine({ loading: true }), "ยอดคงเหลือ (SOH) กำลังโหลด…");
  assert.equal(formatRootSohFooterLine({}), "ยอดคงเหลือ (SOH) — ยังไม่มีข้อมูล");
  assert.equal(
    formatRootSohFooterLine({ sohAsOf: "2/12/26 10:24", sessionNo: "SC-261201-003" }),
    "ยอดคงเหลือ (SOH) · ณ 02/12/2026 10:24 · SC-261201-003"
  );
});

test("root lookup: zero-strip barcodes, 20-digit keys, URL QR, close matches", () => {
  assert.equal(stripLeadingZerosNumeric("0022548289655"), "22548289655");
  assert.equal(stripLeadingZerosNumeric("0000123"), "123");
  assert.equal(stripLeadingZerosNumeric("ABC"), "ABC");

  var keysStored = barcodeIndexKeys("22548289655");
  assert.ok(keysStored.indexOf("22548289655") >= 0);
  var keysScan = barcodeLookupKeys("0022548289655");
  assert.ok(keysScan.indexOf("22548289655") >= 0);
  // Under 8 digits after strip must not be a product barcode candidate
  assert.equal(isProductCodeCandidate("0000123"), false);
  assert.equal(isProductCodeCandidate("0022548289655"), true);

  var long = "80021351391838002135";
  var longKeys = barcodeIndexKeys(long);
  assert.ok(longKeys.indexOf(long) >= 0);
  assert.ok(longKeys.indexOf("8002135139183") >= 0);
  assert.ok(longKeys.indexOf("1391838002135") >= 0);

  // Index/lookup simulation: stored short form, scan padded
  var idx = Object.create(null);
  barcodeIndexKeys("022548289655").forEach(function (k) {
    idx[k.toUpperCase()] = { sku: "X1", barcode: "022548289655" };
  });
  var hit = null;
  barcodeLookupKeys("0022548289655").forEach(function (k) {
    if (!hit && idx[k.toUpperCase()]) hit = idx[k.toUpperCase()];
  });
  assert.equal(hit.sku, "X1");

  assert.equal(isUrlLikeScan("https://example.com/p/1"), true);
  assert.equal(isUrlLikeScan("L3720002"), false);
  assert.equal(hasProductCodeCandidate(["https://x.com", "p", "qr"]), false);
  assert.equal(hasProductCodeCandidate(["https://x.com", "L3720002"]), true);
  assert.equal(hasProductCodeCandidate(["3360374507206"]), true);

  var cat = [
    { sku: "L3720002", barcode: "3360374507206", all: "3360374507206", name: "ANAIS", brand: "CACHAREL" },
    { sku: "L3720003", barcode: "3360374507207", all: "", name: "NEAR", brand: "CACHAREL" },
    { sku: "S0960303", barcode: "3605971234567", all: "", name: "RALPH", brand: "RL" },
  ];
  var prefix = priceCheckCloseMatches("L372", cat, { limit: 5 });
  assert.ok(prefix.some(function (r) { return r.sku === "L3720002"; }));
  assert.ok(prefix.some(function (r) { return r.sku === "L3720003"; }));
  // edit distance 1 on barcode
  var near = priceCheckCloseMatches("3360374507208", cat, { limit: 5 });
  assert.ok(near.length >= 1);
  assert.ok(near.some(function (r) { return r.sku === "L3720002" || r.sku === "L3720003"; }));

  var im = buildItemMasterIndex([
    ["T3720002", "CACHAREL", "ANAIS", "ANAIS ANAIS EDT 50ML TESTER", "TESTER", "FRAGRANCE", "Active", "3360374507206", "", ""],
  ]);
  var imHit = findInItemMasterIndex(im, "3360374507206");
  assert.equal(imHit.sku, "T3720002");
  assert.equal(imHit.fromMaster, true);
  assert.equal(imHit.type, "TESTER");
  assert.equal(findInItemMasterIndex(im, "00000000"), null);
});

test("priceCheckPriceMode: ask / regular / sale after sale ends", () => {
  assert.equal(priceCheckPriceMode({ rsp: 0, disc: 0 }), "ask");
  assert.equal(priceCheckPriceMode({ rsp: "", disc: null }), "ask");
  // RSP with disc 0 / empty → regular (not ask)
  assert.equal(priceCheckPriceMode({ rsp: 2500, disc: 0, pct: 0 }), "regular");
  assert.equal(priceCheckPriceMode({ rsp: 2500, disc: 2500, pct: 0 }), "regular");
  assert.equal(priceCheckPriceMode({ rsp: 2500, disc: 2600, pct: 0 }), "regular");
  assert.equal(priceCheckPriceMode({ rsp: 2500, disc: 800, pct: 0 }), "regular");
  // Real discount
  assert.equal(priceCheckPriceMode({ rsp: 2500, disc: 800, pct: 0.68 }), "sale");
  assert.equal(priceCheckPriceMode({ rsp: 2500, disc: 800, pct: 68 }), "sale");
  assert.equal(priceCheckPrimaryAmount({ rsp: 2500, disc: 2500, pct: 0 }), 2500);
  assert.equal(priceCheckPrimaryAmount({ rsp: 2500, disc: 0, pct: 0 }), 2500);
  assert.equal(priceCheckPrimaryAmount({ rsp: 2500, disc: 800, pct: 0.68 }), 800);
  assert.equal(priceCheckPrimaryAmount({ rsp: 0, disc: 0 }), 0);
});
