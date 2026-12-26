import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
const R=process.env.R, cwd=R+'/src/core-bot',files=fs.readdirSync(cwd+'/tests').filter(n=>/^v3-.*\.test\.mjs$/.test(n)).map(n=>'tests/'+n)
for(const i of [1,2,3]){
 for(const [g,args] of Object.entries({v3:files,inbox:['--test-reporter=tap','tests/v3-inbox.test.mjs'],history:['--test-reporter=tap','tests/v3-history.test.mjs']})){
 const start=new Date().toISOString(),cmd=['--experimental-strip-types','--test',...args],r=spawnSync(process.execPath,cmd,{cwd,timeout:30000,encoding:'utf8',env:{...process.env,HOME:R+'/home',CODEX_HOME:R+'/home/.codex',PASEO_HOME:R+'/home/.paseo'}})
 const name=g+'-retest-'+i
 fs.writeFileSync(R+'/logs/'+name+'.log',r.stdout+'\n'+r.stderr+'\n'+(r.error?.message||''))
 fs.appendFileSync(R+'/logs/retest.tsv',[name,start,new Date().toISOString(),r.status??r.signal,cmd.join(' ')].join('\t')+'\n')
 console.log(name,r.status,r.signal)
 }
}
