import test from "node:test";
import assert from "node:assert/strict";
import {
  VERSION,
  PACK_BACKEND_DEFAULT,
  PACK_BACKEND_LS_KEY,
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
  SUPABASE_JS_CDN,
  PACKING_SUPABASE_FALLBACK_POLL_MS,
  PACKING_TOTALS_DEBOUNCE_MS,
  normalizePackBackend,
  resolvePackBackend,
  packingBackendBadgeText,
  isPackingGetApi,
  isPackingPostAction,
  packingGetToRpc,
  packingPostToRpc,
  invokePackingRpc,
  supabasePackingGet,
  supabasePackingPost,
  boxesToExportPayload,
  normalizeExportPayload,
  CSV_COLS,
  normalizeCounterKey,
  totalsEventMatchesCounter,
  presenceStateToPeers,
  createPackingRealtime,
  loadSupabaseClient,
} from "../lib/packing-backend.mjs";

test("packing-backend: defaults and public config", () => {
  assert.equal(VERSION, "20261219a");
  assert.equal(PACK_BACKEND_DEFAULT, "supabase");
  assert.equal(PACKING_SUPABASE_FALLBACK_POLL_MS, 60000);
  assert.equal(PACKING_TOTALS_DEBOUNCE_MS, 500);
  assert.equal(SUPABASE_URL, "https://jvuelhfekapjvjroxeby.supabase.co");
  assert.match(SUPABASE_PUBLISHABLE_KEY, /^sb_publishable_/);
  assert.doesNotMatch(SUPABASE_PUBLISHABLE_KEY, /service_role/i);
  assert.match(SUPABASE_JS_CDN, /@supabase\/supabase-js@2\.49\.1/);
});

test("normalizePackBackend + badge (Sheet fallback retired)", () => {
  assert.equal(normalizePackBackend("supabase"), "supabase");
  assert.equal(normalizePackBackend("AppScript"), "appscript");
  assert.equal(normalizePackBackend("nope"), null);
  // Packing locked to supabase — badge never shows (even if mode were appscript)
  assert.equal(packingBackendBadgeText("supabase"), "");
  assert.equal(packingBackendBadgeText("appscript"), "");
});

test("resolvePackBackend: locked to supabase; ignores ?backend=appscript and stored pk_backend", () => {
  var store = Object.create(null);
  var mem = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => {
      store[k] = String(v);
    },
    removeItem: (k) => {
      delete store[k];
    },
  };

  // No stored value → supabase
  var d = resolvePackBackend({ search: "", ...mem });
  assert.equal(d.mode, "supabase");
  assert.equal(d.persisted, false);

  // Stored appscript is cleared and ignored → supabase
  store[PACK_BACKEND_LS_KEY] = "appscript";
  var stuck = resolvePackBackend({ search: "", ...mem });
  assert.equal(stuck.mode, "supabase");
  assert.equal(stuck.persisted, false);
  assert.equal(store[PACK_BACKEND_LS_KEY], undefined);

  // ?backend=appscript is ignored (does not persist) → supabase
  store[PACK_BACKEND_LS_KEY] = "appscript";
  var sheetUrl = resolvePackBackend({ search: "?backend=appscript&v=1", ...mem });
  assert.equal(sheetUrl.mode, "supabase");
  assert.equal(sheetUrl.fromUrl, false);
  assert.equal(sheetUrl.persisted, false);
  assert.equal(store[PACK_BACKEND_LS_KEY], undefined);

  // Stored supabase also cleared (self-heal) → still supabase
  store[PACK_BACKEND_LS_KEY] = "supabase";
  var pilot = resolvePackBackend({ search: "", ...mem });
  assert.equal(pilot.mode, "supabase");
  assert.equal(store[PACK_BACKEND_LS_KEY], undefined);

  // ?backend=default / supabase still resolve to supabase
  store[PACK_BACKEND_LS_KEY] = "appscript";
  var clearDef = resolvePackBackend({ search: "?backend=default", ...mem });
  assert.equal(clearDef.mode, "supabase");
  assert.equal(store[PACK_BACKEND_LS_KEY], undefined);
});

