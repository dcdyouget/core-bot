import {relative} from 'node:path';
export default async function* report(source){
 const rows=[];
 for await (const e of source)if(["test:pass","test:fail"].includes(e.type)){
  const d=e.data;
  rows.push({file:d.file?relative(process.cwd(),d.file):undefined,name:d.name,status:e.type==="test:pass"?(d.skip?"skipped":"passed"):"failed"});
 }
 yield JSON.stringify(rows,null,2)+"\n";
}
