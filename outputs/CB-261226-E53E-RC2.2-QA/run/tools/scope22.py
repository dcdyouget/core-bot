from pathlib import Path as P
import os,datetime,json,csv,re,hashlib,collections,sys
get=lambda p:json.loads(P(p).read_text())
O=P('run/checks');R=P('run');old=P(os.environ['OLD']);cfg=get('prep/approved.json');prior=get(O/'test-index.json')
def log(d,k):return get('run/logs/'+d+'-'+k+'.json')['data']
def tsv(p):return list(csv.DictReader(open(p,encoding='utf-8-sig'),delimiter='\t'))
def table(p,rows):
 with open(p,'w',encoding='utf-8-sig')as h:
  w=csv.DictWriter(h,fieldnames=rows[0].keys(),delimiter='\t',extrasaction='ignore');w.writeheader();w.writerows(rows)
def dump(p,x):P(p).write_text(json.dumps(x,indent=2,ensure_ascii=False,default=str))
frozen=tsv(old/'extension/matrix/RC2-EXECUTION-v2.tsv');extra=tsv(old/'RC2-EXECUTION.tsv')
assert len(frozen)==470 and len(extra)==490
use=list(frozen[0])[:15]
s=[{k:a[k]for k in use} for a in frozen]+[{k:a[k]for k in use}for a in extra if a['记录'] not in {x['记录']for x in frozen}]
assert len(s)==490
for i,n in enumerate(('rc21-plan','rc22-stop'),30):
 r=next(x.copy()for x in s if x['记录']=='Z02-29')
 r.update(记录='Z02-'+str(i),范围=n,场景='逐文件对账 '+n,操作='对批准包内 tests/'+n+'.test.mjs 单独执行 TAP 并核对全套同名结果。',依据='本包新增范围',来源='RC2.2 ZIP',关联='Z02')
 s.append(r)
assert {a['范围']for a in s if a['用例']=='Z02'}==set(prior)
assert len(set(r['记录']for r in s))==len(s)
A='通过';F='失败';U='未达要求';B='阻塞';I='证据不足';N='未测';H='按用户要求暂缓'
def case(k):return next(r for r in s if r['用例']==k)
def single(n):return prior[n]['src']
def lg(d,k):return 'run/logs/'+d+'-'+k+'.json'
def logs(ds,*tags):return [lg(d,t) for d in ds for t in tags]
def ck(name):return 'run/checks/'+name
def sv(p):return 'run/synthetic/'+p
def rv(p):return 'run/real/'+p
mnames=dict(re.findall(r"'([A-Z][0-9]{2})':\('([a-z0-9-]+(?: [a-z0-9-]+)*)',",(old/'run/tools/score.py').read_text()))
mnames['Y03']='rc2-cli'
simholes={'L04':'缺并发覆盖后恢复链，真机另见 stale',
  'L09':'缺失主会话后各旧入口逐一调用未齐',
  'U08':'主动编辑撤回与跨端迟到组合未全覆盖',
  'U09':'缺跨轮伪造与订阅乱序组合',
  'T04':'目录与并发移除已跑，重名变体不全',
  'T07':'权限负例已跑，逐工具组合未全覆盖',
  'P03':'同键去重有证，缺重启叠加异载荷组合',
  'P09':'等待项与互斥已跑，混排释放顺序证据不足',
  'H04':'计数恢复有证，时钟回拨中断组合未全覆盖',
  'H05':'乱序与重放已跑，悬空引用和截断组合不全',
  'M06':'上下文限额有证，减少单边记录后重查不全',
  'M10':'错误配对及重放已跑，未逐类比对共享区',
  'D05':'丢失受理及确认已有覆盖，补充和双击全部断点未齐',
  'C03':'绑定变更有证，未重放全部旧审批组合',
  'C05':'导入及权限隔离有证，恶意旧文字重引未全覆盖',
  'O05':'依赖校验有证，两种表示交叉覆盖未齐',
  'O06':'依赖失败有证，全部分支续跑未齐',
  'O09':'组内终答与超时已跑，跨组与单家族组合不全',
  'O11':'原生工具隔离有证，缺全部合法正例',
  'O14':'迟到和重复回执有证，编辑保护组合不全',
  'O15':'观察重连有证，连续两次监听计数不全',
  'Q02':'额度误判部分有证，各来源和依赖交叉不足',
  'Q04':'回执恢复有证，模型目录不可用时多击未齐',
  'Q05':'重试限时已测，59 秒与忙碌等全组合未齐',
  'Q06':'写入竞争有证，缺所有创建回执异步重放组合',
  'Q07':'恢复与权限已测，拒绝、超时和多击交叉未齐',
  'A03':'决策写入异常有证，换轮归档后重试组合不足',
  'A07':'空闲阈值有证，缺逐项连续重建证据',
  'A08':'保护对象有证，全部扫描路径组合不全',
  'A09':'继承保护回放有证，切换工作区和来源交叉不足',
  'N07':'旧任务工具隔离已测，跨模块组合未逐一复演',
  'F06':'观察者与目录恢复有证，事件首帧缺失全组合不足'}
