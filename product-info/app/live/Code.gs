/** Product Info — scan / search SKU, EAN or name to view item master data.
 *  Bound to the "Product Info" sheet (tabs: Items, ScanLog).
 *  Deploy as web app: Execute as Me, Who has access: Anyone.
 *  Front end (camera scanner) is the static page on GitHub Pages; this script is the JSON API only.
 *
 *  ?api=catalog [&callback=fn]   -> {updated,count,cols,rows,counters}  rows = [SKU,...]; counters = [{code,name}]
 *  ?api=counters [&callback=fn]  -> {ok,count,counters:[{code,name}]}
 *  ?api=log&barcode=&found=      -> append ScanLog
 *  Items is read live by header name; edits in the sheet show in the app within ~60 s (onEdit clears the cache at once).
 *
 *  Packing (tabs Boxes, BoxLines, PackingReport):
 *  One PK number is one packing-list document and may contain multiple physical boxes (1..N).
 *  Boxes: one row per PK. BoxCount (appended) is N; missing BoxCount counts as 1.
 *  BoxLines: BoxSeq (appended) is the box number within the PK; missing BoxSeq counts as 1.
 *  ?api=boxes [&q=&limit=]        -> {ok,boxes:[...],shipTos:[...]}   recent packing lists, newest first
 *  ?api=box&no=PK-YYMMDD-###      -> {ok,box:{...,boxCount,items:[{...,boxSeq}]}}
 *  ?api=export [&days=&no=&nos=]  -> {ok,cols,rows}  flattened lines (deleted PKs excluded; nos=PK-a,PK-b)
 *  ?api=newbox                    -> reserve a PK number (GET fallback; normally POST)
 *  POST body (Content-Type text/plain, JSON):
 *    {action:'newbox', box:{shipTo,from,refNo,packedBy,note,clientId}}  -> {ok,box}
 *    {action:'savebox', box:{boxNo?,clientId,created,shipTo,from,refNo,packedBy,note,boxCount,lines:[{sku,ean,desc,brand,qty,flag,boxSeq}]}}
 *        -> {ok,box}   (new PK gets a number; an existing PK has its lines replaced, Status Closed/Edited)
 *  From and BoxCount are appended at the end of Boxes; BoxSeq is appended on BoxLines (never renames existing headers).
 *    {action:'cancelbox', boxNo}  -> {ok}
 *    {action:'deletebox', boxNo, deletedBy}  -> {ok,status:'Deleted'}  soft delete (idempotent)
 *    {action:'export', days, no, nos}        -> same as ?api=export
 *
 *  Stock Count (tabs CountSessions, CountSOH, CountLines; created/appended by setup()):
 *  ?api=sessions [&q=&limit=]  -> {ok,sessions:[...]}
 *  ?api=session&no=SC-YYMMDD-### -> {ok,session,soh,lines}
 *  POST {action:'newsess', session:{counterCode,counterName,countDate,countedBy,clientId}}
 *  POST {action:'savesession', session:{sessionNo,...}}
 *  POST {action:'deletesess', sessionNo, deletedBy}  soft delete
 *  POST {action:'replacescoh', sessionNo, sohAsOf, sohFile, brands, countBrands, rows:[...]}
 *  POST {action:'appendsclines', sessionNo, lines:[{eventId,kind,refEventId,ts,user,location,mode,scanned,sku,barcode,desc,qty,flag}]}
 *      append-only, skip duplicate eventId (multi-phone safe). Kind count|void|adjust; originals never mutated.
 *
 *  v7 — Multi-device packing (PR #16). All v6 calls keep the same request/response; new fields are additive.
 *  Boxes gets a Rev column (appended at the end; bumped on every savebox / appendpackops).
 *  ?api=box&no=&deviceId=          -> {ok,box:{...,rev,peers,supportsDelta,items:[{...,k}]},rev,peers,supportsDelta}
 *  ?api=packtotals&counter=&exclude= -> {ok,counter,exclude,skuQty:{SKU:qty},pkCount,pkNos,pcs,supportsDelta}
 *        per-SKU qty over every PK whose From == counter (trim, case-insensitive), Cancelled/Deleted and exclude (comma list) left out.
 *  POST {action:'appendpackops', boxNo, deviceId, label, ops:[{opId,deviceId,clientTs,lineKey,sku,ean,desc,brand,flag,boxSeq,deltaQty}]}
 *        -> {ok,rev,applied:[opId],skippedDup:[opId],supportsDelta,box}   idempotent by opId (tab PackOps); qty<=0 removes the line.
 *  POST {action:'packpresence', boxNo, deviceId, label} -> {ok,boxNo,peers,box:{boxNo,peers,supportsDelta}}  (CacheService, no sheet writes)
 *  POST {action:'savebox', box, deviceId, expectedRev?}  expectedRev != current Rev ->
 *        {ok:false,error:'STALE_VERSION',rev,expectedRev,box:{...latest with items,rev,peers}}  (nothing written). No expectedRev = v6 behaviour.
 *
 *  Read speedups: Boxes list CacheService (~60s, version-bumped after packing writes); per-box lines cache;
 *  packtotals ~30s; counters ~5 min; column getValues (not getDisplayValues). Optional Script Property
 *  PACKING_SHEET_ID points Boxes/Lines/sessions/PackOps at a separate spreadsheet (fallback = active).
 */
var SHEET = { ITEMS: 'Items', LOG: 'ScanLog', BOXES: 'Boxes', LINES: 'BoxLines', REPORT: 'PackingReport', COUNTERS: 'Counters', CSESS: 'CountSessions', CSOH: 'CountSOH', CLINES: 'CountLines' };
var SESS_HEADERS = ['SessionNo', 'Created', 'CountDate', 'CounterCode', 'CounterName', 'CountedBy', 'Status', 'ClientId', 'DeletedAt', 'DeletedBy', 'SohAsOf', 'SohFile', 'SohRows', 'SohQty', 'Brands', 'CountBrands', 'LineCount', 'TotalCounted', 'Updated'];
var SOH_HEADERS = ['SessionNo', 'SKU', 'Barcode', 'Brand', 'Description', 'Qty', 'AvgCost', 'Value', 'Line', 'Group', 'GroupOverride'];
var CLINE_HEADERS = ['SessionNo', 'Line', 'Timestamp', 'User', 'Location', 'Mode', 'Scanned', 'SKU', 'Barcode', 'Description', 'Qty', 'Flag', 'EventId', 'Kind', 'RefEventId'];
var SC_RE = /^SC-\d{6}-\d{3,}$/;
var BOX_HEADERS = ['BoxNo', 'Created', 'Closed', 'ShipTo', 'RefNo', 'PackedBy', 'Note', 'Lines', 'TotalQty', 'Status', 'BoxOf', 'ClientId', 'DeletedAt', 'DeletedBy', 'From', 'BoxCount', 'Rev'];
var LINE_HEADERS = ['BoxNo', 'Line', 'SKU', 'EAN scanned', 'Description', 'Brand', 'Qty', 'Flag', 'BoxSeq'];
var COUNTER_HEADERS = ['Code', 'Name'];
/* Seeded once into an empty Counters tab by setup(). Source: StockCheckFormDEV.xlsm, sheet "Location data" (Counter Name + Location Code), 75 counters. */
var COUNTER_SEED = [
  ['CC002-BGNA', 'CENTRAL BANGNA - MULTI BRAND'],
  ['CC002-CLPD', 'CENTRAL CHIDLOM - PRADA'],
  ['CC002-CLOM', 'CENTRAL CHIDLOM - NICHE ADP'],
  ['CC002-VLTN', 'CENTRAL CHIDLOM - VALENTINO'],
  ['CC002-CLOM', 'CENTRAL CHIDLOM - MULTI BRAND'],
  ['CC002-CLOM', 'CENTRAL CHIDLOM - DR. VRANJES'],
  ['CC002-CLOM', 'CENTRAL CHIDLOM - NISHANE'],
  ['CC002-EV', 'CENTRAL EAST VILLE - MULTI BRAND'],
  ['CR001-RTRA', 'CENTRAL FASHION ISLAND - MULTI BRAND'],
  ['CC002-CFC', 'CENTRAL FESTIVAL CHIANG MAI - MULTI BRAND'],
  ['CC002-HY', 'CENTRAL FESTIVAL HATYAI - MULTI BRAND'],
  ['CC002-PKET', 'CENTRAL FESTIVAL PHUKET - CREED'],
  ['CC002-PKET', 'CENTRAL FESTIVAL PHUKET - MULTI BRAND'],
  ['CC002-PKET', 'CENTRAL FESTIVAL PHUKET - NICHE'],
  ['CR001-KAEN', 'CENTRAL KHONKAEN - MULTI BRAND'],
  ['CC002-LPRO', 'CENTRAL LADPRAO - MULTI BRAND'],
  ['CC002-MB', 'CENTRAL MEGA BANGNA - MULTI BRAND'],
  ['MEGA-CRD', 'CENTRAL MEGA BANGNA - CREED'],
  ['CC002-PTYA', 'CENTRAL PATTAYA - MULTI BRAND'],
  ['CC002-PLAO', 'CENTRAL PINKLAO - MULTI BRAND'],
  ['CC002-WG', 'CENTRAL WEST GATE - MULTI BRAND'],
  ['CR001-R9', 'CENTRAL RAMA 9 - MULTI BRAND'],
  ['CC002-SLYA', 'CENTRAL SALAYA - MULTI BRAND'],
  ['CC002-WV', 'CENTRAL WEST VILLE - MULTI BRAND'],
  ['CC002-CWBT', 'CENTRAL WORLD - BORN TO STAND OUT'],
  ['CC002-ZM', 'CENTRAL WORLD - MULTI BRAND'],
  ['CC002-ZM', 'CENTRAL WORLD - NICHE'],
  ['CC002-CWMF', 'CENTRAL WORLD - MFK'],
  ['CC001-HQMF', 'EMPORIUM - MFK'],
  ['CC001-HQM', 'EMPORIUM - MULTI BRAND'],
  ['CC001-HQM', 'EMPORIUM - DR. VRANJES'],
  ['CC001-HQAP', 'EMPORIUM - NICHE ADP'],
  ['CC001-HQSW', 'EMPORIUM - SWISS PERFECTION'],
  ['CC001-EQTR', 'EMQUARTIER - CREED'],
  ['CC001-EQMM', 'EMQUARTIER - MAISON MARGIELA'],
  ['CC001-EQBT', 'EMQUARTIER - BORN TO STAND OUT'],
  ['CC001-EQPO', 'EMQUARTIER - NICHE ADP'],
  ['CC001-EQMF', 'EMQUARTIER - MFK'],
  ['CC001-ESPM', 'EMSPHERE - PDM'],
  ['CC001-ESFN', 'EMSPHERE - FORNASETTI'],
  ['CC001-ESKN', 'EMSPHERE - KILIAN'],
  ['CC001-ESTZ', 'EMSPHERE - TIZIANA TERENZI'],
  ['CC001-ESJL', 'EMSPHERE - JO LOVES'],
  ['CC001-ESBR', 'EMSPHERE - BYREDO'],
  ['CM027', 'GAYSORN - MAISON MARGIELA'],
  ['CD005-DRV', 'GAYSORN - DR. VRANJES'],
  ['ICON-ADP', 'ICONSIAM - NICHE ADP'],
  ['ICON-MFK', 'ICONSIAM - MFK'],
  ['ICON-BYR', 'ICONSIAM - BYREDO'],
  ['CR001-CBRI', 'ROBINSON CHONBURI - MULTI BRAND'],
  ['CR001-RSIT', 'ROBINSON RANGSIT - MULTI BRAND'],
  ['CR001-UBON', 'ROBINSON UBON - MULTI BRAND'],
  ['CS004-HQM', 'SIAM PARAGON - MULTI BRAND'],
  ['CS004-HQJL', 'SIAM PARAGON - JO LOVES'],
  ['CS004-HQBT', 'SIAM PARAGON - BORN TO STAND OUT'],
  ['CS004-HQAP', 'SIAM PARAGON - MAISON MARGIELA'],
  ['CS004-HQM', 'SIAM PARAGON - DR. VRANJES'],
  ['CS004-HQAP', 'SIAM PARAGON - NICHE ADP'],
  ['CS004-HQPR', 'SIAM PARAGON - PRADA'],
  ['CS004-HQB', 'SIAM PARAGON - BYREDO'],
  ['CS004-HQK', 'SIAM PARAGON - SANTA MARIA NOVELLA'],
  ['CS004-HQAS', 'SIAM PARAGON - VALENTINO'],
  ['CS004-HQAP', 'SIAM PARAGON - MFK'],
  ['CS004-HQAS', 'SIAM PARAGON - MIUMIU AND VALENTINO BEAUTY'],
  ['CT001-BKAE', 'THE MALL BANGKAE - MULTI BRAND'],
  ['CT001-BKP1', 'THE MALL BANGKAPI - MULTI BRAND'],
  ['CT001-NGW1', 'THE MALL NGAMWONGWAN - MULTI BRAND'],
  ['CS004-HQAP', 'SIAM PARAGON - NISHANE'],
  ['CS004-HQAP', 'SIAM PARAGON - PDM'],
  ['CS004-HQAP', 'SIAM PARAGON - KILIAN'],
  ['CS004-HQAP', 'SIAM PARAGON - CREED'],
  ['CC002-R2', 'CENTRAL RAMA 2 - MULTI BRAND'],
  ['CC001-ESTZ', 'EMSPHERE - GIARDINO BENESSERE'],
  ['CC002-CLOM', 'CENTRAL CHIDLOM - NICHE'],
  ['PRO-RAM', 'Central Phuket Kilian Her Majesty Pop up Animation']
];
var BOX_RE = /^PK-\d{6}-\d{3,}$/;
var COLS = ['SKU', 'Brand', 'Brandline', 'Description', 'Group', 'Category', 'Availability', 'EAN1', 'EAN2', 'EAN3'];
var LOG_HEADERS = ['Timestamp', 'Scanned', 'SKU', 'Found'];
var CACHE_PREFIX = 'picat_';
var CACHE_TTL = 60;
var TZ = 'Asia/Bangkok';
/* Packing read caches (CacheService). Version bump invalidates the boxes list immediately after writes. */
var PACK_BOXES_CACHE_PREFIX = 'pkbx_';
var PACK_BOXES_CACHE_TTL = 60;
var PACK_LINES_CACHE_TTL = 60;
var PACK_COUNTERS_CACHE_KEY = 'pkctr_v1';
var PACK_COUNTERS_CACHE_TTL = 300;
var PACK_TOTALS_CACHE_TTL = 30;

