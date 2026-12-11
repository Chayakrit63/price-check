/**
 * Daily Supabase → Sheet backup + keep-alive ping (Product Info packing tables).
 *
 * NOT auto-deployed. Paste into an Apps Script project bound to the backup spreadsheet
 * (or a standalone script with SpreadsheetApp access). Keys stay in Script Properties only.
 *
 * =====================================================================
 * SETUP (manual — user does this after PR review)
 * =====================================================================
 * 1. Supabase Dashboard → Project Settings → API Keys → Create a **secret** key
 *    named exactly: sheet-export
 *    Copy the key value once (sb_secret_… / legacy service_role JWT).
 * 2. Open this Apps Script project → Project Settings → Script properties → Add:
 *      SUPABASE_URL              = https://jvuelhfekapjvjroxeby.supabase.co
 *      SUPABASE_SHEET_EXPORT_KEY = <paste the sheet-export secret key>
 *    Never put either value in source files or commits.
 * 3. Paste this file into the project (e.g. supabase-daily-export.gs).
 * 4. Run installSupabaseDailyExportTrigger once (authorize Spreadsheet + UrlFetch).
 *    That creates a time-driven trigger ~02:00 Asia/Bangkok.
 * 5. Optional smoke: run runSupabaseDailyExport now; then run verifySupabaseSheetCounts.
 *    Pass criterion: sheet data-row counts for boxes / box_lines equal DB Prefer counts.
 *
 * The daily REST read also acts as the project anti-pause keep-alive.
 */

var SB_PROP_URL = 'SUPABASE_URL';
var SB_PROP_KEY = 'SUPABASE_SHEET_EXPORT_KEY';
var SB_KEEP_DAYS = 7;
var SB_PAGE = 1000;
var SB_TABLES = ['boxes', 'box_lines', 'counters', 'pack_ops'];
var SB_TZ = 'Asia/Bangkok';
var SB_TRIGGER_HANDLER = 'runSupabaseDailyExport';

/** Read required Script Properties; throws if missing (never hard-codes secrets). */
function sbExportConfig_() {
  var props = PropertiesService.getScriptProperties();
  var url = String(props.getProperty(SB_PROP_URL) || '').replace(/\/+$/, '');
  var key = String(props.getProperty(SB_PROP_KEY) || '');
  if (!url) throw new Error('Missing Script Property ' + SB_PROP_URL);
  if (!key) throw new Error('Missing Script Property ' + SB_PROP_KEY);
  return { url: url, key: key };
}

function sbBangkokYmd_(date) {
  var d = date || new Date();
  return Utilities.formatDate(d, SB_TZ, 'yyyyMMdd');
}

function sbTabName_(table, ymd) {
  return String(table) + '_' + String(ymd);
}

/**
 * Paginated REST GET for one table. Returns { rows, dbCount }.
 * dbCount comes from Prefer: count=exact (Content-Range), else rows.length.
 */
function sbFetchTable_(cfg, table) {
  var rows = [];
  var dbCount = null;
  var from = 0;
  for (;;) {
    var to = from + SB_PAGE - 1;
    var endpoint =
      cfg.url +
      '/rest/v1/' +
      encodeURIComponent(table) +
      '?select=*&order=';
    // Stable-ish order for pagination (PK columns differ per table).
    if (table === 'boxes') endpoint += 'box_no';
    else if (table === 'box_lines') endpoint += 'box_no,line';
    else if (table === 'counters') endpoint += 'id';
    else if (table === 'pack_ops') endpoint += 'op_id';
    else endpoint += 'created_at';

    var res = UrlFetchApp.fetch(endpoint, {
      method: 'get',
      muteHttpExceptions: true,
      headers: {
        apikey: cfg.key,
        Authorization: 'Bearer ' + cfg.key,
        Prefer: 'count=exact',
        Range: from + '-' + to,
      },
    });
    var code = res.getResponseCode();
    var body = res.getContentText() || '';
    if (code < 200 || code >= 300) {
      throw new Error(table + ' REST ' + code + ': ' + body.slice(0, 400));
    }
    var chunk = [];
    try {
      chunk = JSON.parse(body);
    } catch (e) {
      throw new Error(table + ' JSON parse failed: ' + String(e));
    }
    if (!Array.isArray(chunk)) chunk = [];
    if (dbCount == null) {
      var cr = res.getHeaders()['Content-Range'] || res.getHeaders()['content-range'] || '';
      var m = String(cr).match(/\/(\d+|\*)\s*$/);
      if (m && m[1] !== '*') dbCount = Number(m[1]);
    }
    rows = rows.concat(chunk);
    if (chunk.length < SB_PAGE) break;
    from += SB_PAGE;
    if (rows.length > 500000) throw new Error(table + ' row cap exceeded');
  }
  if (dbCount == null) dbCount = rows.length;
  return { rows: rows, dbCount: dbCount };
}

