from attest import *
from statistics import median
def wr(f,v):P(f).write_text(v.strip()+'\n')
def ts(f):return list(csv.DictReader(open(f,encoding='utf-8-sig'),delimiter='\t'))
def md(head,rows):
 def clean(t):return str(t).replace('|','／').replace('\n',' ')
 return '| '+' | '.join(head)+' |\n|'+'---|'*len(head)+'\n'+'\n'.join('| '+' | '.join(map(clean,r))+' |' for r in rows)
def link(p,title=None):return '['+(title or p)+']('+p+')'
def timestamp():return dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).strftime('%Y-%m-%d %H:%M')
S=get(O/'scores.json');h=get(O/'hosts.json');data=get(O/'matrix.json');issues=get(O/'issues.json')
t=log('M','recover1')['check']['tasks'][0]
chain={k:v for k,v in t.items() if k in ('id','t','job','source','origin','target','run','turn','worker','project','publisher','created','updated')}
chain.update(first='run/logs/W-s02ui2.json',sent='run/logs/W-s02ui3.json',paused='run/logs/M-uicheck3.json',recovery='run/logs/M-recover1.json',closed='run/logs/M-closed1.json',businessFinal=None)
save('first-route',chain)
assert chain['id'] in str(log('M','closed1'))
metric=['总数','通过','失败','阻塞','证据不足','未测','可判定']
totals=[[v['方式']]+[v[k] for k in metric] for v in S['方式']]+[[a]+[S[n][k] for k in metric] for a,n in [('全部','全表'),('其中 v2','原表'),('其中 v2 真机','原表真机'),('其中增补','增补')]]
save('overview',totals)
old=[
('CB-01','已修，限副本','H07。三平台各 14 项身份丢失、改名、历史保护与恢复续号通过。无实机断电推论。','run/auto/single-v3-identity-loss-1.log'),
('CB-04','已修，限模拟','U08。卡片迟到、并发和重载等 6 项通过。真实审批及全部编辑边界缺证。','run/auto/single-v3-card-delivery-1.log'),
('CB-03','旧提权归因误判，业务仍现','C04、A09、Q08、I04。9 条阻塞任务无 Worker。真实工具只读与新摘要任务的 ID 仍需复测。','run/checks/readonly.tsv'),
('CB-02','已修，限组件与副本','A05。16 项验证合法改名与错误归属拒绝，三机已执行。真实双端归档图形切换未核全。','run/auto/single-v3-archive-entry-1.log'),
('CB-05','重复终答归因误判','I07。回执重试多次，恢复后按键仅一条。真实业务 24 组不据此关闭。','run/checks/maintenance.json'),
('RC1-01','本轮未复现，关闭证据不足','I01。六方向各三轮的主任务均 canceled，未报成功。缺 START 后及真实成功对照。B01 另案。','run/checks/rc1-01.tsv'),
('RC1-02','标识已完整，关闭证据不足','I02。三机默认均为 provider/model，A 初始无项目。未获真实答复。','run/logs/A-resetcycle.json'),
('RC1-03','专项通过，真机证据不足','I03。原受限模式未知分支未原样触发。拒绝授权的样本不能代替。','run/auto/single-rc2-terminal-1.log'),
('RC1-04','仍现','I04。保留安全拒绝。只读审查、顾问和委员会业务未恢复。','tickets/RC2-UR02.md'),
('RC1-05','本轮通过，限 M','I05。默认全量、串行、V3、inbox、history 均各 4 轮，未复现 ENOTEMPTY。保留上轮首败。','run/checks/automation.tsv'),
('RC1-06','证据不足','I06。Air 有离线、重连与重载样本，缺监听释放回基线的完整轨迹。','run/logs/A-resetcycle.json'),
('RC1-07','仍现，优化','I07。单键重试成本见 UX02。','tickets/RC2-UX02.md')]
tab('regression',[dict(历史编号=i,结论=s,备注=n,本轮证据=e) for i,s,n,e in old])
def issueblock(cat):
 return '\n\n'.join(f"**{q['修复优先级']} {link('tickets/'+q['工单号']+'.md',q['工单号'])}　{q['标题']}**　{q['实际与差距']} {q['复现频次']}。建议负责模块为 {q['负责模块']}。"+('' if cat=='未测与阻塞' else ' '+q['修复验收条件']) for q in issues if q['主分类']==cat)
