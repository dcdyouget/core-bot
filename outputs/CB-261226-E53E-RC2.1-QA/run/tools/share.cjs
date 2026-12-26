
const fs=require('node:fs'),tls=require('node:tls'),net=require('node:net'),p=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),root=process.cwd(),[d,addr]=process.argv.slice(2);
const read=x=>fs.readFileSync(x,'utf8').trim(),put=(x,data)=>fs.writeFileSync(x,JSON.stringify(data),{flag:'wx',mode:0o600});
assert.equal(read('.qa-marker'),'CB-261226-E53E-RC2.1-QA\n'+d);
const id=read('test-home/.paseo/server-id'),port={W:18871,M:18872,A:18873}[d];
assert(/^192\.168\.31\.\d+$/.test(addr)&&port);
const pair=crypto.generateKeyPairSync('x25519');
put('public-qa4.json',{id,port,addr,public:pair.publicKey.export({type:'spki',format:'der'}).toString('base64')});
let start=Date.now();
let timer=setInterval(()=>{
 if(Date.now()-start>300000||fs.existsSync('net4-stop'))process.exit();
 if(!fs.existsSync('qa-tools/netkeys.json'))return;
 clearInterval(timer);
 const hosts=JSON.parse(read('qa-tools/netkeys.json')),me=hosts[d];
 assert.deepEqual(me,JSON.parse(read('public-qa4.json')));assert.equal(Object.keys(hosts).length,3);
 const others=Object.keys(hosts).filter(t=>t!==d);
 const derived=Object.fromEntries(others.map(t=>[t,crypto.diffieHellman({privateKey:pair.privateKey,publicKey:crypto.createPublicKey({key:Buffer.from(hosts[t].public,'base64'),format:'der',type:'spki'})})]));
 const make=(t,which)=>Buffer.from(crypto.hkdfSync('sha256',derived[t],Buffer.from('CB-261226-E53E-RC2.1-QA'),Buffer.from(which),32));
 put('test-home/.paseo/core-bot/memory-peers.json',{serverId:id,peers:others.map(t=>({serverId:hosts[t].id,secret:make(t,'test-group').toString('hex'),address:'127.0.0.1:'+hosts[t].port}))});
 const key={minVersion:'TLSv1.2',maxVersion:'TLSv1.2',ciphers:'PSK-AES256-GCM-SHA384',secureOptions:crypto.constants.SSL_OP_NO_TICKET};
 const authenticated=new WeakMap();
 const address=to=>({...key,host:hosts[to].addr,port:hosts[to].port+200,localAddress:me.addr,rejectUnauthorized:false,pskCallback(){return {identity:d,psk:make(to,'network')}}});
 const serverOptions={...key,pskCallback(s,identity){if(!others.includes(identity)||s.remoteAddress!==hosts[identity].addr)return null;authenticated.set(s,identity);return make(identity,'network')}};
const sha=x=>crypto.createHash('sha256').update(x).digest('hex')
let mode='blank',until=Date.now()+135*60000
const path=(a,b)=>p.join(root,'test-home/.paseo/core-bot/data/history-v3',sha(hosts[a].id),sha(hosts[b].id))
const pairs=new Set(),errors=[],evidence={daemon:{},files:{},at:Date.now()},loop='127.0.0.1'
const error=e=>{if(errors.length<12)errors.push({code:e.code,time:Date.now()})}
const writable=x=>mode.includes(x)&&mode.includes(d)
const tracked=(s,id)=>{s.on('error',error);s.peer=id;pairs.add(s);s.on('close',()=>pairs.delete(s));return s}
const transfer=(s,t)=>{s.on('close',()=>t.destroy());t.on('close',()=>s.destroy());s.pipe(t).pipe(s)}

const idle={},pools={},syncing=new Set(),remote=Object.keys(hosts).filter(t=>t!==d);
function reverse(to){
 if(d==='A'||to!=='A'||!writable(to))return;
 let pool=pools[to]??=new Set();
 if(pool.size>=3)return;
 const s=tracked(tls.connect(address(to)),to);
 pool.add(s);s.on('close',()=>pool.delete(s));s.setTimeout(20000,()=>s.destroy());
 s.on('secureConnect',()=>s.write('B'));s.once('data',b=>{
 if(b[0]!==82||!writable(to))return s.destroy();
 pool.delete(s);s.setTimeout(0);if(b.length>1)s.unshift(b.subarray(1));
 transfer(s,tracked(net.connect(me.port,loop),to));evidence.daemon[to+'-in']=(evidence.daemon[to+'-in']||0)+1;
 })
}
const shareOn=to=>fs.existsSync('files-on-'+to);
function payload(to){
 const dir=path(d,to),files=fs.existsSync(dir)?fs.readdirSync(dir).filter(n=>/^[0-9a-f]{64}\.delta$/.test(n)&&fs.lstatSync(p.join(dir,n)).isFile()&&fs.statSync(p.join(dir,n)).size<3000000):[];
 return JSON.stringify(files.map(n=>[n,fs.readFileSync(p.join(dir,n)).toString('base64')]))+'\n'
}
function receive(to,body){
 if(!shareOn(to))return;
 const results=JSON.parse(body),dir=path(to,d);fs.mkdirSync(dir,{recursive:true});
 const stat=evidence.files[to]??={poll:0,added:0,identical:0,conflict:0,first:Date.now()};stat.poll++;stat.last=Date.now()
 for(const [n,v] of results){
 if(!/^[0-9a-f]{64}\.delta$/.test(n))throw Error('name');
 const target=p.join(dir,n),bytes=Buffer.from(v,'base64');if(bytes.length>3000000)throw Error('size');
 if(fs.existsSync(target)){if(sha(fs.readFileSync(target))!==sha(bytes))stat.conflict++;else stat.identical++;continue}
 const temp=p.join(dir,'.qa-'+crypto.randomUUID());fs.writeFileSync(temp,bytes,{mode:0o600,flag:'wx'});fs.renameSync(temp,target);stat.added++
 }
}
function collect(s,to,initial,respond){
 let data=initial.toString('ascii');function chunk(b){data+=b.toString('ascii');if(data.length>30000000)return s.destroy();
 if(data.endsWith('\n')){try{if(!shareOn(to))return s.destroy();receive(to,data);s.end(respond?payload(to):'')}catch(e){error(e);s.destroy()}}}
 s.on('data',chunk);chunk('')
}
const serve=tls.createServer(serverOptions,s=>{
 const to=authenticated.get(s);
 if(!others.includes(to)||s.getCipher().name!==key.ciphers)return s.destroy();
 s.on('error',error);s.setTimeout(12000,()=>s.destroy());
 s.once('data',b=>{
 if(b[0]===83&&writable(to)){s.setTimeout(0);if(b.length>1)s.unshift(b.subarray(1));const peer=tracked(net.connect(me.port,loop),to);transfer(tracked(s,to),peer);evidence.daemon[to]=(evidence.daemon[to]||0)+1;return}
 if(b[0]===66&&writable(to)&&d==='A'){
 tracked(s,to);let set=idle[to]??=new Set();set.add(s);s.on('close',()=>set.delete(s));return}
 if(b[0]===70&&shareOn(to)){collect(s,to,b.subarray(1),true);return}
 s.destroy()
 })
});
serve.listen(me.port+200,me.addr);
for(const to of remote)net.createServer(s=>{
 if(!writable(to))return s.destroy();
 if(d==='A'){
 tracked(s,to);
 let start=Date.now();
 const attach=()=>{
 if(s.destroyed||!writable(to)||Date.now()-start>4500)return s.destroy();
 const t=[...(idle[to]||[])].find(x=>!x.destroyed);
 if(!t)return setTimeout(attach,100);
 idle[to].delete(t);t.setTimeout(0);t.write('R');transfer(s,t);evidence.daemon[to+'-out']=(evidence.daemon[to+'-out']||0)+1;
 };return attach()
 }
 const t=tracked(tls.connect(address(to)),to);tracked(s,to);
 t.on('secureConnect',()=>{t.write('S');transfer(s,t)});t.on('close',()=>s.destroy())
}).listen(hosts[to].port,loop)
function sync(to){
 reverse(to);
 if(d==='A'||(d==='W'&&to==='M')||syncing.has(to)||!shareOn(to))return;
 syncing.add(to);const s=tls.connect(address(to));s.setTimeout(8000,()=>s.destroy());s.on('secureConnect',()=>{if(!shareOn(to))return s.destroy();s.write('F'+payload(to));collect(s,to,'',false)});s.on('error',error);s.on('close',()=>syncing.delete(to))
}
const tick=()=>{
 if(fs.existsSync('net4-stop')||Date.now()>until){fs.writeFileSync('net4-stopped',String(Date.now()));process.exit(0)}
 const next=fs.existsSync('direct.list')?fs.readFileSync('direct.list','utf8').trim():''
 if(next!==mode){mode=next;for(const s of pairs)if(!writable(s.peer))s.destroy()}
 for(const to of remote)sync(to)
 fs.writeFileSync('net4-metrics.json',JSON.stringify({pid:process.pid,at:Date.now(),mode,sockets:pairs.size,errors,evidence}))
}
setInterval(tick,1200);tick()

},520)