test("isPackingGetApi / isPackingPostAction", () => {
  assert.equal(isPackingGetApi("counters"), true);
  assert.equal(isPackingGetApi("box"), true);
  assert.equal(isPackingGetApi("packtotals"), true);
  assert.equal(isPackingGetApi("export"), true);
  assert.equal(isPackingGetApi("sessions"), false);
  assert.equal(isPackingPostAction("newbox"), true);
  assert.equal(isPackingPostAction("savebox"), true);
  assert.equal(isPackingPostAction("appendpackops"), true);
  assert.equal(isPackingPostAction("cancelbox"), true);
  assert.equal(isPackingPostAction("deletebox"), true);
  assert.equal(isPackingPostAction("packpresence"), true);
  assert.equal(isPackingPostAction("adminverifypin"), true);
  assert.equal(isPackingPostAction("adminlistcounters"), true);
  assert.equal(isPackingPostAction("adminupsertcounter"), true);
  assert.equal(isPackingPostAction("admindeletecounter"), true);
  assert.equal(isPackingPostAction("newsess"), false);
});

test("packingGetToRpc maps 1:1", () => {
  assert.deepEqual(packingGetToRpc({ api: "counters" }), {
    kind: "rpc",
    rpc: "list_counters",
    args: {},
  });
  assert.deepEqual(packingGetToRpc({ api: "boxes", q: "PRESTIGE", limit: "50" }), {
    kind: "rpc",
    rpc: "list_boxes",
    args: { p_q: "PRESTIGE", p_lim: 50 },
  });
  assert.deepEqual(packingGetToRpc({ api: "box", no: "PK-261204-010" }), {
    kind: "rpc",
    rpc: "get_box",
    args: { p_no: "PK-261204-010" },
  });
  assert.deepEqual(packingGetToRpc({ api: "box", q: "PK-261204-011" }), {
    kind: "rpc",
    rpc: "get_box",
    args: { p_no: "PK-261204-011" },
  });
  assert.deepEqual(
    packingGetToRpc({
      api: "packtotals",
      counter: "PRESTIGE PRODUCTS : 001",
      exclude: "PK-261204-010",
    }),
    {
      kind: "rpc",
      rpc: "pack_totals",
      args: {
        p_counter: "PRESTIGE PRODUCTS : 001",
        p_exclude: "PK-261204-010",
      },
    }
  );
  assert.deepEqual(packingGetToRpc({ api: "export", nos: "A,B" }), {
    kind: "rpc",
    rpc: "export_box_lines",
    args: { p_nos: ["A", "B"] },
  });
  assert.deepEqual(packingGetToRpc({ api: "export" }), {
    kind: "rpc",
    rpc: "export_box_lines",
    args: { p_nos: null },
  });
  assert.equal(packingGetToRpc({ api: "sessions" }), null);
});

test("packingPostToRpc maps 1:1 including STALE save args", () => {
  var nb = packingPostToRpc({
    action: "newbox",
    box: {
      shipTo: "WH",
      from: "C1",
      refNo: "R",
      packedBy: "Ann",
      note: "",
      clientId: "cid-1",
    },
  });
  assert.equal(nb.rpc, "new_box");
  assert.equal(nb.args.p_info.clientId, "cid-1");
  assert.equal(nb.args.p_info.from, "C1");

  var sb = packingPostToRpc({
    action: "savebox",
    expectedRev: 3,
    deviceId: "d1",
    saveId: "sv-9",
    box: {
      boxNo: "PK-261204-010",
      clientId: "cid",
      createdTs: 1,
      shipTo: "WH",
      from: "C1",
      refNo: "",
      packedBy: "Ann",
      note: "",
      boxCount: 1,
      lines: [{ sku: "S1", ean: "1", desc: "D", brand: "B", qty: 2, flag: "", boxSeq: 1 }],
    },
  });
  assert.equal(sb.rpc, "save_box");
  assert.equal(sb.args.p_expected_rev, 3);
  assert.equal(sb.args.p_device_id, "d1");
  assert.equal(sb.args.p_save_id, "sv-9");
  assert.equal(sb.args.p_box.lines[0].sku, "S1");
  assert.equal(sb.args.p_box.lines[0].qty, 2);

  var noRev = packingPostToRpc({
    action: "savebox",
    box: { boxNo: "PK-1", lines: [] },
    deviceId: "d",
    saveId: "s",
  });
  assert.equal(noRev.args.p_expected_rev, null);

  var ops = packingPostToRpc({
    action: "appendpackops",
    boxNo: "PK-1",
    deviceId: "d1",
    label: "Ann",
    ops: [{ opId: "o1", deltaQty: 1, lineKey: "S:S1", sku: "S1" }],
  });
  assert.equal(ops.rpc, "append_pack_ops");
  assert.equal(ops.args.p_box_no, "PK-1");
  assert.equal(ops.args.p_ops[0].opId, "o1");

  assert.deepEqual(packingPostToRpc({ action: "cancelbox", boxNo: "PK-1" }), {
    kind: "rpc",
    rpc: "cancel_box",
    args: { p_box_no: "PK-1" },
  });
  assert.deepEqual(
    packingPostToRpc({ action: "deletebox", boxNo: "PK-1", deletedBy: "Ann" }),
    {
      kind: "rpc",
      rpc: "soft_delete_box",
      args: { p_box_no: "PK-1", p_by: "Ann" },
    }
  );
  assert.equal(packingPostToRpc({ action: "packpresence", boxNo: "PK-1" }).kind, "presence");
  assert.deepEqual(packingPostToRpc({ action: "export", nos: ["PK-A", "PK-B"] }), {
    kind: "rpc",
    rpc: "export_box_lines",
    args: { p_nos: ["PK-A", "PK-B"] },
  });
  assert.deepEqual(packingPostToRpc({ action: "export", nos: "" }), {
    kind: "rpc",
    rpc: "export_box_lines",
    args: { p_nos: null },
  });
  assert.equal(packingPostToRpc({ action: "newsess" }), null);
});

