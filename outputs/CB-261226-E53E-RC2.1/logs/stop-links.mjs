import fs from "node:fs";
import assert from "node:assert/strict";
const rows=[];
for(const mode of ["real","synthetic"]){
 const f=JSON.parse(fs.readFileSync(process.env.ROOT+"/outputs/CB-261226-E53E-RC2-QA/run/"+mode+"/stage1/reopened.json","utf8"));
 const msg=f.messages;
 for(const failure of msg.filter(x=>x.role==="bot"&&x.text==="暂时无法停止该会话。")){
   const stop=msg.filter(x=>x.id===failure.replyToMessageId && x.role==="user"&&x.text==="停止");
   assert.equal(stop.length,1);
   const source=msg.filter(x=>x.id===stop[0].replyToMessageId&&x.role==="user");
   assert.equal(source.length,1);
   const task=f.tasks.filter(x=>x.source===source[0].id);
   assert.equal(task.length,1);
   const finish=msg.filter(x=>x.role==="bot"&&x.replyToMessageId===source[0].id&&x.text==="任务已停止。");
   assert.equal(finish.length,1);
   assert.ok(failure.createdAt<finish[0].createdAt);
   assert.equal(task[0].status,"canceled");
   const pick=({id,replyToMessageId,createdAt,text,role})=>({id,replyToMessageId,createdAt,role,text:role==="bot"?text:undefined});
   rows.push({mode,ref:source[0].text.match(/PQA[A-Z]+\d+/)?.[0],taskId:task[0].id,source:pick(source[0]),stop:pick(stop[0]),ack:pick(failure),result:pick(finish[0])});
 }
}
assert.deepEqual(rows.map(r=>r.ref).sort(),["PQALP5","PQALP6","PQARM1","PQARM2","PQARM3"]);
fs.writeFileSync(process.env.D+"/evidence/stop-links.json",JSON.stringify(rows,null,2));
console.log("PASS full ID chains",rows.map(x=>x.ref).join(" "));
