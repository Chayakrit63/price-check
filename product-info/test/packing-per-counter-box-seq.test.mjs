import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  VERSION as CORE_VERSION,
  PACK_BOX_NO_RE,
  isPackBoxNo,
  parsePackScan,
  parsePackBoxDeepLink,
  packingCounterBaseTag,
  packingResolveCounterTags,
  buildPackQrText,
  normalizeBarcode,
} from "../lib/catalog-core.mjs";
import {
  scWedgeBurstInitial,
  scWedgeBurstHandleKey,
  scWedgeTerminatorCommit,
} from "../lib/sc-scan-wedge.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HTML = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const ROOT_HTML = fs.readFileSync(path.join(__dirname, "..", "..", "index.html"), "utf8");
const MIGRATION_015 = fs.readFileSync(
  path.join(
    __dirname,
    "..",
    "supabase",
    "migrations",
    "20261228040000_packing_015_per_counter_box_seq.sql"
  ),
  "utf8"
);

test("packing-per-counter-box-seq: VERSION lockstep 20261231b", () => {
  assert.equal(CORE_VERSION, "20261231b");
  assert.match(HTML, /var APP_VER="20261231b";/);
  assert.match(ROOT_HTML, /var APP_VER="20261231b";/);
});

test("isPackBoxNo & parsePackScan: legacy PK-YYMMDD-### backward compatibility", () => {
  assert.equal(isPackBoxNo("PK-261228-001"), true);
  assert.equal(isPackBoxNo("PK-261228-1234"), true);
  assert.equal(isPackBoxNo("pk-261228-006"), true);

  assert.deepEqual(parsePackScan("PK-261228-001"), {
    boxNo: "PK-261228-001",
    boxSeq: 0,
    boxCount: 0,
  });
  assert.deepEqual(parsePackScan("\uFEFFpk-261228-006 BOX 2/3\nTo: Warehouse\nFrom: WHS"), {
    boxNo: "PK-261228-006",
    boxSeq: 2,
    boxCount: 3,
  });
  // Camera stripBarcodeRaw removes whitespace from QR text
  assert.deepEqual(parsePackScan("PK-261228-006BOX2/3To:Warehouse"), {
    boxNo: "PK-261228-006",
    boxSeq: 2,
    boxCount: 3,
  });
});

test("isPackBoxNo & parsePackScan: new per-counter PK-<TAG>-YYMMDD-### formats", () => {
  const validBoxes = [
    "PK-CLPD-261228-001",
    "PK-HQPR-261228-001",
    "PK-001-261228-001",
    "PK-DRV-261228-002",
    "PK-CLOM78-261228-001",
    "PK-CLOM149-261228-015",
    "PK-HQAP138-261228-003",
    "PK-X445D5-261228-001",
    "PK-GEN-261228-001",
    "PK-CLPD-261228-1000",
  ];
  for (const boxNo of validBoxes) {
    assert.equal(isPackBoxNo(boxNo), true, "expected valid: " + boxNo);
    assert.equal(PACK_BOX_NO_RE.test(boxNo), true);
    assert.deepEqual(parsePackScan(boxNo), { boxNo, boxSeq: 0, boxCount: 0 });
    assert.deepEqual(parsePackScan(boxNo.toLowerCase() + " BOX 2/4\nTo: WH"), {
      boxNo,
      boxSeq: 2,
      boxCount: 4,
    });
  }

  // Reject invalid formats
  for (const bad of [
    "",
    "SC-261228-001",
    "PK-261228-01",
    "PK-A-261228-001",
    "PK-CL-PD-261228-001",
    "PK-CLPD-261228-001XYZ",
    "PK-ABCDEFGHIJKLM-261228-001",
  ]) {
    assert.equal(isPackBoxNo(bad), false, "expected invalid: " + bad);
    assert.equal(parsePackScan(bad), null, "expected null parse: " + bad);
  }
});

