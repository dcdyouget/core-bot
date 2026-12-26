const a=JSON.parse(process.argv[1]),assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
function done(o){console.log('BEGIN'+a.key+Buffer.from(JSON.stringify(o)).toString('base64')+a.key+'END');setTimeout(()=>process.exit(0),12000)}
function err(e){done({ok:false,error:e.name+' '+(e.code||''),line:e.stack?.match(/liveQA:\d+/)?.[0]})}
try{
 assert.equal(process.cwd().toLowerCase(),a.work.toLowerCase());let b='';process.stdin.setRawMode(true)
 process.stdin.on('data',x=>{b+=x.toString();if(!b.includes('!'))return;process.stdin.pause()
 try{
 const buf=Buffer.from(b.split('!')[0],'base64');assert.equal(a.n,buf.length);assert.equal(crypto.createHash('sha256').update(buf).digest('hex'),a.digest)
 const m={exports:{}};new Function('require','module',buf.toString('utf8')+'\n//# sourceURL=liveQA')(require,m)
 Promise.resolve(m.exports(a)).then(done,err)
 }catch(e){err(e)}
 });process.stdin.resume();console.log('RDY'+a.key)
}catch(e){err(e)}
