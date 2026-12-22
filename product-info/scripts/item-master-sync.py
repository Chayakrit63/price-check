#!/usr/bin/env python3
"""
Item Master (.xlsm / .xlsx / .csv) validator, diff tool, backup exporter, and batch generator.

Read-only by default — never writes to Supabase and contains NO secret keys.
Only the public publishable key is used when reading --baseline supabase via get_item_master.
"""

from __future__ import annotations

import argparse
from collections import Counter
import csv
from datetime import datetime
import hashlib
import json
import os
import re
import sys
import tempfile
import urllib.request
import uuid
import xml.etree.ElementTree as ET
import zipfile

DEFAULT_BACKUP_DIR = os.path.join(
    os.path.expanduser("~"), ".cache", "price-check", "item-master-backups"
)

COLS = [
    "SKU",
    "Brand",
    "Brandline",
    "Description",
    "Group",
    "Category",
    "Availability",
    "EAN1",
    "EAN2",
    "EAN3",
]

HEADER_ALIASES = {
    "sku": 0,
    "no.": 0,
    "no": 0,
    "item no": 0,
    "itemno": 0,
    "brand": 1,
    "brand name": 1,
    "brandline": 2,
    "brandline name": 2,
    "line": 2,
    "description": 3,
    "desc": 3,
    "item description": 3,
    "itemdescription": 3,
    "group": 4,
    "gen. prod. posting group": 4,
    "gen prod posting group": 4,
    "category": 5,
    "cat": 5,
    "availability": 6,
    "status": 6,
    "ean1": 7,
    "ean code1": 7,
    "ean code 1": 7,
    "barcode 1": 7,
    "barcode1": 7,
    "ean2": 8,
    "ean code2": 8,
    "ean code 2": 8,
    "barcode 2": 8,
    "barcode2": 8,
    "ean3": 9,
    "ean code3": 9,
    "ean code 3": 9,
    "barcode 3": 9,
    "barcode3": 9,
}

DEFAULT_APPSCRIPT_URL = (
    "https://script.google.com/macros/s/"
    "AKfycbwk305ikcfnVjLh4JbCRdgKUZI2W5FDYt0rxt1aQqF0IhrQgtLKO_3Ggg5gXePFEg/exec?api=catalog"
)
DEFAULT_SUPABASE_URL = "https://jvuelhfekapjvjroxeby.supabase.co"
# Public publishable key only (read-only RPC get_item_master) — never a secret key.
DEFAULT_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_NBXwUoA-UXQXRRxvQTUXaw_V8A36SRI"

_LEADING_APOSTROPHE_RE = re.compile(r"^['\u2018\u2019]+")
_COL_RE = re.compile(r"^([A-Z]+)")
_SCI_EAN_RE = re.compile(r"^[+-]?\d+(?:\.\d+)?[eE][+-]?\d+$")
_MAIN_NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
_REL_NS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"


def clean_text(val: object) -> str:
    s = "" if val is None else str(val)
    return _LEADING_APOSTROPHE_RE.sub("", s).strip()


def normalize_header(h: object) -> str:
    return re.sub(r"\s+", " ", clean_text(h).lower())


def col_index_from_ref(ref: str) -> int:
    m = _COL_RE.match(ref or "")
    if not m:
        return 0
    idx = 0
    for ch in m.group(1):
        idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return idx - 1


def map_header_row(header: list[str]) -> dict[int, int]:
    """Map source column index -> canonical COLS index (0..9)."""
    mapping: dict[int, int] = {}
    used_targets: set[int] = set()
    for src_i, raw in enumerate(header):
        norm = normalize_header(raw)
        if norm in HEADER_ALIASES:
            tgt = HEADER_ALIASES[norm]
            if tgt not in used_targets:
                mapping[src_i] = tgt
                used_targets.add(tgt)
    return mapping


def _load_shared_strings(zf: zipfile.ZipFile) -> list[str]:
    if "xl/sharedStrings.xml" not in zf.namelist():
        return []
    sst: list[str] = []
    with zf.open("xl/sharedStrings.xml") as f:
        for _ev, elem in ET.iterparse(f, events=("end",)):
            if elem.tag.endswith("}si"):
                sst.append("".join(t.text or "" for t in elem.iter() if t.tag.endswith("}t")))
                elem.clear()
    return sst


def _read_cell_value(cell: ET.Element, sst: list[str]) -> str:
    t = cell.attrib.get("t", "")
    if t == "s":
        v = cell.find(f"{_MAIN_NS}v")
        if v is not None and v.text is not None:
            idx = int(v.text)
            if 0 <= idx < len(sst):
                return sst[idx]
        return ""
    if t == "inlineStr":
        return "".join(x.text or "" for x in cell.iter() if x.tag.endswith("}t"))
    v = cell.find(f"{_MAIN_NS}v")
    if v is not None and v.text is not None:
        return v.text
    return ""