per=ts(O/'delivery24.tsv');parallel=get(O/'parallel6.json');direct=[]
for pair,a,b in direction:
 x=a+'→'+b; slim=[v for v in per if v['方向']==x]
 assert len(slim)==4 and all(v['协商发布方']==v['预期发布方'] and v['脚本START']=='0' and v['实际状态']=='canceled' and v['turnId'] for v in slim)
 assert all(v['发端可见控制结果']=='1' and ((v['执行端可见控制结果']=='1' and v['发端停止回复ID']==v['执行端停止回复ID']) if v['协商发布方']=='executor' else (v['执行端可见控制结果']=='0')) for v in slim)
 tri=next(v for v in parallel if v['方向']==x);assert len(set(z['worker'] for z in tri['workers']))==3 and tri['脚本事件']==0
 direct.append([x,next(j for j in D if j not in pair),'拒绝 / 拒绝','3 / 3 / 0','1 / 1，ID 相同','1 / 0','未完整'])
save('direction-ui',direct)
dates=ts(O/'history6.tsv');deltas=[]
for x,_,_ in direction:
 pass
for d in D:
 def stamp(v):return dt.datetime.fromisoformat(v.replace('Z','+00:00'))
 m=log(d,'fmerged');p=log(d,'fpre');assert len(m['messages'])==9 and len(m['mem'])==3 and len(p['mem'])==1 and not log(d,'gone')['mem'] and not log(d,'merge2')['mem']
 assert all('记忆已变化' in u['error'] for u in log(d,'stale')['errors'])
 assert not any(j[2] for j in m['state']['peers'])
 deltas.append([d,p['at'],m['at'],round((stamp(m['at'])-stamp(p['at'])).total_seconds(),3),len(m['messages']),len(m['mem'])])
save('deltas',deltas)
envnames={'W':'Windows','M':'Mac mini','A':'MacBook Air'}
shut=get(O/'shutdown.json');info=[]
for q in h:
 d=q['端'];info.append([d+' '+envnames[d],q['设备ID'],q['端口'],q['CLI'],q['运行路径'],q['初始运行']+' → '+q['复查'],q['起始消息'],q['起始任务']])
