/**
 * Stock Count scan normalization — Prestige sticker QR / MFG suffix stripping.
 * Bump VERSION with APP_VER.
 */
export var VERSION = "20261217a";

var EN_MONTHS = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

/** Leading tick / smart quote from wedge or POS paste. */
export function stripScanTick(s) {
  return String(s == null ? "" : s)
    .replace(/^['\u2018\u2019]+/, "")
    .trim();
}

function stripMfgLabel(s) {
  return String(s || "")
    .replace(/^mfg\s*[:.]?\s*/i, "")
    .trim();
}

/**
 * Parse English DDMonYYYY / DD/Mon/YYYY / DD-Mon-YYYY (19xx|20xx|YY).
 * @returns {{day:number,month:number,year:number}|null}
 */
export function parseEnglishMfgDateToken(raw) {
  var s = stripMfgLabel(String(raw || "").trim());
  if (!s) return null;
  s = s.replace(/\s+/g, " ").trim();
  var compact = s.replace(/\s+/g, "");
  var m =
    compact.match(/^(\d{1,2})([A-Za-z]{3})(\d{2}|\d{4})$/) ||
    s.match(/^(\d{1,2})\s*\/\s*([A-Za-z]{3})\s*\/\s*(\d{2}|\d{4})$/) ||
    s.match(/^(\d{1,2})\s*-\s*([A-Za-z]{3})\s*-\s*(\d{2}|\d{4})$/);
  if (!m) return null;
  var day = parseInt(m[1], 10);
  var monKey = m[2].toLowerCase().slice(0, 3);
  var mon = EN_MONTHS[monKey];
  if (mon === undefined) return null;
  var yr = parseInt(m[3], 10);
  if (String(m[3]).length === 2) {
    yr = yr >= 70 ? 1900 + yr : 2000 + yr;
  }
  if (yr < 1900 || yr > 2099) return null;
  if (day < 1 || day > 31) return null;
  var dim = new Date(yr, mon + 1, 0).getDate();
  if (day > dim) return null;
  return { day: day, month: mon, year: yr };
}

export function isEnglishMfgDateToken(raw) {
  return parseEnglishMfgDateToken(raw) !== null;
}

/**
 * Strip trailing concatenated MFG date (DDMonYYYY…) from alphanumeric SKUs.
 * Never touches 8–14 digit retail barcodes.
 */
export function stripTrailingMfgDateSuffix(text) {
  var t = String(text || "").trim();
  if (!t) return t;
  if (/^\d{8,14}$/.test(t)) return t;

  var re = /^(.+?)((?:0?[1-9]|[12][0-9]|3[01])([A-Za-z]{3})(\d{2}|\d{4}))$/;
  var m = t.match(re);
  if (!m) return t;
  var sku = m[1];
  var datePart = m[2];
  if (!parseEnglishMfgDateToken(datePart)) return t;
  if (!/[A-Za-z]/.test(sku)) return t;
  if (sku.length < 3) return t;
  return sku;
}

/**
 * Delimited Prestige sticker: `SKU+ date`, `SKU | date`, space-separated tail, etc.
 */
export function stripDelimitedMfgScan(text) {
  var t = stripScanTick(String(text || "").trim());
  if (!t) return t;

  var plus = t.indexOf("+");
  if (plus >= 0) {
    var head = t.slice(0, plus).trim();
    var tail = stripMfgLabel(t.slice(plus + 1).trim());
    if (head && (!tail || isEnglishMfgDateToken(tail))) return head;
  }

  var pipeParts = t.split(/[|]/);
  if (pipeParts.length >= 2) {
    var h = pipeParts[0].trim();
    var rest = stripMfgLabel(pipeParts.slice(1).join("|").trim());
    if (h && isEnglishMfgDateToken(rest)) return h;
  }

  var semi = t.split(";");
  if (semi.length >= 2) {
    var h2 = semi[0].trim();
    var rest2 = stripMfgLabel(semi.slice(1).join(";").trim());
    if (h2 && isEnglishMfgDateToken(rest2)) return h2;
  }

  var sp = t.match(/^(\S+)\s+(.+)$/);
  if (sp) {
    var maybe = stripMfgLabel(sp[2].trim());
    if (isEnglishMfgDateToken(maybe)) return sp[1].trim();
  }

  return t;
}

/** Full Stock Count scan normalization (all paths: wedge, #q, camera). */
export function normalizeScanCode(text) {
  var t = stripDelimitedMfgScan(text);
  t = stripTrailingMfgDateSuffix(t);
  return stripScanTick(t);
}

var ScScanCode = {
  VERSION: VERSION,
  stripScanTick: stripScanTick,
  parseEnglishMfgDateToken: parseEnglishMfgDateToken,
  isEnglishMfgDateToken: isEnglishMfgDateToken,
  stripTrailingMfgDateSuffix: stripTrailingMfgDateSuffix,
  stripDelimitedMfgScan: stripDelimitedMfgScan,
  normalizeScanCode: normalizeScanCode,
};

if (typeof globalThis !== "undefined") {
  globalThis.ScScanCode = ScScanCode;
}

export default ScScanCode;