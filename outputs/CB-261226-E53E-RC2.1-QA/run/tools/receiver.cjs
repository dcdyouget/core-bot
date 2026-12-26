const fs=require('fs'),p=require('path'),a=JSON.parse(process.argv[1]),h=require('crypto'),assert=require('assert/strict'),{d,dir,op,key,args}=a;
const finish=v=>{console.log('BEGIN'+key+Buffer.from(JSON.stringify(v)).toString('base64')+key+'END');setTimeout(()=>process.exit(0),19000)};
const err=e=>finish({ok:false,error:e.name+' '+(e.code||'')+' '+(e.message||'').replace(/(https?:|token|auth|bearer|wss?:|password).*/ig,'[removed]').slice(0,136),line:e.stack?.match(/(?:eval\]|\.cjs|\.mjs):\d+/)?.[0]});
try{
 assert.equal(process.cwd().toLowerCase(),a.ws.toLowerCase());assert.equal(fs.realpathSync(dir),dir);process.chdir(dir);
 assert.equal(fs.readFileSync('.qa-marker','utf8').trim(),'CB-261226-E53E-RC2.1-QA\n'+d);
 assert.equal(fs.readFileSync('test-home/.paseo/server-id','utf8').trim(),a.id);
 if(op==='upload'||op==='put'){
 const dst=op==='upload'?'candidate.zip':'qa-tools/'+args[0];
 assert(op==='upload'||/^[a-z0-9-]+\.(cjs|mjs|js|json)$/.test(args[0]));
 let text='';process.stdin.setRawMode(true);
 process.stdin.on('data',b=>{text+=b.toString();if(!text.includes('!'))return;
  try{
   process.stdin.pause();let buf=Buffer.from(text.split('!')[0],'base64');let sha=h.createHash('sha256').update(buf).digest('hex');
   if(sha!==a.sha||buf.length!==a.length)return finish({ok:false,error:'size/hash '+buf.length+'/'+a.length});
   if(fs.existsSync(dst))assert.equal(h.createHash('sha256').update(fs.readFileSync(dst)).digest('hex'),sha);else fs.writeFileSync(dst,buf,{flag:'wx',mode:0o600});
   finish({ok:true,sha,size:buf.length})
  }catch(e){err(e)}
 });process.stdin.resume();console.log('READY'+key)
 }else if(op==='run'){
 const f=args.shift();assert(/^[a-z0-9-]+\.cjs$/.test(f));let fn=require(p.join(dir,'qa-tools',f));Promise.resolve(fn({root:dir,d,id:a.id,args})).then(finish,err)
 }else throw Error('invalid');
}catch(e){err(e)}
