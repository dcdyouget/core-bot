from pathlib import Path as P
import sys,json,collections,datetime,hashlib,csv,os
O=P('run/checks');get=lambda p:json.loads(P(p).read_text());rows=get(O/'matrix.json');h=get(O/'hosts.json')
build=get('prep/approved.json');c=get(O/'cleanup.json');s=get(O/'issues.json');w=get(O/'routes.json')
def save(p,v):P(p).write_text(json.dumps(v,ensure_ascii=False,indent=2)+'\n')
def read(p):return list(csv.DictReader(open(p,encoding='utf-8-sig'),delimiter='\t'))
def sha(p):return hashlib.sha256(P(p).read_bytes()).hexdigest()
keys=['通过','失败','未达要求','阻塞','证据不足','未测','按用户要求暂缓']
def count(a):return {k:sum(x['结果']==k for x in a)for k in keys}
assert read('RC2.2-EXECUTION.tsv')==rows
assert [len(read(p))for p in ['RETEST.tsv','UNVERIFIED.tsv','LOGIN-REQUIRED.tsv','QA-RETEST.tsv']]==[419,414,147,6]
assert all(r['实际构建']==build['build']and r['ZIP_SHA256']==build['sha256']and r['结果']in keys for r in rows)
for t in s:
 for f in t['证据'].split():assert P(f).is_file(),f
idx={};events=[]
for r in rows:
 if r['工单']:assert any(x['工单']==r['工单']for x in s)
 for path in (r['首次证据']+' '+r['相关证据']).split():
  assert P(path).is_file(),path
  if path not in idx:idx[path]=dict(证据=path,摘要=sha(path),记录=[])
  idx[path]['记录'].append(r['记录'])
for p,v in idx.items():v['记录']=' '.join(v['记录'])
with open('EVIDENCE.tsv','w',encoding='utf-8-sig')as f:
 wr=csv.DictWriter(f,fieldnames=['证据','摘要','记录'],delimiter='\t');wr.writeheader();wr.writerows(idx.values())
methods=['真机','模拟','副本','自动化','真实二进制+合成响应','核对']
by={k:count([r for r in rows if r['方式']==k])for k in methods}
scope=[r for r in rows if r['方式']=='真机'];verdict=['通过','失败','未达要求'];order=list(dict.fromkeys(x['用例']for x in rows))
cases=sum(all(r['结果']=='通过'for r in rows if r['用例']==k)for k in order)
blocked=collections.Counter(r['工单']for r in rows if r['结果']=='阻塞')
delivery=get(O/'receipt-review.json')
assert len(delivery)==24 and len(w)==6 and sum(r['matched']for r in w)==18 and not sum(r['starts']for r in w)
assert len(read(O/'worker-18.tsv'))==18 and len(set(x['worker']for x in read(O/'worker-18.tsv')))==18
assert all(r['denied'] for r in w) and all(r['matchedFile']and r['edit']and r['forget']and r['rpcOff']for r in get(O/'history.json'))
assert len(get(O/'tests.json'))==515 and all(t['status']=='passed'for t in get(O/'tests.json'))
gaps=get(O/'gaps.json');now=datetime.datetime.now(datetime.timezone.utc).isoformat()
prev={name:dict(seal=sha(P(os.environ[k])/'SHA256SUMS.txt'),report='../'+P(os.environ[k]).name+'/QA_DEV_HANDOFF.md')for name,k in [('RC2','OLD'),('RC2.1','PR')]}
meta=dict(**build,owner='Codex QA',reviewedAt=now,firstCheck=min(k['actual']['startedAt']for k in h),lastHostCheck=max(x['checked'] for x in c['entries']),fullTestComplete=False,recommendRelease=False,trial='三机可在本机试发，专用 CLI 均未登录。未证明真实问答与项目执行。',stopPolicy='B03 和扩展取消按用户要求暂缓，不影响试用判断。',cases=len(order),fullyPassedCases=cases,total=len(rows),strictConclusions=sum(x['结果']in verdict for x in rows),byResult=count(rows),byMethod=by,v2=dict(records=470,results=count(rows[:470])),added=22,separateRetestRows=6,real=dict(records=len(scope),strictConclusions=sum(r['结果']in verdict for r in scope),passed=by['真机']['通过'],unmet=by['真机']['未达要求'],cleanSystemCertified=False,realAnswers=0,realScriptStarts=0,successfulTaskFinals=0,directions=6,workers=18,cleanupReceipts=24,deliveryKeys=24),synthetic=dict(responses=45,hostCount=3,scope='每端 3 条问候、长短各 1、十连发。首轮未完成另记。'),blocked=blocked,verifiedProductRegressions=[],unmet=['UR02'],optimization=['UX01'],platformFailures=['W / XA09',
 'A / XA09'],history=dict(first=242,final=577,duplicates=0,dangling=0,matched=True),automation=dict(device='M',checks=55,files=31,perRun=515,fullRuns=4,serialRuns=4,failed=0,skipped=0),login=c['entries'],report='QA_DEV_HANDOFF.md',evidence='EVIDENCE.tsv',matrix='RC2.2-EXECUTION.tsv',unverified='UNVERIFIED.tsv',ticketIndex='tickets/INDEX.tsv',previousSeparate=prev,headers=['类别']+keys+['合计'],table=[[m]+list(by[m].values())+[sum(by[m].values())]for m in methods]+[['合计']+list(count(rows).values())+[len(rows)]])
