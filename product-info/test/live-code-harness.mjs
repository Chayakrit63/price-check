/**
 * Load product-info/app/live/Code.gs into an in-memory Apps Script mock.
 * Exposes packing helpers for Node tests.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CODE_PATH = join(ROOT, "app/live/Code.gs");

function deepClone(v) {
  return JSON.parse(JSON.stringify(v));
}

class MockRange {
  constructor(sheet, r, c, nRows, nCols, stats) {
    this.sheet = sheet;
    this.r = r;
    this.c = c;
    this.nRows = nRows;
    this.nCols = nCols;
    this._stats = stats;
  }
  getRow() {
    return this.r;
  }
  getValues() {
    if (this._stats) this._stats.getValues++;
    return this.sheet._slice(this.r, this.c, this.nRows, this.nCols, false);
  }
  getDisplayValues() {
    if (this._stats) this._stats.getDisplayValues++;
    return this.sheet._slice(this.r, this.c, this.nRows, this.nCols, true);
  }
  setValues(vals) {
    this.sheet._write(this.r, this.c, vals);
    return this;
  }
  setValue(v) {
    this.sheet._write(this.r, this.c, [[v]]);
    return this;
  }
  clearContent() {
    var blank = [];
    for (var i = 0; i < this.nRows; i++) {
      var row = [];
      for (var j = 0; j < this.nCols; j++) row.push("");
      blank.push(row);
    }
    this.sheet._write(this.r, this.c, blank);
    return this;
  }
  setNumberFormat() {
    return this;
  }
  setFontWeight() {
    return this;
  }
  setFontSize() {
    return this;
  }
  setBackground() {
    return this;
  }
  createTextFinder(text) {
    var self = this;
    var matchEntire = false;
    var matchCase = true;
    return {
      matchEntireCell: function (v) {
        matchEntire = !!v;
        return this;
      },
      matchCase: function (v) {
        matchCase = !!v;
        return this;
      },
      findNext: function () {
        var vals = self.getDisplayValues();
        var want = String(text);
        for (var i = 0; i < vals.length; i++) {
          for (var j = 0; j < vals[i].length; j++) {
            var cell = String(vals[i][j] == null ? "" : vals[i][j]);
            var a = matchCase ? cell : cell.toUpperCase();
            var b = matchCase ? want : want.toUpperCase();
            var ok = matchEntire ? a === b : a.indexOf(b) >= 0;
            if (ok) {
              return new MockRange(self.sheet, self.r + i, self.c + j, 1, 1, self._stats);
            }
          }
        }
        return null;
      },
    };
  }
}

class MockSheet {
  constructor(name, headers, stats) {
    this.name = name;
    this.data = [headers.slice()];
    this._stats = stats || null;
  }
  getName() {
    return this.name;
  }
  getLastRow() {
    return this.data.length;
  }
  getLastColumn() {
    var max = 0;
    for (var i = 0; i < this.data.length; i++) {
      if (this.data[i].length > max) max = this.data[i].length;
    }
    return max;
  }
  getMaxRows() {
    return Math.max(this.data.length + 10, 100);
  }
  setFrozenRows() {}
  autoResizeColumns() {}
  clear() {
    var headers = this.data[0] ? this.data[0].slice() : [];
    this.data = [headers];
  }
  appendRow(row) {
    this.data.push(row.map(function (x) { return x; }));
  }
  deleteRows(start, n) {
    this.data.splice(start - 1, n);
  }
  insertSheet() {
    return this;
  }
  getRange(r, c, a3, a4) {
    // Apps Script: getRange(row, column, numRows, numColumns) in this project's convention
    if (this._stats) this._stats.getRange++;
    var nRows = a3;
    var nCols = a4;
    return new MockRange(this, r, c, nRows, nCols, this._stats);
  }
  _ensure(r, c) {
    while (this.data.length < r) this.data.push([]);
    while (this.data[r - 1].length < c) this.data[r - 1].push("");
  }
  _slice(r, c, nRows, nCols, display) {
    var out = [];
    for (var i = 0; i < nRows; i++) {
      var row = [];
      for (var j = 0; j < nCols; j++) {
        this._ensure(r + i, c + j);
        var v = this.data[r + i - 1][c + j - 1];
        if (v == null) v = "";
        if (display && v instanceof Date) {
          row.push(
            Utilities.formatDate(v, "Asia/Bangkok", "dd/MM/yyyy HH:mm")
          );
        } else {
          row.push(v);
        }
      }
      out.push(row);
    }
    return out;
  }
  _write(r, c, vals) {
    for (var i = 0; i < vals.length; i++) {
      for (var j = 0; j < vals[i].length; j++) {
        this._ensure(r + i, c + j);
        this.data[r + i - 1][c + j - 1] = vals[i][j];
      }
    }
  }
}

class MockSS {
  constructor(stats) {
    this.sheets = {};
    this._stats = stats || null;
  }
  getSheetByName(name) {
    if (this._stats) this._stats.getSheetByName++;
    return this.sheets[name] || null;
  }
  insertSheet(name) {
    if (this._stats) this._stats.insertSheet++;
    var sh = new MockSheet(name, [], this._stats);
    this.sheets[name] = sh;
    return sh;
  }
  ensure(name, headers) {
    if (!this.sheets[name]) this.sheets[name] = new MockSheet(name, headers.slice(), this._stats);
    else if (!this.sheets[name].data.length) this.sheets[name].data = [headers.slice()];
    else if (!this.sheets[name].data[0].length) this.sheets[name].data[0] = headers.slice();
    // append missing headers
    var have = {};
    this.sheets[name].data[0].forEach(function (h, i) {
      have[String(h).toUpperCase()] = i + 1;
    });
    headers.forEach(function (h) {
      if (!have[String(h).toUpperCase()]) {
        this.sheets[name].data[0].push(h);
        have[String(h).toUpperCase()] = this.sheets[name].data[0].length;
      }
    }, this);
    return this.sheets[name];
  }
}

function makeSandbox() {
  var stats = {
    getRange: 0,
    getValues: 0,
    getDisplayValues: 0,
    getSheetByName: 0,
    insertSheet: 0,
    openSpreadsheet: 0,
  };
  var ss = new MockSS(stats);
  var lockHeld = false;
  var cache = Object.create(null);
  var props = Object.create(null);
  var daySeq = Object.create(null);

  var SpreadsheetApp = {
    getActiveSpreadsheet: function () {
      stats.openSpreadsheet++;
      return ss;
    },
    getActive: function () {
      stats.openSpreadsheet++;
      return ss;
    },
    openById: function () {
      stats.openSpreadsheet++;
      return ss;
    },
    flush: function () {},
    getUi: function () {
      return { createMenu: function () { return { addItem: function () { return this; }, addSeparator: function () { return this; }, addToUi: function () {} }; } };
    },
  };

  var LockService = {
    getScriptLock: function () {
      return {
        tryLock: function () {
          if (lockHeld) return false;
          lockHeld = true;
          return true;
        },
        waitLock: function () {
          lockHeld = true;
        },
        releaseLock: function () {
          lockHeld = false;
        },
      };
    },
  };

  var CacheService = {
    getScriptCache: function () {
      return {
        get: function (k) {
          return cache[k] == null ? null : cache[k];
        },
        put: function (k, v) {
          cache[k] = String(v);
        },
        remove: function (k) {
          delete cache[k];
        },
        getAll: function (keys) {
          var o = {};
          (keys || []).forEach(function (k) {
            if (cache[k] != null) o[k] = cache[k];
          });
          return o;
        },
        putAll: function (obj) {
          Object.keys(obj || {}).forEach(function (k) {
            cache[k] = String(obj[k]);
          });
        },
      };
    },
  };

  var PropertiesService = {
    getScriptProperties: function () {
      return {
        getProperty: function (k) {
          return props[k] == null ? null : props[k];
        },
        setProperty: function (k, v) {
          props[k] = String(v);
        },
      };
    },
  };

  var Utilities = {
    formatDate: function (d, tz, fmt) {
      if (!(d instanceof Date) || isNaN(d)) return "";
      var dd = String(d.getDate()).padStart(2, "0");
      var mo = String(d.getMonth() + 1).padStart(2, "0");
      var yyyy = d.getFullYear();
      var yy = String(yyyy).slice(-2);
      var HH = String(d.getHours()).padStart(2, "0");
      var mi = String(d.getMinutes()).padStart(2, "0");
      var SS = String(d.getSeconds()).padStart(2, "0");
      var f = String(fmt);
      if (f === "yyMMdd") return yy + mo + dd;
      if (f === "yyyy-MM-dd HH:mm:ss") return yyyy + "-" + mo + "-" + dd + " " + HH + ":" + mi + ":" + SS;
      if (f === "dd/MM/yyyy HH:mm") return dd + "/" + mo + "/" + yyyy + " " + HH + ":" + mi;
      if (f === "dd/MM/yyyy HH:mm:ss") return dd + "/" + mo + "/" + yyyy + " " + HH + ":" + mi + ":" + SS;
      if (f === "dd/MM/yyyy") return dd + "/" + mo + "/" + yyyy;
      return dd + "/" + mo + "/" + yyyy + " " + HH + ":" + mi;
    },
    base64Encode: function () {
      return "";
    },
    base64Decode: function () {
      return [];
    },
    gzip: function (blob) {
      return blob;
    },
    ungzip: function (blob) {
      return blob;
    },
    newBlob: function (data) {
      return {
        getBytes: function () {
          return [];
        },
        getDataAsString: function () {
          return typeof data === "string" ? data : "";
        },
      };
    },
    sleep: function () {},
  };

  var Session = {
    getScriptTimeZone: function () {
      return "Asia/Bangkok";
    },
  };

  var ContentService = {
    createTextOutput: function (s) {
      return {
        setMimeType: function () {
          return this;
        },
        getContent: function () {
          return s;
        },
      };
    },
    MimeType: { JSON: "json", JAVASCRIPT: "js" },
  };

  // Patch ensureTab_ dependency: insertSheet must set headers via ensureTab_
  var origInsert = ss.insertSheet.bind(ss);
  ss.insertSheet = function (name) {
    var sh = origInsert(name);
    if (!sh.data.length) sh.data = [[]];
    return sh;
  };

  var ctx = {
    SpreadsheetApp: SpreadsheetApp,
    LockService: LockService,
    CacheService: CacheService,
    PropertiesService: PropertiesService,
    Utilities: Utilities,
    Session: Session,
    ContentService: ContentService,
    console: console,
    Date: Date,
    Math: Math,
    JSON: JSON,
    Object: Object,
    Array: Array,
    String: String,
    Number: Number,
    isFinite: isFinite,
    parseInt: parseInt,
    isNaN: isNaN,
  };

  // Make Utilities visible to MockSheet Date formatting
  globalThis.Utilities = Utilities;

  var code = readFileSync(CODE_PATH, "utf8");
  // Strip browser-only menu; keep functions
  vm.createContext(ctx);
  vm.runInContext(code, ctx, { filename: "Code.gs" });

  // Bootstrap packing tabs
  ctx.setupPacking_();

  return {
    ctx: ctx,
    ss: ss,
    cache: cache,
    stats: stats,
    resetStats: function () {
      stats.getRange = 0;
      stats.getValues = 0;
      stats.getDisplayValues = 0;
      stats.getSheetByName = 0;
      stats.insertSheet = 0;
      stats.openSpreadsheet = 0;
    },
    sheetTouchCount: function () {
      return (
        stats.getRange +
        stats.getValues +
        stats.getDisplayValues +
        stats.getSheetByName +
        stats.insertSheet +
        stats.openSpreadsheet
      );
    },
    resetLock: function () {
      lockHeld = false;
    },
  };
}

export function loadLivePacking() {
  return makeSandbox();
}

export { CODE_PATH };