function mockClient(handlers) {
  return {
    rpc: async (name, args) => {
      if (typeof handlers[name] === "function") {
        return handlers[name](args);
      }
      return { data: null, error: { message: "unknown rpc " + name } };
    },
    channel: function () {
      return {
        on: function () {
          return this;
        },
        subscribe: function () {
          return this;
        },
        track: async function () {},
        presenceState: function () {
          return {};
        },
        unsubscribe: function () {},
      };
    },
    removeChannel: function () {},
  };
}

test("invokePackingRpc + supabasePackingGet/Post with mock client", async () => {
  var calls = [];
  var client = mockClient({
    list_counters: (args) => {
      calls.push(["list_counters", args]);
      return { data: { ok: true, count: 1, counters: [{ code: "001", name: "A" }] }, error: null };
    },
    get_box: (args) => {
      calls.push(["get_box", args]);
      return {
        data: {
          ok: true,
          rev: 2,
          peers: [],
          supportsDelta: true,
          box: { boxNo: args.p_no, status: "Open", items: [], rev: 2 },
        },
        error: null,
      };
    },
    pack_totals: (args) => {
      calls.push(["pack_totals", args]);
      return {
        data: {
          ok: true,
          counter: args.p_counter,
          exclude: args.p_exclude,
          skuQty: { S1: 3 },
          pkCount: 1,
          pkNos: ["PK-1"],
          pcs: 3,
          supportsDelta: true,
          at: 1,
        },
        error: null,
      };
    },
    save_box: (args) => {
      calls.push(["save_box", args]);
      if (args.p_expected_rev === 1) {
        return {
          data: {
            ok: false,
            error: "STALE_VERSION",
            rev: 2,
            expectedRev: 1,
            box: { boxNo: "PK-1", rev: 2, items: [] },
          },
          error: null,
        };
      }
      if (args.p_save_id === "sv-replay") {
        return {
          data: { ok: true, replayed: true, box: { boxNo: "PK-1", rev: 3, items: [] } },
          error: null,
        };
      }
      return { data: { ok: true, box: { boxNo: "PK-1", rev: 3, items: [] } }, error: null };
    },
    append_pack_ops: (args) => {
      calls.push(["append_pack_ops", args]);
      var ids = (args.p_ops || []).map((o) => o.opId);
      return {
        data: {
          ok: true,
          boxNo: args.p_box_no,
          rev: 4,
          applied: ids.slice(0, 1),
          skippedDup: ids.slice(1),
          box: { boxNo: args.p_box_no, rev: 4, items: [] },
        },
        error: null,
      };
    },
    new_box: (args) => {
      calls.push(["new_box", args]);
      return {
        data: {
          ok: true,
          existed: args.p_info.clientId === "dup",
          box: { boxNo: "PK-261206-001", status: "Open", rev: 0 },
        },
        error: null,
      };
    },
    cancel_box: (args) => {
      calls.push(["cancel_box", args]);
      return { data: { ok: true, boxNo: args.p_box_no, status: "Cancelled" }, error: null };
    },
    soft_delete_box: (args) => {
      calls.push(["soft_delete_box", args]);
      return { data: { ok: true, boxNo: args.p_box_no, status: "Deleted" }, error: null };
    },
  });

  var counters = await supabasePackingGet(client, { api: "counters" });
  assert.equal(counters.ok, true);
  assert.equal(counters.counters[0].code, "001");

  var box = await supabasePackingGet(client, { api: "box", no: "PK-261204-010" });
  assert.equal(box.box.boxNo, "PK-261204-010");
  assert.deepEqual(box.peers, []);

  var tot = await supabasePackingGet(client, {
    api: "packtotals",
    counter: "PRESTIGE PRODUCTS : 001",
    exclude: "PK-X",
  });
  assert.equal(tot.skuQty.S1, 3);

  var stale = await supabasePackingPost(client, {
    action: "savebox",
    expectedRev: 1,
    deviceId: "d",
    saveId: "sv-1",
    box: { boxNo: "PK-1", lines: [] },
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.error, "STALE_VERSION");
  assert.equal(stale.rev, 2);

  var replay = await supabasePackingPost(client, {
    action: "savebox",
    expectedRev: 2,
    deviceId: "d",
    saveId: "sv-replay",
    box: { boxNo: "PK-1", lines: [] },
  });
  assert.equal(replay.ok, true);
  assert.equal(replay.replayed, true);

  var flush = await supabasePackingPost(client, {
    action: "appendpackops",
    boxNo: "PK-1",
    deviceId: "d",
    label: "Ann",
    ops: [
      { opId: "a", deltaQty: 1, lineKey: "S:S1", sku: "S1" },
      { opId: "a", deltaQty: 1, lineKey: "S:S1", sku: "S1" },
    ],
  });
  assert.deepEqual(flush.applied, ["a"]);
  assert.deepEqual(flush.skippedDup, ["a"]);

  var created = await supabasePackingPost(client, {
    action: "newbox",
    box: { clientId: "dup", from: "C1", shipTo: "WH" },
  });
  assert.equal(created.existed, true);

  var cancelled = await supabasePackingPost(client, { action: "cancelbox", boxNo: "PK-1" });
  assert.equal(cancelled.status, "Cancelled");

  var deleted = await supabasePackingPost(client, {
    action: "deletebox",
    boxNo: "PK-1",
    deletedBy: "Ann",
  });
  assert.equal(deleted.status, "Deleted");

  var presence = await supabasePackingPost(client, {
    action: "packpresence",
    boxNo: "PK-1",
    deviceId: "d",
    label: "Ann",
  });
  assert.equal(presence.ok, true);
  assert.equal(presence.skipped, true);

  var rpcErr = invokePackingRpc(
    {
      rpc: async () => ({ data: null, error: { message: "boom" } }),
    },
    "list_counters",
    {}
  );
  await assert.rejects(rpcErr, /boom/);

  assert.ok(calls.some((c) => c[0] === "list_counters"));
  assert.ok(calls.some((c) => c[0] === "save_box"));
  assert.ok(calls.some((c) => c[0] === "append_pack_ops"));
});

test("boxesToExportPayload + supabaseExport via export_box_lines RPC", async () => {
  var payload = boxesToExportPayload([
    {
      boxNo: "PK-1",
      created: "01/12/2026",
      closed: "",
      shipTo: "WH",
      from: "C1",
      refNo: "",
      packedBy: "Ann",
      status: "Open",
      boxCount: 1,
      items: [{ sku: "S1", ean: "E", desc: "D", brand: "B", qty: 2, flag: "", boxSeq: 1 }],
    },
  ]);
  assert.equal(payload.ok, true);
  assert.equal(payload.rows.length, 1);
  assert.equal(payload.rows[0][0], "PK-1");
  assert.equal(payload.rows[0][11], "S1");
  assert.equal(payload.rows[0][15], 2);
  assert.deepEqual(payload.cols, CSV_COLS);

  var calls = [];
  var client = mockClient({
    export_box_lines: (args) => {
      calls.push(["export_box_lines", args]);
      return {
        data: {
          ok: true,
          cols: CSV_COLS.slice(),
          rows: [
            [
              "PK-A",
              "10/12/2026 16:24",
              "",
              "WH",
              "C1",
              "",
              "Ann",
              "Closed",
              "1/1",
              1,
              1,
              "X",
              "",
              "",
              "",
              1,
              "",
            ],
            [
              "PK-B",
              "10/12/2026 16:25",
              "",
              "WH",
              "C1",
              "",
              "Ann",
              "Open",
              "1/1",
              1,
              1,
              "Y",
              "",
              "",
              "",
              2,
              "",
            ],
          ],
        },
        error: null,
      };
    },
    // Must not fall back to per-box get_box
    get_box: () => {
      throw new Error("get_box should not be called for export");
    },
    list_boxes: () => {
      throw new Error("list_boxes should not be called for export");
    },
  });
  var exp = await supabasePackingGet(client, { api: "export", nos: "PK-A,PK-B" });
  assert.equal(exp.ok, true);
  assert.equal(exp.rows.length, 2);
  assert.equal(exp.rows[0][0], "PK-A");
  assert.equal(exp.rows[1][11], "Y");
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "export_box_lines");
  assert.deepEqual(calls[0][1], { p_nos: ["PK-A", "PK-B"] });

  var all = await supabasePackingPost(client, { action: "export", nos: "" });
  assert.equal(all.ok, true);
  assert.deepEqual(calls[1][1], { p_nos: null });

  var norm = normalizeExportPayload({ ok: true, rows: [["PK-1"]] });
  assert.deepEqual(norm.cols, CSV_COLS);
  assert.equal(norm.rows.length, 1);
});