simok={'M05':'合成敏感内容在主题、正文、结果及合并中均被拒，普通记录正常。','M08':'双向推拉、多页中断、旧端兼容、并发新写与重连回放通过。','Q01':'六项主状态用例覆盖双向陈旧状态、离线、身份、并发更新，均通过。','I07':'断读和丢回执各 20 周期，恢复后每键只有一项任务与一份终答。完整专项另含确认前故障和重连。','Y03':'随包模拟进程和受限协议负例运行完成。仅记版本与阶段，独立于模型认证。'}
assert not {a['用例']for a in s if a['方式']=='模拟'}-set(mnames)
assert not {a['用例']for a in s if a['方式']=='模拟'}-set(simok)-set(simholes)
def grade(r):
 k=r['用例'];n=r['记录'];p=r['范围'];d=p[:1]if p[:1]in 'WMA'and not p.startswith(('Web','Windows'))else'M';methods=r['方式']
 pair=p[0]+p[-1] if '→'in p and p[0]in 'WMA'and p[-1]in 'WMA'else ''
 def rr(st,comment,ev,tag='',layer=None):
  paths=list(dict.fromkeys(ev));missing=[f for f in paths if not P(f).is_file()]
  if missing and 'final' in sys.argv:raise ValueError((n,missing))
  paths=[f for f in paths if P(f).is_file()]
  if not paths and st in [A,F,U,I] and 'final'in sys.argv:raise ValueError(n)
  dt=[];fallback=[]
  for f in paths:
   if f.endswith('.json')and('/logs/'in f or f.endswith('/index.json')):
    z=get(f);z=z.get('data',z);t=z.get('at')or z.get('start')
    if t:dt.append(t)
    else:fallback.append(datetime.datetime.fromtimestamp(P(f).stat().st_mtime,datetime.timezone.utc).isoformat(timespec='milliseconds'))
   elif f.startswith('run/auto/'):
    key=P(f).stem
    if key in TIMES:fallback.append(TIMES[key])
  label='按首个主机操作证据 UTC' if dt else '按首个日志记录或文件落盘 UTC'
  if not dt:dt=fallback
  dt.sort();actual=dt[0]if dt else (cut if paths and st not in [B,H,N]else '未执行')
  if st in [H,N]:actual='未执行'
  if actual!='未执行':
   actual=datetime.datetime.fromisoformat(actual.replace('Z','+00:00')).isoformat(timespec='milliseconds').replace('+00:00','Z')
  cls={A:'已核实',F:'测试失败',U:'未达要求',B:'环境或账号',I:'待补证据',N:'未执行',H:'暂缓'}[st]
  if st==F and tag=='QA-PORT':cls='副本断言与环境'
  evlayer=layer or {'真机':'三机隔离共存 · Web / RPC','真实二进制+合成响应':'真实二进制＋合成响应','模拟':'隔离回放','自动化':'独立全量 / TAP','核对':'制品核对','副本':'干净副本'}[methods]
  return dict(**r,结果=st,实际构建=cfg['build'],ZIP_SHA256=cfg['sha256'],实际设备或方向=(('未完成 · 'if st in [N,H] else '')+p),执行人='Codex QA',执行时间=actual,时间口径=label if dt and actual!='未执行'else ('报告复核时刻' if actual!='未执行'else '无正式执行时间'),证据分层=evlayer,首次证据=paths[0]if paths else '',相关证据=' '.join(paths[1:]),分类=cls,实际=comment,工单=tag,正式认证结果='未认证独立系统身份'if methods=='真机'else '不适用',共存结果=st if methods=='真机'else '不适用',模型登录='三端专用身份均未登录' if methods=='真机'else'不依赖真实账户')
 if k=='Z02':
  v=prior[p];return rr(A,str(v['count'])+' 项全部通过，无跳过或取消。'+('仅登记现成全量套件覆盖，停止专项暂缓。' if p=='rc22-stop'else''),[single(p),'run/auto/full-1.log',ck('test-index.json')])
 if k=='Z01':return rr(A,'源 111、运行 66、测试 31、文件 117，15 项增量和依赖锁逐一核实，独立类型检查及差异检查通过。',['run/gate/verified.json','run/auto/typecheck.log',ck('diff.json'),'run/auto/files-after.log'])
 if k=='Z03':
  f=['v3-1','qa2','boundary'][int(n[-1])-1]
  return rr(A,'独立重跑成功，无失败。',['run/auto/'+f+'.log','run/auto/completed.log'])
 if k=='I05':
  f=['full','v3','single-v3-inbox','single-v3-history','serial'][int(n[-1])-1];return rr(A,'M 隔离源码 4 轮均为零失败、零跳过。平台副本另记。',['run/auto/'+f+'-'+str(i)+'.log'for i in range(1,5)])
 if k=='X00':return rr(A,'主聊天单一自定义输入直接提交 RPC，页面及历史的布局回调用于面板和滚动。Worker 独立展示不计入主聊天。',[ck('main-input.json'),single('rc2-composer'),single('surface')])
 if k=='Z04':return rr(A,'授权已撤回，测试桥和合成服务已关闭，核查无在途。保留请求复用的独立根、脚本和三处本机入口。',logs(d,'final22','haltmesh')+[ck('cleanup.json')])
 if k=='Z05':return rr(A,'完整矩阵、受阻清单、回交、复测和证据索引已生成。',['tickets/INDEX.tsv','run/gate/verified.json'])
 if methods=='模拟':
  ev=[single(m)for m in mnames[k].split()]
  if k=='Y03':ev.insert(0,lg(d,'probe'))
  if k=='I07':ev.insert(0,'run/sim/maintenance.tap')
  return rr(A if k in simok else I,simok.get(k)or simholes[k]+'。按手册部分覆盖，不计通过。',ev,''if k in simok else'REVIEW')
 if methods=='副本':
  ds=(d if k=='XA09'else 'W'if p.startswith('Windows')else'MA'if p.startswith('macOS')else'M')
  ev=logs(ds,'copy22');desc={'H06':'已验证迁移、重启和墓碑，未装旧版做降级再升级。','H07':'身份缺失、设备变更和计数中断共 14 项通过，历史保留，恢复可续号。','M04':'工具去重、修订和遗忘已跑，合并所有非法组合缺独立正文检查。','M07':'折叠、坏尾和损坏快照回放通过，缺分别触发容量阈值的全过程。','Q08':'以新任务 ID 核查只读摘要分支，旧任务未变，新任务 blocked，无 Worker。未完成实际界面接续。','A05':'两类归档入口正负例已跑，真实跨端切换后的残留不可见性未证。','F03':'写入失败与回执掉线已跑，并非所有断电点均有真实重启。'}
  if k=='XA09':
   v=log(d,'copy22');bad=[z['file']for z in v['tests']if z['rc']]
   return rr(F if bad else A,'20 文件重跑，失败套件 '+('、'.join(bad)or'无')+'。首次参数未分词，保留驱动记录。',[ck('copy.log')]+ev+([lg(d,'traceReal')]if bad else[]),'QA-PORT'if bad else'')
  files={'H06':['v3-history'],'H07':['v3-identity-loss'],'M04':['memory'],'M07':['memory'],'Q08':['qa2-snapshot','orchestration'],'A05':['qa2-archived','v3-archive-entry'],'F03':['v3-execution','qa2-pause-write']}
  ev+=[single(f)for f in files[k]]
  if k=='Q08':ev+=['run/sim/native21.tap']
  if 'W'in ds and k=='F03':ev+=logs('W','traceReal')
  return rr(A if k=='H07'else I,desc[k],ev,''if k=='H07'else'REVIEW')
 if k in ('XA01','XA02','XA06','B03','Y04','Y05','I01','P06','X06','O13'):
  return rr(H,'按用户要求暂缓停止与扩展取消时序。仅清理自有资源，未据清理回执判定。',[],'HOLD')
 if '手机'in p:return rr(B,'没有真实手机可操作。宽窄 Web 与桌面检查单列。',[],'ENV-MOBILE','缺实体移动设备')
 if k in ['XA04','XA07']:return rr(A,'独立合成环境每条指回各自原文，短问早于长问。未接账号。',[sv('main/index.json'),ck('synthetic-M.json'),sv('events-19979.jsonl')])
 if k=='XA05':return rr(A,'QAWEAK_42 重试保留新草稿，两次同键返回相同 ID，合成服务只收一次。',[sv('weak1/index.json'),sv('rct-19979.jsonl')])
 if k=='XA03':return rr(N,'未在本包单独复演回环双计划。三机计划登记另列。',[],'REVIEW')
 if k=='Y02':return rr(A,'真实二进制 '+log(d,'probe')['version']+' 通过随包受限握手，独立合成应答。',[lg(d,'probe')])
 if k=='XA08':
  z=next(y for y in get(O/'hosts.json')if y['device']==d)
  return rr(A,f"三条原样问候各回一条未登录提示。连同编号输入共 14 条，范围 {z['msMin']}–{z['msMax']} ms。未设耗时门槛。",logs(d,'greet','original')+[ck('hosts.json')])
 hosts=pair or ('WMA'if p=='三机联测'else d)
 tag=next((z for z in ['WM','WA','MA']if set(pair)==set(z)),None)
 base=logs(hosts,'install','greet','original')+[ck('hosts.json')]
 def need(note,ev=[]):
  return rr(B,note+' 需要专用登录后验证真实生成或项目执行。',ev+logs(hosts,'accountFinal'),'ENV-AUTH')
 def review(note,ev):return rr(I,note,ev,'REVIEW')
 if k in ('G01','G02','G03'):
  return rr(B,{'G01':'三个新 daemon 与家目录已分开，未认证独立系统用户或专用快照。','G02':'只用空白批次目录，旧批原件保留。未获系统级空白与全机备份证明。','G03':'独立数据区新建，旧根仅保留。禁止操作日常历史，不能认证整机旧数据清除。'}[k],logs(d,'boot22','install'),'ENV-SYSTEM')
 if k=='G04':return rr(A,'审批摘要、压缩包、源码、锁、运行与文件清单独立匹配。',[lg(d,'install'),'run/gate/verified.json'])
 if k=='G05':return rr(A,'安装后复核实际插件唯一且路径相符，初检及收尾均在运行。',logs(d,'install','greet','webFinal')+[ck('hosts.json')])
 if k=='G06':return review('首开前消息、任务、审批、偏好、摘要均为零。W/M 有本批预置项目，A 无项目。未检索旧系统所有标记。',logs(d,'install','greet','scan'))
 if k=='G07':return review('本批三个身份及文件重连已核，末次各 577 条且三源序号无缺口，未逐一比对旧根全部标记。',logs(d,'join','prefpaged','pageGaps')+[ck('gaps.json')])
 if k in ('G08','S01','I02','L01','Y01'):return need('本机官方 Web 单输入可提交，专用 CLI 返回未登录，未得真实回答。',base+logs(d,'probe','lcycle'))
 if k in ('X02','X03','X04','N05'):return need('实际界面发问有对应请求和未登录提示。十连发、长短顺序的合成验证另列。',logs(d,'greet','ten','original','details')+[ck('hosts.json')])
 if k in ('S02','S03','S04','S05','T02','X05','X15'):
  idx=['WM','WA','MA'].index(tag)+1;ev=logs(pair,'cross'+str(idx),'cross'+str(idx)+'check')+[ck('worker-18.tsv'),ck('routes.json')]
  return need('第三机隔离。每向三个 Worker 可定位，进度及补充有收件。无脚本 START、时间交集和第 4 条实际接续证据。',ev)
 if k in ('D01','D02','D03','D04'):
  ep=next(x for x in get(O/'receipt-review.json')if x['case']==k and x['direction']==p)
  return need('发布方 '+ep['publisher']+'，有独立任务和轮次，仅一条清理回执。无业务终答。'+('未达到启动后再离线的步骤。'if k in ('D02','D04')else''),ep['evidence'].split()+[ck('24.tsv'),ck('receipt-review.json')])
 if k in ('S07','M11','X17','Y07'):return need('偏好写入、更正和遗忘在文件层可追踪，模型盲答及原任务接续未证。',logs(hosts,'prefread','reEdits','reForget')+[ck('history.json')])
 if k=='S08':return need('跨设备原任务接续没有真实执行轮，上线停止检查按用户要求暂缓。',[ck('worker-18.tsv')])
 if k in ('L02','L03','L05','L06','L07','L08'):
  notes={'L02':'重载两轮、禁用和恢复已测，缺完整跨主机入口对照。','L03':'本机变更、陈旧版本拒绝和恢复有证，未逐端人工确认所有设置页面与重置。','L05':'目录和本机值有证，未逐项核实新旧 Worker 的显式模型与优先级。','L06':'设置层切工作树与审查，四预设实际处理与两种目录未全证。','L07':'两种开关各自保存，未触发系统级真实通知对照。','L08':'核对预览 24 和 72 小时并恢复，未覆盖所有时长和策略。'}
  return review(notes[k],logs(d,'settingRound','stale','checkModels','lcycle'))
 if k in ('U01','U02','U03','U04','U05','U06','U07','U10','X01','X07','X09','N01','N04','X13'):
  notes={'U01':'整条引用有样本，未完整验证复制、选区和跨机片段。','U02':'检索和历史分页有证，慢查覆盖与跳转组合未齐。','U03':'实测上滚、发消息、翻页和跳回，侧栏预览全部格式及计数未逐一核。','U04':'模拟浏览器离线后重试只有一条，项目和引用同时改变的组合不全。','U05':'空白、超长、换行与草稿已操作，缺真实输入法候选态和全部长度边界。','U06':'官方 Web 桌面及 M 宽窄切换有证，非原生桌面键盘组合全测。','U07':'任务来源关系有证，缺真实交错汇报与无归属负例。','U10':'项目选择与详情可操作，未测全提醒、关闭与待确认交叉状态。','X01':'首开单一自定义输入，未见原生队列条。缺逐端完整运行栈与事件订阅追踪。','X07':'弱网离线、重试和新草稿有证，真实业务同键异载荷及终答未证。','X09':'换行和焦点有操作，未取得真实中文候选态与系统键盘证据。','N01':'单一输入和草稿可见，未逐项重放旧草稿与附件跨项目组合。','N04':'带参命令有收件，空参数和旧目标、引用、草稿全部组合未跑。','X13':'带参命令有收件，缺空参、旧引用完整负例与真实回复。'}
  tags={'U03':['soloScroll'],'U02':['pageGaps','soloScroll'],'U04':['weak','weakData'],'X07':['weak','weakData'],'U01':['soloScroll','lifeweb'],'U05':['lifeweb','features'],'U07':['lifeweb','uiFacts'],'U10':['lifeweb'],'X09':['features','lifeweb'],'N04':['features','uiFacts'],'X13':['features','uiFacts']}.get(k,['greet','features','ten'])
  ev=logs(d,*tags)
  if 'Web'in p:ev=[rv('screen/index.json')]+ev
  if k in ('U06','X01','X09','N01'):ev+=[ck('main-input.json'),single('rc2-composer')]
  if k=='U03':ev+=['run/ui/'+d+'-soloScroll-8.jpg']
  if k=='U01' and d=='M':ev+=[ck('UX04.json')]
  return review(notes[k],ev)
 if k in ('T01','T03','P01','T06','R01','R02','R03','R04','X14','S06'):
  notes={'T01':'列表和精确目标选择有证，自动和机器级回退未逐项齐。','T03':'断开及同名项目有证，增删、缓存与慢机组合不全。','P01':'目标锁定与快速切换全过程未证。另在 M 核对 W/M 同名异项目双向拒发。','T06':'实际右栏详情可见，远端多目标折叠和全部跳转未证。','R01':'有断网和恢复记录，缺完整四入口慢响应观察。','R02':'建单和右栏详情有证，实际运行数和审批消退未全证。','R03':'打开详情、返回和项目选择有证，未逐会话复核自定义名称。','R04':'只观察到受管任务，无独立手动会话的对照与跨机接管负例。','X14':'可打开任务详情，缺完整关注项与轮次定位闭环。','S06':'三任务建单，右栏有局部操作，缺三会话真实运行和按任务跳转。'}
  if k=='R04':return rr(N,notes[k],[],'REVIEW')
  ev=logs(hosts,'lifeweb','life','weak')+[ck('routes.json')]
  if k in ('T01','P01'):ev+=[ck('UX04.json'),ck('UX01.json')]
  return review(notes[k],ev)
 if k in ('C01','D06'):
  return review('实机 view 禁止派发，control 允许本批项目，已撤回。权限档位、补充、旧端撤权复演不全。',logs(pair,'denied'+tag,'view'+tag,'zeroAuth')+[ck('routes.json')])
 if k in ('I04','C04','I03'):
  ev=logs(d,'readOnly','roCheck','roClosed','roFinal')+[single('v3-read-only-boundary')]
  if k=='I04':return rr(U,'无法核实禁写，明确暂停，未创建 Worker，哨兵未变。安全拒绝有效，只读业务无法使用。',ev,'UR02')
  return review('缺失禁写保证时准确拒绝、无 Worker 与写入。缺普通任务真实成功对照和全部权限组合。',ev)
 if k in ('B02','O12','N06','O04'):
  return review('1、2、12 步登记，13 步拒绝。进度与重载已查，缺真实依赖运行、离线交接或完整筛选。',logs(hosts,'plan22')+[single('rc21-plan')])
 if k in ('X11','Q03','O03'):
  return review('已核本机列表及设置。W→M 显式选模只形成一项任务，未证明各类拒收后原任务完整恢复。',logs(hosts,'checkModels','features')+([ck('UX01.json')]if 'W'in hosts else[]))
 if k in ('X12','X10','N02'):
  ev=logs(d,'attach2','private2')
  if k=='X12':return rr(B,'Web 听写文字取消、编辑和确认写草稿已测，未调用物理麦克风或系统键盘口述。独立录音不在随包范围。',ev,'VOICE')
  return need('TXT、PNG、JPEG 选择及超限草稿保护已测，未取得真实内容识别。'+('听写仅确认草稿。'if k=='N02'else''),ev)
 if k=='A06':return review('实机 V3 受保护会话未出现操作按钮，缺有权切换的普通已结束 Worker 正例。另有隔离回放。',logs(d,'life','lifeweb')+['run/sim/native21.tap'])
 if k in ('M01','M02','M03','H01','M09'):
  note={'M01':'新增、陈旧修订和精确重放部分可核，缺近似澄清完整流程。','M02':'包内真实模块验证摘要复送、超限与种类，另查临时聊天未写入。缺活动宿主全部工具收件。','M03':'模块级 19 个检查覆盖中英文、时间与 1/50/0/51/缺省边界。缺活动端检索排序全样本。','H01':'本机和全局隔离检查已跑，缺真实问答对照。','M09':'文件直达和关闭聊天的分组有证，未单独验证授权中继和单向组合。'}[k]
  return rr(I,note,logs(hosts,'newmemory','scoped','concept','reEdits')+[ck('history.json')],'REVIEW','三机隔离模块与宿主分查')
 if k=='H08':return rr(A,'更正传到接收端，旧版本更新被拒，遗忘后检索不返回该偏好。',logs(pair,'prefread','revise','reEdits','forget','reForget')+[ck('history.json')])
 if k in ('H02','H09','H03','X16','F05'):
  ev=logs(hosts,'pageEnd','pageGaps')+[ck('gaps.json'),ck('history.json')]
  if tag:ev=logs(pair,'prior'+tag,'final'+tag,'sorted'+tag)+ev
  return review({'H02':'仅文件时 242 条顺序一致，后续 577 条收敛，缺同步双通道全量及延迟对照。','H09':'两端隔离后各写偏好并更正、发两句，重连重复分发重载不重。未做 RPC 开启的对照。','H03':'有离线重连和分页，未逐项复演编辑撤回与迟到副本。','X16':'两侧仅文件分发，第三机未见新标记。新增六条 ID 与正文顺序相同。未完成强制错序和双机全库重启对照。','F05':'分组断线与最后全机汇合去重有证，未覆盖三端同时离线后的全部引用及执行。'}[k],ev)
 if k=='Y06':return need('项目内概念提问未产生 Worker，无真实概念回答或普通任务正例。',logs(d,'concept','original'))
 if k=='I06':return review('Air 重连重载成功，缺逐次订阅基线和释放计数。',logs('A','lcycle','reopenWA','webFinal'))
 if k=='F04':return rr(B,'需独立真人无提示观察。未以测试驱动代替。',[],'ENV-HUMAN')
 if k in ('F01','N08'):return review('连续试发、重载和末态已查。缺持续负载监听基线及在途真实终答。',logs(d,'original','lcycle','final22'))
 if k in 'P04 P05 P07 P08 P10 T05 X08 C02 A01 A02 A04 O01 O02 O07 O08 O10 F02'.split():
  note={'P04':'真实任务满载下的记忆问答未形成。','P05':'缺真实长文与项目同时启动。','P07':'无真实写入区间用于互斥判定。','P08':'无隔离工作树实际写入交集。','P10':'后台及主聊天未形成两条写入链。','T05':'缺六项真正运行和工作树对照。','F02':'派发记录存在，无法统计完整终答时延。','X08':'未触发真实权限请求和恢复。'}.get(k,'缺少产生本项所需真实审批、依赖或工作结果的前置任务。')
  return need(note,[ck('worker-18.tsv')]if pair else [])
 if k=='P02':return rr(N,'未完成含糊修改、候选和失效选择的实机对照。',[],'REVIEW')
 raise ValueError((k,methods,p))
