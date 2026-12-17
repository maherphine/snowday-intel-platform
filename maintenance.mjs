import { DatabaseSync, backup } from "node:sqlite";
import { mkdirSync,existsSync,readdirSync,renameSync,unlinkSync,statfsSync,statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath,pathToFileURL } from "node:url";
const root=fileURLToPath(new URL("./data/",import.meta.url));
export function configure(db){
  db.exec("PRAGMA busy_timeout=8000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA wal_autocheckpoint=1000");
  return db.prepare("PRAGMA journal_mode").get().journal_mode;
}
export async function maintain(dir=root,now=Date.now()){
  const folder=join(dir,"daily-backups");
  mkdirSync(folder,{recursive:true});
  for(const name of ["history","replay","climate"]){
    const path=join(dir,name+".sqlite");
    if(!existsSync(path))continue;
    const file=join(folder,name+"-"+new Date(now).toISOString().slice(0,10)+".sqlite");
    if(!existsSync(file)){
      const disk=statfsSync(folder);
      if(disk.bavail*disk.bsize < 5*1024**3+2*statSync(path).size)throw Error("Insufficient backup space");
      const db=new DatabaseSync(path,{readOnly:true,timeout:8000});
      const tmp=file+"."+process.pid+".part";
      try{
        await backup(db,tmp,{rate:512});
        const copy=new DatabaseSync(tmp);
        copy.exec("PRAGMA journal_mode=DELETE");
        try{if(copy.prepare("pragma quick_check").get().quick_check!=="ok")throw Error("Backup integrity failure");}
        finally{copy.close();}
        renameSync(tmp,file);
      }finally{db.close();if(existsSync(tmp))unlinkSync(tmp);}
    }
    const files=readdirSync(folder).filter(n=>n.startsWith(name+"-")&&/^[a-z]+-\d{4}-\d\d-\d\d\.sqlite$/.test(n)).sort().reverse();
    for(const old of files.slice(7))unlinkSync(join(folder,old));
  }
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url)await maintain();