function sbObjectKeys_(rows) {
  var seen = {};
  var keys = [];
  (rows || []).forEach(function (r) {
    if (!r || typeof r !== 'object') return;
    Object.keys(r).forEach(function (k) {
      if (seen[k]) return;
      seen[k] = 1;
      keys.push(k);
    });
  });
  keys.sort();
  return keys;
}

/** Write/overwrite one dated tab. Returns sheet data-row count (excludes header). */
function sbWriteTableTab_(ss, table, ymd, rows) {
  var name = sbTabName_(table, ymd);
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  sh.clear();
  var keys = sbObjectKeys_(rows);
  if (!keys.length) {
    sh.getRange(1, 1).setValue('(empty)');
    return 0;
  }
  var header = keys.slice();
  var values = [header];
  (rows || []).forEach(function (r) {
    values.push(
      keys.map(function (k) {
        var v = r[k];
        if (v == null) return '';
        if (typeof v === 'object') return JSON.stringify(v);
        return v;
      })
    );
  });
  sh.getRange(1, 1, values.length, header.length).setValues(values);
  return rows.length;
}

/** Drop dated backup tabs older than keepDays (Asia/Bangkok calendar days). */
function sbPruneOldTabs_(ss, keepDays, todayYmd) {
  var keep = Math.max(1, Number(keepDays) || SB_KEEP_DAYS);
  // Build set of ymds to keep (today and previous keep-1 days).
  var keepSet = {};
  keepSet[String(todayYmd || sbBangkokYmd_())] = 1;
  var base = new Date();
  for (var i = 0; i < keep; i++) {
    var d = new Date(base.getTime() - i * 24 * 60 * 60 * 1000);
    keepSet[sbBangkokYmd_(d)] = 1;
  }
  var sheets = ss.getSheets();
  var re = /^(boxes|box_lines|counters|pack_ops)_(\d{8})$/;
  sheets.forEach(function (sh) {
    var m = String(sh.getName() || '').match(re);
    if (!m) return;
    var ymd = m[2];
    if (keepSet[ymd]) return;
    // Never delete the last remaining sheet in the workbook.
    if (ss.getSheets().length <= 1) return;
    try {
      ss.deleteSheet(sh);
    } catch (e) {
      Logger.log('prune skip ' + sh.getName() + ': ' + e);
    }
  });
  return { keepYmds: Object.keys(keepSet) };
}

/**
 * Main daily job: pull tables → dated tabs → prune → log count check.
 * Also doubles as Supabase keep-alive (REST traffic).
 */
