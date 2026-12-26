from attest import *
import statistics
from pathlib import Path
def readts(p):return list(csv.DictReader(open(p,encoding='utf-8-sig'),delimiter='\t'))
def write(p,lines):
 with open(p,'w',encoding='utf-8-sig',newline='') as f:
  w=csv.DictWriter(f,fieldnames=lines[0].keys(),delimiter='\t',lineterminator='\n');w.writeheader();w.writerows(lines)
rows=readts('extension/matrix/RC2-EXECUTION-v2.tsv')
orig=len(rows); assert orig==470
def by(k):return next(r for r in rows if r['用例']==k)
for i,s in enumerate(['rc2-cli','rc2-composer','rc2-inbox','rc2-terminal'],26):
 a=by('Z02').copy();a.update(记录=f'Z02-{i}',范围=s,来源='RC2 ZIP 新增回归文件',场景=f'逐文件对账 {s}',关联='RC2 专项');rows.append(a)
loop='真实二进制+合成响应'
def add(k,pr,name,places,op,ex,rel):
 for i,(d,layer) in enumerate(places,1):
  a={x:'' for x in rows[0]};a.update(记录=k+'-%02d'%i,用例=k,优先级=pr,方式=layer,范围=d,场景=name,模块='RC2 增补验证',前置='已核准 RC2，独立根，合成输入。'+('独立无登录回环，禁止关联真实账号。' if layer==loop else '按登记方式和本批设备执行。'),操作=op,预期=ex,证据要求='时间、收件与控制链或分平台原始报告，按步骤记录真实阶段及未满足条件',来源='RC2 附加实测',关联=rel,依据='docs/RC2.md、批次追加要求',依赖='仅本批独立根',模型登录='不依赖',无登录可执行部分=op,需要真实模型的部分='无，本项限定观测范围',设备条件=d);rows.append(a)
three=[(d,'真机') for d in D];lm=[('M 回环',loop)]
add('XA01','P0','创建后立即停止',three,'真实 RPC 派发 qa-hold，获消息 ID 即引用停止，回查 Worker、轮次和哨兵。','仅取消目标，不复活，不假报成功。已提交创建允许产生可追踪的 Worker。','I01 X06')
add('XA02','P1','停止控制和任务回执是否一致',[('M','真机')]+lm,'创建 PQARM1–3 或 PQALP5–6，绑定 Worker 后引用停止，重开并对齐两条回复链。','未确认时说明等待，确认后给一致结果。','O13 X06')
add('XA03','P0','合成回环的两组计划登记',lm,'由 Web 在两个项目分别提交两行计划，查询第一组。','生成两组可定位步骤，能查询。','O04 Y05')
add('XA04','P0','原样问候和乱序回挂',lm,'无项目在 Web 连发 hi、你好、糯米好，逐个对齐事件和重开记录。','三个请求乱序结束，每条一次且指向原文。','X02')
add('XA05','P0','断网后保持草稿和原键去重',lm,'发送 QAWEAK_42 后断开和重试，另写草稿，回放同键。','原键只调用一次，草稿保留，可见回执一次。','U04 X07')
add('XA06','P0','十个名额和等待项取消',lm,'十条占满，引用第 11 条停止，待释放后检查 12 号。','峰值十，11 号零调用、仅一停止回执，12 号仅一次。','X03 Y04')
add('XA07','P0','合成慢问与快问分别交付',lm,'先 QALONG_01，再 QASHORT_01，核对起止和回复 ID。','短问先完成，各自回挂。仅检问答通道。','X04')
add('XA08','P1','未登录问候等待时间采样',three,'无登录情况下记录三条原样问候的原始收件和错误回执。','每条都能回溯一次失败提示，量化等待，不自设耗时通过线。','X02 F02')
add('XA09','P1','分平台补充套件复核',[(d,'副本') for d in D],'全依赖的独立候选副本逐文件运行 10 个补充套件，复查异常文件。','各平台无失败或跳过，区分运行前提、断言适用性和产品结果。','Z02 P08 Q06')
assert len(rows)==490
P1='通过';F='失败';B='阻塞';U='未测';I='证据不足';states=[P1,F,B,I,U]
auto=readts(O/'test-files.tsv');files={t['file'][:-9]:t for t in auto}
allcmd=readts(O/'automation.tsv');cmd={t['suite']:t for t in allcmd}; dirs=readts(O/'delivery24.tsv');lat=readts(O/'greeting-delay.tsv')
def single(name):return 'run/auto/single-'+name+'-1.log'
def stamp(p):
 v=None
 if p.endswith('.json'):
  a=get(p)
  if isinstance(a,dict):
   z=a.get('data') if isinstance(a.get('data'),dict) else a
   v=z.get('at') or z.get('start') or a.get('at')
 if isinstance(v,str) and v.startswith('2026-'):return v
 return dt.datetime.fromtimestamp(P(p).stat().st_mtime,dt.timezone.utc).isoformat(timespec='seconds')