save('summary.json',meta)
criteria=[('三端本机入口与批准构建','passed'),('跨机临时授权、桥接、合成回环和在途清理','passed'),('六向任务及目标 Worker 登记','passed'),('六向文件偏好更正、遗忘和重连对账','passed'),('真实二进制配合合成应答，三端独立验证','passed'),('真实模型、脚本 START 与业务终答','blocked'),('只读模式无法证明禁写时安全拒绝','passed'),('只读任务可以实际完成','failed'),('Windows 与 Air 平台副本检查','failed'),('真手机与系统口述','blocked'),('B03 和扩展取消按要求暂缓','untested')]
save(O/'criteria.json',[dict(name=k,status=v)for k,v in criteria])
lines=['# Core Bot RC2.2 全功能验收交接','',f"**可本机试发。全量未测完，不建议正式发布。** 三端专用登录仍缺，未证实真实回答、脚本执行及唯一业务终答。只读业务仍不可用。停止专项 B03 和扩展取消按用户要求暂缓，不作为本轮试用前置。",'',f"构建 `{meta['build']}`，SHA-256 `{meta['sha256']}`。2026-12-26，测试负责人 Codex QA，交统筹及 Core Bot 开发。各端采用主机 UTC，日志首检 {meta['firstCheck']}，末次本机入口核验 {meta['lastHostCheck']}。主机时钟存在偏差，跨机事件以关联 ID 核对。未用墙钟推断并行。",'','## 立即试用和安全收尾','','[专用登录和状态命令](login/ready.md) · [逐机运行目录及版本](run/checks/hosts.json) · [清理与最终入口](run/checks/cleanup.json)。只在对应机器本机打开，选择 Core Bot 核对实例编号。专用账号持有人在本机交互登录，无须修改日常安装。未获确认可直接使用的已登录测试身份，不索取凭据。']
for e,z in zip(c['entries'],h):
 lines+=['',f"- **{e['device']} {e['host']}**　{e['url']}　HTTP {e['http']}，{e['plugin']}，{e['cli']}。实例 `{e['id']}`，目录 `{z['actual']['path']}`。"]
lines+=['',
 '已清空本批临时控制授权。对端注册保留为禁用，转发桥及合成服务已关闭，在途请求和未决审批均为零。按要求保留本机 daemon、测试根、脚本和专用登录入口。后续互派需在 QA 范围重新接通。没有操作日常安装、凭据、个人历史或业务同步组。',
 '',
 '[候选独立核验](run/gate/verified.json) 涵盖 ZIP 117 文件、源 111、运行 66、测试脚本 31、交付清单 97、依赖锁与独立安装。G04、G05 完成。三处新根和新 ID 首开无历史、审批、任务、偏好或摘要，W/M 有测试项目，A 首开无项目。未认证独立系统用户，未清除旧根，G01–G08 未全部通过。仅按获准的共存范围判定。',
 '',
 '## 对账口径',
 '',f"v2 的 470 行保留，续入 20 条既有扩展和本包新增 2 个测试文件。{len(order)} 个用例共 {len(rows)} 条记录，按所有范围均通过计 {cases} 个完整通过的用例。[六项转测](QA-RETEST.tsv) 独立列出，不重复计数。仅引用当前构建的证据。",'',f"**真机 385 条中严格判定 15 条**，其中 G04、G05、H08、XA08 各三条通过，I04 三条未达。已操作但前置或证据仍不足的行不计完成。正式全新系统认证为零。全部方式明确判定 {meta['strictConclusions']} 条。",'']
for a in meta['table']:
 lines.append('- **'+a[0]+'**　共 '+str(a[-1])+' 条。'+'，'.join(k+' '+str(n)for k,n in zip(keys,a[1:-1]))+'。')