function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }
/** Packing / Stock Count / PackOps spreadsheet. Set Script Property PACKING_SHEET_ID to a separate workbook id to keep big ItemMaster off the hot path. */
function packingSs_() {
  try {
    var id = PropertiesService.getScriptProperties().getProperty('PACKING_SHEET_ID');
    if (id && String(id).trim()) return SpreadsheetApp.openById(String(id).trim());
  } catch (e) {}
  return ss_();
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Product Info')
    .addItem('Format sheets', 'setup')
    .addItem('Clear catalog cache', 'clearCatalogCache')
    .addSeparator()
    .addItem('Build PackingReport', 'buildPackingReport')
    .addToUi();
}

/** Simple trigger: clears the catalog cache when Items is edited. */
function onEdit(e) {
  try {
    if (e && e.range) {
      var nm = e.range.getSheet().getName();
      if (nm === SHEET.ITEMS || nm === SHEET.COUNTERS) {
        clearCatalogCache();
        try { CacheService.getScriptCache().remove(PACK_COUNTERS_CACHE_KEY); } catch (e2) {}
      }
      if (nm === SHEET.BOXES || nm === SHEET.LINES) invalidatePackingCaches_();
    }
  } catch (err) {}
}

function setup() {
  var ss = ss_();
  var items = ss.getSheetByName(SHEET.ITEMS);
  if (items) {
    var map = headerMap_(items.getRange(1, 1, 1, items.getLastColumn()).getDisplayValues()[0]);
    var n = Math.max(items.getMaxRows() - 1, 1);
    ['SKU', 'EAN1', 'EAN2', 'EAN3'].forEach(function (h) {
      var i = map[h.toUpperCase()];
      if (i) items.getRange(2, i, n, 1).setNumberFormat('@');
    });
    items.setFrozenRows(1);
  }
  var log = ss.getSheetByName(SHEET.LOG) || ss.insertSheet(SHEET.LOG);
  if (log.getLastRow() === 0) log.getRange(1, 1, 1, LOG_HEADERS.length).setValues([LOG_HEADERS]);
  log.setFrozenRows(1);
  log.getRange(2, 1, Math.max(log.getMaxRows() - 1, 1), 1).setNumberFormat('dd/mm/yyyy HH:mm:ss');
  log.getRange(2, 2, Math.max(log.getMaxRows() - 1, 1), 2).setNumberFormat('@');
  setupPacking_();
  setupCounters_();
  setupCount_();
  clearCatalogCache();
}

/** Creates / formats Boxes and BoxLines. Safe to run many times (never clears data). */
function setupPacking_() {
  var ss = packingSs_();
  var boxes = ensureTab_(SHEET.BOXES, BOX_HEADERS, ss);
  var n = Math.max(boxes.getMaxRows() - 1, 1);
  boxes.getRange(2, 1, n, 1).setNumberFormat('@');
  boxes.getRange(2, 2, n, 2).setNumberFormat('dd/mm/yyyy HH:mm');
  boxes.getRange(2, 4, n, 4).setNumberFormat('@');
  boxes.getRange(2, 11, n, 2).setNumberFormat('@');
  var bmap = headerMap_(boxes.getRange(1, 1, 1, boxes.getLastColumn()).getValues()[0].map(String));
  if (bmap.DELETEDAT) boxes.getRange(2, bmap.DELETEDAT, n, 1).setNumberFormat('dd/mm/yyyy HH:mm');
  if (bmap.DELETEDBY) boxes.getRange(2, bmap.DELETEDBY, n, 1).setNumberFormat('@');
  if (bmap.FROM) boxes.getRange(2, bmap.FROM, n, 1).setNumberFormat('@');
  if (bmap.BOXCOUNT) boxes.getRange(2, bmap.BOXCOUNT, n, 1).setNumberFormat('0');
  if (bmap.REV) boxes.getRange(2, bmap.REV, n, 1).setNumberFormat('0');
  var lines = ensureTab_(SHEET.LINES, LINE_HEADERS, ss);
  var m = Math.max(lines.getMaxRows() - 1, 1);
  var lmap = headerMap_(lines.getRange(1, 1, 1, lines.getLastColumn()).getValues()[0].map(String));
  lines.getRange(2, 1, m, 1).setNumberFormat('@');
  lines.getRange(2, 3, m, 4).setNumberFormat('@');
  lines.getRange(2, 8, m, 1).setNumberFormat('@');
  if (lmap.BOXSEQ) lines.getRange(2, lmap.BOXSEQ, m, 1).setNumberFormat('0');
  return { boxes: boxes, lines: lines };
}

/** Creates the Counters tab and seeds it when empty. Never overwrites existing rows. */
function setupCounters_() {
  var sh = ensureTab_(SHEET.COUNTERS, COUNTER_HEADERS);
  if (sh.getLastRow() < 2 && COUNTER_SEED && COUNTER_SEED.length) {
    sh.getRange(2, 1, COUNTER_SEED.length, 2).setNumberFormat('@').setValues(COUNTER_SEED);
  }
  var n = Math.max(sh.getMaxRows() - 1, 1);
  sh.getRange(2, 1, n, 2).setNumberFormat('@');
  sh.setFrozenRows(1);
  return sh;
}
function listCounters() {
  try {
    var cached = CacheService.getScriptCache().get(PACK_COUNTERS_CACHE_KEY);
    if (cached) return JSON.parse(cached);
  } catch (e) {}
  var ss = ss_();
  var sh = ss.getSheetByName(SHEET.COUNTERS);
  if (!sh || sh.getLastRow() === 0) sh = setupCounters_();
  var last = sh.getLastRow();
  if (last < 2) return { ok: true, count: 0, counters: [] };
  var vals = sh.getRange(1, 1, last, Math.max(sh.getLastColumn(), 2)).getValues();
  var map = headerMap_(vals[0].map(String));
  var ci = map.CODE || 1, ni = map.NAME || 2;
  var out = [], seen = {};
  for (var r = 1; r < vals.length; r++) {
    var code = str_(vals[r][ci - 1], 40), name = str_(vals[r][ni - 1], 120);
    if (!code && !name) continue;
    var k = (code + '\n' + name).toLowerCase();
    if (seen[k]) continue;
    seen[k] = 1;
    out.push({ code: code, name: name });
  }
  var res = { ok: true, count: out.length, counters: out };
  try { CacheService.getScriptCache().put(PACK_COUNTERS_CACHE_KEY, JSON.stringify(res), PACK_COUNTERS_CACHE_TTL); } catch (e2) {}
  return res;
}

/** Returns the tab, creating it with headers if missing; adds any missing header columns at the end. */
function ensureTab_(name, headers, ssOpt) {
  var ss = ssOpt || ss_();
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  } else {
    var have = headerMap_(sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getDisplayValues()[0]);
    var col = sh.getLastColumn();
    headers.forEach(function (h) {
      if (!have[h.toUpperCase()]) { col++; sh.getRange(1, col).setValue(h).setFontWeight('bold'); have[h.toUpperCase()] = col; }
    });
  }
  sh.setFrozenRows(1);
  return sh;
}

function headerMap_(headers) {
  var map = {};
  for (var i = 0; i < headers.length; i++) {
    var k = String(headers[i] || '').trim().toUpperCase();
    if (k && !map[k]) map[k] = i + 1;
  }
  return map;
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  var api = String(p.api || '').toLowerCase();
  if (api === 'log') {
    logScan(p.barcode, p.found);
    return out_(p.callback, JSON.stringify({ ok: true }));
  }
  if (api === 'possoh' || api === 'possohlist') {
    var psres;
    try { psres = api === 'possoh' ? getPosSoh(String(p.counter || '')) : listPosSoh(); }
    catch (err) { psres = { ok: false, error: String((err && err.message) || err) }; }
    return out_(p.callback, JSON.stringify(psres));
  }
  if (api === 'counters') {
    try { return out_(p.callback, JSON.stringify(listCounters())); }
    catch (err) { return out_(p.callback, JSON.stringify({ ok: false, error: String((err && err.message) || err), counters: [] })); }
  }
  if (api === 'sessions' || api === 'session') {
    var scres;
    try {
      if (api === 'sessions') scres = listSessions(p.q, p.limit);
      else scres = getSession(p.no);
    } catch (err) {
      scres = { ok: false, error: String((err && err.message) || err) };
    }
    return out_(p.callback, JSON.stringify(scres));
  }
  if (api === 'packtotals') {
    var ptres;
    try { ptres = getPackTotals(p.counter || p.q || '', p.exclude || ''); }
    catch (err) { ptres = { ok: false, error: String((err && err.message) || err), skuQty: {}, pkCount: 0, pkNos: [] }; }
    return out_(p.callback, JSON.stringify(ptres));
  }
  if (api === 'boxes' || api === 'box' || api === 'export' || api === 'newbox') {
    var res;
    try {
      if (api === 'boxes') res = listBoxes(p.q, p.limit);
      else if (api === 'box') res = enrichBoxRes_(getBox(p.no), p.deviceId);
      else if (api === 'export') res = exportLines(p.days, p.no, p.nos);
      else res = newBox({ shipTo: p.shipTo, from: p.from, refNo: p.refNo, packedBy: p.packedBy, note: p.note, boxOf: p.boxOf, boxCount: p.boxCount, clientId: p.clientId });
    } catch (err) {
      res = { ok: false, error: String((err && err.message) || err) };
    }
    return out_(p.callback, JSON.stringify(res));
  }
  if (api === 'catalog' || !api) {
    try {
      return out_(p.callback, getCatalogJson());
    } catch (err) {
      return out_(p.callback, JSON.stringify({ error: String((err && err.message) || err), count: 0, rows: [], updated: '' }));
    }
  }
  return out_(p.callback, JSON.stringify({ error: 'unknown api' }));
}

/** sendBeacon from the page is a POST; query params still arrive in e.parameter.
 *  Packing actions arrive as a JSON body sent with Content-Type text/plain (no CORS preflight). */
function doPost(e) {
  var p = (e && e.parameter) || {};
  if (String(p.api || '').toLowerCase() === 'log') {
    logScan(p.barcode, p.found);
    return out_(p.callback, JSON.stringify({ ok: true }));
  }
  var body = null;
  try {
    var raw = e && e.postData && e.postData.contents;
    if (raw) body = JSON.parse(raw);
  } catch (err) {
    return out_('', JSON.stringify({ ok: false, error: 'bad json' }));
  }
  if (!body || !body.action) return out_(p.callback, JSON.stringify({ ok: true }));
  var res;
  try {
    var a = String(body.action).toLowerCase();
    if (a === 'newbox') res = newBox(body.box || {});
    else if (a === 'savebox') res = saveBox(body.box || {}, { expectedRev: body.expectedRev, deviceId: body.deviceId, saveId: body.saveId });
    else if (a === 'appendpackops') res = appendPackOps(body);
    else if (a === 'packpresence') res = packPresence(body);
    else if (a === 'cancelbox') res = cancelBox(body.boxNo);
    else if (a === 'deletebox') res = deleteBox(body.boxNo, body.deletedBy);
    else if (a === 'export') res = exportLines(body.days, body.no, body.nos);
    else if (a === 'newsess') res = newSession(body.session || {});
    else if (a === 'savesession') res = saveSession(body.session || {});
    else if (a === 'deletesess') res = deleteSession(body.sessionNo, body.deletedBy);
    else if (a === 'replacescoh') res = replaceSoh(body);
    else if (a === 'appendsclines') res = appendScLines(body.sessionNo, body.lines || []);
    else if (a === 'setsohgroup') res = setSohGroup(body.sessionNo, body.sku, body.groupOverride);
    else if (a === 'getsess') res = getSession(body.sessionNo || body.no);
    else if (a === 'replacepossoh') res = replacePosSoh(body);
    else if (a === 'deletepossoh') res = deletePosSoh(String(body.counter || ''));
    else if (a === 'ping') res = { ok: true, pong: true };
    else res = { ok: false, error: 'unknown action' };
  } catch (err) {
    res = { ok: false, error: String((err && err.message) || err) };
  }
  return out_('', JSON.stringify(res));
}

function out_(callback, body) {
  var cb = String(callback || '');
  if (cb && /^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(cb)) {
    return ContentService.createTextOutput(cb + '(' + body + ');').setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(body).setMimeType(ContentService.MimeType.JSON);
}

function getCatalogJson() {
  var cached = readCache_();
  if (cached) return cached;
  var json = JSON.stringify(readCatalog_());
  writeCache_(json);
  return json;
}

function readCatalog_() {
  var sh = ss_().getSheetByName(SHEET.ITEMS);
  if (!sh || sh.getLastRow() < 2) throw new Error('ไม่พบแท็บ Items หรือยังไม่มีข้อมูล / Items tab is missing or empty.');
  var vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getDisplayValues();
  var map = headerMap_(vals[0]);
  var idx = COLS.map(function (h) { return (map[h.toUpperCase()] || 0) - 1; });
  if (idx[0] < 0) throw new Error('Items is missing the SKU header.');
  var rows = [];
  for (var r = 1; r < vals.length; r++) {
    var v = vals[r];
    var sku = String(v[idx[0]] || '').trim();
    if (!sku) continue;
    var row = idx.map(function (i) { return i >= 0 ? String(v[i] || '').trim() : ''; });
    while (row.length > 7 && row[row.length - 1] === '') row.pop();
    rows.push(row);
  }
  return { updated: Utilities.formatDate(new Date(), TZ, 'dd/MM/yyyy HH:mm'), count: rows.length, cols: COLS, rows: rows, counters: listCounters().counters };
}

/** Cache the JSON gzipped + base64 in 90 KB chunks (CacheService max 100 KB per key). */
function readCache_() {
  try {
    var c = CacheService.getScriptCache();
    var n = Number(c.get(CACHE_PREFIX + 'n') || 0);
    if (!n) return null;
    var keys = [];
    for (var i = 0; i < n; i++) keys.push(CACHE_PREFIX + i);
    var got = c.getAll(keys);
    var parts = [];
    for (var j = 0; j < n; j++) {
      if (got[keys[j]] == null) return null;
      parts.push(got[keys[j]]);
    }
    var blob = Utilities.newBlob(Utilities.base64Decode(parts.join('')), 'application/x-gzip');
    return Utilities.ungzip(blob).getDataAsString('UTF-8');
  } catch (e) { return null; }
}

function writeCache_(json) {
  try {
    var b64 = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(json, 'application/json')).getBytes());
    var CHUNK = 90000, obj = {}, n = 0;
    for (var i = 0; i < b64.length; i += CHUNK) obj[CACHE_PREFIX + (n++)] = b64.slice(i, i + CHUNK);
    obj[CACHE_PREFIX + 'n'] = String(n);
    CacheService.getScriptCache().putAll(obj, CACHE_TTL);
  } catch (e) {}
}

