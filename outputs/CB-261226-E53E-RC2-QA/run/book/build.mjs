import fs from 'node:fs/promises';
import {FileBlob,SpreadsheetFile,Workbook} from '@oai/artifact-tool';
const read=async k=>JSON.parse(await fs.readFile('../checks/'+k+'.json','utf8'));
const [rows,tickets,meta,hosts,close]=await Promise.all(['matrix','issues','scores','hosts','shutdown'].map(read))
const tpl=await SpreadsheetFile.importXlsx(await FileBlob.load('original.xlsx'));
const w=Workbook.create(),sheets=tpl.worksheets.items.map(s=>w.worksheets.add(s.name));
const [home,gate,cs,log,dev,method,tips]=sheets
const header=(i,end)=>tpl.worksheets.items[i].getRange('A1:'+end+'1').values[0]
const white='#FFFFFF',navy='#12314C',teal='#006F70',ink='#172E43',muted='#425D73',faint='#EEF5FA',lt='#E2F4F1'
const statStyle={'通过':['#DCF3E8','#176344'],'失败':['#FFE5DE','#9C2520'],'阻塞':['#FFEBC9','#824300'],'证据不足':['#F0E8FF','#583D91'],'未测':['#E7EBF1','#45576C']}
const col=i=>i>26?col(Math.floor((i-1)/26))+String.fromCharCode(65+(i-1)%26):String.fromCharCode(64+i)
const set=(s,r,vals)=>s.getRange(r).values=vals
const fmt=(s,r,bg,fg=ink,size=10,bold=false,align='left')=>{
 const f=s.getRange(r).format;f.font={name:'Microsoft YaHei',color:fg,size,bold};if(bg)f.fill=bg;f.verticalAlignment='center';f.wrapText=true;f.horizontalAlignment=align
}
function widths(s,widths){widths.forEach((n,i)=>{s.getRange(col(i+1)+'1').format.columnWidth=n})}
function note(s,r,end,text,bg=faint,fg=ink,height=32,size=11,bold=false){
 const addr='A'+r+':'+end+r; s.getRange(addr).merge();set(s,'A'+r,[[text]]);fmt(s,addr,bg,fg,size,bold);s.getRange(addr).format.rowHeight=height
}
for(const s of sheets)s.showGridLines=false
function data(s,headers,body,name,wide,height){
 const z=col(headers.length),end=body.length+1,addr='A1:'+z+end;
 set(s,addr,[headers,...body])
 const t=s.tables.add(addr,true,name);t.style='TableStyleMedium2';t.showFilterButton=true
 fmt(s,'A2:'+z+end,white,ink,10)
 for(let i=3;i<=end;i+=2)s.getRange('A'+i+':'+z+i).format.fill='#F2F7FB'
 s.getRange('A2:'+z+end).format.rowHeight=height;fmt(s,'A1:'+z+'1',navy,white,10,true);s.getRange('A1:'+z+'1').format.rowHeight=32
 widths(s,wide);s.freezePanes.freezeRows(1)
}
const last=rows.length+1, names=[...new Set(rows.map(r=>r.用例))], bottom=names.length+1
const logHeader=[...header(3,'R'),'候选构建','ZIP SHA-256','实际设备或方向','首次或补证路径','层级','正式认证','共存','来源','判定类别','计时口径']
const rt=rows.map(r=>[r.记录,r.用例,r.范围,r.场景,r.结果,r.实际,r.首次证据,r.执行人,r.执行时间,r.工单,r.结果==='通过'?'原条件复跑，详见复测清单':r.证据要求,null,null,r.优先级,r.方式,r.操作,r.预期,r.证据要求,r.实际构建,r.ZIP_SHA256,r.实际设备或方向,r.重试证据,r.证据分层,r.正式认证结果,r.共存结果,r.范围来源,r.分类,r.时间口径])
logHeader[21]='复跑或补证路径'
data(log,logHeader,rt,'ExecutionLog',[16,12,21,36,15,54,58,15,27,23,38,15,17,12,22,56,56,40,39,43,25,54,32,15,15,19,16,26],96)
const namesStatus=Object.keys(statStyle)
log.getRange('E2:E'+last).dataValidation={rule:{type:'list',values:namesStatus}}
log.getRange('L2:M'+last).formulas=rows.map((r,i)=>{let j=i+2;return ['=IF(OR(E'+j+'="",E'+j+'="未测"),"未测",IF(AND(E'+j+'="通过",OR(F'+j+'="",G'+j+'="",H'+j+'="",I'+j+'="",I'+j+'="未执行")),"证据不足",E'+j+'))','=IF(AND(E'+j+'="失败",J'+j+'=""),"缺工单",IF(E'+j+'<>L'+j+',"待补","已登记"))']})
for(const [k,[bg,fg]] of Object.entries(statStyle)){
 const rg=log.getRange('E2:E'+last);rg.conditionalFormats.addCustom('=$E2="'+k+'"',{fill:bg,font:{color:fg,bold:true}})
}
const ref=(c,s='执行记录',n=last)=>"'"+s+"'!$"+c+'$2:$'+c+'$'+n
const sets=names.map(x=>rows.filter(v=>v.用例===x))
const caseBody=sets.map(v=>{const r=v[0];return [r.用例,r.优先级,[...new Set(v.map(u=>u.方式))].join(' / '),r.场景,null,null,null,null,r.前置,r.操作,r.预期,r.证据要求,r.依据||r.来源,v.map(x=>x.范围).join(' · ')]})
data(cs,header(2,'N'),caseBody,'Cases',[12,10,20,39,16,11,11,11,46,60,57,39,26,38],99)
cs.getRange('E2:H'+bottom).formulas=sets.map((x,i)=>{let j=i+2
 return ['=IF(H'+j+'>0,"失败",IF(G'+j+'=F'+j+',"通过",IF(COUNTIFS('+ref('B')+',A'+j+','+ref('L')+',"未测")=F'+j+',"未测","未完整")))','=COUNTIF('+ref('B')+',A'+j+')',...['通过','失败'].map(z=>'=COUNTIFS('+ref('B')+',A'+j+','+ref('L')+',"'+z+'")')]})
