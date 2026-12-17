import test from "node:test";
import assert from "node:assert/strict";
import {audit} from "./winter-audit.mjs";
test("Keep quiet winter days unknown, separate breaks and event-only evidence, exclude today",()=>{
  const c=["01","02","03","04","05","06"].map(n=>({day:"2024-11-"+n,scheduled:!["02","03"].includes(n)}));
  c[3].version="official-outcome-confirmed";
  const facts=[{day:c[3].day,status:"Closed",weather:true}];
  const {rows,seasons:[s]}=audit(c,facts,c.map(x=>({day:x.day,SNOW:2})),"2024-11-06",2024);
  assert.equal(rows.length,5);
  assert.equal(s.scheduled,2);
  assert.equal(s.eventOnly,1);
  assert.equal(s.open,0);
  assert.equal(s.closedOrAMI,0);
  assert.equal(s.priority,2);
});
test("Include closure-free winters, leap days and missing weather without inventing evidence",()=>{
  const day="2024-02-29";
  const {seasons,rows}=audit([{day,scheduled:true}],[],[],"2024-04-01",2023);
  assert.equal(rows.length,152);
  assert.equal(seasons[0].weather,0);
  assert.equal(seasons[0].unknown,1);
  assert.equal(seasons[0].priority,0);
  assert.ok(seasons[0].missingWeekdays>0);
});
