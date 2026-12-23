import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { matchLocations, originalText, placeKey } from "./gbp";

const branches = [
  { id: "btr", code: "BTR", name: "Bintaro" },
  { id: "bt9", code: "BT9", name: "Bintaro Sektor 9" },
  { id: "bks", code: "BKS", name: "Bekasi" },
  { id: "pik", code: "PIK", name: "Pantai Indah Kapuk" },
  { id: "pik2", code: "PIK2", name: "Pantai Indah Kapuk 2" },
];
const loc = (name: string, title: string, storeCode: string | null = null) => ({ name, title, storeCode });

describe("matchLocations", () => {
  test("generic words and punctuation do not matter", () => {
    assert.equal(placeKey("Klinik Gigi Audy Dental - Bintaro Sektor 9"), "bintaro sektor 9");
    const { exact } = matchLocations([loc("a", "Audy Dental Bintaro"), loc("b", "Klinik Gigi Audy Dental - Bintaro Sektor 9"), loc("c", "Audy Dental Pantai Indah Kapuk 2")], branches);
    assert.deepEqual([...exact], [["a", "btr"], ["b", "bt9"], ["c", "pik2"]]);
  });
  test("a branch name inside a longer title is only a suggestion", () => {
    const { exact, suggested } = matchLocations([loc("a", "Audy Dental Bekasi Galaxy"), loc("b", "Audy Dental Pantai Indah Kapuk (PIK)"), loc("c", "Audy Dental Medan")], branches);
    assert.equal(exact.size, 0);
    assert.deepEqual([...suggested], [["a", "bks"], ["b", "pik"]]);
  });
  test("store code wins, and two locations claiming one branch are not matched by themselves", () => {
    assert.equal(matchLocations([loc("a", "Audy Dental", "bks")], branches).exact.get("a"), "bks");
    const { exact, suggested } = matchLocations([loc("a", "Audy Dental Bekasi"), loc("b", "Audy Dental Bekasi")], branches);
    assert.equal(exact.size, 0);
    assert.equal(suggested.size, 2);
  });
});

test("originalText drops Google's translation in either order", () => {
  assert.equal(originalText("(Translated by Google) Good\n\n(Original)\nBagus"), "Bagus");
  assert.equal(originalText("Bagus\n\n(Translated by Google)\nGood"), "Bagus");
  assert.equal(originalText("Bagus"), "Bagus");
  assert.equal(originalText(undefined), "");
});
