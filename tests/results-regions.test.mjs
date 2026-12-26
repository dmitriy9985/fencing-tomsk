import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
const context = {window:{}};
vm.runInNewContext(await readFile(new URL("../js/results-regions.js", import.meta.url), "utf8"), context);
const {groups, commonRegion, isTomskOrigin} = context.window.FFTOResultRegions;
const keys = raw => Array.from(groups(raw), g => g.value);

// Distinct published protocol labels (read-only aggregate, 21 December 2026).
// No participant names, results, IDs or other personal data are needed.
const tom = "Томская область", irk = "Иркутская область", oms = "Омская область",
  nsk = "Новосибирская область", kr = "Красноярский край";
test("all published origins map to exactly five subjects without changing source labels", () => {
  const fixtures = [
    ["Бердск", [nsk]], ["Иркутск", [irk]], ["Иркутск / Новосибирск", [irk, nsk]],
    [irk, [irk]], ["Красноярск", [kr]], [kr, [kr]], [nsk, [nsk]],
    ["Новосибирская область / Омская область", [nsk, oms]], ["Омск", [oms]], [oms, [oms]],
    ["Томск", [tom]], ["Томск / Иркутск", [tom, irk]], ["Томск / Иркутская область", [tom, irk]],
    [tom, [tom]], [null, []]
  ];
  for (const [origin, expected] of fixtures) assert.deepEqual(keys(origin), expected);
  assert.equal(new Set(fixtures.flatMap(([raw]) => keys(raw))).size, 5);
});
test("no double counts, prefix guessing, implicit domestic origin or unsupported city guess", () => {
  assert.deepEqual(keys("город Томск / ТОмская  область / г.Томск"), [tom]);
  assert.deepEqual(keys("Бердск / г. Новосибирск"), [nsk]);
  for (const raw of ["Томск-7","Томский район","Киров","Алматы","Новая область","Москва, Томская ул."]) {
    assert.equal(groups(raw)[0].known, false);
    assert.equal(groups(raw)[0].label, raw);
  }
  assert.deepEqual(keys("Омск / Астана"), [oms,"raw:астана"]);
  assert.deepEqual(keys(" / "), []);
});

test("away eligibility accepts exact Tomsk city/region only, never mixed or unknown origins", () => {
  for (const value of ["Томск"," г.ТОМСК ","г Томск","город Томск","Томская область"," ТОМСКАЯ   ОБЛАСТЬ "]) assert.equal(isTomskOrigin(value),true,value);
  for (const value of [null,"","Томск-7","Томский район","Томск / Омск","Томск / Томская область","г. Томская область","Новосибирск","Победитель из Томска"]) assert.equal(isTomskOrigin(value),false,value);
});


test("one verified region is shared only by the entire group, never inferred", () => {
  assert.equal(commonRegion(["Томск", "Томская область", "г. ТОмск"]), tom);
  assert.equal(commonRegion(["Бердск", "Новосибирская область"]), nsk);
  assert.equal(commonRegion(["Омск"]), oms);
  for(const rows of [[],[tom,null],[tom,"Томск-7"],[tom,oms],[tom,"Томск / Омск"],["Томск / Томская область"],["Томский район"],["Томск /"],[""],[null]])assert.equal(commonRegion(rows), "");
});
