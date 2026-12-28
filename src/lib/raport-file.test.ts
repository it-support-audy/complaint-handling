import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { psiOf, satisfaction } from "./raport";
import { SHEET_NAMES, readRespondents, sheetBranch } from "./raport-file";

const HEAD = [null, "Cabang", "Total Pasien", "Respon", "Komplain", "Pasien Puas", "Persentase Kepuasan Pasien"];
const branches = [...new Map([...readFileSync("drizzle/0013_branches_master.sql", "utf8").matchAll(/'([A-Z0-9]{2,6})',\s*'([^']+)'/g)].map((m) => [m[1], m[2]]))].map(([code, name]) => ({ id: code, code, name }));

test("patient satisfaction is (respondents − complaints) ÷ respondents", () => {
  const pct = (r: number, c: number) => (satisfaction(r, c).share * 100).toFixed(2);
  assert.equal(pct(31, 1), "96.77");
  assert.equal(pct(99, 2), "97.98");
  assert.equal(pct(42, 10), "76.19");
  assert.deepEqual(satisfaction(0, 3), { satisfied: 0, share: 0 });
  // It is the 45% part of the PSI.
  assert.equal(psiOf({ link: 4.8, patients: 40, complaints: 2, handling: 100 }).posS, 0.95 * 45);
});

test("the sheet is read by its titles, without the subtotal", () => {
  const rows = readRespondents([[null], HEAD, [null, "Kemang", 1120, 139, 6, 133, 0.95], [null, " Bali ", 322, 42, 10, 32, 0.76], [null, null], [null, "Subtotal", 1442, 181, 16], [null, "TOTAL", 1442, 181, 16]]);
  assert.deepEqual(rows, [
    { branch: "Kemang", responded: 139, complaints: 6 },
    { branch: "Bali", responded: 42, complaints: 10 },
  ]);
});

test("the older template still works; Total Pasien never counts as respondents", () => {
  assert.deepEqual(readRespondents([["Cabang", "Jumlah pasien"], ["KMG", "1.109"], ["Bali", ""], ["Tebet", "-3"], ["Bekasi", "0"]]), [
    { branch: "KMG", responded: 1109, complaints: null },
    { branch: "Bali", responded: null, complaints: null },
    { branch: "Tebet", responded: null, complaints: null },
    { branch: "Bekasi", responded: 0, complaints: null },
  ]);
  assert.equal(readRespondents([["Cabang", "Total Pasien"], ["Kemang", 1120]]), null);
  assert.equal(readRespondents([]), null);
});

test("each name of the sheet is one branch of the app", () => {
  const find = sheetBranch(branches);
  const ids = Object.entries(SHEET_NAMES).map(([was, now]) => {
    const id = find(was);
    assert.equal(branches.find((b) => b.id === id)?.name, now, was);
    return id;
  });
  assert.equal(new Set(ids).size, ids.length);
  for (const b of branches) assert.equal(find(b.name), b.id);
  assert.equal(find("kmg"), "KMG");
  assert.equal(find("Cabang baru"), null);
  // A branch that is really called so wins from the list.
  assert.equal(sheetBranch([...branches, { id: "new", code: "SBB", name: "Surabaya Barat" }])("Surabaya Barat"), "new");
});
