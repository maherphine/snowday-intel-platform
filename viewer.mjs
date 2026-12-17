import http from "node:http";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { district } from "./districts.mjs";
import { pathToFileURL } from "node:url";

// Separate read-only process. Bind exclusively to loopback, even behind a private proxy.
export function viewer(db) {
  const page=readFileSync(new URL("./public/viewer.html",import.meta.url));
  return http.createServer((req,res)=>{
    res.setHeader("Content-Security-Policy","default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'");
    res.setHeader("Cache-Control","no-store");
    res.setHeader("X-Content-Type-Options","nosniff");
    if(req.method!=="GET" || !["/","/api/snapshot"].includes(req.url)){
      res.writeHead(404);res.end();return;
    }
    if(req.url==="/"){
      res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});res.end(page);return;
    }
    try {
      const row=db.prepare("SELECT body FROM publication_snapshots WHERE district=? ORDER BY id DESC LIMIT 1").get(district.name);
      const {view}=JSON.parse(row.body);
      const age=Date.now()-Date.parse(view.asOf);
      if(!(age>=0 && age<10*60000 && Date.now()<view.expiresAt)){
        view.status="Offline";view.probability=null;view.provisional=null;view.station=null;
        view.flags=["Last snapshot expired. Check the district directly."];
        view.coverage=null;view.decision=null;view.regional=[];
      }
      res.writeHead(200,{"Content-Type":"application/json"});
      res.end(JSON.stringify(view));
    } catch {res.writeHead(503);res.end();}
  });
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const db=new DatabaseSync(new URL("./data/history.sqlite",import.meta.url),{readOnly:true,timeout:1000});
  viewer(db).listen(8094,"127.0.0.1",()=>console.log("Read-only viewer http://127.0.0.1:8094/"));
}