function clearCatalogCache() {
  try { CacheService.getScriptCache().remove(CACHE_PREFIX + 'n'); } catch (e) {}
}

function logScan(scanned, found) {
  try {
    var sh = ss_().getSheetByName(SHEET.LOG);
    if (!sh) { setup(); sh = ss_().getSheetByName(SHEET.LOG); }
    var sku = found && found !== 'NO' && found !== 'false' ? String(found).slice(0, 120) : '';
    sh.appendRow([new Date(), String(scanned || '').slice(0, 240), sku, sku ? 'YES' : 'NO']);
  } catch (e) {}
  return true;
}


/* ===================== Packing ===================== */

function str_(v, max) { return String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').trim().slice(0, max || 200); }
/** Text that the sheet must never treat as a formula. */
function safe_(v, max) { var t = str_(v, max); return /^[=+\-@]/.test(t) ? "'" + t : t; }
function fmt_(d) { return d instanceof Date && !isNaN(d) ? Utilities.formatDate(d, TZ, 'dd/MM/yyyy HH:mm') : str_(d); }
/** Short tryLock + retries. Prefer this over waitLock(30000) so clients can get LOCK_BUSY and retry. */
function tryAcquireLock_(opts) {
  opts = opts || {};
  var tries = opts.tries != null ? opts.tries : 3;
  var waitMs = opts.waitMs != null ? opts.waitMs : 8000;
  var sleepMs = opts.sleepMs != null ? opts.sleepMs : 250;
  var lock = LockService.getScriptLock();
  var i;
  for (i = 0; i < tries; i++) {
    if (lock.tryLock(waitMs)) return lock;
    if (i < tries - 1) {
      try { Utilities.sleep(sleepMs); } catch (e) {}
    }
  }
  return null;
}
function lockBusy_() { return { ok: false, error: 'LOCK_BUSY', retryable: true }; }
function lockOrThrow_() {
  var lock = tryAcquireLock_();
  if (!lock) throw new Error('ระบบไม่ว่าง ลองใหม่ / Busy, try again');
  return lock;
}
function packSaveIdKey_(id) { return 'pksave_' + String(id || ''); }
function packSaveIdGet_(id) {
  id = str_(id, 80);
  if (!id) return null;
  try {
    var raw = CacheService.getScriptCache().get(packSaveIdKey_(id));
    return raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
}
function packSaveIdPut_(id, res) {
  id = str_(id, 80);
  if (!id || !res) return;
  try { CacheService.getScriptCache().put(packSaveIdKey_(id), JSON.stringify(res), 21600); } catch (e) {}
}
function packBoxesVer_() {
  try { return CacheService.getScriptCache().get(PACK_BOXES_CACHE_PREFIX + 'ver') || '0'; }
  catch (e) { return '0'; }
}
function packTotalsCacheKey_(counter, ver) {
  return 'pktot_v2_' + String(ver == null ? packBoxesVer_() : ver) + '_' + String(counter || '').trim().toLowerCase();
}
function packLinesCacheKey_(boxNo) { return 'pkline_' + String(boxNo || '').toUpperCase(); }
function invalidatePackTotalsCache_(from) {
  // Versioned keys: bumping packBoxesVer_ orphans old pktot entries. Also drop common unscoped key if present.
  try {
    var c = CacheService.getScriptCache();
    c.remove(packTotalsCacheKey_(from, packBoxesVer_()));
  } catch (e) {}
}
/** Bump boxes-list version + drop caches so the next read sees writes immediately. */
function invalidatePackingCaches_(opts) {
  opts = opts || {};
  try {
    var c = CacheService.getScriptCache();
    var ver = Number(c.get(PACK_BOXES_CACHE_PREFIX + 'ver') || 0) + 1;
    c.put(PACK_BOXES_CACHE_PREFIX + 'ver', String(ver), 21600);
    c.remove(PACK_BOXES_CACHE_PREFIX + 'n');
    c.remove(PACK_BOXES_CACHE_PREFIX + 'meta');
    if (opts.boxNo) c.remove(packLinesCacheKey_(opts.boxNo));
    // packtotals keys include ver — bump alone invalidates; no need to remove by counter name
  } catch (e) {}
}
function packBoxesCacheGet_() {
  try {
    var c = CacheService.getScriptCache();
    var ver = c.get(PACK_BOXES_CACHE_PREFIX + 'ver') || '0';
    var n = Number(c.get(PACK_BOXES_CACHE_PREFIX + 'n') || 0);
    if (!n) return null;
    var meta = c.get(PACK_BOXES_CACHE_PREFIX + 'meta');
    if (!meta) return null;
    var m = JSON.parse(meta);
    if (String(m.ver) !== String(ver)) return null;
    var keys = [];
    var i;
    for (i = 0; i < n; i++) keys.push(PACK_BOXES_CACHE_PREFIX + i);
    var got = c.getAll(keys);
    var parts = [];
    for (i = 0; i < n; i++) {
      if (got[keys[i]] == null) return null;
      parts.push(got[keys[i]]);
    }
    return JSON.parse(parts.join(''));
  } catch (e) { return null; }
}
/** Put only if expectedVer still matches current ver (skip stale put after a concurrent write). */
function packBoxesCachePut_(list, expectedVer) {
  try {
    var c = CacheService.getScriptCache();
    var ver = c.get(PACK_BOXES_CACHE_PREFIX + 'ver') || '0';
    if (expectedVer != null && String(ver) !== String(expectedVer)) return false;
    var json = JSON.stringify(list);
    var CHUNK = 90000, obj = {}, n = 0, i;
    for (i = 0; i < json.length; i += CHUNK) obj[PACK_BOXES_CACHE_PREFIX + (n++)] = json.slice(i, i + CHUNK);
    obj[PACK_BOXES_CACHE_PREFIX + 'n'] = String(n);
    obj[PACK_BOXES_CACHE_PREFIX + 'meta'] = JSON.stringify({ ver: ver });
    c.putAll(obj, PACK_BOXES_CACHE_TTL);
    return true;
  } catch (e) { return false; }
}
function packLinesCacheGet_(boxNo) {
  try {
    var raw = CacheService.getScriptCache().get(packLinesCacheKey_(boxNo));
    if (!raw) return null;
    var o = JSON.parse(raw);
    if (!o || String(o.ver) !== String(packBoxesVer_())) return null;
    return o.lines || null;
  } catch (e) { return null; }
}
function packLinesCachePut_(boxNo, lines, expectedVer) {
  try {
    var ver = packBoxesVer_();
    if (expectedVer != null && String(ver) !== String(expectedVer)) return false;
    CacheService.getScriptCache().put(packLinesCacheKey_(boxNo), JSON.stringify({ ver: ver, lines: lines || [] }), PACK_LINES_CACHE_TTL);
    return true;
  } catch (e) { return false; }
}
/** Narrow BoxNo lookup (TextFinder) — avoids full-sheet read when possible.
 *  matchEntireCell(true) so a prefix like PK-…-001 does not match PK-…-0010. */
function findBoxByNo_(boxNo) {
  var key = str_(boxNo, 40).toUpperCase();
  if (!key) return null;
  var tabs = setupPackingIfMissing_();
  var sh = tabs.boxes;
  var last = sh.getLastRow();
  if (last < 2) return null;
  var ncol = sh.getLastColumn();
  var map = headerMap_(sh.getRange(1, 1, 1, ncol).getValues()[0].map(String));
  if (!map.BOXNO) return null;
  var finder = sh.getRange(2, map.BOXNO, last - 1, 1).createTextFinder(key).matchEntireCell(true).matchCase(false);
  var cell = finder.findNext();
  if (!cell) return null;
  var row = cell.getRow();
  var v = sh.getRange(row, 1, 1, ncol).getValues()[0];
  return boxObj_(v, map, row);
}

/**
 * Fresh Boxes read: ONE block getValues (not getDisplayValues); dates formatted in JS.
 * Output shape unchanged: created/closed as dd/MM/yyyy HH:mm, createdTs, etc.
 */
function readBoxesFresh_() {
  var sh = setupPackingIfMissing_().boxes;
  var last = sh.getLastRow();
  var ncol = Math.max(sh.getLastColumn(), 1);
  var hdr = sh.getRange(1, 1, 1, ncol).getValues()[0].map(String);
  var map = headerMap_(hdr);
  if (last < 2) return { sh: sh, map: map, list: [] };
  var need = ['BoxNo', 'Created', 'Closed', 'ShipTo', 'From', 'RefNo', 'PackedBy', 'Note', 'Lines', 'TotalQty', 'Status', 'BoxOf', 'ClientId', 'BoxCount', 'Rev'];
  var maxCol = 1;
  need.forEach(function (h) {
    var i = map[h.toUpperCase()];
    if (i && i > maxCol) maxCol = i;
  });
  var block = sh.getRange(2, 1, last - 1, maxCol).getValues();
  var list = [];
  for (var r = 0; r < block.length; r++) {
    var v = block[r];
    while (v.length < ncol) v.push('');
    var no = str_(map.BOXNO ? v[map.BOXNO - 1] : '');
    if (!no) continue;
    list.push(boxObj_(v, map, r + 2));
  }
  return { sh: sh, map: map, list: list };
}

/**
 * Boxes list for read APIs. Cache hit = no spreadsheet access.
 * Write paths must use readBoxesFresh_() + invalidatePackingCaches_.
 */
function boxesListForRead_() {
  var cached = packBoxesCacheGet_();
  if (cached) return cached;
  var ver = packBoxesVer_();
  var fresh = readBoxesFresh_();
  packBoxesCachePut_(fresh.list, ver);
  return fresh.list;
}

/** Full {sh,map,list} for write paths. Prefer readBoxesFresh_ under lock. */
function readBoxes_() {
  var cached = packBoxesCacheGet_();
  if (cached) {
    var tabs = setupPackingIfMissing_();
    var ncol = Math.max(tabs.boxes.getLastColumn(), 1);
    var map = headerMap_(tabs.boxes.getRange(1, 1, 1, ncol).getValues()[0].map(String));
    return { sh: tabs.boxes, map: map, list: cached };
  }
  var ver = packBoxesVer_();
  var fresh = readBoxesFresh_();
  packBoxesCachePut_(fresh.list, ver);
  return fresh;
}
function col_(v, map, h) { var i = map[h.toUpperCase()]; return i ? v[i - 1] : ''; }
function boxCountOf_(v) {
  var n = Math.round(Number(v));
  return n > 0 ? n : 1;
}
function revOf_(v) {
  var n = Math.round(Number(v));
  return n > 0 ? n : 0;
}
function boxSeqOf_(v) {
  var n = Math.round(Number(v));
  return n > 0 ? n : 1;
}
function boxObj_(v, map, row) {
  var created = col_(v, map, 'Created'), closed = col_(v, map, 'Closed');
  return {
    boxNo: str_(col_(v, map, 'BoxNo')),
    created: fmt_(created), closed: fmt_(closed),
    createdTs: created instanceof Date ? created.getTime() : 0,
    shipTo: str_(col_(v, map, 'ShipTo')), from: str_(col_(v, map, 'From')), refNo: str_(col_(v, map, 'RefNo')),
    packedBy: str_(col_(v, map, 'PackedBy')), note: str_(col_(v, map, 'Note'), 500),
    lines: Number(col_(v, map, 'Lines')) || 0, totalQty: Number(col_(v, map, 'TotalQty')) || 0,
    status: str_(col_(v, map, 'Status')), boxOf: str_(col_(v, map, 'BoxOf')), clientId: str_(col_(v, map, 'ClientId')),
    boxCount: boxCountOf_(col_(v, map, 'BoxCount')),
    rev: revOf_(col_(v, map, 'Rev')),
    _row: row
  };
}
/** Per-execution memo so one doGet/doPost does not re-open tabs repeatedly. */
var packingTabsMemo_ = null;
var PACK_TABS_OK_KEY = 'pk_tabs_ok';
function setupPackingIfMissing_() {
  if (packingTabsMemo_) return packingTabsMemo_;
  var ss = packingSs_();
  var b = ss.getSheetByName(SHEET.BOXES), l = ss.getSheetByName(SHEET.LINES);
  var tabsOk = false;
  try { tabsOk = CacheService.getScriptCache().get(PACK_TABS_OK_KEY) === '1'; } catch (e) {}
  if (b && l && b.getLastRow() > 0 && l.getLastRow() > 0) {
    if (!tabsOk) {
      ensureTab_(SHEET.BOXES, BOX_HEADERS, ss);
      ensureTab_(SHEET.LINES, LINE_HEADERS, ss);
      try { CacheService.getScriptCache().put(PACK_TABS_OK_KEY, '1', 21600); } catch (e2) {}
    }
    packingTabsMemo_ = { boxes: b, lines: l };
    return packingTabsMemo_;
  }
  packingTabsMemo_ = setupPacking_();
  try { CacheService.getScriptCache().put(PACK_TABS_OK_KEY, '1', 21600); } catch (e3) {}
  return packingTabsMemo_;
}
function boxRow_(map, ncol, o) {
  var row = [];
  for (var i = 0; i < ncol; i++) row.push('');
  function put(h, val) { var i = map[h.toUpperCase()]; if (i) row[i - 1] = val; }
  put('BoxNo', o.boxNo); put('Created', o.created); put('Closed', o.closed || '');
  put('ShipTo', safe_(o.shipTo, 120)); put('From', safe_(o.from, 120)); put('RefNo', safe_(o.refNo, 80)); put('PackedBy', safe_(o.packedBy, 60));
  put('Note', safe_(o.note, 500)); put('Lines', o.lines || 0); put('TotalQty', o.totalQty || 0);
  put('Status', o.status || 'Open'); put('BoxOf', safe_(o.boxOf, 20)); put('ClientId', str_(o.clientId, 60));
  put('BoxCount', boxCountOf_(o.boxCount));
  put('Rev', revOf_(o.rev));
  return row;
}
function clean_(b) { var o = {}; for (var k in b) if (k.charAt(0) !== '_') o[k] = b[k]; return o; }
function isDeleted_(b) { return String((b && b.status) || '').toUpperCase() === 'DELETED'; }
function isReportExcluded_(b) {
  var s = String((b && b.status) || '').toUpperCase();
  return s === 'DELETED' || s === 'CANCELLED';
}



/** Next PK-YYMMDD-### for today (Bangkok). Caller must hold the script lock. */
function nextBoxNo_(list) {
  var day = Utilities.formatDate(new Date(), TZ, 'yyMMdd');
  var prefix = 'PK-' + day + '-';
  var max = 0;
  list.forEach(function (b) {
    if (b.boxNo.indexOf(prefix) === 0) { var n = parseInt(b.boxNo.slice(prefix.length), 10); if (n > max) max = n; }
  });
  var props = PropertiesService.getScriptProperties();
  var last = props.getProperty('pk_last_' + day);
  if (last && Number(last) > max) max = Number(last);
  var next = max + 1;
  props.setProperty('pk_last_' + day, String(next));
  var seq = String(next);
  while (seq.length < 3) seq = '0' + seq;
  return prefix + seq;
}

/** Reserves a new box number and appends it to Boxes with Status Open. */
function newBox(info) {
  info = info || {};
  var lock = tryAcquireLock_();
  if (!lock) return lockBusy_();
  var out = null;
  try {
    var data = readBoxesFresh_();
    if (info.clientId) {
      var dup = data.list.filter(function (b) { return !isDeleted_(b) && b.clientId && b.clientId === str_(info.clientId, 60); })[0];
      if (dup) return { ok: true, box: clean_(dup), existed: true };
    }
    var o = {
      boxNo: nextBoxNo_(data.list), created: new Date(), closed: '', shipTo: info.shipTo, from: info.from, refNo: info.refNo,
      packedBy: info.packedBy, note: info.note, lines: 0, totalQty: 0, status: 'Open', boxOf: info.boxOf, boxCount: 1, clientId: info.clientId, rev: 0
    };
    var ncol = data.sh.getLastColumn();
    data.sh.appendRow(boxRow_(data.map, ncol, o));
    // Flush before release so the next lock holder sees this BoxNo (avoids duplicate nextBoxNo_).
    SpreadsheetApp.flush();
    invalidatePackingCaches_({ from: o.from });
    o.createdTs = o.created.getTime();
    data.list.push(o);
    out = { ok: true, box: { boxNo: o.boxNo, created: fmt_(o.created), closed: '', shipTo: str_(o.shipTo), from: str_(o.from), refNo: str_(o.refNo), packedBy: str_(o.packedBy), note: str_(o.note, 500), lines: 0, totalQty: 0, status: 'Open', boxOf: str_(o.boxOf), boxCount: 1, clientId: str_(o.clientId, 60), rev: 0 } };
  } finally { lock.releaseLock(); }
  return out;
}

function cleanLines_(lines) {
  var out = [];
  (lines || []).forEach(function (l) {
    if (!l) return;
    var qty = Math.round(Number(l.qty));
    if (!(qty > 0)) return;
    var sku = str_(l.sku, 40), ean = str_(l.ean, 60), desc = str_(l.desc, 200);
    if (!sku && !ean && !desc) return;
    out.push({ sku: sku, ean: ean, desc: desc, brand: str_(l.brand, 80), qty: Math.min(qty, 99999), flag: str_(l.flag, 40), boxSeq: boxSeqOf_(l.boxSeq != null ? l.boxSeq : l.box) });
  });
  return out;
}
function resolveBoxCount_(box, lines) {
  var max = 1;
  (lines || []).forEach(function (l) { if (l.boxSeq > max) max = l.boxSeq; });
  var n = Math.round(Number(box && box.boxCount));
  if (n > max) max = n;
  return max;
}

/** Saves a box: new (no boxNo) gets a number; existing gets its lines replaced. */
function saveBox(box, opts) {
  box = box || {};
  opts = opts || {};
  var saveId = str_(opts.saveId, 80);
  if (saveId) {
    var replay = packSaveIdGet_(saveId);
    if (replay && replay.ok) {
      replay.replayed = true;
      return replay;
    }
  }
  var lines = cleanLines_(box.lines);
  if (!lines.length) throw new Error('กล่องว่าง / Box has no lines');
  var total = lines.reduce(function (a, l) { return a + l.qty; }, 0);
  var boxCount = resolveBoxCount_(box, lines);
  var itemsOut = lines.map(function (l, i) {
    return { line: i + 1, k: packLineKey_(l), sku: l.sku, ean: l.ean, desc: l.desc, brand: l.brand, qty: l.qty, flag: l.flag, boxSeq: l.boxSeq };
  });
  var no = str_(box.boxNo, 40).toUpperCase();
  if (no && !BOX_RE.test(no)) {
    // May still resolve via clientId under lock
  }

  var lock = tryAcquireLock_();
  if (!lock) return lockBusy_();
  var out = null;
  var staleFound = null;
  var staleExp = null;
  try {
    if (saveId) {
      var again = packSaveIdGet_(saveId);
      if (again && again.ok) {
        again.replayed = true;
        return again;
      }
    }
    var tabs = setupPackingIfMissing_();
    var sh = tabs.boxes;
    var ncol = sh.getLastColumn();
    var map = headerMap_(sh.getRange(1, 1, 1, ncol).getDisplayValues()[0]);
    var found = null;
    if (no) found = findBoxByNo_(no);
    if (!found && box.clientId) {
      // Rare path: resolve by clientId via full read under lock
      var data = readBoxesFresh_();
      map = data.map; sh = data.sh; ncol = data.sh.getLastColumn();
      found = data.list.filter(function (b) { return !isDeleted_(b) && b.clientId && b.clientId === str_(box.clientId, 60); })[0] || null;
      if (found && !no) no = found.boxNo.toUpperCase();
    }
    if (found && isDeleted_(found)) throw new Error('กล่องถูกลบแล้ว / Box was deleted');
    if (no && !found && !BOX_RE.test(no)) no = '';
    var expRev = opts.expectedRev;
    if (found && expRev != null && expRev !== '' && isFinite(Number(expRev)) && Number(expRev) !== revOf_(found.rev)) {
      staleFound = found;
      staleExp = Number(expRev);
    } else {
      var now = new Date();
      var o = {
        shipTo: box.shipTo, from: box.from, refNo: box.refNo, packedBy: box.packedBy, note: box.note, boxOf: boxCount + ' boxes',
        boxCount: boxCount,
        lines: lines.length, totalQty: total, closed: now, clientId: box.clientId
      };
      if (found) {
        var cur = sh.getRange(found._row, 1, 1, ncol).getValues()[0];
        o.boxNo = found.boxNo;
        o.created = col_(cur, map, 'Created') || now;
        o.status = (found.status === 'Closed' || found.status === 'Edited') ? 'Edited' : 'Closed';
        o.clientId = found.clientId || o.clientId;
        o.rev = revOf_(found.rev) + 1;
        sh.getRange(found._row, 1, 1, ncol).setValues([boxRow_(map, ncol, o)]);
      } else {
        var listForNext = readBoxesFresh_().list;
        o.boxNo = no || nextBoxNo_(listForNext);
        var c = Number(box.createdTs) > 0 ? new Date(Number(box.createdTs)) : now;
        o.created = isNaN(c.getTime()) || c > now ? now : c;
        o.status = 'Closed';
        o.rev = 1;
        sh.appendRow(boxRow_(map, ncol, o));
      }
      replaceLines_(o.boxNo, lines);
      // Flush before release so the next lock holder sees Rev / BoxNo (Apps Script guidance).
      SpreadsheetApp.flush();
      invalidatePackingCaches_({ boxNo: o.boxNo, from: o.from });
      var saved = { boxNo: o.boxNo, created: fmt_(o.created), closed: fmt_(now), shipTo: str_(o.shipTo), from: str_(o.from), refNo: str_(o.refNo), packedBy: str_(o.packedBy), note: str_(o.note, 500), lines: o.lines, totalQty: total, status: o.status, boxOf: str_(o.boxOf), boxCount: boxCount, clientId: str_(o.clientId, 60), rev: o.rev, supportsDelta: true };
      saved.createdTs = (o.created instanceof Date && !isNaN(o.created)) ? o.created.getTime() : (Number(box.createdTs) || 0);
      saved.items = itemsOut;
      out = { ok: true, box: saved, rev: saved.rev, supportsDelta: true };
      if (saveId) packSaveIdPut_(saveId, out);
    }
  } finally { lock.releaseLock(); }
  if (staleFound) {
    var latest = clean_(staleFound);
    latest.items = boxItems_(staleFound.boxNo);
    latest.supportsDelta = true;
    latest.peers = packListPeers_(staleFound.boxNo, opts.deviceId);
    return { ok: false, error: 'STALE_VERSION', rev: latest.rev, expectedRev: staleExp, supportsDelta: true, box: latest };
  }
  return out;
}

/** Scoped BoxLines replace: overwrite in place / blank extras / append remainder. No deleteRows / full-sheet rewrite.
 *  Contiguous hits: one setValues for the overlap block and one for blank leftovers. Non-contiguous: per-row. */
function replaceLines_(boxNo, lines) {
  var sh = setupPackingIfMissing_().lines;
  var last = sh.getLastRow();
  var ncol = Math.max(sh.getLastColumn(), LINE_HEADERS.length);
  var map = headerMap_(sh.getRange(1, 1, 1, ncol).getValues()[0].map(String));
  var key = String(boxNo || '').toUpperCase();
  var hit = [];
  if (last >= 2 && map.BOXNO) {
    var ids = sh.getRange(2, map.BOXNO, last - 1, 1).getValues();
    var i;
    for (i = 0; i < ids.length; i++) {
      if (String(ids[i][0]).trim().toUpperCase() === key) hit.push(i + 2);
    }
  }
  function buildRow(l, lineNo) {
    var r = [];
    var c;
    for (c = 0; c < ncol; c++) r.push('');
    function put(h, v) { var j = map[h.toUpperCase()]; if (j) r[j - 1] = v; }
    put('BoxNo', boxNo); put('Line', lineNo); put('SKU', safe_(l.sku, 40)); put('EAN scanned', safe_(l.ean, 60));
    put('Description', safe_(l.desc, 200)); put('Brand', safe_(l.brand, 80)); put('Qty', l.qty); put('Flag', safe_(l.flag, 40));
    put('BoxSeq', boxSeqOf_(l.boxSeq));
    return r;
  }
  function blankRow() {
    var r = [];
    var bi;
    for (bi = 0; bi < ncol; bi++) r.push('');
    return r;
  }
  function formatBlock_(start, n) {
    if (!(n > 0)) return;
    sh.getRange(start, 1, n, ncol).setNumberFormat('@');
    if (map.LINE) sh.getRange(start, map.LINE, n, 1).setNumberFormat('0');
    if (map.QTY) sh.getRange(start, map.QTY, n, 1).setNumberFormat('0');
    if (map.BOXSEQ) sh.getRange(start, map.BOXSEQ, n, 1).setNumberFormat('0');
  }
  var nNew = (lines || []).length;
  var nOld = hit.length;

  if (nOld === 0) {
    if (!nNew) return;
    var start = lastDataRow_(sh, map.BOXNO) + 1;
    var rows = lines.map(function (l, idx) { return buildRow(l, idx + 1); });
    formatBlock_(start, rows.length);
    sh.getRange(start, 1, rows.length, ncol).setValues(rows);
    return;
  }

  var writeN = Math.min(nNew, nOld);
  var contiguous = hit[hit.length - 1] - hit[0] + 1 === hit.length;
  var w;
  if (contiguous) {
    if (writeN > 0) {
      var block = [];
      for (w = 0; w < writeN; w++) block.push(buildRow(lines[w], w + 1));
      formatBlock_(hit[0], writeN);
      sh.getRange(hit[0], 1, writeN, ncol).setValues(block);
    }
    // Blank leftover old rows in one write (readLines_ / getPackTotals skip empty BoxNo)
    if (nOld > writeN) {
      var blanks = [];
      for (w = writeN; w < nOld; w++) blanks.push(blankRow());
      sh.getRange(hit[writeN], 1, blanks.length, ncol).setValues(blanks);
    }
  } else {
    for (w = 0; w < writeN; w++) {
      sh.getRange(hit[w], 1, 1, ncol).setValues([buildRow(lines[w], w + 1)]);
    }
    for (w = writeN; w < nOld; w++) {
      sh.getRange(hit[w], 1, 1, ncol).setValues([blankRow()]);
    }
  }
  if (nNew > nOld) {
    var extra = [];
    for (w = nOld; w < nNew; w++) extra.push(buildRow(lines[w], w + 1));
    var appendAt = lastDataRow_(sh, map.BOXNO) + 1;
    formatBlock_(appendAt, extra.length);
    sh.getRange(appendAt, 1, extra.length, ncol).setValues(extra);
  }
}
function lastDataRow_(sh, col) {
  var last = sh.getLastRow();
  if (last < 2) return 1;
  var v = sh.getRange(2, col, last - 1, 1).getValues();
  for (var i = v.length - 1; i >= 0; i--) if (String(v[i][0]).trim()) return i + 2;
  return 1;
}

function readLines_(boxNo) {
  var key = boxNo ? String(boxNo).toUpperCase() : '';
  if (key) {
    var cached = packLinesCacheGet_(key);
    if (cached) return cached;
  }
  var ver = packBoxesVer_();
  var sh = setupPackingIfMissing_().lines;
  var last = sh.getLastRow();
  if (last < 2) {
    if (key) packLinesCachePut_(key, [], ver);
    return [];
  }
  var ncol = sh.getLastColumn();
  var map = headerMap_(sh.getRange(1, 1, 1, ncol).getValues()[0].map(String));
  var out = [];
  if (key && map.BOXNO) {
    // BoxNo column + scoped row block (no full-sheet getDisplayValues)
    var ids = sh.getRange(2, map.BOXNO, last - 1, 1).getValues();
    var hits = [];
    var i;
    for (i = 0; i < ids.length; i++) {
      if (String(ids[i][0] || '').trim().toUpperCase() === key) hits.push(i + 2);
    }
    if (hits.length) {
      var contiguous = hits[hits.length - 1] - hits[0] + 1 === hits.length;
      var rows;
      if (contiguous) {
        rows = sh.getRange(hits[0], 1, hits.length, ncol).getValues();
        for (i = 0; i < rows.length; i++) out.push(lineObjFromRow_(rows[i], map));
      } else {
        for (i = 0; i < hits.length; i++) {
          out.push(lineObjFromRow_(sh.getRange(hits[i], 1, 1, ncol).getValues()[0], map));
        }
      }
    }
    packLinesCachePut_(key, out, ver);
    return out;
  }
  // Full scan (export / report) — getValues only
  var vals = sh.getRange(1, 1, last, ncol).getValues();
  for (var r = 1; r < vals.length; r++) {
    var no = String(col_(vals[r], map, 'BoxNo') || '').trim();
    if (!no) continue;
    out.push(lineObjFromRow_(vals[r], map));
  }
  return out;
}
function lineObjFromRow_(v, map) {
  return {
    boxNo: unq_(col_(v, map, 'BoxNo')),
    line: Number(col_(v, map, 'Line')) || 0,
    sku: unq_(col_(v, map, 'SKU')),
    ean: unq_(col_(v, map, 'EAN scanned')),
    desc: unq_(col_(v, map, 'Description')),
    brand: unq_(col_(v, map, 'Brand')),
    qty: Number(String(col_(v, map, 'Qty')).replace(/,/g, '')) || 0,
    flag: unq_(col_(v, map, 'Flag')),
    boxSeq: boxSeqOf_(col_(v, map, 'BoxSeq'))
  };
}
function unq_(v) { return String(v == null ? '' : v).trim(); }

function cancelBox(boxNo) {
  var no = str_(boxNo, 40).toUpperCase();
  var lock = lockOrThrow_();
  var out;
  try {
    var data = readBoxesFresh_();
    var b = data.list.filter(function (x) { return x.boxNo.toUpperCase() === no; })[0];
    if (!b) return { ok: false, error: 'ไม่พบกล่อง / Box not found' };
    if (isDeleted_(b)) return { ok: true, boxNo: b.boxNo, status: 'Deleted' };
    data.sh.getRange(b._row, data.map.STATUS).setValue('Cancelled');
    SpreadsheetApp.flush();
    invalidatePackingCaches_({ boxNo: b.boxNo, from: b.from });
    out = { ok: true, boxNo: b.boxNo, status: 'Cancelled' };
  } finally { lock.releaseLock(); }
  return out;
}

/** Soft-deletes a box (Status=Deleted). BoxLines are kept. Idempotent. */
function deleteBox(boxNo, by) {
  var no = str_(boxNo, 40).toUpperCase();
  if (!no) return { ok: false, error: 'missing no' };
  var lock = lockOrThrow_();
  var out;
  try {
    ensureTab_(SHEET.BOXES, BOX_HEADERS, packingSs_());
    var data = readBoxesFresh_();
    var b = data.list.filter(function (x) { return x.boxNo.toUpperCase() === no; })[0];
    if (!b) return { ok: false, error: 'ไม่พบกล่อง / Box not found' };
    if (isDeleted_(b)) return { ok: true, boxNo: b.boxNo, status: 'Deleted', existed: true };
    var now = new Date();
    data.sh.getRange(b._row, data.map.STATUS).setValue('Deleted');
    if (data.map.DELETEDAT) data.sh.getRange(b._row, data.map.DELETEDAT).setValue(now);
    if (data.map.DELETEDBY) data.sh.getRange(b._row, data.map.DELETEDBY).setValue(safe_(by, 60));
    SpreadsheetApp.flush();
    invalidatePackingCaches_({ boxNo: b.boxNo, from: b.from });
    out = { ok: true, boxNo: b.boxNo, status: 'Deleted' };
  } finally { lock.releaseLock(); }
  return out;
}

function listBoxes(q, limit) {
  var all = boxesListForRead_();
  var n = Math.min(Math.max(Number(limit) || 200, 1), 1000);
  var needle = str_(q, 80).toLowerCase();
  var list = all.filter(function (b) { return !isDeleted_(b); }).slice().reverse();
  var shipTos = [], seen = {};
  list.forEach(function (b) {
    var k = b.shipTo.toLowerCase();
    if (b.shipTo && !seen[k] && shipTos.length < 30) { seen[k] = 1; shipTos.push(b.shipTo); }
  });
  if (needle) list = list.filter(function (b) { return (b.boxNo + ' ' + b.shipTo + ' ' + (b.from || '') + ' ' + b.refNo + ' ' + b.packedBy).toLowerCase().indexOf(needle) >= 0; });
  return { ok: true, total: list.length, boxes: list.slice(0, n).map(clean_), shipTos: shipTos };
}

function getBox(no) {
  var key = str_(no, 40).toUpperCase();
  if (!key) return { ok: false, error: 'missing no' };
  var b = null;
  var cached = packBoxesCacheGet_();
  if (cached) {
    for (var i = 0; i < cached.length; i++) {
      if (String(cached[i].boxNo).toUpperCase() === key) { b = cached[i]; break; }
    }
  }
  if (!b) b = findBoxByNo_(key);
  if (!b) return { ok: false, error: 'ไม่พบกล่อง ' + key + ' / Box not found' };
  var box = clean_(b);
  // boxItems_ → readLines_ uses lines cache (zero sheet when both caches warm)
  box.items = boxItems_(b.boxNo);
  box.supportsDelta = true;
  return { ok: true, box: box };
}
/** Lines of one PK in Line order, each with the app's line key k (S:SKU / N:EAN-or-desc). */
function boxItems_(boxNo) {
  return readLines_(boxNo).sort(function (a, c) { return a.line - c.line; }).map(function (l) { l.k = packLineKey_(l); return l; });
}

var EXPORT_COLS = ['BoxNo', 'Created', 'Closed', 'ShipTo', 'From', 'RefNo', 'PackedBy', 'Status', 'BoxOf', 'Box', 'Line', 'SKU', 'EAN scanned', 'Description', 'Brand', 'Qty', 'Flag'];
/** Flattened lines joined with their box header. days = only boxes created in the last N days. */
function parseNos_(no, nos) {
  var out = [], seen = {};
  function add(s) {
    String(s == null ? '' : s).split(/[\s,]+/).forEach(function (x) {
      x = str_(x, 40).toUpperCase();
      if (x && !seen[x]) { seen[x] = 1; out.push(x); }
    });
  }
  add(no);
  if (Object.prototype.toString.call(nos) === '[object Array]') {
    for (var i = 0; i < nos.length; i++) add(nos[i]);
  } else {
    add(nos);
  }
  return out;
}
function exportLines(days, no, nos) {
  var all = boxesListForRead_();
  var want = parseNos_(no, nos);
  var wantMap = null;
  if (want.length) {
    wantMap = {};
    want.forEach(function (k) { wantMap[k] = 1; });
  }
  var byNo = {};
  var since = Number(days) > 0 ? Date.now() - Number(days) * 86400000 : 0;
  all.forEach(function (b) {
    if (isDeleted_(b)) return;
    if (wantMap && !wantMap[b.boxNo.toUpperCase()]) return;
    if (!since || b.createdTs >= since) byNo[b.boxNo.toUpperCase()] = b;
  });
  var lineKey = (!wantMap || want.length !== 1) ? '' : want[0];
  var rows = [];
  readLines_(lineKey).forEach(function (l) {
    var b = byNo[l.boxNo.toUpperCase()];
    if (!b) return;
    rows.push([b.boxNo, b.created, b.closed, b.shipTo, b.from, b.refNo, b.packedBy, b.status, (l.boxSeq || 1) + '/' + (b.boxCount || 1), l.boxSeq || 1, l.line, l.sku, l.ean, l.desc, l.brand, l.qty, l.flag]);
  });
  return { ok: true, cols: EXPORT_COLS, rows: rows };
}

/** Menu: builds the PackingReport tab (summary per PK / per physical box, then all lines). Cancelled and Deleted PKs are excluded. */
function buildPackingReport() {
  var data = readBoxes_();
  var lines = readLines_('');
  var by = {};
  lines.forEach(function (l) { (by[l.boxNo.toUpperCase()] || (by[l.boxNo.toUpperCase()] = [])).push(l); });
  var boxes = data.list.filter(function (b) { return !isReportExcluded_(b); });
  var ss = ss_();
  var sh = ss.getSheetByName(SHEET.REPORT) || ss.insertSheet(SHEET.REPORT);
  sh.clear();
  var sumHead = ['BoxNo', 'Created', 'Closed', 'ShipTo', 'From', 'RefNo', 'PackedBy', 'BoxCount', 'Status', 'Lines', 'TotalQty', 'NotInMaster lines'];
  var perHead = ['BoxNo', 'Box', 'ShipTo', 'From', 'RefNo', 'Lines', 'TotalQty'];
  var sum = [], per = [], flat = [], tq = 0, tl = 0, tb = 0;
  boxes.forEach(function (b) {
    var ls = (by[b.boxNo.toUpperCase()] || []).sort(function (a, c) {
      var sa = a.boxSeq || 1, sc = c.boxSeq || 1;
      if (sa !== sc) return sa - sc;
      return a.line - c.line;
    });
    var q = 0, nim = 0;
    var bySeq = {};
    ls.forEach(function (l) {
      q += l.qty; if (l.flag) nim++;
      var seq = l.boxSeq || 1;
      if (!bySeq[seq]) bySeq[seq] = { n: 0, q: 0 };
      bySeq[seq].n++; bySeq[seq].q += l.qty;
      flat.push([b.boxNo, seq, b.shipTo, b.from, b.refNo, b.closed || b.created, l.line, l.sku, l.ean, l.desc, l.brand, l.qty, l.flag]);
    });
    var nBox = b.boxCount || 1;
    var seqs = Object.keys(bySeq).map(Number);
    seqs.sort(function (a, c) { return a - c; });
    seqs.forEach(function (seq) {
      per.push([b.boxNo, seq, b.shipTo, b.from, b.refNo, bySeq[seq].n, bySeq[seq].q]);
    });
    if (nBox > seqs.length) nBox = Math.max(nBox, seqs.length || 1);
    tb += nBox;
    tq += q; tl += ls.length;
    sum.push([b.boxNo, b.created, b.closed, b.shipTo, b.from, b.refNo, b.packedBy, nBox, b.status, ls.length, q, nim]);
  });
  var r = 1;
  sh.getRange(r, 1).setValue('Packing report · ' + Utilities.formatDate(new Date(), TZ, 'dd/MM/yyyy HH:mm') + ' · ' + boxes.length + ' packing lists · ' + tb + ' boxes · ' + tl + ' lines · ' + tq + ' pcs').setFontWeight('bold').setFontSize(12);
  r = 3;
  sh.getRange(r, 1).setValue('Summary per packing list').setFontWeight('bold');
  r++;
  sh.getRange(r, 1, 1, sumHead.length).setValues([sumHead]).setFontWeight('bold').setBackground('#f1e3cf');
  if (sum.length) sh.getRange(r + 1, 1, sum.length, sumHead.length).setNumberFormat('@').setValues(sum);
  if (sum.length) sh.getRange(r + 1, 8, sum.length, 4).setNumberFormat('0');
  r += sum.length + 1;
  sh.getRange(r, 1, 1, 11).setValues([['TOTAL', '', '', '', '', '', '', tb, '', tl, tq]]).setFontWeight('bold');
  r += 3;
  sh.getRange(r, 1).setValue('Summary per box').setFontWeight('bold');
  r++;
  sh.getRange(r, 1, 1, perHead.length).setValues([perHead]).setFontWeight('bold').setBackground('#f1e3cf');
  if (per.length) {
    sh.getRange(r + 1, 1, per.length, perHead.length).setNumberFormat('@').setValues(per);
    sh.getRange(r + 1, 2, per.length, 1).setNumberFormat('0');
    sh.getRange(r + 1, 6, per.length, 2).setNumberFormat('0');
  }
  r += (per.length || 0) + 3;
  var flatHead = ['BoxNo', 'Box', 'ShipTo', 'From', 'RefNo', 'Date', 'Line', 'SKU', 'EAN scanned', 'Description', 'Brand', 'Qty', 'Flag'];
  sh.getRange(r, 1).setValue('All lines').setFontWeight('bold');
  r++;
  sh.getRange(r, 1, 1, flatHead.length).setValues([flatHead]).setFontWeight('bold').setBackground('#f1e3cf');
  if (flat.length) {
    sh.getRange(r + 1, 1, flat.length, flatHead.length).setNumberFormat('@').setValues(flat);
    sh.getRange(r + 1, 2, flat.length, 1).setNumberFormat('0');
    sh.getRange(r + 1, 7, flat.length, 1).setNumberFormat('0');
    sh.getRange(r + 1, 12, flat.length, 1).setNumberFormat('0');
  }
  sh.setFrozenRows(0);
  try { sh.autoResizeColumns(1, flatHead.length); } catch (e) {}
  return { ok: true, boxes: boxes.length, packBoxes: tb, lines: tl, qty: tq };
}


/** Creates / formats CountSessions, CountSOH, CountLines. Safe to re-run (never clears data). */
function setupCount_() {
  var pss = packingSs_();
  var sess = ensureTab_(SHEET.CSESS, SESS_HEADERS, pss);
  var n = Math.max(sess.getMaxRows() - 1, 1);
  var sm = headerMap_(sess.getRange(1, 1, 1, sess.getLastColumn()).getDisplayValues()[0]);
  if (sm.SESSIONNO) sess.getRange(2, sm.SESSIONNO, n, 1).setNumberFormat('@');
  if (sm.CREATED) sess.getRange(2, sm.CREATED, n, 1).setNumberFormat('dd/mm/yyyy HH:mm');
  if (sm.COUNTDATE) sess.getRange(2, sm.COUNTDATE, n, 1).setNumberFormat('@');
  if (sm.COUNTERCODE) sess.getRange(2, sm.COUNTERCODE, n, 1).setNumberFormat('@');
  if (sm.CLIENTID) sess.getRange(2, sm.CLIENTID, n, 1).setNumberFormat('@');
  if (sm.DELETEDAT) sess.getRange(2, sm.DELETEDAT, n, 1).setNumberFormat('dd/mm/yyyy HH:mm');
  if (sm.UPDATED) sess.getRange(2, sm.UPDATED, n, 1).setNumberFormat('dd/mm/yyyy HH:mm');
  var soh = ensureTab_(SHEET.CSOH, SOH_HEADERS, pss);
  var m = Math.max(soh.getMaxRows() - 1, 1);
  var om = headerMap_(soh.getRange(1, 1, 1, soh.getLastColumn()).getDisplayValues()[0]);
  if (om.SESSIONNO) soh.getRange(2, om.SESSIONNO, m, 1).setNumberFormat('@');
  if (om.SKU) soh.getRange(2, om.SKU, m, 1).setNumberFormat('@');
  if (om.BARCODE) soh.getRange(2, om.BARCODE, m, 1).setNumberFormat('@');
  var lines = ensureTab_(SHEET.CLINES, CLINE_HEADERS, pss);
  var k = Math.max(lines.getMaxRows() - 1, 1);
  var lm = headerMap_(lines.getRange(1, 1, 1, lines.getLastColumn()).getDisplayValues()[0]);
  if (lm.SESSIONNO) lines.getRange(2, lm.SESSIONNO, k, 1).setNumberFormat('@');
  if (lm.TIMESTAMP) lines.getRange(2, lm.TIMESTAMP, k, 1).setNumberFormat('dd/mm/yyyy HH:mm:ss');
  if (lm.SCANNED) lines.getRange(2, lm.SCANNED, k, 1).setNumberFormat('@');
  if (lm.SKU) lines.getRange(2, lm.SKU, k, 1).setNumberFormat('@');
  if (lm.BARCODE) lines.getRange(2, lm.BARCODE, k, 1).setNumberFormat('@');
  if (lm.EVENTID) lines.getRange(2, lm.EVENTID, k, 1).setNumberFormat('@');
  return { sess: sess, soh: soh, lines: lines };
}
function setupCountIfMissing_() {
  var ss = packingSs_();
  var a = ss.getSheetByName(SHEET.CSESS), b = ss.getSheetByName(SHEET.CSOH), c = ss.getSheetByName(SHEET.CLINES);
  if (a && b && c && a.getLastRow() > 0 && b.getLastRow() > 0 && c.getLastRow() > 0) {
    ensureTab_(SHEET.CSESS, SESS_HEADERS, ss);
    ensureTab_(SHEET.CSOH, SOH_HEADERS, ss);
    ensureTab_(SHEET.CLINES, CLINE_HEADERS, ss);
    return { sess: a, soh: b, lines: c };
  }
  return setupCount_();
}
function scDeleted_(o) { return String((o && o.status) || '').toUpperCase() === 'DELETED'; }
function nextSessNo_(list) {
  var day = Utilities.formatDate(new Date(), TZ, 'yyMMdd');
  var prefix = 'SC-' + day + '-';
  var max = 0;
  (list || []).forEach(function (b) {
    if (b.sessionNo && b.sessionNo.indexOf(prefix) === 0) {
      var n = parseInt(b.sessionNo.slice(prefix.length), 10);
      if (n > max) max = n;
    }
  });
  var props = PropertiesService.getScriptProperties();
  var last = props.getProperty('sc_last_' + day);
  if (last && Number(last) > max) max = Number(last);
  var next = max + 1;
  props.setProperty('sc_last_' + day, String(next));
  var seq = String(next);
  while (seq.length < 3) seq = '0' + seq;
  return prefix + seq;
}
function readSessions_() {
  var tabs = setupCountIfMissing_();
  var sh = tabs.sess;
  var last = sh.getLastRow();
  var ncol = Math.max(sh.getLastColumn(), SESS_HEADERS.length);
  var map = headerMap_(sh.getRange(1, 1, 1, ncol).getDisplayValues()[0]);
  var list = [];
  if (last >= 2) {
    var vals = sh.getRange(2, 1, last - 1, ncol).getDisplayValues();
    var raw = sh.getRange(2, 1, last - 1, ncol).getValues();
    for (var i = 0; i < vals.length; i++) list.push(sessObj_(map, vals[i], raw[i], i + 2));
  }
  return { sh: sh, map: map, ncol: ncol, list: list, tabs: tabs };
}
function sessObj_(map, v, raw, row) {
  function d(h) { return col_(v, map, h); }
  return {
    sessionNo: str_(d('SessionNo')), created: d('Created'), countDate: str_(d('CountDate'), 40),
    counterCode: str_(d('CounterCode'), 40), counterName: str_(d('CounterName'), 120),
    countedBy: str_(d('CountedBy'), 80), status: str_(d('Status')) || 'Open',
    clientId: str_(d('ClientId'), 60), deletedAt: d('DeletedAt'), deletedBy: str_(d('DeletedBy'), 80),
    sohAsOf: str_(d('SohAsOf'), 80), sohFile: str_(d('SohFile'), 200),
    sohRows: Number(d('SohRows')) || 0, sohQty: Number(d('SohQty')) || 0,
    brands: str_(d('Brands'), 2000), countBrands: str_(d('CountBrands'), 2000),
    lineCount: Number(d('LineCount')) || 0, totalCounted: Number(d('TotalCounted')) || 0,
    updated: d('Updated'), _row: row
  };
}
function sessRow_(map, ncol, o) {
  var row = [];
  for (var i = 0; i < ncol; i++) row.push('');
  function put(h, val) { var i = map[h.toUpperCase()]; if (i) row[i - 1] = val; }
  put('SessionNo', o.sessionNo); put('Created', o.created || ''); put('CountDate', safe_(o.countDate, 40));
  put('CounterCode', safe_(o.counterCode, 40)); put('CounterName', safe_(o.counterName, 120));
  put('CountedBy', safe_(o.countedBy, 80)); put('Status', o.status || 'Open');
  put('ClientId', str_(o.clientId, 60)); put('DeletedAt', o.deletedAt || ''); put('DeletedBy', safe_(o.deletedBy, 80));
  put('SohAsOf', safe_(o.sohAsOf, 80)); put('SohFile', safe_(o.sohFile, 200));
  put('SohRows', o.sohRows || 0); put('SohQty', o.sohQty || 0);
  put('Brands', safe_(o.brands, 2000)); put('CountBrands', safe_(o.countBrands, 2000));
  put('LineCount', o.lineCount || 0); put('TotalCounted', o.totalCounted || 0);
  put('Updated', o.updated || '');
  return row;
}
function cleanSess_(o) { var x = {}; for (var k in o) if (k.charAt(0) !== '_') x[k] = o[k]; return x; }
function findSess_(data, no) {
  var key = String(no || '').trim().toUpperCase();
  if (!key) return null;
  for (var i = 0; i < data.list.length; i++) if (String(data.list[i].sessionNo).toUpperCase() === key) return data.list[i];
  return null;
}
function writeSessRow_(data, o) {
  var row = sessRow_(data.map, data.ncol, o);
  if (o._row) data.sh.getRange(o._row, 1, 1, data.ncol).setValues([row]);
  else { data.sh.appendRow(row); o._row = data.sh.getLastRow(); }
}
function newSession(info) {
  info = info || {};
  var lock = lockOrThrow_();
  try {
    var data = readSessions_();
    if (info.clientId) {
      var dup = data.list.filter(function (b) { return !scDeleted_(b) && b.clientId && b.clientId === str_(info.clientId, 60); })[0];
      if (dup) return { ok: true, session: cleanSess_(dup), existed: true };
    }
    var now = new Date();
    var o = {
      sessionNo: nextSessNo_(data.list), created: now,
      countDate: str_(info.countDate, 40) || Utilities.formatDate(now, TZ, 'dd/MM/yyyy'),
      counterCode: info.counterCode, counterName: info.counterName, countedBy: info.countedBy,
      status: 'Open', clientId: info.clientId, sohRows: 0, sohQty: 0, lineCount: 0, totalCounted: 0,
      brands: info.brands || '', countBrands: info.countBrands || '', updated: now
    };
    writeSessRow_(data, o);
    SpreadsheetApp.flush();
    return { ok: true, session: cleanSess_(o) };
  } finally { lock.releaseLock(); }
}
function saveSession(info) {
  info = info || {};
  var no = str_(info.sessionNo);
  if (!no) return { ok: false, error: 'missing session' };
  var lock = lockOrThrow_();
  try {
    var data = readSessions_();
    var o = findSess_(data, no);
    if (!o || scDeleted_(o)) return { ok: false, error: 'not found' };
    ['countDate', 'counterCode', 'counterName', 'countedBy', 'sohAsOf', 'sohFile', 'brands', 'countBrands', 'status'].forEach(function (k) {
      if (info[k] != null) o[k] = info[k];
    });
    if (info.sohRows != null) o.sohRows = Number(info.sohRows) || 0;
    if (info.sohQty != null) o.sohQty = Number(info.sohQty) || 0;
    o.updated = new Date();
    writeSessRow_(data, o);
    SpreadsheetApp.flush();
    return { ok: true, session: cleanSess_(o) };
  } finally { lock.releaseLock(); }
}
function deleteSession(no, deletedBy) {
  var lock = lockOrThrow_();
  try {
    var data = readSessions_();
    var o = findSess_(data, no);
    if (!o) return { ok: false, error: 'not found' };
    if (scDeleted_(o)) return { ok: true, status: 'Deleted', existed: true };
    o.status = 'Deleted'; o.deletedAt = new Date(); o.deletedBy = str_(deletedBy, 80); o.updated = o.deletedAt;
    writeSessRow_(data, o);
    SpreadsheetApp.flush();
    return { ok: true, status: 'Deleted' };
  } finally { lock.releaseLock(); }
}
function listSessions(q, limit) {
  var data = readSessions_();
  var needle = String(q || '').trim().toLowerCase();
  var out = data.list.filter(function (s) {
    if (scDeleted_(s)) return false;
    if (!needle) return true;
    return (s.sessionNo + ' ' + s.counterCode + ' ' + s.counterName + ' ' + s.countedBy + ' ' + s.countDate).toLowerCase().indexOf(needle) >= 0;
  });
  out.sort(function (a, b) { return (b._row || 0) - (a._row || 0); });
  var cap = Math.max(1, Math.min(Number(limit) || 100, 300));
  return { ok: true, sessions: out.slice(0, cap).map(cleanSess_) };
}
function readSoh_(tabs, no) {
  var sh = tabs.soh;
  var last = sh.getLastRow();
  var ncol = Math.max(sh.getLastColumn(), SOH_HEADERS.length);
  var map = headerMap_(sh.getRange(1, 1, 1, ncol).getDisplayValues()[0]);
  var rows = [];
  if (last < 2) return rows;
  var key = String(no || '').trim().toUpperCase();
  var vals = sh.getRange(2, 1, last - 1, ncol).getDisplayValues();
  for (var i = 0; i < vals.length; i++) {
    if (str_(col_(vals[i], map, 'SessionNo')).toUpperCase() !== key) continue;
    rows.push({
      sku: str_(col_(vals[i], map, 'SKU'), 40), barcode: str_(col_(vals[i], map, 'Barcode'), 60),
      brand: str_(col_(vals[i], map, 'Brand'), 80), desc: str_(col_(vals[i], map, 'Description'), 200),
      qty: Number(col_(vals[i], map, 'Qty')) || 0,
      avgCost: Number(col_(vals[i], map, 'AvgCost')) || 0, value: Number(col_(vals[i], map, 'Value')) || 0,
      line: Number(col_(vals[i], map, 'Line')) || (rows.length + 1),
      group: str_(col_(vals[i], map, 'Group'), 20), groupOverride: str_(col_(vals[i], map, 'GroupOverride'), 20)
    });
  }
  return rows;
}
function readClines_(tabs, no) {
  var sh = tabs.lines;
  var last = sh.getLastRow();
  var ncol = Math.max(sh.getLastColumn(), CLINE_HEADERS.length);
  var map = headerMap_(sh.getRange(1, 1, 1, ncol).getDisplayValues()[0]);
  var rows = [];
  if (last < 2) return { rows: rows, maxLine: 0, ids: {} };
  var key = String(no || '').trim().toUpperCase();
  var vals = sh.getRange(2, 1, last - 1, ncol).getDisplayValues();
  var raw = sh.getRange(2, 1, last - 1, ncol).getValues();
  var maxLine = 0, ids = {};
  for (var i = 0; i < vals.length; i++) {
    if (str_(col_(vals[i], map, 'SessionNo')).toUpperCase() !== key) continue;
    var ev = str_(col_(vals[i], map, 'EventId'), 80);
    var ln = Number(col_(vals[i], map, 'Line')) || 0;
    if (ln > maxLine) maxLine = ln;
    if (ev) ids[ev] = 1;
    var ts = raw[i][map.TIMESTAMP - 1];
    rows.push({
      line: ln, ts: (ts instanceof Date) ? Utilities.formatDate(ts, TZ, 'dd/MM/yyyy HH:mm:ss') : str_(col_(vals[i], map, 'Timestamp'), 40),
      user: str_(col_(vals[i], map, 'User'), 80), location: str_(col_(vals[i], map, 'Location'), 80),
      mode: str_(col_(vals[i], map, 'Mode'), 20), scanned: str_(col_(vals[i], map, 'Scanned'), 80),
      sku: str_(col_(vals[i], map, 'SKU'), 40), barcode: str_(col_(vals[i], map, 'Barcode'), 60),
      desc: str_(col_(vals[i], map, 'Description'), 200), qty: Number(col_(vals[i], map, 'Qty')) || 0,
      flag: str_(col_(vals[i], map, 'Flag'), 40), eventId: ev,
      kind: str_(col_(vals[i], map, 'Kind'), 20) || 'count', refEventId: str_(col_(vals[i], map, 'RefEventId'), 80)
    });
  }
  return { rows: rows, maxLine: maxLine, ids: ids };
}
function getSession(no) {
  var data = readSessions_();
  var o = findSess_(data, no);
  if (!o || scDeleted_(o)) return { ok: false, error: 'not found' };
  var soh = readSoh_(data.tabs, o.sessionNo);
  var ln = readClines_(data.tabs, o.sessionNo);
  return { ok: true, session: cleanSess_(o), soh: soh, lines: ln.rows };
}
function clearSohFor_(tabs, no) {
  var sh = tabs.soh;
  var last = sh.getLastRow();
  var ncol = Math.max(sh.getLastColumn(), SOH_HEADERS.length);
  var map = headerMap_(sh.getRange(1, 1, 1, ncol).getDisplayValues()[0]);
  if (last < 2) return map;
  var key = String(no).trim().toUpperCase();
  var ids = sh.getRange(2, map.SESSIONNO, last - 1, 1).getDisplayValues();
  var hit = [];
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]).trim().toUpperCase() === key) hit.push(i + 2);
  if (!hit.length) return map;
  var contiguous = hit[hit.length - 1] - hit[0] + 1 === hit.length;
  if (contiguous) {
    if (hit[0] === 2 && hit.length === last - 1) sh.getRange(2, 1, hit.length, ncol).clearContent();
    else sh.deleteRows(hit[0], hit.length);
  } else {
    var all = sh.getRange(2, 1, last - 1, ncol).getValues();
    var keep = all.filter(function (r) { return String(r[map.SESSIONNO - 1]).trim().toUpperCase() !== key; });
    sh.getRange(2, 1, last - 1, ncol).clearContent();
    if (keep.length) sh.getRange(2, 1, keep.length, ncol).setValues(keep);
  }
  return map;
}
function replaceSoh(body) {
  body = body || {};
  var no = str_(body.sessionNo);
  if (!no) return { ok: false, error: 'missing session' };
  var lock = lockOrThrow_();
  try {
    var data = readSessions_();
    var o = findSess_(data, no);
    if (!o || scDeleted_(o)) return { ok: false, error: 'not found' };
    var map = clearSohFor_(data.tabs, o.sessionNo);
    var sh = data.tabs.soh;
    var ncol = Math.max(sh.getLastColumn(), SOH_HEADERS.length);
    var rowsIn = body.rows || body.soh || [];
    var out = [];
    var sum = 0;
    for (var i = 0; i < rowsIn.length; i++) {
      var l = rowsIn[i] || {};
      var r = [];
      for (var c = 0; c < ncol; c++) r.push('');
      function put(h, v) { var j = map[h.toUpperCase()]; if (j) r[j - 1] = v; }
      var qty = Number(l.qty) || 0;
      put('SessionNo', o.sessionNo); put('SKU', safe_(l.sku, 40)); put('Barcode', safe_(l.barcode, 60));
      put('Brand', safe_(l.brand, 80)); put('Description', safe_(l.desc, 200)); put('Qty', qty);
      put('AvgCost', Number(l.avgCost) || 0); put('Value', Number(l.value) || 0);
      put('Line', Number(l.line) || (i + 1)); put('Group', safe_(l.group, 20)); put('GroupOverride', safe_(l.groupOverride, 20));
      out.push(r); sum += qty;
    }
    if (out.length) {
      var start = lastDataRow_(sh, map.SESSIONNO) + 1;
      sh.getRange(start, 1, out.length, ncol).setNumberFormat('@');
      if (map.QTY) sh.getRange(start, map.QTY, out.length, 1).setNumberFormat('0');
      sh.getRange(start, 1, out.length, ncol).setValues(out);
    }
    o.sohAsOf = str_(body.sohAsOf, 80); o.sohFile = str_(body.sohFile, 200);
    o.sohRows = out.length; o.sohQty = sum;
    if (body.brands != null) o.brands = typeof body.brands === 'string' ? body.brands : (body.brands || []).join(', ');
    if (body.countBrands != null) o.countBrands = typeof body.countBrands === 'string' ? body.countBrands : (body.countBrands || []).join(', ');
    o.updated = new Date();
    writeSessRow_(data, o);
    SpreadsheetApp.flush();
    return { ok: true, session: cleanSess_(o), rows: out.length, qty: sum };
  } finally { lock.releaseLock(); }
}
function appendScLines(no, lines) {
  no = str_(no);
  if (!no) return { ok: false, error: 'missing session' };
  lines = lines || [];
  var lock = lockOrThrow_();
  try {
    var data = readSessions_();
    var o = findSess_(data, no);
    if (!o || scDeleted_(o)) return { ok: false, error: 'not found' };
    var sh = data.tabs.lines;
    var ncol = Math.max(sh.getLastColumn(), CLINE_HEADERS.length);
    var map = headerMap_(sh.getRange(1, 1, 1, ncol).getDisplayValues()[0]);
    var existing = readClines_(data.tabs, o.sessionNo);
    var maxLine = existing.maxLine;
    var added = [], addedQty = 0, skipped = 0;
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i] || {};
      var ev = str_(l.eventId, 80);
      if (ev && existing.ids[ev]) { skipped++; continue; }
      if (ev) existing.ids[ev] = 1;
      maxLine++;
      var qty = Number(l.qty);
      if (!isFinite(qty)) qty = 0;
      var kind = str_(l.kind, 20) || 'count';
      var r = [];
      for (var c = 0; c < ncol; c++) r.push('');
      function put(h, v) { var j = map[h.toUpperCase()]; if (j) r[j - 1] = v; }
      put('SessionNo', o.sessionNo); put('Line', maxLine);
      put('Timestamp', l.ts || l.timestamp || new Date());
      put('User', safe_(l.user, 80)); put('Location', safe_(l.location, 80)); put('Mode', safe_(l.mode, 20));
      put('Scanned', safe_(l.scanned, 80)); put('SKU', safe_(l.sku, 40)); put('Barcode', safe_(l.barcode, 60));
      put('Description', safe_(l.desc, 200)); put('Qty', qty); put('Flag', safe_(l.flag, 40));
      put('EventId', ev); put('Kind', kind); put('RefEventId', safe_(l.refEventId, 80));
      added.push(r); addedQty += qty;
    }
    if (added.length) {
      var start = lastDataRow_(sh, map.SESSIONNO) + 1;
      sh.getRange(start, 1, added.length, ncol).setNumberFormat('@');
      if (map.LINE) sh.getRange(start, map.LINE, added.length, 1).setNumberFormat('0');
      if (map.QTY) sh.getRange(start, map.QTY, added.length, 1).setNumberFormat('0');
      if (map.TIMESTAMP) sh.getRange(start, map.TIMESTAMP, added.length, 1).setNumberFormat('dd/mm/yyyy HH:mm:ss');
      sh.getRange(start, 1, added.length, ncol).setValues(added);
    }
    o.lineCount = (Number(o.lineCount) || 0) + added.length;
    o.totalCounted = (Number(o.totalCounted) || 0) + addedQty;
    o.updated = new Date();
    writeSessRow_(data, o);
    SpreadsheetApp.flush();
    return { ok: true, session: cleanSess_(o), added: added.length, skipped: skipped, totalCounted: o.totalCounted };
  } finally { lock.releaseLock(); }
}