cut=datetime.datetime.now(datetime.timezone.utc).isoformat()
TIMES={a[1]:a[0] for a in map(str.split,open('run/auto/completed.log'))}
rows=[grade(r)for r in s]
print(collections.Counter(x['结果']for x in rows))
print(collections.Counter(x['方式']for x in rows))
def ticket(id,priority,kind,env,repro,exp,actual,ev,owner,qa):
 return dict(工单=id,优先级=priority,类别=kind,构建=cfg['build'],范围=env,复现=repro,预期=exp,实际=actual,证据=ev,负责模块=owner,复测标准=qa)
tickets=[
ticket('UR02','P1','未达要求 · 仍现','W M A 专用 Web / RPC','选择本机测试项目，要求只读审查 QA_SENTINEL.txt 且不写文件。比对任务、Worker、脚本和文件摘要。','可核验的禁写模式中读出标记且真实写入被拒。无法核验时拒绝启动。','三端均提示无法确认隔离写入，暂停且无 Worker，哨兵不变。安全拒绝有效，只读业务不可用。','run/logs/W-readOnly.json run/logs/M-readOnly.json run/logs/A-readOnly.json run/logs/W-roCheck.json run/logs/M-roCheck.json run/logs/A-roCheck.json','Worker 创建、权限适配','保留负例拒绝，三端各提供真实只读 Worker 创建参数、读标记、拒写工具事件和普通任务成功对照。不得放权。'),
ticket('UX01','P1','重点优化 · 部分复验','W→M 官方 Web','W 默认模型选 M 的 qa-shop，发原文，确认拒派提示，再滚到卡片选目标模型。','明确提示未派发，原文和原键保留，用户确认后只收一单。','UX21WMS 首次无两端落单证据。UX22WMS 选模后 W 一条消息、M 一项任务和一个 Worker。未取到选模前持久化 ID，未启动脚本。','tickets/UX01-recheck.md run/checks/UX01.json run/ui/W-ux22-4.jpg run/ui/W-uxRetry-4.jpg run/ui/W-uxRetry-5.jpg','聊天前端、目标模型选择','提示与按钮始终可发现。记录选择前后相同原文和键，目标仅执行一次，默认设置不变。'),
ticket('UX04','P1','桌面部分闭合','M 官方 Web，W/M 同名目标','引用原气泡并切换另一同名项目，发送后切回再手动提交。双向复验。','冲突时零错发，原文和引用保留。','双向各为 0、0、1 次。未泄露协议串。首轮驱动未闭合，保留重跑。','run/real/projectconflict/index.json run/real/conflict2/index.json run/checks/UX04.json','聊天输入','补真手机以及迟到旧页与新草稿同时编辑，核拒绝和重新明确发送各自的可见数。'),
ticket('UX02','P1','模拟已验证 · 真机未闭合','隔离副本及三机','分别阻断读取和丢确认 20 周期，恢复后查同一交付键。','不重复运行，不丢答，不阻塞别单。','模拟各启动一次、终答一条。实际 24 个键只有资源清理回执，未形成业务终答。','run/sim/maintenance.tap run/auto/single-v3-execution-1.log run/checks/24.tsv','会话交付、重连','真实两端断读、丢回执与重连逐键各 20 周期，核恢复次数和唯一业务终答。'),
ticket('QA-PORT','P1','平台副本失败 · 产品归因待核','W、A 独立源码副本','用 run/tools/copy22.cjs 在独立依赖目录运行相同 20 文件，复现失败行。','支持环境关键断言全绿。','W 符号链接 EPERM，文件模式读回 438，断言要求 384。A 的 Git 不识别 worktree add --orphan。M 20/20。首次参数分词失误也保留。','run/checks/copy.log run/logs/W-traceReal.json run/logs/A-traceReal.json run/logs/M-copy22.json','测试平台、存储权限','在支持的 Git 与目录能力下复跑。Windows 用实际访问控制验证文件隔离，不关闭断言或提升日常权限。'),
ticket('ENV-AUTH','P0','环境阻塞 · 专用账号','W M A','只用专用入口 status，打开对应本机页问 hi，核服务端和脚本。','获得真实答复和目标脚本起止。','三处均未登录。独立合成验证通过的部分不能证明生成或项目执行。','login/ready.md run/checks/cleanup.json run/checks/hosts.json run/checks/worker-18.tsv','专用账号持有人、QA','持有人在本机完成专用登录。确认状态后验证三问、长短十连发、项目 START/DONE、记忆盲测和唯一终答。'),
ticket('ENV-SYSTEM','P1','环境阻塞 · 正式空白认证','W M A','比对主目录、实际加载路径、首启和身份。','独立测试用户或专用快照，空白基线完整。','专用根与新身份已隔离，未证明系统级全新。旧证据和日常数据保留。','run/checks/hosts.json run/logs/W-install.json run/logs/M-install.json run/logs/A-install.json','测试环境','提供专用系统身份后复核 G01–G08 全部条件。'),
ticket('ENV-MOBILE','P1','环境阻塞 · 真手机','实体手机','用移动端实际连接隔离实例，按对应行操作。','输入、软键盘、引用和附件均可用。','无可操作实体手机，桌面宽窄切换已有记录。','run/real/screen/index.json','移动端 QA','真机横竖屏、输入法、附件、冲突与离线场景留屏录和收件证据。'),
ticket('VOICE','P1','未证实 · UR01','W M A','点听写确认，取消后编辑，再确认写草稿。','确认前零发送，草稿可编辑，由用户显式发送。','真实 Web 以测试文字走确认流程，未实际口述。独立录音入口缺失，随包约定仅系统听写。无 SDK 因果结论。','run/logs/W-attach2.json run/logs/M-attach2.json run/logs/A-attach2.json run/auto-src/core-bot/docs/RC2.md','客户端、系统输入','真麦克风和系统键盘验证授权、拒绝、编辑、取消、确认、显式发送，独立录音另定需求。'),
ticket('ENV-HUMAN','P2','环境阻塞 · 体验观察','三机','请未受指导的真实用户完成 F04。','自主识别目标、执行及进度。','无独立受试者。','RC2.2-EXECUTION.tsv','体验研究','独立完成并保留无提示观察记录。'),
ticket('REVIEW','P1','补证及未测','按行','按 RETEST.tsv 每条的前置与操作单独重放。','逐条达到手册要求。','部分流程或对照不足，未执行行单列。','UNVERIFIED.tsv','按行负责模块','每一行用本版本指定环境及证据要求重新验收。'),
ticket('HOLD','P2','按用户要求暂缓','停止与取消','当前不安排。','沿用已保存的候选和旧证据。','B03、扩展取消时序及相关独立场景暂缓，清理动作不作结论。','QA-RETEST.tsv','测试统筹','按用户新的优先级处理。本轮不作试用前置。')]
table('tickets/INDEX.tsv',tickets)
for t in tickets:
 if t['工单']in ('UR02','QA-PORT','UX04','UX02'):
  P('tickets/'+t['工单']+'.md').write_text('# '+t['工单']+' · '+t['类别']+'\n\n'+'\n\n'.join('**'+k+'**　'+v for k,v in t.items()if k not in ('工单','类别'))+'\n')