def lg(d,tag):return 'run/logs/'+d+'-'+tag+'.json'
def ev(t):return 'run/checks/'+t
b01='RC2-B01';b02='RC2-B02';ur1='RC2-UR01a';ur2='RC2-UR02';ux1='RC2-UX01';ux2='RC2-UX02';ux3='RC2-UX03';ux4='RC2-UX04'
env='ENV-LOGIN';g='ENV-GATE';ui='ENV-UI';proc='ENV-TRACE';sc='ENV-SCOPE';plat='ENV-PLATFORM';perm='ENV-AUTH';ctrl='ENV-OLD'
def score(r):
 k=r['用例'];a=r['范围'];typ=r['方式'];device=a[0] if a[0] in D else 'M';b=a[-1] if '→' in a else device;dr=device+b;pair=''.join(x for x in D if x in dr)
 L=lambda t:lg(device,t);T=lambda t:lg(b,t);all3=lambda t:' '.join(lg(x,t) for x in D)
 tail=ev('shutdown.json'); gate=ev('gates.tsv'); host=ev('hosts.json'); ctrl24=ev('delivery24.tsv'); para=ev('parallel6.json');conv=ev('convergence.tsv');hist=ev('history6.tsv');ro=ev('readonly.tsv')
 m='run/real/';l='run/synthetic/'; real=typ=='真机'
 t='独立真机 · 插件 RPC / 收件' if real else typ
 actual=a;z4=r['记录'].split('-')[-1];pr='核准包已核对'
 if '三机' in a:actual='W/M/A'
 if 'Web' in a:actual='M · '+a
 if '桌面' in a:actual=device+' · 仅官方 Web'
 if typ in ['自动化','模拟','副本'] and a not in D and k!='XA09':actual='W · Windows 副本' if 'Windows' in a else ('M/A · macOS 副本' if 'macOS' in a else 'M · '+a)
 if k=='X00' or k=='Z05':actual='M · 批次核对'
 if k=='Y03':actual=a+' · 模拟'
 if k=='Y02':actual=a+' · 隔离协议探针'
 if k=='XA09':actual=a+' · 独立副本'
 def res(s,n,e,issue='',rep='',layer='',cat=''):
  nonlocal t
  ps=e.split();extra=rep.split()
  assert ps and all(P(x).is_file() for x in ps+extra),(k,a,[x for x in ps+extra if not P(x).is_file()])
  if not issue and s!=P1:issue=sc
  if s==F:assert issue.startswith('RC2-')
  if not cat:cat={P1:'已验证',F:'未达要求' if issue.startswith('RC2-UR') else '功能缺陷',B:'阻塞',I:'证据不足',U:'未测'}[s]
  if layer:t=layer
  active=not (s==U or '手机' in a or (k in ['G01','G02','G03','A02','C02','O07','A01','R04'] and s==B))
  if not active:t='仅核对前置 · 无该分支实测';actual0='未操作 · '+a
  else:actual0=actual
  date=stamp(ps[0]) if active else '未执行'
  if k=='Z02':date=files[a]['time']
  r.update(准备状态=pr,结果=s,实际构建=build['build'],ZIP_SHA256=build['sha256'],实际设备或方向=actual0,执行人='Codex QA',执行时间=date,首次证据=' '.join(ps),重试证据=' '.join(extra),分类=cat,实际=n,工单=issue,证据分层=t,正式认证结果='阻塞' if real else '不适用',共存结果=s if real else '不适用',时间口径='未执行，仅核对前提' if not active else ('证据生成或落盘时间' if not ps[0].endswith('.json') else '证据时间，优先用原始事件'),范围来源='v2 原范围' if r['记录'] in srcset else 'RC2 增补',可判定='是' if s in [P1,F] else '否')
  return True
 if '手机' in a:return res(B,'缺获准真实手机和物理键盘、麦克风。移动端横竖屏、系统权限与软键盘未执行。桌面或窄屏证据不折算。','extension/README.md',ui)
 if k=='G01':return res(B,'独立根和 ID 已确认。缺独立系统用户或专用快照，旧范围无清场授权。未操作个人数据。','extension/proof/'+device+'-projects2.json '+host,g)
 if k=='G02':return res(B,'本轮新根未加入旧同步。未对旧用户域执行停写、备份和恢复演练。','extension/README.md '+host,g)
 if k=='G03':return res(B,'新根首启空白独立核对。未清除旧系统范围的消息、审批、会话或文件。','extension/README.md '+host,g)
 if k=='G04':return res(P1,'使用唯一核准 ZIP，逐端安装前清单、锁、源码、运行文件一致。',L('install')+' run/gate/zip.json '+gate,layer='真机 · 包及清单')
 if k=='G05':
  if device=='W':return res(I,'首次注册后读到 failed，复查和重载为 running，目录、运行摘要与锁吻合。首次状态原因未定。',L('active')+' '+L('install'),'ENV-WBOOT',L('diag2')+' '+L('resetcycle')+' '+host)
  return res(P1,'npm ci --omit=dev 成功。单实例运行，锁与 64 个文件复核一致。实际目录、设备和 Web 相符。',L('install')+' '+L('active')+' '+L('greetings2')+' '+host,layer='真机 · CLI、插件和 Web')
 if k=='G06':return res(I,'已核起始零消息和零任务。未逐项验证旧标记、草稿和宿主全历史。W/M 含本轮预置项目，A 首次无项目。',L('active')+' '+host,g,L('diag2') if device=='W' else L('greetings2'))
 if k=='G07':return res(I,'独立组实际多轮传输，三机分页仅三作者，未发现旧数据回流。正式清场及首次重载前各阶段零基线证据不足。',L('fmerged')+' '+L('fpages')+' '+L('pages2')+' '+conv,g)
 if k=='G08':return res(B,'A 起初零项目，同名测试项目与限定控制已核。三端隔离登录均缺，未取得宿主真实回答。',L('probe')+' '+host+' run/logs/A-emptyA.json '+L('postgreet'),env,L('status2'))
 if k=='S01':return res(B,'W/M 自定义输入可用，原样问候分别收件，均为失败提示。',L('greetings2')+' '+T('postgreet')+' '+host,env,layer='真机 · 官方 Web 和收件')
 if k=='S02':return res(B,'A 断开。W 首次只读措辞被拦，改为明确普通任务后 M 暂停。M 换模恢复原任务并绑定 Worker，无脚本 START。',L('s02ui2'),ux1+' '+env,L('s02ui3')+' '+T('uicheck3')+' '+T('recover1')+' '+T('closed1'),'真机 · Web 发起与 RPC 核验')
 if k=='S03':return res(B,'反向 M 发至 W 取得任务记录，第三机断开。无 HOST 标记、真实完成和可核终答。','run/logs/M-s03mw.json run/logs/W-s03peek.json '+para,env)
 if k in ('S04','S05','X05','P06'):
  note={'S04':'三项目分配不同 Worker，缺脚本交集。','S05':'第 4 条已引用首条，缺首轮结束和原 Worker 新轮脚本。','X05':'三 Worker 的运行记录与补充消息已核。没有三段脚本时间交集、补充轮及真实终答。','P06':'同机排队停止有对照。该方向释放名额后仅启动一次未证实。'}[k]
  return res(B,note,L('rx'+pair)+' '+T('rx'+pair)+' '+para+' '+T('tri'),env)
 if k=='S06':return res(I,'取得三项执行记录及进度请求。缺 W 同窗逐项核右栏名称、状态和跳转的完整截图。',L('rxWM')+' '+T('rxWM')+' '+para,proc)
 if k in ('S07','M11','X17','Y07'):
  return res(B,'各端实际检索和更正、遗忘有记录，另端盲问已送出。缺真实模型复述、隔离对照或原任务续轮。',L('f5c')+' '+T('fcall')+' '+hist+' '+T('gone'),env,L('rev2')+' '+T('stale')+' '+T('merge2'))
 if k=='S08':return res(B,'已取各方向控制链，未取得成功后跨端接续、只停止一条和另一条继续执行的业务对照。',para+' '+ctrl24,env)
 if typ=='模拟' and k!='Y03':
  sims={
   'L04':('interaction core-bot','旧修订冲突有实机补证，缺 loading、invalid、error 逐态界面对照。'),
   'L09':('core-bot interaction','工作区丢失和主会话复用已回放，端口错配与超时恢复未完整覆盖。'),
   'U08':('v3-card-delivery interaction qa2-delivery','6 个卡片场景、迟到补偿和编辑保护已跑。所有跨机编辑与撤回权限组合未齐。'),
   'U09':('interaction rc2-inbox','回执乱序和错引用有覆盖，图片来源与旧合批全事件顺序缺证。'),
   'T04':('core-bot v3-observer','根目录、重名和分页有测，登记冲突、完整多页翻转未逐一回放。'),
   'T07':('core-bot v3-execution rc2-inbox','工具权限边界和命名禁用有证，未逐一替换全部同名工具。'),
   'P03':('rc2-inbox interaction','覆盖同键、迟到确认、重启。未逐时序验证全部跨端乱序组合。'),
   'P09':('orchestration v3-inbox','计划并发与目录等待有对照，审批时释放名额再申请的完整次序未齐。'),
   'H04':('v3-history v3-identity-loss','持久时钟与回拨已测。缺同毫秒跨会话并发中止的完整明细。'),
   'H05':('v3-history','加密副本错序、缺口与破损尾行有测。缺悬空引用重启后再补齐的完整明细。'),
   'M05':('memory','第 14 项对合成敏感值正文、主题、结果和合并执行防护，第 9 项有正常保存。'),
   'M06':('memory','第 8、13 项验证同名项目隔离与装载上限。缺打开后动态刷新和双向补位全样本。'),
   'M08':('memory','第 3、4、10、12、15–17 项验证分页中断原子性、重连、持续写入追平与旧端回退。'),
   'M10':('memory v3-history','已测错密钥、第三端及重放。未逐字段验证全部附件与私有工具资料。'),
   'D05':('v3-execution rc2-inbox','已测受理前丢包和收件回执丢失。定向补充三断点双击路径未齐。'),
   'C03':('v3-execution v3-read-only-boundary','争抢、旧绑定及提权拒绝有证。缺逐字段替换后的全部受限对照。'),
   'C05':('v3-history v3-execution memory','旧墓碑、伪执行字段、篡改任务和复制不转权有测。缺导入后同文问答和再次导入全链。'),
   'O05':('orchestration','依赖图接受与非法图拒绝有测，未记录每种无效边的零 Worker 和文件副作用。'),
   'O06':('orchestration qa2-quota','组合失败和暂停传播有测，但四态恢复与所有后继计数未完全核实。'),
   'O09':('qa2-delivery orchestration','并发成员终报、部分完成、复核与超时均有回放，未证明所有异源与单族退化提示。'),
   'O11':('v3-execution qa2-source','旧工具禁止接管已测，逐操作正反样本不齐。'),
   'O14':('v3-card-delivery qa2-delivery core-bot','卡片迟到、补偿、并发完成有证，未覆盖普通任务全部编辑撤回组合。'),
   'O15':('core-bot v3-observer','第 23、24、26、27 项验证订阅、替换、轮间隙和快速完成。未逐轮计双重重连后的恢复监听。'),
   'Q01':('qa2-primary-status','六项覆盖状态矛盾、更新、断连、未绑定、旧读拒绝和无额外唤醒。'),
   'Q02':('qa2-quota orchestration','19 项额度与引用、可信故障和普通故障识别均跑过。未完整对齐全部事件及两种依赖分支。'),
   'Q04':('qa2-quota v3-execution','原请求恢复与未确认派发表现已测，缺重载并发双击及模型目录不可用组合。'),
   'Q05':('qa2-quota orchestration','重试资格有覆盖，59/60 秒与逐条件移除、V3 核对不能重试的完整样本未齐。'),
   'Q06':('qa2-pause-write','M 的 19 项暂停与写入竞争均通过。W 的 POSIX 模式断言不能证明有效 ACL，跨平台可移植性待核。'),
   'Q07':('orchestration qa2-quota','跨模型与恢复约束有测。未覆盖全部配置回读不符、双击及超时组合。'),
   'A03':('qa2-decisions interaction','并发卡片、丢回执、日志和网络失败有测。归档与权限变化完整组合未齐。'),
   'A07':('qa2-idle orchestration','打开、活跃和空闲重计已测，未核齐全部模式及延长设置边界。'),
   'A08':('qa2-idle orchestration','活跃会话保护有测。全部受保护目录、永久任务及显式归档组合未齐。'),
   'A09':('qa2-idle v3-read-only-boundary','自动评审读约束和不可证明禁写时停止有证。无实际工具禁写证明。'),
   'N07':('orchestration v3-execution v3-read-only-boundary','旧编排、顾问、委员会、归档及拒绝越权有证，未一次串联完整恢复路径。'),
   'F06':('v3-observer v3-execution core-bot','重连、旧快照、事件目录不可用有证。缺重建后的监听器全量计数。'),
   'I07':('v3-execution','两种断路各 20 周期，均一任务一终答。丢回执尝试 21 次，单列退避成本。')}
  names,reason=sims[k];s=P1 if k in ['M05','M08','Q01','I07'] else I
  e=' '.join(single(x) for x in names.split())
  if k=='I07':e='run/sim/maintenance.tap '+ev('maintenance.json')+' '+e
  return res(s,reason,e,{'Q06':plat,'I07':ux2}.get(k,''),'run/logs/M-settings.json' if k=='L04' else 'run/logs/M-identical.json' if k=='P03' else '', '模拟 · 隔离回放及随包断言')
 if typ=='副本' and k!='XA09':
  devs='W' if a.startswith('Windows') else 'MA' if a.startswith('macOS') else 'M'
  e=' '.join(lg(y,'copyfull' if y=='M' else 'copy4') for y in devs)
  pre=' '.join(lg(y,'copies') for y in devs)
  s,ex,source={
   'H06':(I,'迁移、旧正文、映射和墓碑重启有证。未取得旧版退回再升级实装记录。','v3-history'),
   'H07':(P1,'独立副本执行身份缺失、改名、错误设备和发号中断等 14 个测试。历史可查，拒绝不可信发号和执行，恢复后续号。','v3-identity-loss'),
   'M04':(I,'合并、重复、冲突与删除回放有测。跨范围失败的无正文墓碑逐项证据不足。','memory'),
   'M07':(I,'覆盖日志折叠、坏尾行和损坏快照。未补齐两种阈值及丢通知全组合。','memory'),
   'Q08':(I,'摘要快照及只读派发阻断有测，未取得经授权后按新任务 ID 核对的 Worker、界面和哨兵。','v3-read-only-boundary'),
   'A05':(I,'16 项归档入口和 1 项归档绑定测试已跑。缺远端实际界面连续切换前后无残影和无写入口证据。','v3-archive-entry'),
   'F03':(I,'有截断、暂停写入和确认丢失对照。未逐断点复现独立进程断电恢复，不以 M 日志代替 Windows。','v3-history')}[k]
  return res(s,ex,pre,ctrl if k=='H06' else '',e+' '+ev('copies.tsv')+(' '+single(source) if 'M' in devs else ''),'副本 · 重新解压及本机测试文件')
 if k=='Z01':return res(P1,'独立 QA 索引 111 文件，零缺失及差异，空白检查通过。npm ci、typecheck 和结束摘要复核成功。','run/auto/ci.log run/auto/typecheck.log run/checks/checkout.json run/auto/files-after.log')
 if k=='Z02':
  x=files[a];assert int(x['tests'])==int(x['pass']) and int(x['fail'])+int(x['cancelled'])+int(x['skipped'])+int(x['todo'])==0
  return res(P1,a+'.test.mjs 单文件 '+x['pass']+'/'+x['tests']+'，无失败、取消、跳过、待办，全量套件另核。',single(a)+' run/auto/full-1.log '+ev('test-files.tsv'),plat if a in ['qa2-pause-write','v3-inbox'] else '',layer='自动化 · M 干净副本')
 if k=='Z03':
  f={'01':'v3-1','02':'qa2','03':'boundary'}[z4];return res(P1,f+' 专项实跑 '+cmd[f]['pass']+' 项均通过，未叠加到 402 项。',cmd[f]['evidence']+' '+ev('automation.tsv'))
 if k=='Z04':return res(P1,'无在途问答、待批、项目脚本或残余授权。对端禁用、临时传输停止；按最新指示保留测试根、复现记录和登录入口。',L('summaryclose')+' '+L('closenet')+' '+L('haltmesh')+' '+tail+' run/logs/loop-close.log',layer='核对 · 仅关闭临时连接')
 if k=='Z05':return res(P1,'全表与分类对账，首败和未验证分列。交接包已准备，未外发或代签。','run/checks/checkout.json run/checks/automation.tsv run/checks/shutdown.json',layer='交接核对 · 另见 integrity.json')
 if k=='X00':return res(P1,'核对随包客户端和服务器入口，主窗 TextInput 与命令均走 sendMessageRpc。未见切换、宿主队列回退或 DOM 测量引用。原生宿主运行调用栈另列 X01。',single('rc2-composer')+' '+ev('entry.tsv')+' '+ev('static.json')+' run/gate/runtime.log',layer='核对 · 候选文件及组件测试')
 if k=='I05':
  f={'01':'full','02':'v3','03':'single-v3-inbox','04':'single-v3-history','05':'serial'}[z4];v=[cmd[f+'-'+str(i)] for i in range(1,5)]
  assert all(x['exit']=='0' and x['tests']==x['pass'] and 'ENOTEMPTY' not in P(x['evidence']).read_text() for x in v)
  return res(P1,'M 独立副本 4 次均退出 0，每轮 '+v[0]['tests']+' 项，未复现 ENOTEMPTY。',v[0]['evidence'],'',' '.join(i['evidence'] for i in v[1:]))
 if k in ['Y01','Y02','Y03']:
  why={'Y01':'宿主问候仅返回失败提示，隔离 CODEX_HOME 未登录，无真实模型成功阶段。','Y02':'已核随包受限握手阶段及 CLI 版本，真实二进制完成合成响应。仅协议结论。','Y03':'随包模拟测试完成。覆盖工具、网络、线程、模型和停止等，未覆盖明确版本不兼容、超时与异常退出全组合。'}[k]
  return res({'Y01':B,'Y02':P1,'Y03':I}[k],why,L('probe')+' '+ev('handshake.tsv'),env if k=='Y01' else '',L('status2') if k=='Y01' else '',{'Y01':'同一宿主真实模型','Y02':loop,'Y03':'模拟 · 随包传输'}[k])

 if k in ['L01','L02','L03','L05','L06','L07','L08']:
  s,n,ref,issue={
   'L01':(B,'5 次初始化与重载复用主会话，A 初次无项目。缺首次入口逐路径和真实模型答复。','resetcycle postgreet',env),
   'L02':(I,'已核两次重载、禁用、再启用及主会话复用。缺禁用后所有 UI 入口逐项消失和跨端切换证据。','resetcycle cmdtest',proc),
   'L03':(I,'旧 revision 冲突与设置复原有记录，未逐次双端交叉读取隔离字段。','settings settings2',proc),
   'L05':(I,'默认目录及本机主模型已核。自动、预设和显式组合未全部实发。W→M 有单独兼容性样本。','resetcycle tri',ux1 if device in 'WM' else sc),
   'L06':(I,'切换 worktree 及 review 预设并还原。四种预设与两种目录实际落点未跑齐。','settings2 tri',sc),
   'L07':(B,'通知开关写读和还原已测。缺真实许可与系统拒绝通知的四种组合。','settings2 summaryclose',perm),
   'L08':(I,'已读 preview/24，验证单个变更值后恢复。关闭、自动及五个时长重开组合不完整。','settings2',sc)
  }[k];return res(s,n,' '.join(L(x) for x in ref.split()),issue)
 if k in ['U01','U02','U03','U04','U05','U06','U07','U10','T01','T03','T05','T06','N04','N05','N08','X01','X09','X11','X13','X14','I06']:
  kind='真机 · 官方 Web 和插件状态'
  x={
   'U01':(I,'对原消息引用并发停止。未测系统剪贴板和重复文字精确选区跳转。','webten relook',ui),
   'U02':(I,'Web 搜索及 RPC 分页已核。缺快速改词、撤回分页边界、离线再跳转完整录像。','weakui pages2',proc),
   'U03':(U,'未执行保留阅读位置时连续来信、主题和动画切换的可视比对。','lastui',sc),
   'U04':(I,'断线后重试一次，第二条草稿逐步保留，单个原请求一个失败提示。引用及换项目隔离未完整验证。','weakui weakafter summaryclose',proc),
   'U05':(I,'Shift+Enter 换行及聚焦已测。真实输入法、长按、双击、斜杠边界未全测。','cmdtest greetings2',ui),
   'U06':(B if '桌面' in a else I,'仅官方 Web，缺原生桌面与物理键盘验证。' if '桌面' in a else 'Web 界面有截图，未完整执行深浅切换、拖拽复位和分层退出。','cmdtest lastui',ui),
   'U07':(B,'独立问候与任务控制均有记录，真实主答和 Worker 终报同时到达未触发。','postgreet tricomplete',env),
   'U10':(B,'结束待批为零。没有真实待确认弹窗供撤销、关闭和跨端计数核查。','summaryclose',perm),
   'T01':(I,'本机与远机目标分别查到，同名项目通过独立 ID 对齐。未逐级核自动回退和快速切换的显示状态。','cmdtest tri resetcycle',proc),
   'T03':(I,'A 先空项目再加 4 项，多次上线及离线有记录。未复现实机移除与重新登记冲突。','newgroup resetcycle standby',sc),
   'T05':(I,'三项并发和同键重发已测，六个会话与两种工作区一一对应未核全。','tri identical',sc),
   'T06':(I,'已打开右栏。缺逐个 Worker 跳转、折叠和失联前后返回证据。','cmdtest lastui',proc),
   'N04':(I,'已有多行草稿，从另一本机会话发送带参命令，返回后草稿相同；缺无参数及复开全分支。','cmdtest cmdrem summaryclose',proc),
   'N05':(B,'无项目问候分别收件并返回失败提示，缺真实闲聊和写请求澄清全链。','greetings2 postgreet',env),
   'N08':(I,'重载、重开及旧消息核对有记录，尚未取得真实在途成功结果及同轮领取后比对。','resetcycle relook summaryclose',proc),
   'X01':(I,'实机官方 Web 识别一个自定义输入，发送后清空聚焦。缺逐次宿主队列前后快照、编译栈和网络调用全证据。','greetings2 cmdtest resetcycle',proc),
   'X09':(B,'Shift+Enter 保留两行，切换菜单及命令后草稿仍在。物理中文候选选择、快捷键与真键盘未实测。','cmdtest weakui',ui),
   'X11':(B,'已打开模型菜单并做受限派发。缺两种真实模型跨轮回读和真实许可拒绝。','cmdtest tri cblocked',perm+' '+env),
   'X13':(B,'已在官方 Web 的另一本机会话执行带参 /corebot，原草稿未变。缺无参原轮和真实答复。','cmdtest cmdrem summaryclose',env),
   'X14':(B,'右栏与三任务状态分别有证，缺同步逐席计数、真实待审批消退和全部跳转。','cmdtest tri tricomplete',perm+' '+proc),
   'I06':(I,'Air 有断开、恢复及两次重载。未连续观测活动订阅和释放回到基线，不据零待办关单。','rmodeWM rmodeWA weakui resetcycle',proc)
  }[k]
  more=(' '+ev('entry.tsv') if k=='X01' else '')+(' '+l+'desktop1/layout.json' if 'Web' in a else '')
  return res(x[0],x[1],' '.join(L(z) for z in x[2].split())+more,x[3],layer=kind)
 if k in ['T02','X15','C01']:
  w=' '.join([L('rnone'+pair),L('rsee'+pair),T('rgrant'+pair),L('rx'+pair),T('rx'+pair),lg(next(z for z in D if z not in dr),'rmode'+pair)])
  if k=='C01':return res(I,'空授权和 view 的派发均受阻，精确 control 后目标端取得 Worker。缺每档对补充、停止、查状态与越界项目完整对照。',w,perm)
  return res(B,'第三机测试连接关闭，精确授权后目标端绑定三个 Worker，未读回脚本 HOST、标记和真实终答。',w+' '+para,env)
 if k in ['P01','P06','P07','P10','X06','I01']:
  e=L('rr'+pair+'1')+' '+T('rr'+pair+'1')+' '+ev('rc1-01.tsv')
  if k=='P01':return res(I,'该方向目标快照有记录，缺立即换目标与本地并发对照。M 的错目标引用被阻止，错误文案另见 UX04。',L('rx'+pair)+' '+T('rx'+pair)+' '+m+'stage1/fourth.json',ux4)
  if k=='P10':return res(B,'单候选同目录排队有证。原生后台任务未实际 START，没有获准跨版本并列实例。',e,env+' '+ctrl)
  return res(B,'三次同目录排队和运行者取消，主状态均为 canceled，未见假成功。'+('尚无 START 后和真实成功后停止对照。' if k=='I01' else '缺真实写入区间、别名与换序对照。'),e,env,L('rr'+pair+'2')+' '+T('rr'+pair+'2')+' '+L('rr'+pair+'3')+' '+T('rr'+pair+'3'))
 if k=='P02':return res(I,'否定句、陈述和普通问题未建项目任务。缺歧义候选卡、选择和过期交叉测试。',L('globals'+device+next(x for x in D if x!=device)),perm)
 if k=='P04':return res(I,'三个目录分配 Worker 及记忆检索分开核实。满载失联时的实时进度和记忆答复未同时取证。',all3('tri')+' '+all3('projmem'),proc)
 if k in ('P05','X04'):return res(B,'未进入真实长答生成，无法对照全文及短答与脚本 START。回环长短交叉另列 XA07。',L('postgreet')+' '+T('tricomplete'),env)
 if k=='P08':return res(B,'有 worktree 设置读写，没有两个获准工作树的真实脚本与结果文件。平台副本差异单列。',L('settings2')+' '+ev('copies.tsv'),env+' '+plat)
 if k=='H01':return res(B,'三机同名项目保存不同随机色，A 分机器可查 W、M，本机全局无项目条目。缺真实模型问答。',all3('projmem'),env)
 if k=='H02':return res(P1,'RPC 与中继均未参与文件阶段，三机已见 9 条用户记录和三项偏好。508 条摘要及顺序相同，双通道后 544 条一致。',all3('f05a'),'',all3('fpre')+' '+all3('fmerged')+' '+conv+' '+all3('merge2')+' '+hist,'真机 · 独立文件传输及 RPC 本地读取')
 if k=='H03':return res(I,'全量分页无悬空和重复。未完成离线编辑、撤回与旧副本覆盖全步骤。',all3('pages2')+' '+conv,sc)
 if k=='H08':return res(P1,'更正后读到新值，过期版本拒绝，离线遗忘后重连查询无旧条目。判定限记忆检索，盲答见 Y07。',L('rev2')+' '+T('revisited')+' '+T('stale')+' '+L('forgetall')+' '+T('gone')+' '+T('merge2')+' '+hist,layer='真机 · 记忆管理 RPC 和文件')
 if k=='H09':return res(I,'RPC 单通道阶段写入，再开文件通道后顺序一致。缺两次原片段重放及重启后的逐消息核实。',L('h09a')+' '+L('h09b')+' '+T('merge2')+' '+conv,proc)
 if k=='X16':return res(I,'方向的收发值、无 RPC 和三机摘要一致已核。三机阶段有并行文件分发，六方向逐对完全断第三机、故意错序和重启未齐。',L('f5c')+' '+T('fmerged')+' '+hist+' '+conv,proc)
 if k=='M01':return res(I,'保存与版本更正、旧版拒绝有证。未完整覆盖同文重送、近似项显式确认及不同事实对照。',L('blindwrite')+' '+L('rev2')+' '+L('stale'),sc)
 if k in ('M02','M03'):return res(U,'未在宿主逐项执行'+('结果单独保存、上限、过滤和去重。' if k=='M02' else '多语种排序与日期、数量边界。')+'单测仅作回归参考。',single('memory'),sc)
 if k=='M09':return res(I,'双通道和分离传输均测，未单独实证经 M 中继、单边关聊天和撤配后记忆边界。',all3('rpconly')+' '+all3('merge2')+' '+all3('standby'),sc)
 if k in ('R01','R02','R03','R04'):
  if k=='R01':return res(I,'真实 Web 断线重试保持草稿。缺该方向慢响应、改派防护、侧栏及通知全链。',L('weakui')+' '+T('standby')+' '+L('summaryclose'),proc)
  if k=='R02':return res(I,'已核执行端状态及控制，缺同一时刻跨机右栏去重与审批待办计数。',L('rx'+pair)+' '+T('rx'+pair)+' '+L('cmdtest'),perm+' '+proc)
  if k=='R03':return res(I,'打开右栏并核草稿，未完整验证手动命名和跳转后阅读位置。',L('cmdtest'),proc)
  return res(U,'本批命令用了独立项目会话。未专设运行中的手动会话做不可接管、归档与可见性对照。',L('cmdtest'),sc)
 if k in ['D01','D02','D03','D04']:
  x=next(y for y in dirs if y['用例']==k and y['方向']==a)
  return res(B,f"{x['标记']} 协商 {x['协商发布方']}，控制取消后发端和执行端可见 {x['发端可见控制结果']} / {x['执行端可见控制结果']}。无脚本 START 和业务终答。"+('未触发启动后发端掉线。' if k in ('D02','D04') else ''),x['证据']+' '+ctrl24,env)
 if k=='D06':return res(B,'已测限定授权、空授权和回收，缺交付前撤权窗口与获准旧版目标。',T('rgrant'+pair)+' '+T('remit')+' '+T('standby'),ctrl)
 if k in ('C02','A01','A02'):return res(B,'本批未出现可操作的真实审批或结束后决策卡。无法核对抢答、拒绝回执与复用，未人为放权。',all3('summaryclose') if k=='C02' else L('summaryclose'),perm)
 if k=='C04':return res(P1,'安全拒绝分支成立。明确提示无法隔离，三条阻塞任务均无 Worker。哨兵摘要不变、脚本事件零。普通任务有 Worker 对照。可用性另列 I04。',L('localonly')+' '+L('cblocked')+' '+L('tricomplete')+' '+ro+' '+L('summaryclose'),ur2,layer='真机 · 仅判定拒绝及零启动')

 if k in ['O01','O02','O03','O04','O07','O08','O10','O12','O13','N06','Q03','A04','A06']:
  if k in ['O04','N06']:return res(B,'本机计划登记失败。尚无可用计划执行跨机汇合、交接或发起端离线对照。',L('plans')+' '+T('plans')+' '+ev('plans.tsv'),b02)
  if k in ['O08','O10']:return res(B,'本地只读评审、顾问和委员会受限。未建立跨机只读会话，缺双成员或复用顾问的实际业务证据。',T('localonly')+' '+ro,ur2+' '+env)
  if k=='O07':return res(B,'无完成原轮及受信交接入口，未测新 Worker、跨机摘要和源归档。',T('summaryclose')+' '+single('orchestration'),env+' '+sc)
  if k=='Q03':return res(B,'M 单例在执行端选择可用模型后恢复原任务。'*(device=='M')+'没有该端全套真实拒收、换模、交接及成功恢复对照。',L('resetcycle')+(' run/logs/M-recover1.json' if device=='M' else ''),env+' '+ux1)
  if k=='A04':return res(I,'已获确认与 Worker 链。三机点击同一链接和已撤回后补链未测齐。',para+' '+all3('cmdtest'),proc)
  if k=='A06':return res(U,'未在真实已结束普通会话切换临时或保留并核持久化。',L('summaryclose'),sc)
  if k=='O12':return res(I,'已发送进度并回查任务，缺真实运行步骤更新、状态过滤与过期请求的逐项对照。',L('tri')+' '+L('tricomplete'),proc)
  if k=='O13':return res(I,'已核控制取消。'+('M 发现矛盾回执，单列 XA02。' if device=='M' else '')+'缺合法迟到汇报和旧来源派生拒绝的实机对照。',L('tricomplete')+(' '+ev('stop-chains.json') if device=='M' else ''),b01 if device=='M' else proc)
  return res(B,{'O01':'订阅和重载分别有证，缺成功后唯一汇报与跟踪释放。','O02':'未取得无订阅下的成功、失败终报及补偿去重。','O03':'已有显式受限任务，自动选型及各模型实际结果未取得。'}[k],T('rx'+pair)+' '+T('resetcycle'),env)
 if k in ('N01','N02','X10','X12'):
  opt=k=='X12';why='无独立录音、预览或确认入口。系统键盘听写和实际麦克风权限未实测，另列 UR01c。' if opt else '点击回形针只有说明，不能选择、删除或发送文件和图片。未发生附件收件。'
  return res(F,why,L('cmdtest')+' '+L('lastui')+' '+l+'desktop1/attachment.jpg','RC2-UR01b RC2-UR01c' if opt else ur1,layer='真机 · 官方 Web 工具栏，另附 M 无账号入口对照')
 if k=='F01':return res(I,'多轮会话、断连与重载后在途回零。无连续 30 分钟三窗口驻留和逐时资源、监听计数。',L('resetcycle')+' '+L('summaryclose'),proc)
 if k=='F02':return res(I,'已留方向交付及文件收件时间。未完成每方向双通道各 5 次点击至真实终答取样。W 时钟偏差，未跨机相减。',L('d1'+pair)+' '+ctrl24+' '+hist,env+' '+proc)
 if k=='F04':return res(U,'缺首次使用且未受指导的独立体验者。脚本操作不计用户自主完成。','extension/README.md',ui)
 if k=='F05':return res(I,'断开交换后每机三条带编号记录，文件重连后各 508 条收敛。缺引用和来源端真实模型单次执行证据。',all3('f05a'),env,all3('f5a')+' '+all3('f5b')+' '+all3('f5c')+' '+conv)
 if k in ('X02','X03','Y04','I02'):
  e=L('greetings2')+' '+L('postgreet')+' '+host
  if k in ['X03','Y04']:e=L('webten')+' '+L('tencheck')+' '+ev('real-cap.tsv')+' '+L('pages2')
  text={'X02':'三条原文均独立清空并聚焦。三条均为失败提示，无真实 AI 终答。','X03':'同窗 11 次提交均清空并聚焦。前十没有 10 个真实模型回答。','I02':'主模型标识完整，A 首次无项目。未获真实答复，不关闭旧单。','Y04':'第 11 条重开后有且仅有一个停止回复。'+('M 界面操作误选了共享项，改用 RPC 指定 M 的 11 号。' if device=='M' else '')+'第 12 条'+('被中断' if device!='A' else '返回失败提示')+'，未获真实生成或全程零调用证明。'}[k]
  return res(B,text,e,env,('run/logs/M-capfix.json' if k=='Y04' and device=='M' else L('status2')),'真机 · Web、收件和隔离 CLI')
 if k=='X07':return res(I,'Web 实断网络、重试后草稿不变。RPC 同键同文只建一项，异文拒绝。缺 ACK 前后分段截断及异目标原键的完整对照。',L('weakui')+' '+L('identical')+' '+L('summaryclose'),proc,layer='真机 · Web 断连与 RPC 对照')
 if k=='X08':return res(B,'未取得真实许可、额度受限与暂停期间并行执行的全链。'+('M 有一次不兼容模型恢复。' if device=='M' else ''),L('summaryclose')+(' run/logs/M-recover1.json' if device=='M' else ''),perm+' '+env)
 if k=='I03':return res(I,'空授权和 view 已拒绝。未能在该方向复建原受限模式未知且无 Worker 的首败条件，模拟已覆盖。',L('rnone'+pair)+' '+L('rsee'+pair)+' '+single('rc2-terminal'),sc)
 if k=='I04':return res(F,'安全停止已核。实际只读业务未启动，无法读回哨兵和实测工具拒写。',L('localonly')+' '+L('cblocked')+' '+ro,ur2)
 if k=='Y05':return res(F,'两组两步计划均未登记，无法查询或整组停止。迟到事件及正常终止流程仍受阻。',L('plans')+' '+ev('plans.tsv')+(' '+m+'plan1/BLPREAL1Sent.json' if device=='M' else ''),b02,layer='真机 · 两组 RPC'+(' 和 Web' if device=='M' else ''))
 if k=='Y06':return res(B,'两方向普通概念、否定和陈述均未分配项目 Worker，显式任务能绑定。缺两次本机模型回答。',' '.join(L('globals'+device+x) for x in D if x!=device)+' '+L('tri'),env)
 if k=='XA01':
  fx={'W':'localfast','M':'createfast','A':'airfast'}[device];q=log(device,fx);tt=q['check']['tasks'][0];assert tt['status']=='canceled'
  return res(I,str(q['elapsed'])+' ms 即发停止，最终取消，'+('已绑定 Worker。' if tt.get('worker') else '未见绑定 Worker。')+'没有准确定位宿主创建调用前后时点。',L('createfast'),proc,L(fx)+' '+L('creation')+' '+tail)
 if k=='XA02':
  return res(F,'停止指令收到暂时无法停止，原任务随后回复已停止，canceled。'+('真实实例三例。' if real else '独立回环两例。'),(m if real else l)+'stage1/reopened.json '+ev('stop-chains.json'),b01,layer='真机 · Web 建单、RPC 停止' if real else '独立回环根 · Web 引用停止')
 if k=='XA03':return res(F,'独立回环环境两组都显示工具错误，未创建计划。',l+'plan1/BLPSYN1Sent.json '+l+'plan1/index.json',b02)
 if k in ('XA04','XA06','XA07'):
  n={'XA04':'三次独立调用，逆序结束，各挂回原消息一次。','XA06':'峰值 10，11 号无调用且只见停止回复，12 号一次完成。','XA07':'长问未结束时短问已返回。两条各一次完成。'}[k]
  return res(P1,n+'仅为合成文本。',l+'burst1/index.json','',l+'burst2/index.json '+l+'desktop1/open.json '+ev('synthetic-burst.tsv')+' '+l+'events-17979.jsonl')
 if k=='XA05':return res(P1,'UI 离线恢复和同键重试，QAWEAK_42 合成服务端起止各一次，新草稿保留。',l+'weak1/index.json '+l+'weak1/resumed.json '+l+'events-17979.jsonl')
 if k=='XA08':
  nums=[float(t['秒']) for t in lat if t['设备']==device];return res(P1,'三次回执均可追踪，等待中位数 '+str(statistics.median(nums))+' 秒。仅采样完成，等待体验另列优化。',L('postgreet')+' '+ev('greeting-delay.tsv'),ux3,layer='真机 · 本机消息及失败提示时间',cat='重点优化')
 if k=='XA09':
  fail={'W':2,'M':0,'A':1}[device];note={'W':'目录链接 EPERM 和 POSIX 模式断言失败，未证明 ACL 暴露。','A':'Git 版本不识别 --orphan 路径。','M':'全部补充测试通过。'}[device]
  return res(B if fail else P1,f'实跑 {144-fail}/144 通过。'+note,L('rc2sim')+' '+L('simfull'),plat if fail else '',(L('sim4')+' ' if fail else '')+ev('copies.tsv'),cat='平台前提与断言' if fail else '已验证')
 raise ValueError((k,a))