test("presenceStateToPeers always stamps lastSeen=now (no idle flicker)", () => {
  var peers = presenceStateToPeers(
    {
      d1: [{ deviceId: "d1", label: "Ann", lastSeen: 100 }],
      d2: [{ deviceId: "d2", label: "Bob", online_at: 50 }],
    },
    500
  );
  assert.equal(peers.length, 2);
  assert.equal(peers[0].deviceId, "d1");
  // Must ignore peer's own lastSeen — packingActivePeers 30s window would drop idle peers
  assert.equal(peers[0].lastSeen, 500);
  assert.equal(peers[1].lastSeen, 500);
});

test("normalizeCounterKey + totalsEventMatchesCounter (case/trim)", () => {
  assert.equal(normalizeCounterKey("  PRESTIGE PRODUCTS : 001 "), "prestige products : 001");
  assert.equal(
    totalsEventMatchesCounter(
      { new: { from_counter: "Prestige Products : 001" } },
      "PRESTIGE PRODUCTS : 001"
    ),
    true
  );
  assert.equal(
    totalsEventMatchesCounter(
      { old: { from_counter: "  other  " } },
      "OTHER"
    ),
    true
  );
  assert.equal(
    totalsEventMatchesCounter(
      { new: { from_counter: "A" } },
      "B"
    ),
    false
  );
  assert.equal(totalsEventMatchesCounter({}, "A"), false);
});