function runSupabaseDailyExport() {
  var cfg = sbExportConfig_();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('No active spreadsheet — bind this script to a Sheet');
  var ymd = sbBangkokYmd_();
  var summary = [];
  SB_TABLES.forEach(function (table) {
    var fetched = sbFetchTable_(cfg, table);
    var sheetRows = sbWriteTableTab_(ss, table, ymd, fetched.rows);
    var ok = sheetRows === fetched.dbCount;
    summary.push({
      table: table,
      dbCount: fetched.dbCount,
      sheetRows: sheetRows,
      ok: ok,
    });
    Logger.log(
      '[supabase-daily-export] ' +
        table +
        ' db=' +
        fetched.dbCount +
        ' sheet=' +
        sheetRows +
        (ok ? ' OK' : ' MISMATCH')
    );
  });
  sbPruneOldTabs_(ss, SB_KEEP_DAYS, ymd);
  var failed = summary.filter(function (s) {
    return !s.ok && (s.table === 'boxes' || s.table === 'box_lines');
  });
  if (failed.length) {
    throw new Error(
      'Row-count pass failed: ' +
        failed
          .map(function (f) {
            return f.table + ' db=' + f.dbCount + ' sheet=' + f.sheetRows;
          })
          .join('; ')
    );
  }
  return { ok: true, ymd: ymd, summary: summary };
}

/**
 * Re-check today's tabs vs live DB counts (pass: boxes + box_lines match).
 * Safe to run manually after an export.
 */
function verifySupabaseSheetCounts() {
  var cfg = sbExportConfig_();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('No active spreadsheet');
  var ymd = sbBangkokYmd_();
  var out = [];
  ['boxes', 'box_lines'].forEach(function (table) {
    var fetched = sbFetchTable_(cfg, table);
    var sh = ss.getSheetByName(sbTabName_(table, ymd));
    var sheetRows = 0;
    if (sh) {
      var last = sh.getLastRow();
      sheetRows = last > 1 ? last - 1 : 0;
      // Empty marker row
      if (last === 1 && String(sh.getRange(1, 1).getValue()) === '(empty)') sheetRows = 0;
    }
    var ok = sheetRows === fetched.dbCount;
    out.push({ table: table, dbCount: fetched.dbCount, sheetRows: sheetRows, ok: ok });
    Logger.log(
      '[verify] ' + table + ' db=' + fetched.dbCount + ' sheet=' + sheetRows + (ok ? ' OK' : ' FAIL')
    );
  });
  var pass = out.every(function (r) {
    return r.ok;
  });
  if (!pass) throw new Error('verifySupabaseSheetCounts failed: ' + JSON.stringify(out));
  return { ok: true, ymd: ymd, checks: out };
}

/** Install ~02:00 Asia/Bangkok daily trigger for runSupabaseDailyExport. */
function installSupabaseDailyExportTrigger() {
  // Validate props early so install fails loudly if keys are missing.
  sbExportConfig_();
  var existing = ScriptApp.getProjectTriggers();
  existing.forEach(function (t) {
    if (t.getHandlerFunction() === SB_TRIGGER_HANDLER) {
      ScriptApp.deleteTrigger(t);
    }
  });
  // nearMinute(0) ≈ top of the hour; Apps Script schedules in the script timezone.
  // Set File → Project settings → Time zone to Asia/Bangkok before install.
  ScriptApp.newTrigger(SB_TRIGGER_HANDLER)
    .timeBased()
    .atHour(2)
    .nearMinute(0)
    .everyDays(1)
    .inTimezone(SB_TZ)
    .create();
  Logger.log(
    'Installed daily trigger for ' +
      SB_TRIGGER_HANDLER +
      ' ~02:00 ' +
      SB_TZ +
      '. Confirm Script timezone is Asia/Bangkok.'
  );
  return { ok: true, handler: SB_TRIGGER_HANDLER, hour: 2, tz: SB_TZ };
}

/** Remove only the daily export trigger(s). */
function uninstallSupabaseDailyExportTrigger() {
  var n = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === SB_TRIGGER_HANDLER) {
      ScriptApp.deleteTrigger(t);
      n++;
    }
  });
  Logger.log('Removed ' + n + ' trigger(s) for ' + SB_TRIGGER_HANDLER);
  return { ok: true, removed: n };
}