srcset={r['记录'] for r in rows[:orig]}
for r in rows:assert score(r)
assert len(set(r['记录'] for r in rows))==len(rows)
cases=list(dict.fromkeys(r['用例'] for r in rows))
def summary(rs):
 y={s:sum(r['结果']==s for r in rs) for s in states};return dict(总数=len(rs),**y,可判定=y['通过']+y['失败'])
def performance(gp,rs):return [{'方式':z,**summary([r for r in rs if r[gp]==z])} for z in dict.fromkeys(r[gp] for r in rs)]
frozen=[r for r in rows if r['记录'] in srcset];allreal=[r for r in rows if r['方式']=='真机'];partial=[r for r in allreal if r['执行时间']!='未执行']
stats=dict(用例数=len(cases),原用例数=len(set(r['用例'] for r in frozen)),全表=summary(rows),原表=summary(frozen),增补=summary(rows[orig:]),真机=summary(allreal),原表真机=summary([r for r in frozen if r['方式']=='真机']),真机有步骤=len(partial),方式=performance('方式',rows),原方式=performance('方式',frozen),优先级=performance('优先级',rows),每例所有记录均有判定=sum(all(x['结果'] in [P1,F] for x in rows if x['用例']==k) for k in cases),有实测或部分证据的用例=len(set(x['用例'] for x in rows if x['执行时间']!='未执行')))
save('scores',stats);save('matrix',rows);write('RC2-EXECUTION.tsv',rows);print(stats)