const issuesHeader=header(4,'U')
data(dev,issuesHeader,tickets.map(x=>Object.values(x)),'DevIssues',[19,18,14,23,39,54,33,40,59,43,54,25,35,50,30,27,46,59,18,33,14],120)
dev.getRange('C2:C'+(tickets.length+1)).dataValidation={rule:{type:'list',values:['P0','P1','P2','P3']}}
dev.getRange('D2:D'+(tickets.length+1)).dataValidation={rule:{type:'list',values:['已交开发，待新包复测','待开发复核','待补条件','待复测','仍现','关闭']}}
widths(home,[27,13,14,14,14,15,13,16]);note(home,1,'H','  CORE BOT   /   RC2     三机全功能验收',navy,white,46,19,true)
note(home,2,'H','  '+rows[0].实际构建+'    ·    2026-12-26    ·    仅共存实例    ·    未完整，暂缓发布','#FDE5DF','#922C21',33,12,true)
note(home,3,'H','  原表 470 条全部保留，另列 20 条增补。可判定只计有证据的通过和失败，失败条数按范围统计。',faint,muted,29,10)
const titles=['执行方式','范围数','通过','失败','阻塞','证据不足','未测','可判定']
function strip(s,r,values,end='H'){set(s,'A'+r+':'+end+r,[values]);fmt(s,'A'+r+':'+end+r,teal,white,10,true,'center');s.getRange('A'+r+':'+end+r).format.rowHeight=27}
strip(home,5,titles)
const labels=meta.方式.map(x=>x.方式)
for(let i=0;i<7;i++){
 let n=6+i;let bold=i===6;set(home,'A'+n,[[bold?'全部记录':labels[i]]])
 let values=[bold?'=COUNTA('+ref('A')+')':'=COUNTIF('+ref('O')+',A'+n+')',...namesStatus.map(z=>bold?'=COUNTIF('+ref('L')+',"'+z+'")':'=COUNTIFS('+ref('O')+',A'+n+','+ref('L')+',"'+z+'")'),'=C'+n+'+D'+n]
 home.getRange('B'+n+':H'+n).formulas=[values]
 fmt(home,'A'+n+':H'+n,bold?navy:i%2?faint:white,bold?white:ink,11,bold,'center');home.getRange('A'+n+':H'+n).format.rowHeight=i===5?34:26
}
strip(home,14,['范围来源',...titles.slice(1)])
for(let i=0;i<4;i++){
 let j=i+15,key=i%2?'RC2 增补':'v2 原范围',filter=ref('Z')+',"'+key+'"'+(i>=2?','+ref('O')+',"真机"':'')
 set(home,'A'+j,[[key+(i>=2?' · 真机':'')]])
 home.getRange('B'+j+':H'+j).formulas=[['=COUNTIFS('+filter+')',...namesStatus.map(z=>'=COUNTIFS('+filter+','+ref('L')+',"'+z+'")'),'=C'+j+'+D'+j]]
 fmt(home,'A'+j+':H'+j,i%2?faint:white,ink,10,false,'center');home.getRange('A'+j+':H'+j).format.rowHeight=26
}
note(home,20,'H','  放行判断   /   两项可复现功能缺陷',navy,white,30,12,true)
note(home,21,'H','  P0  计划登记失败。三机 RPC 各两组均未生成步骤，M 真实 Web 和独立回环均复现。','#FFECE6','#91362C')
note(home,22,'H','  P1  五条停止链前后矛盾，真实根三条、回环两条。两条回执分别面向停止指令与原任务。',faint)
note(home,23,'H','  缺失  附件和独立录音入口。只读请求安全拒绝，读业务不可用。系统听写及手机未测。',faint)
note(home,24,'H','  证据  真实模型缺席。六方向均有 Worker，脚本无 START。24 组停止回执不计业务终答。',lt)
note(home,25,'H','  复核  先按执行记录筛选结果、设备、证据分层及范围来源。原始路径相对于本批 QA 目录。',faint)
note(home,26,'H','  SHA-256   '+rows[0].ZIP_SHA256,navy,white,28,10)
home.freezePanes.freezeRows(3)
widths(gate,[24,33,33,33])
note(gate,1,'D','  运行环境    /    实际加载副本',navy,white,42,17,true);strip(gate,3,['核对项目','W   Windows','M   Mac mini','A   MacBook Air'],'D')
let desc=[['独立 serverId','设备ID'],['Web 本机端口','端口'],['运行路径','运行路径'],['Codex CLI','CLI'],['专用 CLI 登录','登录'],['首次状态','初始运行'],['重载复查','复查'],['初始消息','起始消息'],['初始任务','起始任务'],['运行文件数','运行文件'],['原样问候拒答数','对应拒答'],['发送清空聚焦','连发11项']]
let gd=desc.map(([name,k])=>[name,...hosts.map(z=>z[k])]);gd.push(['待批',...close.map(x=>x.待批)],['在途问答',...close.map(x=>x.问答在途)],['已禁用对端数',...close.map(x=>x.已禁用对端)],['临时传输',...close.map(x=>x.临时传输停止?'已停止':'待确认')])
set(gate,'A4:D'+(gd.length+3),gd)
for(let i=4;i<=gd.length+3;i++){fmt(gate,'A'+i+':D'+i,i%2?faint:white,ink,11,false,'center');gate.getRange('A'+i+':D'+i).format.rowHeight=27}
note(gate,21,'D','  三端用同一获准包，各自 HOME、PASEO_HOME、CODEX_HOME。无专用系统用户或快照，正式 G01–G03 未通过。',lt)
note(gate,22,'D','  保留临时根、脚本和登录入口。独立环境状态与设备摘要见 run/checks/gates.tsv 和 shutdown.json。',faint)
gate.freezePanes.freezeRows(3)
for(const [s,title,lines] of [[method,'执行口径',['原模板的 7 张工作表已按 v2 及 RC2 增补调整。原表另存于 run/book/original.xlsx。','用例总表按 ID 汇总。一个用例可以包含多个方向和多种实测方式，只有全部记录通过才会显示通过。','执行记录第 E 列为判定，第 L 列校验通过记录的证据、执行人和时间。未测或仅核对前置不计完成。','首次证据与复跑证据分别见 G 和 V 列，执行时刻默认 UTC，部分文件采用证据落盘时间。','正式认证与共存实测分开判。真实 Web 位于各机回环地址，真实浏览器未证明原生客户端或物理手机可用。','X00 依据候选入口及组件测试。X01 仍需宿主队列、调用栈和网络证据。','真实 CLI 合成结果、模拟、独立副本和自动化单列，均不充当真实模型业务通过。','过滤 O 列可按方式核对，Z 列区分原范围和增补。完整操作和证据另见 RC2-EXECUTION.tsv。']],[tips,'开发复测',['工单优先级独立于用例优先级，重复的设备和方向按同一原因合并。','优先核 B02 计划登记、B01 矛盾回执，分别回归两组计划与创建前后停止。','UR01a 为附件，UR01b 为独立录音，UR01c 为系统听写阻塞，UR01d 为 SDK 集成条件。','UR02 要求只读安全与可用性分判。禁止放宽权限，真实执行工具拒写和哨兵摘要缺一不可。','UX01 为 W 到 M 的模型兼容性，UX03 为未登录时的等待。未登录本身归入环境。','用 QA-RETEST.tsv 对照每条原记录，先跑首败输入，再复测反向、迟到与重启，全量回归保留新证据。','修复版本待另行核准。未外发，未替开发签收。']]]){
 widths(s,[16,16,16,16,16,16,16]);note(s,1,'G','  RC2    /    '+title,navy,white,42,17,true)
 lines.forEach((z,i)=>note(s,i+3,'G','  '+(i+1)+'    '+z,i%2?faint:white,ink,44,11))
}
w.recalculate()
console.log('computed',home.getRange('A12:H12').values,home.getRange('A17:H17').values)
const out='../../Core-Bot-Full-QA-RC2.xlsx'
await (await SpreadsheetFile.exportXlsx(w)).save(out)
for(const [s,r] of [[home,'A1:H26'],[log,'A1:F4'],[dev,'A1:E4'],[cs,'A1:H3'],[gate,'A1:D10']]){
 let img=await w.render({sheetName:s.name,range:r,scale:0.9,format:'png'})
 await fs.writeFile(s.name+'.png',new Uint8Array(await img.arrayBuffer()))
}
const actual=await SpreadsheetFile.importXlsx(await FileBlob.load(out))
const saved=actual.worksheets.getItem('执行记录');let chk=saved.getRange('A2:Z'+last).values
let eq=chk.every((x,i)=>x[0]===rows[i].记录&&x[4]===rows[i].结果&&x[18]===rows[i].实际构建&&x[6]===rows[i].首次证据)
const dash=actual.worksheets.getItem('验收进度')
console.log('saved',chk.length,eq, dash.getRange('A12:H12').values)
if(!eq||chk.length!==490)throw Error('check saved matrix')
saved.getRange('E2').values=[['失败']]
actual.recalculate()
console.log('changed in memory only',dash.getRange('A12:H12').values)