lines+=['',
 '[登录依赖清单](LOGIN-REQUIRED.tsv) 147 条以登录为主要阻塞。其余阻塞为系统身份 9、真手机 16、系统口述 3、独立受试者 1。补齐登录也不会自动关闭证据不足项。7 条未测包括 P02 三台候选澄清、R04 三台手动会话保护、XA03 合成双计划。另有 27 条按要求暂缓。',
 '',
 '## 可以确认的范围',
 '',
 '- **问答**　[主输入路径](run/checks/main-input.json) 指向自定义输入。三端真实 Web 的 hi、你好、糯米好和编号 11 次各收一条未登录提示，不能认定有原生栈全覆盖或真实回答。长短问也试发。独立合成服务三端各 15 条回复分别回挂，短问先回。W、A 首次第十条随测试服务提前退出而中断，重开未自动重发，换标记重跑闭合。见 [对照索引](login/usability.json) 及 W/A 的 loop-ten、syn-ten。',
 '- **互派**　W→M、M→W、W→A、A→W、M→A、A→M 各三条，第三端禁用。各向仅查看权限均拒派，控制授权后共取得 18 个不同 Worker。第四条补充及进度有消息 ID。六向均无脚本 START，未证实真实执行交集、同目录互斥、第四条只补第一轮或成功终答。见 [逐条标记与 ID](run/checks/worker-18.tsv) 和 [进度与权限](run/checks/routes.json)。',
 '- **交付**　D01、D02 的发布方为执行端，D03、D04 为发起端。六向共 24 个不同交付键各对应一条清理回执，未见重复清理回执。启动后才断线的步骤未触发。真实业务终答的丢失率和重复率不可判定。[消息、任务、轮次和回执 ID](run/checks/receipt-review.json)。',
 '- **记忆**　[文件通道](run/checks/history.json) 关闭 RPC 后三机首轮各 242 条，六向写入、更正与遗忘到达。每对断线各写两句和一条偏好并修订，重开后本对六条原文与 ID 次序一致，第三机无该批标记。隔离时仍有不同组的旧记录，全库数不同。恢复三机仅文件分发后各 577 条，全量内容与顺序一致，序号无缺口、重复和悬空引用均为零。[重连明细](run/checks/gaps.json)。未核真实盲答、跨机接续、中继和完整错序组合。',
 '- **计划与右栏**　B02 每机实收 1、2、12 步，13 步拒绝，重载摘要相同、无重跑。已取进度、右栏任务详情、返回和项目选择。未证实真实依赖完成、全量运行数、关注项去重、普通会话生命周期。证据见 run/logs 下三机 plan22、lifeweb、soloScroll、uiFacts。',
 '- **引用与弱网**　[UX04](tickets/UX04.md) 在 M 的官方 Web 双向切换同名项目，冲突零派发，手动切回零派发，确认后各一条，草稿和引用保留。三端离线恢复有操作。M 独立回环在同键重放时保留编辑中的新草稿，仅调用一次。[UX02](tickets/UX02.md) 两个 20 周期故障回放各有一项任务和一条终答，实机业务恢复未闭合。',
 '- **附件和音频**　三端 TXT、PNG、JPEG、超限草稿保护及听写文字确认、编辑、取消有操作。M 回环三类文件均有合成答复，断回执后仅一次上传。见 [文件证据](run/synthetic/files2/index.json)、[回执断线](run/synthetic/files4/index.json) 及各端 attach2、private2。未验证模型真实识别、物理口述、系统输入法和手机。未提供独立录音入口，随包只约定系统听写确认，SDK 能力限制没有独立证据。',
 '',
 '## 开发接收与判断',
 '',
 '- **产品功能缺陷**　当前证据未确认新增可归责的产品 P0/P1。RC1-01 假成功、B01 矛盾回执、B03 仍按暂缓处理，不作闭单。',
 '- **P1 未达要求**　[UR02](tickets/UR02.md) 三端只读任务均因无法证明禁写而显式拒绝。零 Worker、哨兵不变，保护有效。只读业务不可用与模型缺席分开。',
 '- **P1 重点优化**　[UX01](tickets/UX01-recheck.md) 首试 UX21WMS 视口未见模型按钮，两端均未发现对应消息或任务。在线与授权有证，未认定产品丢单。滚动后 UX22WMS 明确选择目标模型，发端一条消息与目标唯一任务、Worker、轮次相符。没有选模前持久化 ID 和真实脚本完成证据。',
 '- **平台异常**　[QA-PORT](tickets/QA-PORT.md) W 两项套件断言与符号链接权限和文件模式有关，A 的 Git 不支持测试所需参数。按两条副本失败登记，未定性产品失效。M 同批 20 个副本文件均通过。',
 '- **自动化**　M 独立源码类型检查及 55 个命令均成功。31 个测试文件合计 515 个测试，默认及串行各 4 轮无失败、取消或跳过。全量套件自带停止检查不用于专项通过。[逐文件结果](run/checks/test-index.json) · [命令](run/auto/completed.log) · [差异](run/checks/diff.json)。',
 '',
 '## 可移交文件',
 '',
 '[Excel](Core-Bot-Full-QA-RC2.2.xlsx) · [全量 TSV](RC2.2-EXECUTION.tsv) · [开发工单](tickets/INDEX.tsv) · [未证实明细](UNVERIFIED.tsv) · [复测清单](RETEST.tsv) · [证据与记录反查](EVIDENCE.tsv) · [摘要 JSON](summary.json) · [校验清单](SHA256SUMS.txt)。执行记录中的时间口径区分主机操作、日志落盘和报告复核。首次失败、修正后的驱动记录及重试均保留。',
 '', '[RC2 已封存](../CB-261226-E53E-RC2-QA/QA_DEV_HANDOFF.md) · [RC2.1 独立基线](../CB-261226-E53E-RC2.1-QA/QA_DEV_HANDOFF.md)。两个版本不计入本批结果。']
P('QA_DEV_HANDOFF.md').write_text('\n'.join(lines).replace('\\`','`')+'\n')
print(len(idx),meta['strictConclusions'],meta['fullyPassedCases'],meta['blocked'])