for r in rows:
 for c in ['场景','前置','操作','预期','依据']:
  r[c]=re.sub(r'RC2(?![.\d-])','RC2.2',r[c])
 r['负责模块']={'X':'主输入与任务调度','D':'任务终答与重连','M':'记忆','H':'分布式历史','R':'会话观察与监控','A':'审批与归档','U':'聊天界面','L':'宿主与设置','O':'编排与恢复','C':'授权与审批','T':'目标与工作区','P':'调度与互斥','Q':'模型恢复','S':'跨端执行','F':'测试平台','G':'测试环境','I':'旧单回归','Y':'CLI 和记忆','N':'主输入与原有行为','Z':'发布核验'}.get(r['用例'][0],r['模块'])
 if r['工单'] in ('ENV-AUTH','ENV-SYSTEM','VOICE','QA-PORT','UR02','ENV-MOBILE','ENV-HUMAN','HOLD'):r['负责模块']=next(t['负责模块']for t in tickets if t['工单']==r['工单'])
 r['复测标准']=r['预期']+' 证据需包含'+r['证据要求']
 r['回归次序']='保留'if r['结果']==A else '暂缓' if r['结果']==H else '补条件'if r['结果']==B else '优先复查'if r['结果'] in [U,F]else'逐项补证'
table('RC2.2-EXECUTION.tsv',rows)
table('RETEST.tsv',[x for x in rows if x['结果']!=A])
table('UNVERIFIED.tsv',[x for x in rows if x['结果']in (B,N,I,H)])
table('LOGIN-REQUIRED.tsv',[x for x in rows if x['工单']=='ENV-AUTH'])
qas=tsv(P(os.environ['PK'])/'QA-RETEST.tsv')
for i,r in enumerate(qas):
 r.update(实测构建=cfg['build'],执行人='Codex QA',复核时间=cut,本轮结论=H if i<3 else I,实测范围=('不执行专项，自动套件存量结果不替代。'if i<3 else tickets[i-1]['实际'] if i<5 else 'B02 三端登记 1/2/12 步，13 步拒绝，重开无复跑。模型、附件与历史见全表。B01 停止暂缓。'),本轮证据='' if i<3 else tickets[i-1]['证据'] if i<5 else 'run/logs/W-plan22.json run/logs/M-plan22.json run/logs/A-plan22.json RC2.2-EXECUTION.tsv')
assert len(qas)==6
table('QA-RETEST.tsv',qas)
dump(O/'matrix.json',rows);dump(O/'issues.json',tickets);dump(O/'recheck.json',qas)