test("QR label round-trip (direct + camera normalizeBarcode + USB wedge) for per-counter boxNo", () => {
  const qrText = buildPackQrText(
    {
      boxNo: "PK-CLPD-261228-001",
      boxSeq: 2,
      boxCount: 3,
      shipTo: "Warehouse",
      from: "CENTRAL CHIDLOM - PRADA",
      refNo: "GRF-1001",
    },
    [{ sku: "1020402", desc: "PRADA PARADOXE 90ML", qty: 4 }]
  );
  assert.match(qrText, /^PK-CLPD-261228-001 BOX 2\/3\n/);
  assert.deepEqual(parsePackScan(qrText), {
    boxNo: "PK-CLPD-261228-001",
    boxSeq: 2,
    boxCount: 3,
  });

  // Camera live scan normalizes whitespace before passing to parsePackScan
  const camNorm = normalizeBarcode(qrText, { format: "qr_code" });
  assert.equal(camNorm.ok, true);
  assert.deepEqual(parsePackScan(camNorm.text), {
    boxNo: "PK-CLPD-261228-001",
    boxSeq: 2,
    boxCount: 3,
  });

  // Camera Code128 barcode scan of bare boxNo
  const camCode128 = normalizeBarcode("PK-CLOM149-261228-007", { format: "code_128" });
  assert.equal(camCode128.ok, true);
  assert.deepEqual(parsePackScan(camCode128.text), {
    boxNo: "PK-CLOM149-261228-007",
    boxSeq: 0,
    boxCount: 0,
  });

  // Laptop USB keyboard-wedge scan of per-counter boxNo barcode
  let buf = scWedgeBurstInitial();
  let t = 5000;
  const code = "PK-CLOM149-261228-007";
  for (let i = 0; i < code.length; i++) {
    buf = scWedgeBurstHandleKey(buf, code[i], t + i * 10).state;
  }
  const term = scWedgeTerminatorCommit(buf, "Enter", t + code.length * 10);
  assert.equal(term.commit, true);
  assert.deepEqual(parsePackScan(term.text), {
    boxNo: "PK-CLOM149-261228-007",
    boxSeq: 0,
    boxCount: 0,
  });
});

test("parsePackBoxDeepLink: supports legacy and per-counter ?box= URLs", () => {
  assert.equal(parsePackBoxDeepLink("?box=PK-261228-001"), "PK-261228-001");
  assert.equal(parsePackBoxDeepLink("?box=PK-CLPD-261228-001"), "PK-CLPD-261228-001");
  assert.equal(
    parsePackBoxDeepLink("?tab=pack&box=pk-clom78-261228-003&ref=1"),
    "PK-CLOM78-261228-003"
  );
  assert.equal(parsePackBoxDeepLink("?box=PK-001-261228-010"), "PK-001-261228-010");
  assert.equal(parsePackBoxDeepLink("?box=not-a-box"), "");
  assert.equal(parsePackBoxDeepLink("?foo=bar"), "");
  assert.equal(parsePackBoxDeepLink(""), "");
});

test("duplicate counters.code handling: zero collisions across shared codes & suffixes", () => {
  assert.equal(packingCounterBaseTag("CC002-CLPD"), "CLPD");
  assert.equal(packingCounterBaseTag("CS004-HQPR"), "HQPR");
  assert.equal(packingCounterBaseTag("001"), "001");
  assert.equal(packingCounterBaseTag("060-MMHOLIDAY"), "MMHOLI");

  const sampleCounters = [
    { id: 77, code: "CC002-CLPD", name: "CENTRAL CHIDLOM - PRADA" },
    { id: 134, code: "CS004-HQPR", name: "SIAM PARAGON - PRADA" },
    { id: 303, code: "001", name: "PRESTIGE PRODUCTS : 001 WHS" },
    { id: 121, code: "CD005-DRV", name: "GAYSORN - DR. VRANJES" },
    // Shared CC002-CLOM counters
    { id: 78, code: "CC002-CLOM", name: "CENTRAL CHIDLOM - NICHE ADP" },
    { id: 80, code: "CC002-CLOM", name: "CENTRAL CHIDLOM - MULTI BRAND" },
    { id: 81, code: "CC002-CLOM", name: "CENTRAL CHIDLOM - DR. VRANJES" },
    { id: 82, code: "CC002-CLOM", name: "CENTRAL CHIDLOM - NISHANE" },
    { id: 149, code: "CC002-CLOM", name: "CENTRAL CHIDLOM - NICHE" },
    // Cross-prefix shared suffix HQAP (Emporium CC001 vs Paragon CS004)
    { id: 107, code: "CC001-HQAP", name: "EMPORIUM - NICHE ADP" },
    { id: 131, code: "CS004-HQAP", name: "SIAM PARAGON - MAISON MARGIELA" },
    { id: 138, code: "CS004-HQAP", name: "SIAM PARAGON - MFK" },
    // Hypothetical duplicate numeric code
    { id: 401, code: "999", name: "POPUP A" },
    { id: 402, code: "999", name: "POPUP B" },
    // Legacy duplicate counter name (lowest id wins deterministically)
    { id: 150, code: "PRO-RAM", name: "SPARE" },
    { id: 301, code: "060", name: "SPARE" },
  ];

  const tags = packingResolveCounterTags(sampleCounters);
  assert.equal(tags["central chidlom - prada"], "CLPD");
  assert.equal(tags["siam paragon - prada"], "HQPR");
  assert.equal(tags["prestige products : 001 whs"], "001");
  assert.equal(tags["gaysorn - dr. vranjes"], "DRV");

  // All 5 CC002-CLOM counters get distinct deterministic tags
  const clomTags = [
    tags["central chidlom - niche adp"],
    tags["central chidlom - multi brand"],
    tags["central chidlom - dr. vranjes"],
    tags["central chidlom - nishane"],
    tags["central chidlom - niche"],
  ];
  assert.deepEqual(clomTags, ["CLOM78", "CLOM80", "CLOM81", "CLOM82", "CLOM149"]);

  // Cross-prefix HQAP counters never collide
  assert.equal(tags["emporium - niche adp"], "HQAP107");
  assert.equal(tags["siam paragon - maison margiela"], "HQAP131");
  assert.equal(tags["siam paragon - mfk"], "HQAP138");

  // Duplicate numeric code inserts 'C' separator
  assert.equal(tags["popup a"], "999C401");
  assert.equal(tags["popup b"], "999C402");

  // Duplicate legacy name uses lowest id (150 -> PRO-RAM -> RAM)
  assert.equal(tags["spare"], "RAM");

  // Global uniqueness across every resolved counter key & valid boxNo shape
  const allTags = Object.values(tags);
  assert.equal(new Set(allTags).size, allTags.length);
  for (const tag of allTags) {
    assert.match(tag, /^[A-Z0-9]{2,12}$/);
    const boxNo = "PK-" + tag + "-261228-001";
    assert.equal(isPackBoxNo(boxNo), true);
    assert.deepEqual(parsePackScan(boxNo), { boxNo, boxSeq: 0, boxCount: 0 });
  }
});

