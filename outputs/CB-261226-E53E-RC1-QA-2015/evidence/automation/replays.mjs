import fs from 'node:fs'
import {spawnSync} from 'node:child_process'
const {R,D,E,OLD}=process.env
const cwd=R+'/qa',env={...process.env,HOME:R+'/home',PASEO_HOME:R+'/home/.paseo',CODEX_HOME:R+'/home/.codex',TMPDIR:R+'/scratch'}
for(const [group,files] of Object.entries({copy:'identity disk02 disk01 disk03 disk04 recovery2 q08',simulation:'cards3 reviewTool cadence cases01 cases01b cases02 cases03 cases03b cases04 cases05 cases06 cases07 api binding2 confirm decisions matrix2 quota reporting sessions2 tools transit2'})){
for(const name of files.split(' ')){
 const source=['identity','recovery2','q08','reviewTool','cards3','cadence'].includes(name)?D+'/evidence/scripts/'+(name==='q08'?'recovery2':name)+'.mjs':OLD+'/evidence/'+group+'/'+name+'.mjs'
 let s=fs.readFileSync(source,'utf8')
 if(name==='q08')s=s.replace('await tap(snapshot,',"const beforeCreate=h.sessions.length;await tap(snapshot,").replace("mode:h.sessions.at(-1).config.modeId","newTask:h.eventStore.getTask(created.id).id,status:h.eventStore.getTask(created.id).status,worker:h.eventStore.getTask(created.id).workerAgentId??null,createDelta:h.sessions.length-beforeCreate").replace('assert.ok(created&&created.readOnly','assert.equal(h.sessions.length,beforeCreate);assert.equal(h.eventStore.getTask(created.id).status,"blocked");assert.ok(!h.eventStore.getTask(created.id).workerAgentId);assert.ok(created&&created.readOnly')
 const out=E+'/'+group+'/'+name
 fs.writeFileSync(cwd+'/'+name+'.mjs',s);fs.writeFileSync(out+'.mjs',s)
 const start=new Date().toISOString(),args=['--experimental-strip-types','--test','--test-reporter=tap',name+'.mjs']
 const ret=spawnSync(process.execPath,args,{cwd,env,timeout:24000,encoding:'utf8'})
 let log=ret.stdout+'\n'+ret.stderr+'\n'+(ret.error?.message||'')
 fs.writeFileSync(out+'.log',log.replaceAll(R,'<QA>').replaceAll('<HOME>','<HOME>'))
 const row=[group+'/'+name,start,new Date().toISOString(),ret.status??ret.signal,...['tests','pass','fail','skipped','cancelled','todo'].map(k=>log.match(new RegExp('# '+k+' (\\d+)'))?.[1]??'-'),args.join(' ')].join('\t')
 fs.appendFileSync(E+'/replays.tsv',row+'\n');console.log(name,ret.status,log.match(/not ok \d+ - [^\n]*/)?.[0]||'')
}
}