function setSohGroup(no, sku, groupOverride) {
  no = str_(no); sku = str_(sku, 40);
  if (!no || !sku) return { ok: false, error: 'missing session or sku' };
  var lock = lockOrThrow_();
  try {
    var data = readSessions_();
    var o = findSess_(data, no);
    if (!o || scDeleted_(o)) return { ok: false, error: 'not found' };
    var sh = data.tabs.soh;
    var last = sh.getLastRow();
    var ncol = Math.max(sh.getLastColumn(), SOH_HEADERS.length);
    var map = headerMap_(sh.getRange(1, 1, 1, ncol).getDisplayValues()[0]);
    if (!map.GROUPOVERRIDE || last < 2) return { ok: false, error: 'no soh' };
    var vals = sh.getRange(2, 1, last - 1, ncol).getDisplayValues();
    var n = 0, key = no.toUpperCase(), skuK = sku.toUpperCase();
    for (var i = 0; i < vals.length; i++) {
      if (str_(col_(vals[i], map, 'SessionNo')).toUpperCase() !== key) continue;
      if (str_(col_(vals[i], map, 'SKU'), 40).toUpperCase() !== skuK) continue;
      sh.getRange(i + 2, map.GROUPOVERRIDE).setValue(safe_(groupOverride, 20));
      n++;
    }
    o.updated = new Date();
    writeSessRow_(data, o);
    SpreadsheetApp.flush();
    return { ok: true, updated: n };
  } finally { lock.releaseLock(); }
}