def _list_workbook_sheets(zf: zipfile.ZipFile) -> list[tuple[str, str]]:
    wb = ET.fromstring(zf.read("xl/workbook.xml"))
    rels = ET.fromstring(zf.read("xl/_rels/workbook.xml.rels"))
    rel_map = {el.attrib["Id"]: el.attrib["Target"] for el in rels}
    sheets: list[tuple[str, str]] = []
    for sh in wb.findall(f".//{_MAIN_NS}sheets/{_MAIN_NS}sheet"):
        name = sh.attrib["name"]
        rid = sh.attrib[f"{_REL_NS}id"]
        target = rel_map.get(rid, "")
        full = target if target.startswith("xl/") else "xl/" + target.lstrip("/")
        sheets.append((name, full))
    return sheets


def _read_sheet_rows(zf: zipfile.ZipFile, sheet_path: str, sst: list[str], limit: int = 0) -> list[list[str]]:
    rows: list[list[str]] = []
    with zf.open(sheet_path) as f:
        for _ev, elem in ET.iterparse(f, events=("end",)):
            if elem.tag.endswith("}row"):
                cells: dict[int, str] = {}
                max_c = -1
                for c in elem:
                    if not c.tag.endswith("}c"):
                        continue
                    ci = col_index_from_ref(c.attrib.get("r", ""))
                    cells[ci] = _read_cell_value(c, sst)
                    if ci > max_c:
                        max_c = ci
                if max_c >= 0:
                    rows.append([cells.get(i, "") for i in range(max_c + 1)])
                else:
                    rows.append([])
                elem.clear()
                if limit and len(rows) >= limit:
                    break
    return rows


def load_source_rows(path: str, sheet_name: str | None = None) -> tuple[str, list[str], list[list[str]]]:
    ext = os.path.splitext(path)[1].lower()
    if ext == ".csv":
        with open(path, "r", encoding="utf-8-sig", newline="") as f:
            raw_rows = list(csv.reader(f))
        if not raw_rows:
            raise ValueError("CSV file is empty")
        return "CSV", raw_rows[0], raw_rows[1:]

    if ext in (".xlsx", ".xlsm"):
        with zipfile.ZipFile(path, "r") as zf:
            sheets = _list_workbook_sheets(zf)
            if not sheets:
                raise ValueError("Workbook has no sheets")
            sst = _load_shared_strings(zf)
            chosen: tuple[str, str] | None = None
            if sheet_name:
                want = sheet_name.strip().lower()
                for sh in sheets:
                    if sh[0].strip().lower() == want:
                        chosen = sh
                        break
                if chosen is None:
                    raise ValueError(f"Sheet {sheet_name!r} not found. Available: {[s[0] for s in sheets]}")
            else:
                # Prefer 'Master' sheet (case-insensitive), else first sheet with SKU header.
                for sh in sheets:
                    if sh[0].strip().lower() == "master":
                        chosen = sh
                        break
                if chosen is None:
                    for sh in sheets:
                        head_rows = _read_sheet_rows(zf, sh[1], sst, limit=1)
                        if head_rows:
                            m = map_header_row(head_rows[0])
                            if 0 in m.values():
                                chosen = sh
                                break
                if chosen is None:
                    chosen = sheets[0]

            raw_rows = _read_sheet_rows(zf, chosen[1], sst)
            if not raw_rows:
                raise ValueError(f"Sheet {chosen[0]!r} is empty")
            return chosen[0], raw_rows[0], raw_rows[1:]

    raise ValueError(f"Unsupported file type: {ext} (expected .xlsm, .xlsx, or .csv)")


def normalize_source_rows(header: list[str], data_rows: list[list[str]]) -> dict:
    col_map = map_header_row(header)
    if 0 not in col_map.values():
        raise ValueError(f"Could not find SKU column in header: {header!r}")

    active: dict[str, list[str]] = {}
    discontinued: dict[str, list[str]] = {}
    empty_skus = 0
    duplicates: list[dict] = []
    seen_rows: dict[str, list[str]] = {}
    sci_eans: list[tuple[str, str, str]] = []
    availability_counts: Counter[str] = Counter()
    row_col_anomalies = 0

    expected_cols = len(header)
    for row_num, raw in enumerate(data_rows, start=2):
        rec = [""] * 10
        non_empty = False
        for src_i, tgt_i in col_map.items():
            if src_i < len(raw):
                val = clean_text(raw[src_i])
                if val:
                    non_empty = True
                rec[tgt_i] = val
        if not non_empty:
            continue

        if expected_cols >= 7 and len(raw) < 5:
            row_col_anomalies += 1

        sku = rec[0]
        if not sku:
            empty_skus += 1
            continue

        for ei, col_label in ((7, "EAN1"), (8, "EAN2"), (9, "EAN3")):
            if rec[ei] and _SCI_EAN_RE.match(rec[ei]):
                sci_eans.append((sku, col_label, rec[ei]))

        sku_key = sku.upper()
        if sku_key in seen_rows:
            duplicates.append(
                {
                    "row": row_num,
                    "sku": sku,
                    "prev": seen_rows[sku_key],
                    "curr": rec,
                    "conflict": seen_rows[sku_key] != rec,
                }
            )
        seen_rows[sku_key] = rec

        av = rec[6]
        availability_counts[av or "(blank)"] += 1
        if av.lower() == "discontinued":
            discontinued[sku_key] = rec
            # Last row wins: if an earlier row was active, remove it from active.
            active.pop(sku_key, None)
        else:
            active[sku_key] = rec
            discontinued.pop(sku_key, None)

    return {
        "col_map": col_map,
        "active": active,
        "discontinued": discontinued,
        "empty_skus": empty_skus,
        "duplicates": duplicates,
        "sci_eans": sci_eans,
        "availability_counts": dict(availability_counts),
        "row_col_anomalies": row_col_anomalies,
    }


