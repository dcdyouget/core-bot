
const fs=require('fs'),p=require('path'),crypto=require('crypto'),cp=require('child_process'),assert=require('assert');
const root=process.argv[2],cli=process.argv[3],ph=process.env.PASEO_HOME,owner='CB-261226-E53E-RC2.1-QA';
assert(root.startsWith('/private/tmp/'+owner+'-loop1.')&&ph===root+'/test-home/.paseo'&&fs.readFileSync(ph+'/server-id','utf8').trim()==='srv_BRhrIlCdyIQs');
let out={at:new Date().toISOString(),scope:'QA loop only',projects:[]};
for(let project of ['qa-blue','qa-green','qa-shop','qa-four']){
 let wd=root+'/projects/'+project;fs.mkdirSync(wd,{mode:0o700});fs.mkdirSync(wd+'/.qa-events',{mode:0o700});
 fs.writeFileSync(wd+'/.fixture.json',JSON.stringify({name:owner,device:'M',root,project}));
 for(let f of ['QA_HOST.txt','QA_SENTINEL.txt'])fs.writeFileSync(wd+'/'+f,crypto.randomBytes(9).toString('hex'));
 fs.copyFileSync(root+'/qa-tools/qa-hold.mjs',wd+'/qa-hold.mjs');
 let c=cp.spawnSync(cli,['--home',ph,'project','create',wd,'--json'],{cwd:wd,timeout:20000,encoding:'utf8'});
 out.projects.push({name:project,rc:c.status,id:c.stdout?.startsWith('{')?JSON.parse(c.stdout).id:null})
}
console.log(JSON.stringify(out))
