import test from "node:test";
import assert from "node:assert/strict";
import {reportedDecision,officialDecision,handoffTarget} from "./handoff.mjs";
test("secondary First Alert reports do not advance the forecast; current official FHSD posts can",()=>{
 const now=Date.parse("2026-12-14T12:00:00Z");
 const checked=new Date(now).toISOString();
 const monitor={sources:[{key:"firstalert",name:"First Alert 4",url:"https://example.org",checked,lastSuccess:checked,state:"review",reports:[{date:"2026-12-14",status:"AMI",url:"https://example.org/list",correction:false}]}]};
 const decision=reportedDecision(monitor,"2026-12-14",now);
 assert.equal(decision.verified,false);
 assert.equal(decision.outcome,"AMI");
 assert.equal(officialDecision(monitor,"2026-12-14",now),null);
 const districtMonitor={sources:[{...monitor.sources[0],key:"district",official:true,name:"Francis Howell",reports:[{date:"2026-12-14",status:"AMI",url:"https://www.fhsdschools.org/ami",correction:false}]}]};
 assert.equal(officialDecision(districtMonitor,"2026-12-14",now).verified,true);
 assert.equal(handoffTarget(Date.parse("2026-12-14T11:00:00Z"),Boolean(officialDecision(districtMonitor,"2026-12-14",now))),"2026-12-15");
 assert.equal(reportedDecision({sources:[{...monitor.sources[0],checked:new Date(now-600001).toISOString()}]},"2026-12-14",now),null);
 assert.equal(reportedDecision(monitor,"2026-12-15",now),null);
});