def pad10(row: list) -> list[str]:
    return [clean_text(row[i] if i < len(row) else "") for i in range(10)]


def compact_row(row: list[str]) -> list[str]:
    out = pad10(row)
    while len(out) > 7 and out[-1] == "":
        out.pop()
    return out


def fetch_baseline(mode: str, baseline_file: str | None = None, supabase_url: str = DEFAULT_SUPABASE_URL, appscript_url: str = DEFAULT_APPSCRIPT_URL) -> dict[str, list[str]]:
    if mode == "none":
        return {}
    if mode == "file":
        if not baseline_file:
            raise ValueError("--baseline-file is required when --baseline file")
        with open(baseline_file, "r", encoding="utf-8") as f:
            data = json.load(f)
    elif mode == "appscript":
        req = urllib.request.Request(appscript_url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=30) as r:
            data = json.loads(r.read().decode("utf-8"))
    elif mode == "supabase":
        url = supabase_url.rstrip("/") + "/rest/v1/rpc/get_item_master"
        req = urllib.request.Request(
            url,
            data=b"{}",
            headers={
                "Content-Type": "application/json",
                "apikey": DEFAULT_SUPABASE_PUBLISHABLE_KEY,
                "Authorization": "Bearer " + DEFAULT_SUPABASE_PUBLISHABLE_KEY,
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=30) as r:
            data = json.loads(r.read().decode("utf-8"))
        if data.get("ok") is False:
            raise RuntimeError(f"Supabase get_item_master error: {data.get('error')}")
    else:
        raise ValueError(f"Unknown baseline mode: {mode}")

    rows = data.get("rows") or []
    out: dict[str, list[str]] = {}
    for row in rows:
        p = pad10(row)
        if p[0]:
            out[p[0].upper()] = p
    return out


def fetch_backup_snapshot(
    source: str,
    backup_file: str | None,
    supabase_url: str,
    appscript_url: str,
) -> tuple[str, dict[str, list[str]]]:
    """Fetch a backup snapshot when --baseline none is used."""
    if source == "auto":
        try:
            sb = fetch_baseline("supabase", None, supabase_url, appscript_url)
            if sb:
                return "supabase", sb
        except Exception:
            pass
        return "appscript", fetch_baseline("appscript", None, supabase_url, appscript_url)
    return source, fetch_baseline(source, backup_file, supabase_url, appscript_url)


def compute_diff(incoming_active: dict[str, list[str]], incoming_disc: dict[str, list[str]], baseline: dict[str, list[str]]) -> dict:
    added: list[str] = []
    updated: list[tuple[str, list[tuple[str, str, str]]]] = []
    unchanged = 0
    absent_from_file: list[str] = []
    became_discontinued: list[str] = []

    for k in sorted(incoming_active):
        if k not in baseline:
            added.append(k)
        elif incoming_active[k] != baseline[k]:
            diffs = [
                (COLS[i], baseline[k][i], incoming_active[k][i])
                for i in range(10)
                if incoming_active[k][i] != baseline[k][i]
            ]
            updated.append((k, diffs))
        else:
            unchanged += 1

    for k in sorted(baseline):
        if k not in incoming_active:
            absent_from_file.append(k)
            if k in incoming_disc:
                became_discontinued.append(k)

    return {
        "added": added,
        "updated": updated,
        "unchanged": unchanged,
        "absent_from_file": absent_from_file,
        "became_discontinued": became_discontinued,
    }


def make_unique_backup_path(target_dir: str, backup_label: str) -> str:
    """Return a collision-resistant backup CSV path with microseconds + random hex."""
    ts = datetime.now().strftime("%Y%m%d_%H%M%S_%f")
    rand = uuid.uuid4().hex[:6]
    return os.path.join(target_dir, f"item_master_backup_{backup_label}_{ts}_{rand}.csv")


def write_backup_csv(baseline: dict[str, list[str]], out_path: str) -> tuple[int, str]:
    parent = os.path.dirname(os.path.abspath(out_path))
    if parent:
        os.makedirs(parent, exist_ok=True)
    # O_CREAT | O_EXCL guarantees an existing backup file is never overwritten.
    fd = os.open(out_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
    with os.fdopen(fd, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(COLS)
        for k in sorted(baseline):
            w.writerow(baseline[k])
    h = hashlib.sha256()
    with open(out_path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return len(baseline), h.hexdigest()


def apply_overrides(active: dict[str, list[str]], override_path: str) -> list[str]:
    """Apply auditable in-memory field overrides from JSON without modifying the source Excel file."""
    with open(override_path, "r", encoding="utf-8") as f:
        raw = json.load(f)
    if not isinstance(raw, dict):
        raise ValueError("Override file must be a JSON object mapping SKU -> {column: value}")

    col_lookup = {c.lower(): idx for idx, c in enumerate(COLS) if idx > 0}
    logs: list[str] = []
    for raw_sku, changes in sorted(raw.items()):
        sku_key = clean_text(raw_sku).upper()
        if not sku_key or sku_key not in active:
            raise ValueError(f"Override SKU {raw_sku!r} not found in Active/WSL rows")
        if not isinstance(changes, dict):
            raise ValueError(f"Override entry for SKU {raw_sku!r} must be a JSON object")
        row = list(active[sku_key])
        parts: list[str] = []
        for raw_col, raw_val in changes.items():
            ck = clean_text(raw_col).lower()
            if ck not in col_lookup:
                raise ValueError(
                    f"Invalid override column {raw_col!r} for SKU {raw_sku!r} "
                    f"(allowed: {COLS[1:]})"
                )
            ci = col_lookup[ck]
            old_val = row[ci]
            new_val = clean_text(raw_val)
            row[ci] = new_val
            parts.append(f"{COLS[ci]} {old_val!r} -> {new_val!r}")
        active[sku_key] = row
        logs.append(f"  * {row[0]}: " + "; ".join(parts))
    return logs


def emit_batches(rows: list[list[str]], out_dir: str, batch_size: int, source_note: str) -> list[str]:
    os.makedirs(out_dir, exist_ok=True)
    files: list[str] = []
    if not rows:
        return files
    chunks = [rows[i : i + batch_size] for i in range(0, len(rows), batch_size)]
    total = len(chunks)
    for idx, chunk in enumerate(chunks, start=1):
        fname = os.path.join(out_dir, f"batch_{idx:03d}.json")
        payload = {
            "rows": [compact_row(r) for r in chunk],
            "source_note": source_note,
        }
        with open(fname, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
        files.append(fname)
    return files


def _build_synthetic_xlsm(path: str) -> None:
    """Create a minimal valid .xlsm archive with Check + Master sheets for --self-test."""
    shared = [
        "No.",
        "Brand Name",
        "Brandline Name",
        "Description",
        "Gen. Prod. Posting Group",
        "EAN Code1",
        "EAN Code2",
        "EAN Code3",
        "Availability",
        "Category",
        "SKU1",
        "BRAND A",
        "LINE 1",
        "ITEM ONE",
        "STOCK",
        "'0012345678901",
        "Active",
        "EDP",
        "SKU2",
        "ITEM TWO",
        "TESTER",
        "1.23456789012E+12",
        "Whilest Stock Last",
        "EDT",
        "SKU3",
        "ITEM THREE DISC",
        "Discontinued",
        "SKU4",
        "ITEM FOUR DUP",
    ]

    def si_xml(s: str) -> str:
        esc = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
        return f"<si><t>{esc}</t></si>"

    sst_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="{len(shared)}" uniqueCount="{len(shared)}">'
        + "".join(si_xml(s) for s in shared)
        + "</sst>"
    )
    wb_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        "<sheets>"
        '<sheet name="Check" sheetId="1" r:id="rId1"/>'
        '<sheet name="Master" sheetId="2" r:id="rId2"/>'
        "</sheets></workbook>"
    )
    rels_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>'
        "</Relationships>"
    )

    def make_row(rnum: int, vals: list[int | None]) -> str:
        cols = "ABCDEFGHIJ"
        cells = []
        for i, si in enumerate(vals):
            if si is None:
                continue
            cells.append(f'<c r="{cols[i]}{rnum}" t="s"><v>{si}</v></c>')
        return f'<row r="{rnum}">' + "".join(cells) + "</row>"

    sheet1 = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
        "<row r=\"1\"><c r=\"A1\" t=\"s\"><v>0</v></c></row>"
        "</sheetData></worksheet>"
    )
    sheet2 = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
        + make_row(1, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
        + make_row(2, [10, 11, 12, 13, 14, 15, None, None, 16, 17])
        + make_row(3, [18, 11, 12, 19, 20, 21, None, None, 22, 23])
        + make_row(4, [24, 11, 12, 25, 14, None, None, None, 26, 17])
        + make_row(5, [27, 11, 12, 28, 14, None, None, None, 16, 17])
        + make_row(6, [27, 11, 12, 13, 14, None, None, None, 16, 17])  # conflicting dup
        + "</sheetData></worksheet>"
    )
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("xl/workbook.xml", wb_xml)
        zf.writestr("xl/_rels/workbook.xml.rels", rels_xml)
        zf.writestr("xl/sharedStrings.xml", sst_xml)
        zf.writestr("xl/worksheets/sheet1.xml", sheet1)
        zf.writestr("xl/worksheets/sheet2.xml", sheet2)


def run_self_test() -> int:
    with tempfile.TemporaryDirectory() as tmp:
        xlsm = os.path.join(tmp, "sample.xlsm")
        _build_synthetic_xlsm(xlsm)
        sh_name, header, data_rows = load_source_rows(xlsm)
        assert sh_name == "Master", f"expected Master, got {sh_name}"
        parsed = normalize_source_rows(header, data_rows)
        assert parsed["active"]["SKU1"][7] == "0012345678901", "leading apostrophe should strip & keep leading zero"
        assert "SKU3" in parsed["discontinued"] and "SKU3" not in parsed["active"]
        assert len(parsed["duplicates"]) == 1 and parsed["duplicates"][0]["conflict"] is True
        assert len(parsed["sci_eans"]) == 1 and parsed["sci_eans"][0][0] == "SKU2"
        assert parsed["active"]["SKU4"][3] == "ITEM ONE", "last duplicate row wins"

        baseline = {
            "SKU1": ["SKU1", "BRAND A", "LINE 1", "ITEM ONE", "STOCK", "EDP", "Active", "0012345678901", "", ""],
            "SKU3": ["SKU3", "BRAND A", "LINE 1", "ITEM THREE", "STOCK", "EDP", "Active", "", "", ""],
            "OLD9": ["OLD9", "BRAND X", "LINE X", "OLD ITEM", "STOCK", "EDT", "Active", "", "", ""],
        }
        diff = compute_diff(parsed["active"], parsed["discontinued"], baseline)
        assert diff["added"] == ["SKU2", "SKU4"]
        assert diff["unchanged"] == 1
        assert diff["absent_from_file"] == ["OLD9", "SKU3"]
        assert diff["became_discontinued"] == ["SKU3"]

        # Backup CSV round-trip
        backup_csv = os.path.join(tmp, "backup.csv")
        cnt, digest = write_backup_csv(baseline, backup_csv)
        assert cnt == 3 and len(digest) == 64
        bsh, bhead, brows = load_source_rows(backup_csv)
        assert bsh == "CSV"
        bparsed = normalize_source_rows(bhead, brows)
        assert bparsed["active"]["SKU1"][7] == "0012345678901"

        # Batch emission: rows + source_note only (SQL auto-bumps version monotonically)
        batch_dir = os.path.join(tmp, "batches")
        files = emit_batches(
            [parsed["active"][k] for k in sorted(parsed["active"])],
            batch_dir,
            batch_size=2,
            source_note="self-test",
        )
        assert len(files) == 2
        with open(files[0], "r", encoding="utf-8") as f:
            b1 = json.load(f)
        with open(files[1], "r", encoding="utf-8") as f:
            b2 = json.load(f)
        assert "bump_version" not in b1 and len(b1["rows"]) == 2
        assert "bump_version" not in b2 and len(b2["rows"]) == 1

        # Automatic backup CSV creation (without --backup-out) & --no-backup guard
        base_json = os.path.join(tmp, "baseline.json")
        with open(base_json, "w", encoding="utf-8") as f:
            json.dump({"rows": [baseline[k] for k in sorted(baseline)]}, f)
        auto_bdir = os.path.join(tmp, "auto_backups")
        rc_auto = main([xlsm, "--baseline", "file", "--baseline-file", base_json, "--backup-dir", auto_bdir])
        assert rc_auto == 0
        assert any(n.startswith("item_master_backup_file_") and n.endswith(".csv") for n in os.listdir(auto_bdir)), \
            "expected automatic backup CSV in --backup-dir"

        emit_auto_dir = os.path.join(tmp, "emit_auto")
        rc_emit = main([xlsm, "--baseline", "file", "--baseline-file", base_json, "--emit-batches", emit_auto_dir])
        assert rc_emit == 0
        assert any(n.startswith("item_master_backup_file_") and n.endswith(".csv") for n in os.listdir(emit_auto_dir)), \
            "expected automatic backup CSV in --emit-batches dir"

        rc_nobak_emit = main([xlsm, "--baseline", "file", "--baseline-file", base_json, "--emit-batches", emit_auto_dir, "--no-backup"])
        assert rc_nobak_emit == 2, f"expected exit code 2 when --no-backup combined with --emit-batches, got {rc_nobak_emit}"

        # --baseline none MUST NOT silently skip backup
        none_emit_dir = os.path.join(tmp, "none_emit")
        rc_none_ok = main([
            xlsm, "--baseline", "none",
            "--backup-source", "file", "--backup-file", base_json,
            "--emit-batches", none_emit_dir,
        ])
        assert rc_none_ok == 0, f"expected exit code 0 for --baseline none with valid backup file, got {rc_none_ok}"
        assert any(n.startswith("item_master_backup_file_") and n.endswith(".csv") for n in os.listdir(none_emit_dir)), \
            "expected automatic backup CSV when --baseline none"

        rc_none_fail = main([
            xlsm, "--baseline", "none",
            "--backup-source", "file", "--backup-file", os.path.join(tmp, "missing.json"),
            "--emit-batches", none_emit_dir,
        ])
        assert rc_none_fail == 2, f"expected fail-closed exit code 2 when --baseline none backup fails, got {rc_none_fail}"

        # Two consecutive automatic backups in the same second produce distinct files
        dup_bdir = os.path.join(tmp, "dup_sec_backups")
        assert main([xlsm, "--baseline", "file", "--baseline-file", base_json, "--backup-dir", dup_bdir]) == 0
        assert main([xlsm, "--baseline", "file", "--baseline-file", base_json, "--backup-dir", dup_bdir]) == 0
        dup_csvs = [n for n in os.listdir(dup_bdir) if n.endswith(".csv")]
        assert len(dup_csvs) == 2, f"expected 2 distinct backup CSVs, got {dup_csvs}"

        # Existing --backup-out must NEVER be overwritten (fail-closed exit code 2)
        existing_bak = os.path.join(tmp, "existing.csv")
        with open(existing_bak, "w", encoding="utf-8") as f:
            f.write("KEEP_ME")
        rc_no_overwrite = main([xlsm, "--baseline", "file", "--baseline-file", base_json, "--backup-out", existing_bak])
        assert rc_no_overwrite == 2, f"expected exit code 2 refusing overwrite, got {rc_no_overwrite}"
        with open(existing_bak, "r", encoding="utf-8") as f:
            assert f.read() == "KEEP_ME", "existing backup file must remain untouched"

        # Unwritable --backup-out (directory path) must fail closed with exit code 2 (no traceback)
        rc_unwritable = main([xlsm, "--baseline", "file", "--baseline-file", base_json, "--backup-out", dup_bdir])
        assert rc_unwritable == 2, f"expected exit code 2 for unwritable backup path, got {rc_unwritable}"

        # 0-row backup source must fail closed with exit code 2, no CSV, no batch files
        empty_json = os.path.join(tmp, "empty.json")
        with open(empty_json, "w", encoding="utf-8") as f:
            json.dump({"rows": []}, f)
        zero_dir = os.path.join(tmp, "zero_rows")
        rc_zero_base = main([xlsm, "--baseline", "file", "--baseline-file", empty_json, "--emit-batches", zero_dir])
        assert rc_zero_base == 2, f"expected exit code 2 for 0-row baseline backup, got {rc_zero_base}"
        assert not os.path.exists(zero_dir) or os.listdir(zero_dir) == [], "0-row backup must not write CSV or batches"
        rc_zero_none = main([xlsm, "--baseline", "none", "--backup-source", "file", "--backup-file", empty_json, "--emit-batches", zero_dir])
        assert rc_zero_none == 2, f"expected exit code 2 for 0-row --baseline none backup, got {rc_zero_none}"
        assert not os.path.exists(zero_dir) or os.listdir(zero_dir) == [], "0-row --baseline none backup must not write CSV or batches"

        # --override-file swaps fields in-memory without touching source file; invalid SKU/column fails closed
        ovr_ok = os.path.join(tmp, "ovr_ok.json")
        with open(ovr_ok, "w", encoding="utf-8") as f:
            json.dump({"SKU1": {"EAN1": "9999999999999", "EAN2": "0012345678901"}}, f)
        ovr_emit = os.path.join(tmp, "ovr_emit")
        rc_ovr = main([xlsm, "--baseline", "file", "--baseline-file", base_json, "--override-file", ovr_ok, "--emit-batches", ovr_emit])
        assert rc_ovr == 0
        with open(os.path.join(ovr_emit, "batch_001.json"), "r", encoding="utf-8") as f:
            ovr_batch = json.load(f)
        sku1_row = [r for r in ovr_batch["rows"] if r[0] == "SKU1"][0]
        assert sku1_row[7] == "9999999999999" and sku1_row[8] == "0012345678901"

        ovr_bad = os.path.join(tmp, "ovr_bad.json")
        with open(ovr_bad, "w", encoding="utf-8") as f:
            json.dump({"NO_SUCH_SKU": {"EAN1": "1"}}, f)
        assert main([xlsm, "--baseline", "file", "--baseline-file", base_json, "--override-file", ovr_bad, "--no-backup"]) == 2

        # Full-sync abnormal delete guard check via CLI
        rc_blocked = main([xlsm, "--baseline", "file", "--baseline-file", base_json, "--mode", "full-sync", "--max-delete-warn", "1", "--no-backup"])
        assert rc_blocked == 2, f"expected exit code 2 for abnormal delete guard, got {rc_blocked}"
        rc_acked = main([xlsm, "--baseline", "file", "--baseline-file", base_json, "--mode", "full-sync", "--max-delete-warn", "1", "--ack-large-delete", "--no-backup"])
        assert rc_acked == 0, f"expected exit code 0 with --ack-large-delete, got {rc_acked}"

    print("SELF-TEST PASSED: xlsm/csv parse, apostrophe strip, sci-EAN warn, dup conflict, discontinued filter, overrides, diff, unique non-overwriting auto backup CSV (0-row & write-error & --baseline none fail-closed), batches, full-sync delete guard")
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Validate, diff, backup, and batch Item Master Excel/CSV files for Supabase.")
    ap.add_argument("file", nargs="?", help="Path to .xlsm, .xlsx, or .csv file")
    ap.add_argument("--sheet", help="Worksheet name override (defaults to 'Master' or first sheet with SKU)")
    ap.add_argument("--baseline", choices=["supabase", "appscript", "file", "none"], default="appscript")
    ap.add_argument("--baseline-file", help="JSON file containing {rows:[...]} when --baseline file")
    ap.add_argument("--backup-source", choices=["auto", "supabase", "appscript", "file"], default="auto", help="Live source to back up when --baseline none")
    ap.add_argument("--backup-file", help="JSON file containing {rows:[...]} when --backup-source file")
    ap.add_argument("--override-file", help="JSON file mapping SKU -> {column: value} applied in-memory only (source Excel untouched)")
    ap.add_argument("--mode", choices=["upsert", "full-sync"], default="upsert")
    ap.add_argument("--max-delete-warn", type=int, default=50)
    ap.add_argument("--ack-large-delete", action="store_true")
    ap.add_argument("--supabase-url", default=DEFAULT_SUPABASE_URL)
    ap.add_argument("--appscript-url", default=DEFAULT_APPSCRIPT_URL)
    ap.add_argument("--backup-out", help="Explicit path for baseline CSV backup (optional — unique path auto-generated; never overwrites)")
    ap.add_argument("--backup-dir", default=DEFAULT_BACKUP_DIR, help="Directory for automatic baseline CSV backups")
    ap.add_argument("--no-backup", action="store_true", help="Skip automatic backup CSV (read-only diff only; rejected with --emit-batches)")
    ap.add_argument("--emit-batches", help="Directory to write batched JSON payloads for upsert_item_master_batch")
    ap.add_argument("--emit-scope", choices=["changes", "all"], default="changes")
    ap.add_argument("--batch-size", type=int, default=2000)
    ap.add_argument("--source-note", default="")
    ap.add_argument("--sample", type=int, default=10)
    ap.add_argument("--self-test", action="store_true")
    args = ap.parse_args(argv)

    if args.self_test:
        return run_self_test()
    if not args.file:
        ap.error("file path is required (or pass --self-test)")
    if args.no_backup and args.emit_batches:
        print("ERROR: --no-backup cannot be used with --emit-batches (backup CSV is mandatory before updates).", file=sys.stderr)
        return 2

    sheet_name, header, data_rows = load_source_rows(args.file, args.sheet)
    parsed = normalize_source_rows(header, data_rows)
    mapped_cols = {header[k]: COLS[v] for k, v in sorted(parsed["col_map"].items())}
    print(f"Source file: {args.file}")
    print(f"Sheet: {sheet_name!r} | Mapped columns: {mapped_cols}")
    print(f"Availability breakdown: {parsed['availability_counts']}")
    print(
        f"Active/WSL rows: {len(parsed['active'])} | Discontinued skipped: {len(parsed['discontinued'])} "
        f"| Empty SKUs: {parsed['empty_skus']} | Duplicates: {len(parsed['duplicates'])} "
        f"| Sci-notation EANs: {len(parsed['sci_eans'])} | Row col anomalies: {parsed['row_col_anomalies']}"
    )
    if parsed["duplicates"]:
        print("Duplicate SKU warnings:")
        for d in parsed["duplicates"][: args.sample]:
            print(f"  Row {d['row']} SKU={d['sku']} conflict={d['conflict']}")
    if parsed["sci_eans"]:
        print("Scientific-notation EAN warnings:")
        for sku, col_lbl, val in parsed["sci_eans"][: args.sample]:
            print(f"  SKU={sku} {col_lbl}={val!r}")

    if args.override_file:
        try:
            ovr_logs = apply_overrides(parsed["active"], args.override_file)
        except (OSError, ValueError, json.JSONDecodeError) as exc:
            print(f"ERROR: failed to apply --override-file {args.override_file}: {exc}", file=sys.stderr)
            return 2
        print(f"Applied in-memory overrides ({len(ovr_logs)} SKU(s)) from {args.override_file} (source file untouched):")
        for line in ovr_logs:
            print(line)

    baseline = fetch_baseline(args.baseline, args.baseline_file, args.supabase_url, args.appscript_url)
    if not args.no_backup:
        if args.baseline != "none":
            backup_label, backup_rows = args.baseline, baseline
        else:
            try:
                backup_label, backup_rows = fetch_backup_snapshot(
                    args.backup_source, args.backup_file, args.supabase_url, args.appscript_url
                )
            except Exception as exc:
                print(
                    f"ERROR: automatic backup failed with --baseline none (source={args.backup_source}): {exc}",
                    file=sys.stderr,
                )
                return 2
        if not backup_rows:
            print(
                f"ERROR: backup source '{backup_label}' returned 0 rows; refusing to write empty backup or emit batches.",
                file=sys.stderr,
            )
            return 2
        if args.backup_out:
            backup_path = args.backup_out
        else:
            target_dir = args.emit_batches if args.emit_batches else args.backup_dir
            backup_path = make_unique_backup_path(target_dir, backup_label)
        try:
            bcount, bsha = write_backup_csv(backup_rows, backup_path)
        except OSError as exc:
            print(f"ERROR: failed to write backup CSV {backup_path}: {exc}", file=sys.stderr)
            return 2
        print(f"Backup written (auto): {backup_path} ({bcount} rows, sha256={bsha})")

    diff = compute_diff(parsed["active"], parsed["discontinued"], baseline)
    print(f"\nDiff vs baseline ({args.baseline}, {len(baseline)} rows) [mode={args.mode}]:")
    print(f"  +New SKUs: {len(diff['added'])}")
    print(f"  ~Updated SKUs: {len(diff['updated'])}")
    print(f"  =Unchanged SKUs: {diff['unchanged']}")
    print(f"  -Absent from Active/WSL file: {len(diff['absent_from_file'])} (of which Discontinued in file: {len(diff['became_discontinued'])})")

    if diff["added"]:
        print(f"\nSample +New (up to {args.sample}):")
        for k in diff["added"][: args.sample]:
            r = parsed["active"][k]
            print(f"  + {r[0]} | {r[1]} | {r[3]} | {r[4]}/{r[5]} | {r[6]} | EAN1={r[7]}")

    if diff["updated"]:
        print(f"\nSample ~Updated (up to {args.sample}):")
        for k, fields in diff["updated"][: args.sample]:
            r = parsed["active"][k]
            fstr = "; ".join(f"{col}: {old!r} -> {new!r}" for col, old, new in fields)
            print(f"  ~ {r[0]}: {fstr}")

    if diff["became_discontinued"]:
        print(f"\nLive SKUs marked Discontinued in file ({len(diff['became_discontinued'])}):")
        for k in diff["became_discontinued"][: args.sample]:
            print(f"  ! {baseline[k][0]} | {baseline[k][3]}")

    if args.mode == "full-sync" and diff["absent_from_file"]:
        del_count = len(diff["absent_from_file"])
        pct = (del_count / len(baseline) * 100.0) if baseline else 0.0
        print(f"\nFull-Sync deletion candidates ({del_count} rows, {pct:.2f}% of baseline):")
        for k in diff["absent_from_file"]:
            r = baseline[k]
            tag = " [Discontinued in file]" if k in parsed["discontinued"] else " [Missing from file]"
            print(f"  - {r[0]} | {r[1]} | {r[3]}{tag}")
        if (del_count > args.max_delete_warn or pct > 2.0) and not args.ack_large_delete:
            print(
                f"\nSTOP / ABNORMAL DELETE COUNT: {del_count} rows ({pct:.2f}%) exceeds threshold "
                f"(>{args.max_delete_warn} or >2%). Re-run with --ack-large-delete only after review.",
                file=sys.stderr,
            )
            return 2

    if args.emit_batches:
        if args.emit_scope == "all" or not baseline:
            target_keys = sorted(parsed["active"])
        else:
            target_keys = sorted(set(diff["added"]) | {k for k, _ in diff["updated"]})
        rows_to_emit = [parsed["active"][k] for k in target_keys]
        note = args.source_note or os.path.basename(args.file)
        files = emit_batches(rows_to_emit, args.emit_batches, args.batch_size, note)
        print(f"\nEmitted {len(files)} batch file(s) ({len(rows_to_emit)} rows, scope={args.emit_scope}) to {args.emit_batches}")
        if args.mode == "full-sync" and diff["absent_from_file"]:
            del_path = os.path.join(args.emit_batches, "delete_skus.json")
            with open(del_path, "w", encoding="utf-8") as f:
                json.dump({"skus": [baseline[k][0] for k in diff["absent_from_file"]], "source_note": note}, f, ensure_ascii=False)
            print(f"Emitted deletion list: {del_path}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