test("product-info/index.html wires CatalogCore parsePackScan, deep-link, and compact label layout", () => {
  assert.match(HTML, /function parsePackScan\(text\)\{[\s\S]*?CatalogCore\.parsePackScan\(text\)/);
  assert.match(
    HTML,
    /PK-\(\?:\\\[A-Z0-9\\\]\{2,12\}-\)\?|PK-\(\?:\[A-Z0-9\]\{2,12\}-\)\?\\d\{6\}-\\d\{3,\}/
  );
  assert.match(HTML, /CatalogCore\.parsePackBoxDeepLink\(location\.search\|\|""\)/);
  assert.match(HTML, /\.lb-no\.lb-no-long\{font-size:calc\(var\(--no\) \* \.85\)\}/);
  assert.match(HTML, /var moduleMm=no\.length>16\?0\.22:0\.25/);
});

test("SQL migration packing_015: schema, constraints, RLS, concurrency locks, and RPC updates", () => {
  // Widens boxes_box_no_check idempotently to accept legacy + per-counter formats
  assert.match(MIGRATION_015, /drop constraint if exists boxes_box_no_check/i);
  assert.match(
    MIGRATION_015,
    /check\s*\(box_no\s*~\s*'\^PK-\(\[A-Z0-9\]\{2,12\}-\)\?\[0-9\]\{6\}-\[0-9\]\{3,\}\$'\)/i
  );

  // Creates helper tables with RLS + deny-all policies
  assert.match(MIGRATION_015, /create table if not exists public\.pack_counter_tags/i);
  assert.match(MIGRATION_015, /create table if not exists public\.pack_counter_day_seq/i);
  assert.match(MIGRATION_015, /alter table public\.pack_counter_tags enable row level security/i);
  assert.match(MIGRATION_015, /alter table public\.pack_counter_day_seq enable row level security/i);
  assert.match(
    MIGRATION_015,
    /revoke all on table public\.pack_counter_tags from public, anon, authenticated/i
  );
  assert.match(
    MIGRATION_015,
    /revoke all on table public\.pack_counter_day_seq from public, anon, authenticated/i
  );

  // Internal helpers + concurrency safety
  assert.match(MIGRATION_015, /create or replace function pk_internal\.counter_base_tag/i);
  assert.match(MIGRATION_015, /create or replace function pk_internal\.resolve_counter_tag/i);
  assert.match(MIGRATION_015, /create or replace function pk_internal\.next_box_no_for_counter/i);
  assert.match(MIGRATION_015, /pg_advisory_xact_lock\(/i);
  assert.match(MIGRATION_015, /on conflict \(day, counter_tag\)\s+do update set last_seq/i);
  assert.match(MIGRATION_015, /Asia\/Bangkok/);

  // Both new_box and save_box updated with grants preserved
  assert.match(MIGRATION_015, /create or replace function public\.new_box\(/i);
  assert.match(MIGRATION_015, /create or replace function public\.save_box\(/i);
  assert.match(MIGRATION_015, /pk_internal\.next_box_no_for_counter\(v_from\)/i);
  assert.match(
    MIGRATION_015,
    /grant execute on function public\.new_box\(jsonb\) to anon, authenticated/i
  );
  assert.match(
    MIGRATION_015,
    /grant execute on function public\.save_box\(jsonb, integer, text, text\) to anon, authenticated/i
  );
  assert.match(
    MIGRATION_015,
    /revoke all on function pk_internal\.next_box_no_for_counter\(text, timestamptz\) from public, anon, authenticated/i
  );
});
