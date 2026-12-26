const fs=require('fs'),path=require('path');
const root=fs.readFileSync('run/synthetic/M.root','utf8').trim(),id='srv_BRhrIlCdyIQs';
let [tag,file,...args]=process.argv.slice(2);
let f='run/logs/M-'+tag+'.json';if(fs.existsSync(f))throw Error('duplicate tag');
require(path.resolve('run/tools',file))({root,id,d:'M',args}).then(data=>{fs.writeFileSync(f,JSON.stringify({d:'M',tag,data},null,2)+'\n',{mode:0o600,flag:'wx'});console.log(tag,data.ok,data.summary||data.error||'')}).catch(e=>{console.error(e.name,e.message.slice(0,105));process.exitCode=1})
