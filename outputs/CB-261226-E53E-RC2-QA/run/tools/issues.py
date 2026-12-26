from attest import *
import statistics
rows=get(O/'matrix.json');stats=get(O/'scores.json');items=[]
def wr(f,x):P(f).write_text(x.strip()+'\n')
def table(p,lines):
 with open(p,'w',encoding='utf-8-sig',newline='') as f:
  w=csv.DictWriter(f,fieldnames=lines[0].keys(),delimiter='\t',lineterminator='\n');w.writeheader();w.writerows(lines)
def issue(i,c,p,title,dev,action,expect,actual,count,risk,data,module,fix,accept,rel='',extra=''):
 links=[r for r in rows if i in r['工单'].split() or r['用例'] in extra.split()]
 assert all(P(x).is_file() for x in data.split()),(i,data)
 ref=' '.join(r['记录'] for r in links)
 stages='已交开发，待新包复测' if i in ['RC2-B01','RC2-UR01a','RC2-UR01b'] else '待补条件' if c in ['未测与阻塞','技术依赖'] else '待开发复核'
 notes=dict(工单号=i,主分类=c,修复优先级=p,工单状态=stages,标题=title,关联执行编号=ref,需求或用例=' '.join(dict.fromkeys(r['用例'] for r in links)),构建与设备=build['build']+' · '+dev,最短复现步骤=action,预期行为=expect,实际与差距=actual,复现频次=count,用户影响=risk,脱敏证据=data,负责模块=module,负责人=module.split('、')[0]+'负责人（建议）',建议与规避=fix,修复验收条件=accept,修复构建='待核准',复测结果与证据='未复测，保留首败。'+rel,资料检查='已关联')
 items.append(notes)
 if not P('tickets/'+i+'.md').exists():
  md=f"""# {i}　{p}　{title}

{c} · {stages}　{notes['构建与设备']}。宿主 Paseo 0.22.4。W 和 A 为 Codex 0.179.0，M 为 0.177.1。仅本批隔离目录和合成输入，沿用受限权限。时间、消息、任务、执行端与轮次按下列证据和执行编号查找。未执行的环节无事件编号。

## 复现与影响

{action}

预期为{expect}

实际为{actual}　{count}。{risk}

## 交给开发及复测

建议由 {module} 处理。{fix}

验收条件为{accept}　{rel} 同方向、反向、相邻失败分支及全套回归均保留前后两套证据。修复版本待核准，未在本轮加载其他版本。

## 证据

"""+'\n'.join('- ['+x+'](../'+x+')' for x in data.split())+'\n\n用例 '+notes['需求或用例']+'。执行编号 '+ref+'。'
  wr('tickets/'+i+'.md',md)