/* ===== PosSOH (Packing SOH check, PR #10) ===== */
var POS_SOH_TAB = 'PosSOH';
var POS_SOH_HEADERS = [
  'CounterName',
  'SKU',
  'Barcode',
  'Desc',
  'Qty',
  'AsOf',
  'SourceFile',
  'ImportedAt',
];

function posSohSheet_() {
  var ss = SpreadsheetApp.getActive();
  var sh = ensureTab_(POS_SOH_TAB, POS_SOH_HEADERS);
  // Force SKU / Barcode as text so leading zeros / codes stay intact.
  try {
    sh.getRange('B:B').setNumberFormat('@');
    sh.getRange('C:C').setNumberFormat('@');
  } catch (e) {}
  return sh;
}

function posSohLock_() {
  return LockService.getScriptLock();
}

/**
 * Replace all PosSOH rows for one counter.
 * body: { counter, asOf, sourceFile, rows: [{sku,barcode,desc,qty}] }
 */
function replacePosSoh(body) {
  body = body || {};
  var counter = String(body.counter || '').trim();
  if (!counter) return { ok: false, error: 'counter required' };
  var rows = Array.isArray(body.rows) ? body.rows : [];
  var asOf = String(body.asOf || '').trim();
  var sourceFile = String(body.sourceFile || '').trim();
  var importedAt = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');

  var lock = tryAcquireLock_();
  if (!lock) return lockBusy_();
  try {
    var sh = posSohSheet_();
    var last = sh.getLastRow();
    var nCols = POS_SOH_HEADERS.length;
    if (last > 1) {
      var vals = sh.getRange(2, 1, last - 1, nCols).getValues();
      var keep = [];
      for (var i = 0; i < vals.length; i++) {
        if (String(vals[i][0] || '').trim().toLowerCase() !== counter.toLowerCase()) {
          keep.push(vals[i]);
        }
      }
      sh.getRange(2, 1, last - 1, nCols).clearContent();
      if (keep.length) {
        sh.getRange(2, 1, keep.length, nCols).setValues(keep);
      }
    }
    var out = [];
    var pcs = 0;
    for (var j = 0; j < rows.length; j++) {
      var r = rows[j] || {};
      var sku = String(r.sku == null ? '' : r.sku).replace(/^['\u2018\u2019]+/, '').trim();
      if (!sku) continue;
      var qty = Number(r.qty);
      if (!isFinite(qty) || qty === 0) continue;
      pcs += qty;
      out.push([
        counter,
        sku,
        String(r.barcode == null ? '' : r.barcode).replace(/^['\u2018\u2019]+/, '').trim(),
        String(r.desc == null ? '' : r.desc).trim(),
        qty,
        asOf,
        sourceFile,
        importedAt,
      ]);
    }
    if (out.length) {
      var start = sh.getLastRow() + 1;
      sh.getRange(start, 2, out.length, 2).setNumberFormat('@');
      sh.getRange(start, 1, out.length, nCols).setValues(out);
    }
    return {
      ok: true,
      counter: counter,
      asOf: asOf,
      skuCount: out.length,
      pcs: pcs,
      importedAt: importedAt,
    };
  } finally {
    try {
      lock.releaseLock();
    } catch (e2) {}
  }
}

/** All SOH rows for one counter (qty already non-zero if imported correctly). */
function getPosSoh(counter) {
  counter = String(counter || '').trim();
  if (!counter) return { ok: false, error: 'counter required', rows: [] };
  var sh = posSohSheet_();
  var last = sh.getLastRow();
  if (last < 2) return { ok: true, counter: counter, asOf: '', rows: [], skuCount: 0, pcs: 0 };
  var vals = sh.getRange(2, 1, last - 1, POS_SOH_HEADERS.length).getDisplayValues();
  var rows = [];
  var asOf = '';
  var pcs = 0;
  var key = counter.toLowerCase();
  for (var i = 0; i < vals.length; i++) {
    if (String(vals[i][0] || '').trim().toLowerCase() !== key) continue;
    var sku = String(vals[i][1] || '').trim();
    var qty = Number(String(vals[i][4] || '').replace(/,/g, ''));
    if (!sku || !isFinite(qty) || qty === 0) continue;
    if (!asOf) asOf = String(vals[i][5] || '').trim();
    pcs += qty;
    rows.push({
      sku: sku,
      barcode: String(vals[i][2] || '').trim(),
      desc: String(vals[i][3] || '').trim(),
      qty: qty,
    });
  }
  return {
    ok: true,
    counter: counter,
    asOf: asOf,
    rows: rows,
    skuCount: rows.length,
    pcs: pcs,
  };
}

/** Summary per counter currently stored. */
function listPosSoh() {
  var sh = posSohSheet_();
  var last = sh.getLastRow();
  if (last < 2) return { ok: true, counters: [] };
  var vals = sh.getRange(2, 1, last - 1, POS_SOH_HEADERS.length).getDisplayValues();
  var by = {};
  for (var i = 0; i < vals.length; i++) {
    var name = String(vals[i][0] || '').trim();
    if (!name) continue;
    var sku = String(vals[i][1] || '').trim();
    var qty = Number(String(vals[i][4] || '').replace(/,/g, ''));
    if (!sku || !isFinite(qty) || qty === 0) continue;
    var k = name.toLowerCase();
    if (!by[k]) {
      by[k] = {
        counter: name,
        asOf: String(vals[i][5] || '').trim(),
        skuCount: 0,
        pcs: 0,
      };
    }
    by[k].skuCount++;
    by[k].pcs += qty;
    if (!by[k].asOf) by[k].asOf = String(vals[i][5] || '').trim();
  }
  var counters = Object.keys(by)
    .map(function (k) {
      return by[k];
    })
    .sort(function (a, b) {
      return String(a.counter).localeCompare(String(b.counter));
    });
  return { ok: true, counters: counters };
}

/** Delete all PosSOH rows for one counter. */
function deletePosSoh(counter) {
  counter = String(counter || '').trim();
  if (!counter) return { ok: false, error: 'counter required' };
  var lock = tryAcquireLock_();
  if (!lock) return lockBusy_();
  try {
    var sh = posSohSheet_();
    var last = sh.getLastRow();
    var nCols = POS_SOH_HEADERS.length;
    if (last < 2) return { ok: true, counter: counter, deleted: 0 };
    var vals = sh.getRange(2, 1, last - 1, nCols).getValues();
    var keep = [];
    var deleted = 0;
    var key = counter.toLowerCase();
    for (var i = 0; i < vals.length; i++) {
      if (String(vals[i][0] || '').trim().toLowerCase() === key) {
        deleted++;
      } else {
        keep.push(vals[i]);
      }
    }
    sh.getRange(2, 1, last - 1, nCols).clearContent();
    if (keep.length) {
      sh.getRange(2, 1, keep.length, nCols).setValues(keep);
    }
    return { ok: true, counter: counter, deleted: deleted };
  } finally {
    try {
      lock.releaseLock();
    } catch (e) {}
  }
}


/* ===================== Multi-device packing (v7, PR #16) ===================== */

var PACK_OPS_TAB = 'PackOps';
var PACK_OPS_HEADERS = ['BoxNo', 'OpId', 'DeviceId', 'ClientTs', 'ServerTs', 'LineKey', 'SKU', 'EAN', 'Desc', 'Brand', 'Flag', 'BoxSeq', 'DeltaQty', 'QtyAfter', 'RevAfter'];
var PACK_PEER_WINDOW_MS = 30000;
var PACK_PRESENCE_TTL = 120;

/** Same key the app builds: S:<SKU upper>, else N:<EAN or desc, whitespace removed, upper>. */
function packNorm_(v) { return String(v == null ? '' : v).trim().replace(/\s+/g, ''); }
function packLineKey_(l) {
  if (!l) return '';
  var sku = String(l.sku == null ? '' : l.sku).trim();
  if (sku) return 'S:' + sku.toUpperCase();
  var raw = packNorm_(l.ean) || packNorm_(l.desc);
  return raw ? 'N:' + raw.toUpperCase() : '';
}
function packMapKey_(lineKey, boxSeq) { return String(lineKey || '') + '|' + boxSeqOf_(boxSeq); }

function packOpsSheet_() {
  var ss = packingSs_();
  var fresh = !ss.getSheetByName(PACK_OPS_TAB);
  var sh = ensureTab_(PACK_OPS_TAB, PACK_OPS_HEADERS, ss);
  if (fresh) {
    try { sh.getRange(2, 1, Math.max(sh.getMaxRows() - 1, 1), 13).setNumberFormat('@'); } catch (e) {}
  }
  return sh;
}

/** opId -> 1 for every op already in PackOps (reads only the OpId column). */
function packSeenOpIds_(sh) {
  var seen = {};
  var last = sh.getLastRow();
  if (last < 2) return seen;
  var map = headerMap_(sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0]);
  var col = map.OPID || 2;
  var vals = sh.getRange(2, col, last - 1, 1).getDisplayValues();
  for (var i = 0; i < vals.length; i++) {
    var id = String(vals[i][0] || '').trim();
    if (id) seen[id] = 1;
  }
  return seen;
}

/** Applies packing deltas from one or more phones to the PK's BoxLines. Idempotent by opId (PackOps). */
function appendPackOps(body) {
  body = body || {};
  var no = str_(body.boxNo, 40).toUpperCase();
  var deviceId = str_(body.deviceId, 80);
  var ops = Object.prototype.toString.call(body.ops) === '[object Array]' ? body.ops : [];
  if (!no) return { ok: false, error: 'missing boxNo' };
  var lock = tryAcquireLock_();
  if (!lock) return lockBusy_();
  var result;
  var fromForCache = '';
  var applied = [], skippedDup = [];
  try {
    var b = findBoxByNo_(no);
    if (!b) {
      var data0 = readBoxesFresh_();
      b = data0.list.filter(function (x) { return x.boxNo.toUpperCase() === no; })[0];
    }
    if (!b) return { ok: false, error: 'ไม่พบกล่อง ' + no + ' / Box not found' };
    if (isDeleted_(b)) return { ok: false, error: 'กล่องถูกลบแล้ว / Box was deleted', status: 'Deleted' };
    fromForCache = b.from;

    var logRows = [];
    if (ops.length) {
      var opsSh = packOpsSheet_();
      var seen = packSeenOpIds_(opsSh);
      // Bypass lines cache under lock — apply against sheet truth
      try { CacheService.getScriptCache().remove(packLinesCacheKey_(b.boxNo)); } catch (eL) {}
      var lines = readLines_(b.boxNo).sort(function (a, c) { return a.line - c.line; });
      var byKey = {}, order = [];
      lines.forEach(function (l) {
        if (!(l.qty > 0)) return;
        var mk = packMapKey_(packLineKey_(l), l.boxSeq);
        if (byKey[mk]) { byKey[mk].qty += l.qty; return; }
        byKey[mk] = { sku: l.sku, ean: l.ean, desc: l.desc, brand: l.brand, qty: l.qty, flag: l.flag, boxSeq: boxSeqOf_(l.boxSeq) };
        order.push(mk);
      });
      var serverTs = new Date();
      var newRev = revOf_(b.rev) + 1;
      ops.forEach(function (op) {
        if (!op) return;
        var opId = str_(op.opId, 80);
        if (!opId) return;
        if (seen[opId]) { skippedDup.push(opId); return; }
        var delta = Math.round(Number(op.deltaQty));
        if (!isFinite(delta) || delta === 0) return;
        seen[opId] = 1;
        var ln = { sku: str_(op.sku, 40), ean: str_(op.ean, 60), desc: str_(op.desc, 200), brand: str_(op.brand, 80), flag: str_(op.flag, 40), boxSeq: boxSeqOf_(op.boxSeq) };
        var lineKey = str_(op.lineKey, 300) || packLineKey_(ln);
        if (!lineKey) return;
        var mk = packMapKey_(lineKey, ln.boxSeq);
        var cur = byKey[mk];
        if (!cur) {
          if (delta < 0) {
            cur = null;
          } else {
            cur = byKey[mk] = { sku: ln.sku, ean: ln.ean, desc: ln.desc, brand: ln.brand, qty: 0, flag: ln.flag, boxSeq: ln.boxSeq };
            order.push(mk);
          }
        }
        var after = 0;
        if (cur) {
          cur.qty = Math.min(Math.max(cur.qty + delta, 0), 99999);
          if (!cur.brand && ln.brand) cur.brand = ln.brand;
          if (!cur.ean && ln.ean) cur.ean = ln.ean;
          if (!cur.desc && ln.desc) cur.desc = ln.desc;
          after = cur.qty;
        }
        applied.push(opId);
        logRows.push([b.boxNo, opId, str_(op.deviceId, 80) || deviceId, String(Number(op.clientTs) || ''), Utilities.formatDate(serverTs, TZ, 'yyyy-MM-dd HH:mm:ss'),
          safe_(lineKey, 300), safe_(ln.sku, 40), safe_(ln.ean, 60), safe_(ln.desc, 200), safe_(ln.brand, 80), safe_(ln.flag, 40), ln.boxSeq, delta, after, newRev]);
      });

      if (applied.length) {
        var outLines = [];
        order.forEach(function (mk) { var l = byKey[mk]; if (l && l.qty > 0) outLines.push(l); });
        var start = opsSh.getLastRow() + 1;
        var ncolOps = Math.max(opsSh.getLastColumn(), PACK_OPS_HEADERS.length);
        var omap = headerMap_(opsSh.getRange(1, 1, 1, ncolOps).getDisplayValues()[0]);
        var rowsOut = logRows.map(function (r) {
          var row = [];
          for (var c = 0; c < ncolOps; c++) row.push('');
          PACK_OPS_HEADERS.forEach(function (h, i) { var j = omap[h.toUpperCase()]; if (j) row[j - 1] = r[i]; });
          return row;
        });
        opsSh.getRange(start, 1, rowsOut.length, ncolOps).setNumberFormat('@');
        ['BOXSEQ', 'DELTAQTY', 'QTYAFTER', 'REVAFTER'].forEach(function (h) { if (omap[h]) opsSh.getRange(start, omap[h], rowsOut.length, 1).setNumberFormat('0'); });
        opsSh.getRange(start, 1, rowsOut.length, ncolOps).setValues(rowsOut);

        replaceLines_(b.boxNo, outLines);

        var total = outLines.reduce(function (a, l) { return a + l.qty; }, 0);
        var maxSeq = b.boxCount || 1;
        outLines.forEach(function (l) { if (l.boxSeq > maxSeq) maxSeq = l.boxSeq; });
        var st = b.status;
        if (st === 'Closed') st = 'Edited';
        var tabs = setupPackingIfMissing_();
        var sh = tabs.boxes;
        var m = headerMap_(sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0]);
        var row = b._row;
        if (m.LINES) sh.getRange(row, m.LINES).setValue(outLines.length);
        if (m.TOTALQTY) sh.getRange(row, m.TOTALQTY).setValue(total);
        if (m.REV) sh.getRange(row, m.REV).setValue(newRev);
        if (m.BOXCOUNT && maxSeq !== b.boxCount) {
          sh.getRange(row, m.BOXCOUNT).setValue(maxSeq);
          if (m.BOXOF) sh.getRange(row, m.BOXOF).setValue(maxSeq + ' boxes');
        }
        if (m.STATUS && st !== b.status) sh.getRange(row, m.STATUS).setValue(st);
        // Flush before release so the next lock holder sees Rev / lines.
        SpreadsheetApp.flush();
        invalidatePackingCaches_({ boxNo: b.boxNo, from: fromForCache });
        b.lines = outLines.length; b.totalQty = total; b.rev = newRev; b.boxCount = maxSeq; b.status = st;
      }
    }
    var box = clean_(b);
    box.supportsDelta = true;
    result = { ok: true, boxNo: b.boxNo, rev: b.rev, applied: applied, skippedDup: skippedDup, supportsDelta: true, box: box, _needItems: true };
  } finally { lock.releaseLock(); }
  if (!result) return lockBusy_();
  if (result._needItems) {
    result.box.items = boxItems_(result.boxNo);
    delete result._needItems;
  }
  packTouchPresence_(no, deviceId, body.label);
  result.box.peers = packListPeers_(no, deviceId);
  result.peers = result.box.peers;
  return result;
}

/** Per-SKU packed qty over all PKs of one counter (From). Cached ~30s when exclude is empty. Never takes the lock. */
function getPackTotals(counter, exclude) {
  counter = str_(counter, 200);
  if (!counter) return { ok: false, error: 'counter required', skuQty: {}, pkCount: 0, pkNos: [] };
  var ex = {};
  String(exclude == null ? '' : exclude).split(/[\s,]+/).forEach(function (x) { x = str_(x, 40).toUpperCase(); if (x) ex[x] = 1; });
  var exKeys = Object.keys(ex);
  var verAtStart = packBoxesVer_();
  if (!exKeys.length) {
    try {
      var cached = CacheService.getScriptCache().get(packTotalsCacheKey_(counter, verAtStart));
      if (cached) return JSON.parse(cached);
    } catch (e) {}
  }
  var key = counter.toLowerCase();
  var list = boxesListForRead_();
  var include = {}, pkNos = [];
  list.forEach(function (b) {
    if (isReportExcluded_(b)) return;
    if (String(b.from || '').trim().toLowerCase() !== key) return;
    var no = b.boxNo.toUpperCase();
    if (ex[no] || include[no]) return;
    include[no] = 1;
    pkNos.push(b.boxNo);
  });
  var skuQty = {}, pcs = 0;
  if (pkNos.length) {
    var sh = setupPackingIfMissing_().lines;
    var last = sh.getLastRow();
    if (last >= 2) {
      var map = headerMap_(sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String));
      var cNo = map.BOXNO, cSku = map.SKU, cQty = map.QTY;
      if (cNo && cSku && cQty) {
        var maxCol = Math.max(cNo, cSku, cQty);
        var vals = sh.getRange(2, 1, last - 1, maxCol).getValues();
        for (var i = 0; i < vals.length; i++) {
          var no2 = String(vals[i][cNo - 1] || '').trim().toUpperCase();
          if (!no2 || !include[no2]) continue;
          var sku = String(vals[i][cSku - 1] == null ? '' : vals[i][cSku - 1]).trim().toUpperCase();
          if (!sku) continue;
          var q = Number(String(vals[i][cQty - 1]).replace(/,/g, '')) || 0;
          if (q <= 0) continue;
          skuQty[sku] = (skuQty[sku] || 0) + q;
          pcs += q;
        }
      }
    }
  }
  var result = { ok: true, counter: counter, exclude: exKeys.join(','), skuQty: skuQty, pkCount: pkNos.length, pkNos: pkNos, pcs: pcs, supportsDelta: true, at: Utilities.formatDate(new Date(), TZ, 'dd/MM/yyyy HH:mm:ss') };
  if (!exKeys.length) {
    // Skip put if a write bumped the version while we were building
    try {
      if (String(packBoxesVer_()) === String(verAtStart)) {
        CacheService.getScriptCache().put(packTotalsCacheKey_(counter, verAtStart), JSON.stringify(result), PACK_TOTALS_CACHE_TTL);
      }
    } catch (e2) {}
  }
  return result;
}

/* Presence lives in CacheService (per PK JSON {deviceId:{t,l}}), so heartbeats never write the sheet. */
function packPresenceKey_(no) { return 'pkpr_' + String(no || '').toUpperCase(); }
function packReadPresence_(no) {
  try {
    var raw = CacheService.getScriptCache().get(packPresenceKey_(no));
    var m = raw ? JSON.parse(raw) : {};
    return m && typeof m === 'object' ? m : {};
  } catch (e) { return {}; }
}
function packTouchPresence_(no, deviceId, label) {
  no = str_(no, 40).toUpperCase(); deviceId = str_(deviceId, 80);
  if (!no || !deviceId) return;
  try {
    var m = packReadPresence_(no), now = Date.now(), keep = {};
    Object.keys(m).forEach(function (d) { if (m[d] && now - Number(m[d].t) < PACK_PRESENCE_TTL * 1000) keep[d] = m[d]; });
    keep[deviceId] = { t: now, l: str_(label, 60) || (keep[deviceId] && keep[deviceId].l) || '' };
    CacheService.getScriptCache().put(packPresenceKey_(no), JSON.stringify(keep), PACK_PRESENCE_TTL);
  } catch (e) {}
}
/** Devices seen on this PK within 30 s, excluding the caller's deviceId. */
function packListPeers_(no, excludeDeviceId) {
  no = str_(no, 40).toUpperCase();
  if (!no) return [];
  var me = str_(excludeDeviceId, 80), now = Date.now(), m = packReadPresence_(no), out = [];
  Object.keys(m).forEach(function (d) {
    var t = Number(m[d] && m[d].t) || 0;
    if (d === me || now - t > PACK_PEER_WINDOW_MS) return;
    out.push({ deviceId: d, lastSeen: t, label: String((m[d] && m[d].l) || '') });
  });
  out.sort(function (a, c) { return c.lastSeen - a.lastSeen; });
  return out;
}

/** Heartbeat. Deliberately returns no rev: the app must only adopt a rev together with the lines it belongs to. */
function packPresence(body) {
  body = body || {};
  var no = str_(body.boxNo, 40).toUpperCase(), deviceId = str_(body.deviceId, 80);
  if (!no || !deviceId) return { ok: false, error: 'boxNo and deviceId required' };
  packTouchPresence_(no, deviceId, body.label);
  var peers = packListPeers_(no, deviceId);
  return { ok: true, boxNo: no, peers: peers, supportsDelta: true, box: { boxNo: no, peers: peers, supportsDelta: true } };
}

/** api=box: add peers (rev, supportsDelta and items[].k already come from getBox). */
function enrichBoxRes_(res, deviceId) {
  if (!res || !res.ok || !res.box) return res;
  res.box.peers = packListPeers_(res.box.boxNo, deviceId);
  res.rev = res.box.rev;
  res.peers = res.box.peers;
  res.supportsDelta = true;
  return res;
}
