import fs from 'node:fs/promises'
import {Workbook,SpreadsheetFile,FileBlob} from '@oai/artifact-tool'
const read=async n=>JSON.parse(await fs.readFile('../checks/'+n+'.json','utf8'))
const [rows,issues,recheck,close]=await Promise.all(['matrix','issues','recheck','cleanup'].map(read))
const w=Workbook.create(),home=w.worksheets.add('验收摘要'),results=['通过','失败','未达要求','阻塞','证据不足','未测','按用户要求暂缓']
const letter=n=>(n>26?letter(Math.floor((n-1)/26)):'')+String.fromCharCode(65+(n-1)%26)
const style=(s,r,bg,color='#18364B',bold=false,size=10)=>{let z=s.getRange(r).format;z.fill=bg;z.font={name:'Microsoft YaHei',size,bold,color};z.wrapText=true;z.verticalAlignment='center'}
function width(s,arr){arr.forEach((n,i)=>s.getRange(letter(i+1)+'1').format.columnWidth=n)}
function data(name,id,headers,rows,widths,h){
 const s=w.worksheets.add(name),n=rows.length+1,b=letter(headers.length),a='A1:'+b+n;s.showGridLines=false
 s.getRange(a).values=[headers,...rows.map(r=>headers.map(k=>r[k]??''))]
 const table=s.tables.add(a,true,id);table.style='TableStyleMedium2';table.showFilterButton=true
 style(s,'A1:'+b+1,'#12324A','#ffffff',true,11);s.getRange('A1:'+b+1).format.rowHeight=29
 const main='A2:'+b+n;style(s,main,'#F1F6F9');s.getRange(main).format.rowHeight=h
 width(s,widths);s.freezePanes.freezeRows(1)
 if(headers.includes('结果')){
  s.getRange('E2:E'+n).dataValidation={rule:{type:'list',values:results}}
  const colors=['#CFF3DF','#FFD6CF','#FDE3C4','#FFF0C9','#E7E4FF','#E7EAF0','#DCE8F1']
  rows.forEach((r,i)=>style(s,'E'+(i+2),colors[results.indexOf(r.结果)],'#143444',true))
 }
 return s
}
const keys='记录 用例 优先级 方式 结果 范围 场景 实际 工单 首次证据 相关证据 负责模块 前置 操作 预期 证据要求 证据分层 执行人 执行时间 时间口径 实际构建 ZIP_SHA256 正式认证结果 共存结果 模型登录 来源 关联 依据 依赖'.split(' ')
const body=data('执行记录','BatchRecords',keys,rows,[15,12,12,21,18,15,30,54,18,39,51,22,38,55,55,43,32,14,27,21,38,46,25,18,23,22,14,30,34],91)
data('开发交接','IssuesRC',Object.keys(issues[0]),issues,[19,12,23,36,22,44,42,56,53,29,46],110)
data('转测单','HandoffRC',Object.keys(recheck[0]),recheck,[20,28,36,36,43,31,14,25,19,45,44],100)
const pending=rows.filter(x=>['证据不足','阻塞','未测','按用户要求暂缓'].includes(x.结果))
data('未证实分项','OpenRC','记录 范围 优先级 方式 结果 工单 场景 实际 负责模块 复测标准'.split(' '),pending,[15,17,12,22,19,20,35,53,24,62],84)
home.showGridLines=false;width(home,[24,11,11,14,13,14,11,20,11])
const band=(r,t,bg,fg='#12324A',sz=11,ht=32)=>{let a='A'+r+':I'+r;home.getRange(a).merge();home.getRange('A'+r).values=[[t]];style(home,a,bg,fg,true,sz);home.getRange(a).format.rowHeight=ht}
band(1,'CORE BOT    /    RC2.2    三机试用与发布结论','#10324A','#FFFFFF',16,39)
band(2,close.build+'    ·    独立共存实例    ·    正式空白系统未认证','#E5EEF6')
band(3,'可打开本机页试发。专用 CLI 均未登录，未确认真实生成或项目执行。全量未测完，暂缓发布。','#FFF0D1','#773E15')
const methods=[...new Set(rows.map(r=>r.方式))]
home.getRange('A5:I5').values=[['证据类别',...results,'合计']];style(home,'A5:I5','#066D72','#ffffff',true);home.getRange('A5:I5').format.rowHeight=31
methods.forEach((m,i)=>{const n=6+i;home.getRange('A'+n).values=[[m]];home.getRange('B'+n+':H'+n).formulas=[results.map((v,j)=>"=COUNTIFS('执行记录'!$D$2:$D$493,$A"+n+",'执行记录'!$E$2:$E$493,"+letter(j+2)+"$5)")];home.getRange('I'+n).formulas=[['=SUM(B'+n+':H'+n+')']];style(home,'A'+n+':I'+n,i%2?'#F1F6FA':'#E5EDF4')})
home.getRange('A12').values=[['合计']];home.getRange('B12:I12').formulas=[[...'BCDEFGHI'].map(l=>'=SUM('+l+'6:'+l+'11)')];style(home,'A12:I12','#D4F0E6','#07494A',true);home.getRange('A6:I12').format.rowHeight=26
band(14,'三机本机入口    /    仅在对应机器打开，专用登录命令见 login/ready.md','#10324A','#FFFFFF')
close.entries.forEach((r,i)=>band(15+i,r.device+'    '+r.host+'      '+r.url+'      HTTP '+r.http+'     '+r.plugin+'      '+r.cli+'     在途 '+r.pending+'    临时授权 '+r.grants,'#EAF3F5'))
band(19,'六向 18 个 Worker 无脚本 START。24 条清理回执均不计业务终答。独立合成响应 45 条。','#EAF3F5')
band(20,'只读保护有效，业务仍不可用。两条副本失败单列。停止专项按用户要求暂缓。','#FFF0D1','#773E15')
band(21,'执行记录为主表，未证实分项为交付时快照。转测单 6 条不重复计数。证据路径相对本批根目录。','#EAF3F5')
home.freezePanes.freezeRows(3)
const out='../../Core-Bot-Full-QA-RC2.2.xlsx'
await (await SpreadsheetFile.exportXlsx(w)).save(out)
const img=await w.render({sheetName:'验收摘要',range:'A1:I21',scale:0.91,format:'png'})
await fs.writeFile('summary.png',new Uint8Array(await img.arrayBuffer()))
const v=await SpreadsheetFile.importXlsx(await FileBlob.load(out)),t=v.worksheets.getItem('执行记录').getRange('A2:K493').values
console.log(t.length,t.every((r,i)=>r[0]==rows[i].记录&&r[4]==rows[i].结果&&r[9]==rows[i].首次证据),v.worksheets.getItem('验收摘要').getRange('A12:I12').values)
