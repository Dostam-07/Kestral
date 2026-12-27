'use strict';
// B3: large analysis is not silently partial. A workbook with many sheets and
// many rows reports exactly what was read.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { extractXlsx, analyzeFile } = require('../src/analyze');

function buildZip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const comp = zlib.deflateRawSync(dataBuf);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(dataBuf.length, 22); local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, comp);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(comp.length, 20); central.writeUInt32LE(dataBuf.length, 24); central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + comp.length;
  }
  const cd = centrals.reduce((a, b) => a + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10); eocd.writeUInt32LE(cd, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, eocd]);
}

test('a workbook with 8 sheets and 250 rows reads every sheet and states the coverage', async () => {
  const files = {};
  const row = (n) => `<row><c><v>${n}</v></c></row>`;
  for (let s = 1; s <= 8; s++) {
    const rows = s === 1 ? Array.from({ length: 250 }, (_, i) => row(i + 1)).join('') : row(100 + s);
    files[`xl/worksheets/sheet${s}.xml`] = `<worksheet><sheetData>${rows}</sheetData></worksheet>`;
  }
  const buf = buildZip(files);
  const out = extractXlsx(buf);
  assert.equal(out.sheets, 8);
  assert.match(out.text, /sheet8/);
  assert.match(out.text, /sheet1 \(200 of 250 rows read\)/);
  assert.equal(out.coverage.rowsRead, 207);
  assert.equal(out.coverage.rowsTotal, 257);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kestrel-xlsx-'));
  try {
    const file = path.join(dir, 'big.xlsx');
    fs.writeFileSync(file, buf);
    const res = await analyzeFile(file);
    assert.equal(res.ok, true);
    assert.ok(res.skipped.some((s) => /Read 8 of 8 sheets; 207 of 257 rows/.test(s)), JSON.stringify(res.skipped));
    assert.ok(res.skipped.some((s) => /first 200 rows of: sheet1/.test(s)), JSON.stringify(res.skipped));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
