const http=require('http'),fs=require('fs'),crypto=require('crypto'),p=require('path');
const dst=process.argv[2],port=Number(process.argv[3]||18979);
const ts=()=>new Date().toISOString(),log=x=>fs.appendFileSync(p.join(dst,'rct-'+port+'.jsonl'),JSON.stringify({time:ts(),...x})+'\n',{mode:0o600});
let n=0,active=0;
http.createServer(async(req,res)=>{
if(req.method!=='POST'||!req.url.startsWith('/v1/responses')){res.writeHead(404);res.end();return}
const arr=[];for await(const c of req)arr.push(c);
let body;try{body=JSON.parse(Buffer.concat(arr).toString())}catch{res.writeHead(400);res.end();return}
const id=++n,text=JSON.stringify(body.input||[]);const tools=body.tools?.map(t=>t.name??t.type)??[];
const marker=text.match(/QA(?:SLOW|FILE)_9[1-4]/)?.[0]||(text.match(/(?:QA[A-Z]+_\d{2,3}|QA[A-Z]+-?[0-9]{1,4}|糯米好|你好|\bhi\b)/gi)||[]).at(-1)||'other';
const delay=marker.startsWith('QACAP')?23500:marker.startsWith('QALONG')?14500:marker==='hi'?7200:marker==='你好'?3600:marker.startsWith('QASLOW')?5500:marker.startsWith('QATEN')?Math.max(200,6000-480*Number(marker.split('_')[1])):500;
const label='SYNTH-'+marker+'-'+id, model=body.model;
const safe={id,marker,model,delay,synthetic:true,textCanary:text.includes("QAPRIV21LJK87543"),hasImage:text.includes("data:image/"),fileType:text.match(/data:image\/(png|jpeg|webp|jpg)/)?.[1],nTools:tools.length,limited:tools.every(x=>x==='message_user')};
log({...safe,event:'start',active:++active});
let done=false;
res.on('close',()=>{if(!done){done=true;log({...safe,event:'closed',active:--active})}});
res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive'});
const emit=(type,data)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,...data})+'\n\n');
const rid='res_fixture_'+id;
emit('response.created',{response:{id:rid,status:'in_progress'}});
setTimeout(()=>{
 if(done)return;
 const item={type:'message',id:'msg_fixture_'+id,role:'assistant',phase:'final_answer',content:[{type:'output_text',text:label}]};
 emit('response.output_item.added',{output_index:0,item:{...item,content:[]}});
 emit('response.output_item.done',{output_index:0,item});
 emit('response.completed',{response:{id:rid,status:'completed',output:[item]}});
 done=true;log({...safe,event:'end',label,active:--active});res.end()
},delay)
}).listen(port,'127.0.0.1',()=>console.log('Synthetic-only loopback ready',port))