db=collections.Counter(x['主分类'] for x in issues)
blocked=[r for r in data if r['结果'] in ['阻塞','未测','证据不足']]
failures=collections.Counter(q['工单'].split()[0] for q in data if q['结果']=='失败')
note=f"""# Core Bot RC2 全功能验收与开发交接

**未测完。建议暂缓发布。** 本批全量台账已核对，正式清场认证未成立，跨机业务执行与真实模型生成未闭环。分步计划登记在三机失败，主输入没有文件、图片交付入口。停止回执冲突也需修复。

| 项目 | 核对 |
|---|---|
| 批次 | CB-261226-E53E-RC2-QA |
| 唯一获准版本 | {build['build']} |
| 包 | {P(build['zip']).name} |
| SHA-256 | {build['sha256']} |
| 时段 | 2026-12-26 22:00 独立核包，22:40 完成临时传输停用。报告登记于 {timestamp()}，上海时间。原始事件以 UTC 为准。 |
| 角色 | Codex QA 独立执行。交由统筹转 Core Bot 开发，未代签、未外发。 |
| 真机 | 共存测试，三台独立测试实例，官方 Web 由各端本地无头 Chrome 操作。未取原生桌面或真实手机替代结论。 |

[执行工作簿](Core-Bot-Full-QA-RC2.xlsx) · [全量 TSV](RC2-EXECUTION.tsv) · [工单索引](tickets/INDEX.tsv) · [未验证及原因](UNVERIFIED.tsv) · [逐条复测清单](QA-RETEST.tsv) · [下轮重点](RETEST-NEXT.md) · [证据导航](EVIDENCE.md)

## 覆盖与判定

保留 [v2 矩阵](extension/matrix/RC2-EXECUTION-v2.tsv) 170 个用例和 470 条原范围，含原基线 138 例和 344 条。增补 Z02-26 至 29 四个候选测试文件、XA01 至 XA09 九个专题共 20 条。共 **179 个用例、490 条范围**。{S['每例所有记录均有判定']} 个用例的全部范围可判定。每条都有结论，{len(blocked)} 条未获完整结论，详见 UNVERIFIED.tsv。21 条失败按触发条件归并成 5 个问题，另有优化和环境项。

{md(['方式']+metric,totals)}

“可判定”只加通过与失败。**原范围真机完成判定 30/378，含新增后 34/385**。增补通过的三条真机是未登录延迟的取样，不能据此宣称问答成功。原范围 348 条真机未完整，增补后 351 条。执行时间为相应收件、入口或证据落盘时刻。仅前提核对填写未执行。首次证据列包含首样及索引，复跑列保留恢复和补证。引用邻近用例只说明已知边界。

## 安装、隔离与清场 G01–G08

{md(['设备','隔离 serverId','本地端口','Codex','加载路径','初查和复查','初始消息','初始任务'],info)}

核对 [授权登记](prep/approved.json)、[ZIP](run/gate/zip.json)、[实机摘要](run/checks/gates.tsv) 和 [加载状态](run/checks/hosts.json)。三端均独立解压，核包及锁，分别执行 npm ci --omit=dev，重验 64 个运行文件。M 干净源码副本核 111 个文件、105 个源码清单项和 29 个测试文件。W 初次读状态 failed，后续原位置 running，首次原因未明，保留 G05 证据不足。三端都重复初始化 5 次、两次重载、禁用和重启插件，禁用期间 RPC 不可用。

三台均在原系统用户下使用独立临时 HOME、PASEO_HOME、CODEX_HOME。根指针为 prep/M.root、extension/proof/W.root、extension/proof/A.root。以各自 test-home 隔离宿主、数据及 history-v3。未使用正式组、个人登录或日常插件。没有清理或复制个人聊天、历史、账号凭据。新根首启没有旧任务与消息，A 在首链前保留零项目，之后才登记本批项目。没有完成专用用户或快照的旧环境备份恢复清场，正式 G01–G03 阻塞。G06、G07 的完整旧标记及回流基线不足，G08 缺同一宿主真实模型。全表真实记录均单列正式与共存结论。

## 给产品负责人的直接回答

### 本机问答、连续输入与并行

**未完整。** W、M、A 在真实官方 Web 同窗逐条提交 hi、你好、糯米好，九次分别清空聚焦并独立收到失败提示。实际成功 AI 终答为零。每端另做 11 次快速输入，三端 11 号都有停止回复。M 首次界面定位共享内容时错选，已按 ID 补停 M 的 11 号。12 号在 W、M 为中断提示，A 为失败提示。[原始收件摘要](run/checks/real-cap.tsv) 与 [问候时序](run/checks/greeting-delay.tsv)。

真实受限 CLI 对 **同宿主真实模型** 未完成，三端独立登录状态均为未登录。三端 **真实二进制加随包合成响应** 握手完成。**模拟** 完成已覆盖分支，未覆盖版本不兼容、超时和异常退出全部组合，Y03 不作完整通过。[握手最小记录](run/checks/handshake.tsv) 仅保留版本、阶段及拒因，不保存登录信息。

M 另建无登录根，独立 Web 端口 17972 和回环 17979。真实 CLI 对合成 SSE 的前三问逆序完成且各挂回一次。长问先起、短问先回。峰值 10，11 号取消后调用数 0、停止回复 1，12 号一次完成。断线重试 QAWEAK_42 仅一次服务调用。只证应用链路，不能证明 AI 语义、真实长答或项目并发。[合成收件 17 条](run/checks/synthetic-burst.tsv) · [合成事件](run/synthetic/events-17979.jsonl) · [断网及重试](run/synthetic/weak1/index.json)。

### 六方向、本机 CLI 及唯一终答

**六方向均未完整。** 设备代号同上。第三机停用仅指该轮本批直连和共享链路。控制权限定三个授权项目。下表最后两列份数分别为发起端与执行端看见的**取消结果**。D02、D04 均未到达应在 START 后断线的时点。

{md(['方向','隔离第三机','空授权 / view 派发','Worker / turn / START','D01、D02 执行端发布','D03、D04 发起端领取','业务'],direct)}

[六方向原请求、Worker 和补充 ID](run/checks/parallel6.json) · [24 组逐键对账](run/checks/delivery24.tsv)。D01–D04 各六方向，组合键 originServerId + taskId + runId 均唯一，24 个任务都有 Worker 和 turn，最终均为测试控制取消。12 组执行端发布两端各一条同 ID，12 组发起端领取只有发起端一条。**成功业务终答可核验 0/24，业务丢失与重复率未知**。三次独立 Worker ID 不能证明真实脚本有交集，第四条补充未在首轮成功后证明独立轮次。18 次同目录排队及停止未见假成功。未证明写入区间、真实别名和跨版本互斥，P07、P10 仍阻塞。

首链 W→M，A 隔离。首次含“不改”语义走安全拒绝。普通任务标记 RC2S02WM2，W 的默认模型在 M 不可用。M 选择 gpt-6.2-sol 后原任务绑定 Worker。原消息 {t['source']}，taskId 与 runId 均为 {t['id']}，Worker {t['worker']}，turn {t['turn']}。未见脚本 START，控制停止。详见 [首链](run/checks/first-route.json) 和 [UX01](tickets/RC2-UX01.md)。三机本地有创建后即停记录，W、M 已绑定，A 未见绑定。无法定位到精确的宿主创建调用前后边界，XA01 未判过。

### 历史、共同记忆与接续

**文件同步和管理检索通过所测范围，跨机智能接续未完整。** 隔离测试转发器限测试组 history-v3 的配对增量文件。真实设备间直接传输，文件阶段关闭对端 RPC，未通过第三机代转。传输是本批测试设施，未证明现成日常同步配置或普通用户首次设置体验。三台各自两条消息和一项偏好，同步后每端看到九条用户消息、三条偏好。相同正文和顺序摘要，单机序号连续，无缺口、重复及悬空引用。恢复双通道后再次收敛。六方向文件逐对断第三端、刻意错序重启及中继授权 M09 未测全。

{md(['设备','未合并采样 UTC','合并后采样 UTC','两次观察间隔秒','用户消息','偏好'],deltas)}

这里的间隔是同端观察窗口，不等于单条传输耗时。W 时钟与其他设备相差约 11 秒，未改设备时间。按 ID 及同端时序复核。[分页与序号](run/checks/convergence.tsv) · [六方向每阶段偏好](run/checks/history6.tsv)。修订后各端只检出新值，过期写入被拒。离线遗忘并重连后均检索不到，保留历史正文。A 的同名项目检索可区分 W/M。真实盲问无 AI 回复，S07、S08、M11、X17、Y07 未完整。无法判定跨机记住、复述、继续上轮均已满足。
"""
note+=f"""
### 主输入、右栏、审批与其他模块

- **主输入**。候选入口与组件检查见 [调用定位](run/checks/entry.tsv) 和 [静态核对](run/checks/static.json)。主窗使用 TextInput 和 sendMessageRpc，未见旧开关、原生排队或 DOM 测量回退。三端官方 Web 有单输入、换行、聚焦和草稿证据。X01 的完整运行调用栈、逐次宿主队列观测尚缺。三端带参 /corebot 在另一会话触发，原主窗草稿不变。无参、重开和真实回答未全证。
- **右栏与待办**。观察过名称与入口、离线重试、重开和任务状态。未取得每一时刻跨端实跑数量、手改名、跳转、审批消退与用户独立体验的完整证据。R01–R04、T06、F04、X14 不作完整通过。重试时三端新草稿保留，每端一个弱网测试问题返回一个失败提示。
- **权限和计划**。空授权及 view 未放行派发，control 后见指定目标 Worker。未穷尽每级每种控制，未触发真实双端许可竞答。三机各三条只读阻塞任务无 Worker，12 个项目哨兵复查与前值相同，零非准备脚本事件。阻止不安全启动已验证，业务仍不可用。Q08 缺真实新任务 ID 的执行工具证据。计划登记失败使组内取消、后继推进及迟到审批无法建立有效对照。
- **模型与回归**。W→M 的兼容性暂停和三处登录缺失是两个条件。未完成真实额度恢复、跨提供方交接、委员会共识、顾问、长答全文、历史旧版退回、真实双端归档入口和真机断电。设置改写和复原有记录，全部预设组合、通知与归档时长枚举缺证。
- **附件与语音**。三端 Web 回形针仅有说明，未能实发文件、PNG 或 JPEG。独立录音入口缺失。系统键盘听写、真实麦克风、中文候选态和真手机均未测。交付文档将上传、听写提交列为 SDK 0.22.4 限制，属技术依赖说明，不推断所有实现不可行。

## 全量自动化、模拟与副本

在 M 的独立全依赖候选源码上执行 npm ci、类型检查、差异及文件核对。29 个 test.mjs 文件共 402 个子测试，默认与串行全量均各跑 4 轮，均 402/402，无取消、跳过或待办。V3 87、QA2 与编排串行 145、边界与记忆 27、RC2 专项 89，均通过，不叠加总数。Z02-26 至 29 分别是 rc2-cli、rc2-composer、rc2-inbox、rc2-terminal。模拟只在断言覆盖全部所判条件时记通过，不能据单测名称将所有回放行标绿。

[全量及专项运行](run/checks/automation.tsv) · [逐文件结果](run/checks/test-files.tsv) · [每条自动化断言](run/checks/tests.json) · [独立 QA 索引差异](run/checks/checkout.json) · [三端独立副本](run/checks/copies.tsv)

三台副本 9 个针对性文件均各 84/84。另 10 个补充文件，W 142/144，M 144/144，A 143/144。W 的 v3-inbox 第 2 项目录链接 EPERM、qa2-pause-write 第 5 项模式 0666 对 0600，A 的 v3-inbox 第 6 项 Git 2.39.5 不识别 --orphan。W/A 复跑两文件仍各有 2/1 个异常。断言与平台边界交由 ENV-PLATFORM 复核，并未证实数据泄露。首批仅生产依赖缺测试模块、Windows 安装超时和 Air 控制端等待超时均保留，后用独立全依赖副本补测。

## 一　功能缺陷

{issueblock('功能缺陷')}

## 二　未达要求

{issueblock('未达要求')}

## 三　重点优化

{issueblock('重点优化')}

## 四　环境、未测和证据不足

按 [未验证清单](UNVERIFIED.tsv) 逐条分派。每条含优先级、环境、可执行步骤、预期、实际、证据、责任模块、解除条件与复验标准。工单索引包含 {len(issues)} 项，含技术依赖和跨记录的环境事项。一次失败可关联其他回归，合计以执行编号去重。

**16 条完全未测**。U03 未做未读滚动与主题组合，M02 未做宿主结果过滤，M03 未做真实多语言与日期边界，R04 未做运行中手动会话对照，A06 未做临时切换和保留复开，各三端。F04 缺无指导独立体验者。其他阻塞或缺证含部分尝试，具体缺口看实际栏。

{issueblock('未测与阻塞')}

{issueblock('技术依赖')}

## 旧工单与首次失败

{md(['工单','处置','核对结果','本轮证据'],[[i,s,n,link(e,'记录')] for i,s,n,e in old])}

上轮原件在同级 CB-261226-E53E-RC1-QA-2015 目录，仅用来比对原判。旧结论和开发结果未作为本轮通过证据。W 注册首态、误选共享消息、初始化回环、生成测试输入失误、首批依赖和平台差异保留在本地，仅按有效样本判定。详见 [首次与补证](EVIDENCE.md)。

## 收尾、交接和放行标准

三端末次核对本地任务快照分别有 W 39、M 48、A 38 条取消记录，可能跨设备重复，不能相加作为业务次数。三端均零在途问答、零待批、临时控制授权为空，设置已复原。独立测试对端每端禁用两个，临时文件和 RPC 传输已停，W 持有的测试终端关闭，单独 M 合成 daemon 及回环监听均已关闭。[收尾证据](run/checks/shutdown.json) · [端口](run/logs/loop-close.log)

按最新要求保留三处测试根、临时项目、隔离实例、测试脚本、登录入口和复现材料。三台独立宿主维持本机回环，未停日常 daemon。未读、复制或导出凭据，未变更个人文件、正式授权、同步组、日常插件、产品或已封存候选。无委派、提交、推送或外发。下轮由统筹单独核准候选包后另立目录，保留这批只读证据。

**暂缓发布**。优先 B02、UR01a，随后 B01、UR01b、UR02。真实模型、三机业务执行与交付唯一性、原生设备交互、审批和正式隔离门槛未满足，修复后仍须同向、反向及相邻全回归。未获得新包结论。交接对象为 Core Bot 统筹与开发负责人，修复构建、复测日期及接收确认待登记。
"""
wr('QA_DEV_HANDOFF.md',note)
save('criteria',[
 dict(name='三机获准包一致，后续均为 running',status='passed'),
 dict(name='正式独立用户或快照，G01–G08 全部成立',status='blocked'),
 dict(name='三机真实二进制与合成响应握手',status='passed'),
 dict(name='真实同宿主模型、脚本交集、跨机盲答和 24 组业务终答',status='blocked'),
 dict(name='文件阶段三机收敛，更正、旧版拒绝和遗忘',status='passed'),
 dict(name='只读不可证时拒绝启动且哨兵不变',status='passed'),
 dict(name='真实手机、系统键盘听写和物理中文候选态',status='untested')])
save('summary-cards',[dict(label=x,n=S['全表'][x]) for x in metric])
save('follow',[dict(title=q['工单号']+'　'+q['标题'],detail=q['实际与差距'],value=q['修复优先级']) for q in issues if q['主分类']=='重点优化'])
save('provenance',[dict(name=q['端']+' · '+envnames[q['端']],status='passed',facts={'device':q['设备ID'],'build':build['build'],'sha':build['sha256']}) for q in h])
print(len(note),len(issues),failures)

