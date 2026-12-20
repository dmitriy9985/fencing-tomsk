import test from "node:test";
import assert from "node:assert/strict";
import "../js/sports-season.js";
const s = globalThis.FFTOSportsSeason;
const day = start_date => ({date_precision: "exact", start_date});
const month = (date_month,date_year=2026) => ({date_precision:"month",date_month,date_year,sort_date:"2026-07-01"});
test("Official boundary: August through 30 July; page default is not an event season",()=>{
  assert.equal(s.forEvent(day("2026-07-30")),"2025/2026");
  assert.equal(s.forEvent(day("2026-07-31")),"");
  assert.equal(s.forEvent(day("2026-08-01")),"2026/2027");
  assert.equal(s.current("2026-07-31"),"2025/2026");
  assert.equal(s.current("2026-08-01"),"2026/2027");
});
test("A Tomsk midnight, not the browser time zone, changes the season",()=>{
  assert.equal(s.today(new Date("2026-07-31T16:59:59Z")),"2026-07-31");
  assert.equal(s.today(new Date("2026-07-31T17:00:00Z")),"2026-08-01");
});
test("Month without an exact day uses the entire month, including leap day",()=>{
  assert.deepEqual(s.bounds(month(2,2028)),{start:"2028-02-01",end:"2028-02-29"});
  assert.equal(s.forEvent(month(7)),"");
  assert.equal(s.forEvent(month(8)),"2026/2027");
  assert.equal(s.forEvent(month(0)),"");
});
test("Approximate ranges within one season classify; crossing and invalid dates do not",()=>{
  const item = (start_date,end_date)=>({date_precision:"approximate",start_date,end_date});
  assert.equal(s.forEvent(item("2026-12-30","2027-01-03")),"2026/2027");
  assert.equal(s.forEvent(item("2026-07-29","2026-08-01")),"");
  assert.equal(s.forEvent(item("2026-07-29","2026-07-31")),"");
  assert.equal(s.forEvent(item("2026-08-01","2026-07-30")),"");
  assert.equal(s.forEvent(day("2026-09-31")),"");
  assert.equal(s.forEvent({sort_date:"2026-08-01"}),"");
});
test("Linked event drives the season; standalone result uses typed result date",()=>{
  const item={competition_date:"2026-08-01",event:day("2026-07-30")};
  assert.equal(s.forResult(item),"2025/2026");
  assert.equal(s.forResult({...item,event:month(7)}),"");
  assert.equal(s.forResult({...item,event:null}),"2026/2027");
  assert.equal(s.forResult({date_label:"Август 2026"}),"");
});
test("Status stays current through the last day; month and missing dates stay distinct",()=>{
  const item={...day("2026-10-10"),end_date:"2026-10-12"};
  assert.equal(s.eventStatus(item,"2026-10-09"),"upcoming");
  assert.equal(s.eventStatus(item,"2026-10-12"),"current");
  assert.equal(s.eventStatus(item,"2026-10-13"),"past");
  assert.equal(s.eventStatus(month(10),"2026-10-31"),"current");
  assert.equal(s.eventStatus(null,"2026-10-31"),"unknown");
});
test("Deep-links and calendar-year fallback preserve the exact legacy results date",()=>{
  assert.equal(s.toSelection("?season=2026%2F2027&year=2025"),"2026/2027");
  assert.equal(s.toSelection("?year=2026"),"year:2026");
  assert.equal(s.toSelection("?season=2026%2F2028","2025/2026"),"2025/2026");
  assert.equal(s.toSelection("?season=unknown"),"unknown");
  assert.equal(s.updatedSearch("?utm_source=a&season=all","year:2026"),"?utm_source=a&year=2026");
  assert.equal(s.updatedSearch("?year=2026","2026/2027"),"?season=2026%2F2027");
  assert.equal(s.matches("2025/2026","2025/2026",null),true);
  assert.equal(s.matches("unknown","",null),true);
  const event=s.bounds(day("2026-07-30"));
  assert.equal(s.matches("year:2027","2025/2026",event,"2027-01-01"),true);
  assert.equal(s.matches("year:2026","2025/2026",event,"2027-01-01"),false);
  assert.equal(s.matches("year:2026","2025/2026",event),true);
});