test("createPackingRealtime: totals unfiltered + client match + debounce", async () => {
  var channels = [];
  var client = {
    channel: function (name, opts) {
      var ch = {
        name: name,
        opts: opts,
        handlers: [],
        on: function (type, filter, cb) {
          this.handlers.push({ type: type, filter: filter, cb: cb });
          return this;
        },
        subscribe: function (cb) {
          if (typeof cb === "function") cb("SUBSCRIBED");
          return this;
        },
        track: async function () {},
        presenceState: function () {
          return {};
        },
        unsubscribe: function () {},
      };
      channels.push(ch);
      return ch;
    },
    removeChannel: function () {},
  };

  var totalsHits = [];
  var rt = createPackingRealtime(client, {
    totalsDebounceMs: 30,
    onTotalsChange: (p) => totalsHits.push(p),
  });
  rt.startTotals("PRESTIGE PRODUCTS : 001");
  var totalsCh = channels.filter((c) => c.name === "pk-boxes-totals")[0];
  assert.ok(totalsCh);
  var h = totalsCh.handlers[0];
  assert.equal(h.type, "postgres_changes");
  assert.equal(h.filter.table, "boxes");
  assert.equal(h.filter.schema, "public");
  // No case-sensitive from_counter=eq filter — match client-side
  assert.equal(h.filter.filter, undefined);

  h.cb({ new: { from_counter: "other counter" } });
  h.cb({ new: { from_counter: "prestige products : 001" } });
  h.cb({ new: { from_counter: "  Prestige Products : 001 " } });
  assert.equal(totalsHits.length, 0); // debounced
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(totalsHits.length, 1); // one debounced refresh for matching counter

  rt.startBox("PK-261204-010");
  assert.ok(channels.some((c) => c.name === "pk-box-PK-261204-010"));
  rt.startPresence("PK-261204-010", { deviceId: "me", label: "Ann" });
  assert.ok(channels.some((c) => c.name === "pk-presence-PK-261204-010"));
  var presCount = channels.filter((c) => c.name === "pk-presence-PK-261204-010").length;
  rt.startPresence("PK-261204-010", { deviceId: "me", label: "Ann" });
  assert.equal(channels.filter((c) => c.name === "pk-presence-PK-261204-010").length, presCount);
  rt.stopAll();
});

test("loadSupabaseClient uses injected createClient (no CDN in unit tests)", async () => {
  var made = await loadSupabaseClient({
    createClient: (url, key) => ({ url: url, key: key, ok: true }),
  });
  assert.equal(made.url, SUPABASE_URL);
  assert.equal(made.key, SUPABASE_PUBLISHABLE_KEY);
  assert.equal(made.ok, true);
});