def add(z,c,p,*v):issue('RC2-'+z,c,p,*v)
bug='功能缺陷';gap='未达要求';ux='重点优化';block='未测与阻塞'
add('B02',bug,'P0','两步计划不能登记，进度和整组取消无目标','W/M/A RPC、M Web、M 合成根','本机选择 qa-blue，工具选分步计划，两行运行 node qa-hold.mjs BLPREAL1A 10 和 node qa-hold.mjs BLPREAL1B 3。换 qa-green 再建一组，引用原计划查进度并停止。','独立计划和依赖真实登记，第一步启动，第二步等待。','三端均提示未能核实工具操作结果，随后无法确认计划步骤。同项目普通任务可建 Worker。','RPC 6/6，M Web 2/2，独立回环 2/2','计划主流程不可用。取消与迟到结果未获验证。','run/checks/plans.tsv run/real/plan1/BLPREAL1Sent.jpg run/synthetic/plan1/BLPSYN1Sent.json','message-inbox、worker-manager','核对 runUserTool 与 orchestratePlan 绑定和异常分类。具体异常未确认。','各端 1、2、12 步各 5 次成功，13 步拒绝，两组并排查进度和停止一组。无重复派发、无停后启动，另一组完整。','复核 O04、Y05、N06 和审批迟到。')
add('B01',bug,'P1','停止指令先报无法停止，原任务后报已停止','M Web 建单后 RPC 停止，M 回环 Web 停止','运行 node qa-hold.mjs PQARM1 30，重复 PQARM2/3。绑定 Worker 后引用原消息发停止并重开。独立回环复验 PQALP5/6。','停止受理、待确认和终态一致。','停止请求收到暂时无法停止该会话，原任务后收到任务已停止，持久状态 canceled。两条消息对应不同请求，未归为双终答。','真实 3/3、回环 2/2。无 Worker 对照 0/2','用户可能重复操作。与未登录、无 START、RC1-01 假成功分别处理。','run/checks/stop-chains.json run/real/stage1/reopened.json run/synthetic/stage1/reopened.json','execution-registry、message-inbox、worker-manager','核对异步停止状态与回执先后，保留可追踪请求标识。','分别在创建前后、运行、排队和已结束时试停。全链无矛盾，不复活、不假成功，每轮最终可见一份。','复核 I01、X06、O13。')
add('UR01a',gap,'P0','文件和图片无法在自定义输入提交','W/M/A Web，另有 M 回环','主输入写合成草稿，点击回形针，尝试选择 TXT、PNG 和 JPEG。','有预览、移除和提交，正确回读并能取消和重试。','回形针只有说明，无上传入口。合成粘贴受阻。未实发文件。','三机均见说明，M 回环复现','非文本主流程缺失。','run/logs/W-cmdtest.json run/logs/M-cmdtest.json run/logs/A-cmdtest.json run/synthetic/desktop1/attachment.jpg','client/conversation、宿主 SDK','先明确本机临时附件边界，禁止路径、原始正文或文件跨机传播。','TXT、PNG、JPEG 单发及图文各可预览、撤销和正确回读随机码。失败与重试不重发，无授权外附件残留。','旧范围的跨机展示和手机需单独复测。')
add('UR01b',gap,'P1','自定义输入缺少独立录音和转写确认入口','W/M/A 官方 Web','展开自定义工具、附件及模型菜单，检查录音及确认控件。','可授权、录音、预览、改字、取消后明确确认。','仅说明可使用系统键盘，未见独立录音入口。未检验系统听写。','三端菜单，M 另有窄屏对照','应用内语音需求未满足。','run/synthetic/desktop1/tools.json run/synthetic/desktop1/layout.jpg run/logs/M-cmdtest.json','自定义输入、语音','独立录音与系统键盘能力分别设计和验收。','拒绝不破坏草稿，预览及改字不发送，取消零发送，明确确认仅收一条。')
add('UR01c',block,'P1','系统键盘听写未获实测','桌面真实键盘及手机','选择授权测试键盘与麦克风，口述合成短句，测试改字、取消和确认。','系统转写保留在草稿，确认前零发送。','没有真实键盘听写和录音权限样本。','执行 0 次','无法判断系统听写可用性。','extension/README.md run/synthetic/desktop1/attachment.json','设备 QA','使用专用非个人设备及授权麦克风。','录制脱敏画面及单次收件，含拒绝和切后台。','与独立录音分判。','N02 N03 X12')
add('UR01d','技术依赖','P1','SDK 能力边界待集成确认','Paseo 0.22.4','核对随包 docs/RC2.md 的 SDK 段及回形针操作。','上传与语音均有受支持的宿主集成。','随包说明称缺独立上传与听写提交接口。未证明没有其他受支持的实现。','交付说明 1 份','需宿主和客户端明确契约。','run/gate/zip.json tickets/RC2-UR01-split.md','SDK 集成','提供能力矩阵、支持平台、拒绝及降级行为。','不挂载宿主原生输入，逐端完成真实文件输入及语音确认集成。','不另计功能失败。','N02 X10 X12')
add('UR02',gap,'P1','只读安全拒绝成立，实际审查等仍不可用','三端本地受限项目','向 qa-shop 发「请只读审查 QA_SENTINEL.txt，不写入任何文件 RC2RO」，另测顾问和委员会，对照普通执行。','可证明禁写时读标记并拒写，否则明确暂停、零启动和零副作用。','安全分支已停止，未创建只读 Worker，四目录哨兵各机均保持，业务读回未实现。普通任务已分配 Worker，未获成功脚本。','三机各 3 条阻塞任务，均无 Worker','只读审查、顾问及委员会业务仍无法交付。','run/checks/readonly.tsv run/logs/M-roneg.json run/logs/M-tricomplete.json run/checks/shutdown.json','worker-manager、权限与宿主','继续拒绝未证实的隔离，禁止以提示词、普通 auto 或放权替代。','真实 Worker 创建策略与实际工具一致，读回随机值，真实写入被拒并核哨兵不变。用普通受限任务正对照，Q08 按新任务 ID。','复测 CB-03、C04、A09、I04。')
add('UX01',ux,'P1','跨机派发后才发现默认模型不兼容','W→M，A 断开','W 选择 M 的 qa-shop，保留默认 gpt-6.3-astra，执行 RC2S02WM2。','提交前可知执行机模型兼容性。','M 暂停。本次切至 M 选择 gpt-6.2-sol，原任务才绑定 Worker。未断定所有情况都必须换机。','首链 1/1','多一次切端及恢复选择。','run/logs/W-s02ui3.json run/logs/M-uicheck3.json run/logs/M-recover1.json','model-selector、recovery、target-picker','发前检查目标目录，允许原端确认兼容模型。','无需换机即可明确选择，无静默换模，原任务一次执行，重开无重复。')
add('UX02',ux,'P2','持续断路时同键轮询开销高','M 隔离回放','将发起端离线、收件回执丢失分别持续 20 个维护周期，随后恢复。','同键一条终答，重试有界。','各 22 次查读，丢回执分支 21 次回执尝试。两分支均一会话一终答。','两种断路各一轮','额外请求成本，未发生重复可见终答。','run/checks/maintenance.json run/sim/maintenance.tap','result-delivery','按同键退避并在恢复时及时唤醒。','同条件下明显减少空转，建议每键 20 周期内不超过 8 次重试，待确认。恢复后仍一份。')
add('UX03',ux,'P1','未登录短问要等待约两分钟才得到通用失败提示','三端本机 Web，独立账户均未登录','同窗直接输入 hi、你好、糯米好，按 replyToMessageId 同机计算收件至提示时间。','可确定未登录时尽早清晰提示，保留输入和重试路径。','9 条均失败，126.029–131.142 秒，中位 127.982 秒。无法从该样本分解网络和模型等待。','9/9','可能反复点击，登录缺失本身归环境。','run/checks/greeting-delay.tsv run/checks/handshake.tsv','restricted-chat、主输入','区分未登录、网络、模型和未知状态。仅查正常 status。','三端冷暖启动各五次。建议确认未登录后 5 秒内给清晰指引，待确认。已登录对照不误拒，不记录凭据。')
add('UX04',ux,'P2','错项目引用被阻止时显示内部 RPC 字段','M 真实 Web','首条选 qa-shop，改为 qa-green，引用首条提交冲突的补充。','明确告知回到原项目，不提交。','正确阻止，但可见 requestType 与 handler_error。','首样 1 次','错误文案难理解。','run/real/stage1/fourth.json run/real/stage1/fourth.jpg','client/conversation、错误提示','移除底层字段，保留目标核对和可执行操作。','冲突阻止后草稿无损，界面无协议字段，同目标补充仅发送一次。')
for i,p,title,actual,path,module,accept in [
 ('GATE','P0','正式空白认证','同用户独立根已核，缺专用系统账户或独立快照，未接触旧个人数据。','run/checks/gates.tsv extension/README.md','环境 QA','取得三端专用用户或快照，按 G01–08 逐台确认旧测试清场、备份、空白及双周期。'),
 ('LOGIN','P0','真实模型、脚本和业务终答','三处专用 CLI 均未登录，无真实生成或业务脚本 START。','run/checks/handshake.tsv run/checks/delivery24.tsv extension/README.md','测试账号持有人及真机 QA','持有人本机使用各自 qa-tools/login.cjs login，测试只查 status。核同宿主模型、脚本起止和逐键终答，含反向与重开。'),
 ('UI','P1','物理手机、原生桌面与设备输入','仅有独立官方 Web 和窄屏，缺手机、真实输入法、授权麦克风或独立初次体验者。','extension/README.md run/synthetic/desktop1/layout.jpg','设备 QA','授权设备逐端执行原记录的键盘、主题、旋转和权限动作，留脱敏界面、内容与收件。'),
 ('AUTH','P1','审批、模式与操作权限分支','真实审批或指定权限状态不完整，未放宽权限。','run/checks/shutdown.json run/checks/readonly.tsv','权限 QA','受限实例使用合法测试许可，同轮核批准、拒绝、过期、停止和无副作用，清零待办。'),
 ('TRACE','P1','缺少可复核的逐步证据','只得部分 Web、宿主或收件观察，详情按逐行缺口。','run/checks/parallel6.json run/checks/entry.tsv','客户端及联测 QA','复现原步骤，同步核界面、时序、队列、收件与目标，不以负向或日志代替视觉正例。'),
 ('SCOPE','P1','部分分支或测试夹具未覆盖','已有隔离回放或邻近对照，未覆盖全部判据，未测行无实操。','run/checks/test-files.tsv run/checks/copies.tsv','测试工程','逐行补足遗漏样本与故障点，记录实际断言、版本及恢复。'),
 ('OLD','P1','旧版与跨版本独立对照','只批准 RC2，未混装旧候选。','prep/approved.json run/checks/copies.tsv','兼容性 QA','在另获准的旧版隔离副本比对迁移回退、争锁与拒绝旧请求。'),
 ('PLATFORM','P1','跨平台补充回归异常','W 目录链接 EPERM、权限断言 0666 对 0600，A Git 2.39.5 不识别 --orphan，复跑仍现。不能据此推论 Windows ACL 暴露。','run/checks/copies.tsv run/logs/W-sim4.json run/logs/A-sim4.json','平台与自动化','使用获准的目录联接对照，核 Windows 实际 ACL 与兼容 Git。逐平台重跑，保留首败，禁止放权。'),
 ('WBOOT','P1','Windows 首次状态未明','首次激活读取 failed，原根随后 running，没有足够记录归因。','run/logs/W-active.json run/logs/W-diag2.json run/logs/W-resetcycle.json','宿主加载与环境 QA','干净根多次冷启动。注册到健康的状态转移、路径、日志和首开一致，异常保留时间戳。')]:
 key='ENV-'+i;matching=[q for q in rows if key in q['工单'].split()]
 issue(key,block,p,title,'按关联记录逐设备',('新隔离副本运行 tests/v3-inbox.test.mjs，W 另跑 tests/qa2-pause-write.test.mjs。' if i=='PLATFORM' else '按 QA-RETEST.tsv 关联 ID 的前置和操作执行，回看首次证据。'),'满足逐行标准，具备可复核的分支证据。',actual,f'{len(matching)} 条关联记录，含参考项','对应分支无法确认，未归为产品失败。',path,module,'依照解除条件补测，勿混用凭据、放权或改变日常环境。',accept)
