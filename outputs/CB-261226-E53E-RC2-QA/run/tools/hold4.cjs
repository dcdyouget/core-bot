
const fs=require('fs'),p=require('path'),assert=require('assert');
module.exports=async({root,id,d,args})=>{
 assert(d==='W'&&process.cwd().toLowerCase()===root.toLowerCase());
 const file='public-qa4.json';
 if(args[0]==='get')return {ok:true,public:JSON.parse(fs.readFileSync(file))};
 assert(!fs.existsSync(file));
 process.argv=['node','mesh4.cjs',d,'192.168.31.229'];
 process.on('uncaughtException',e=>{console.log('mesh error '+e.code);fs.writeFileSync('qa-mesh-err.json',JSON.stringify([e.name,e.code,e.stack?.match(/mesh4.cjs:\d+/)?.[0]]));process.exit(3)});
 require('./mesh4.cjs');return new Promise(()=>{})
}
