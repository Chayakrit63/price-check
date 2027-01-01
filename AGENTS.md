# Agent notes

Static web clients. There is no install step: `product-info/package.json` has no dependencies. Node (v22 is already on the image) runs the tests. ES modules will not load from `file://`; serve the repo over HTTP.

## Cursor Cloud specific instructions

### Tests

```bash
cd product-info && npm test
```

`npm test` is `node --test test/*.mjs`. No `npm install` is required for the app. One GRF test writes a real `.xlsx` and skips unless SheetJS is on disk. Install it once (not a repo dependency; the test looks at `/tmp/xlsx-pkg` or `product-info/node_modules/xlsx`):

```bash
npm install --prefix /tmp/xlsx-pkg xlsx@0.18.5
```

`unzip` must be on `PATH` (it is on this image). After that install, the full suite is 231 passing and 0 skipped.

### Dev server

From the repo root (so both clients and `product-info/lib` resolve):

```bash
python3 -m http.server 8765
```

- Price Check (warehouse sale): http://127.0.0.1:8765/
- Item Master (info, packing, stock count): http://127.0.0.1:8765/product-info/

Camera APIs fail in this environment (no device camera, and the page is not a secure context). Use the built-in preview query so the UI renders without a camera:

- http://127.0.0.1:8765/?preview=result
- http://127.0.0.1:8765/product-info/?preview=result

`?preview=notfound` and `?preview=ask` (root Price Check only) are the other fixtures. Item Master tabs are Info, Packing (`#tab-pack`), and Count (`#tab-count`).

Catalog refresh and packing/stock-count writes call live Google Apps Script and Supabase. The UI still opens from the embedded `SAMPLE` rows when those fetches fail. Do not commit service-role keys; the client only ships the publishable Supabase key already in `product-info/lib/packing-backend.mjs`.