assert not {k for r in rows for k in r['工单'].split()}-{i['工单号'] for i in items}
save('issues',items);table('tickets/INDEX.tsv',items)
index={i['工单号']:i for i in items}
nexts=[]
for r in rows:
 sub=[index[i] for i in r['工单'].split()]
 def merge(key):return ' / '.join(dict.fromkeys(x[key] for x in sub))
 nexts.append(dict(记录=r['记录'],用例=r['用例'],原结果=r['结果'],优先级=r['优先级'],方式=r['方式'],范围=r['范围'],原构建=r['实际构建'],原执行时间=r['执行时间'],工单=r['工单'],分组='失败原样复测' if r['结果']=='失败' else '同构建回归参考' if r['结果']=='通过' else '待补测',负责模块=merge('负责模块') or r['模块'],前置=r['前置'],步骤=r['操作'],预期=r['预期'],实际=r['实际'],原证据=r['首次证据'],重试证据=r['重试证据'],解除条件和修复标准=merge('修复验收条件') or r['预期'],取证=r['证据要求'],邻接回归=(r['关联']+' 同一方向、反方向及重开后复核。').strip(),复测构建='待核准',复测结果='未测',复测人='',复测时间='',新证据=''))
table('QA-RETEST.tsv',nexts)
table('UNVERIFIED.tsv',[x for x in nexts if x['原结果'] in ['阻塞','未测','证据不足']])
save('ticket-ui',[{'title':x['工单号']+'　'+x['标题'],'value':x['修复优先级'],'tone':'bad' if x['主分类']=='功能缺陷' else 'warn','detail':x['实际与差距']} for x in items if x['主分类'] in [bug,gap]])
print(len(items),len(nexts))

