"""Build RC2 test worksheets from the frozen QA archive, never from a development checkout."""
from pathlib import Path
import json, csv, io, re
from collections import Counter,defaultdict
Q=Path(__file__).resolve().parents[1]
OLD=Q.parent/'CB-261226-E53E-RC1-QA-2015'
M=Q/'matrix'
def data(p):return json.loads(p.read_text(encoding='utf-8-sig'))
def tsv(p):return list(csv.DictReader(p.open(encoding='utf-8-sig'),delimiter='\t'))
def export(name,rows):
    with (M/(name+'.tsv')).open('x',encoding='utf-8-sig',newline='') as f:
        w=csv.DictWriter(f,fieldnames=list(rows[0]),delimiter='\t',lineterminator='\n')
        w.writeheader()
        w.writerows(rows)
def save(name,obj):(M/(name+'.json')).open('x',encoding='utf-8').write(json.dumps(obj,indent=2,ensure_ascii=False)+'\n')
base=tsv(OLD/'evidence/baseline/QA-RETEST.tsv')
tickets=tsv(OLD/'tickets/INDEX.tsv')
byrid=defaultdict(list)
for t in tickets:
    for rid in re.findall(r'[A-Z]\d\d-\d\d',t['执行记录']):byrid[rid].append(t['编号'])
cases=[];delta=[];adj={}
def change(c,**values):adj[c]=values
change('G04',title='仅使用统筹确认路径和 SHA-256 的 RC2',pre='统筹已明确授权唯一 RC2 包路径、包名和 SHA-256，三端独立，已核对随包清单。')
change('G05',action='独立空运行副本逐台校验 ZIP、锁文件和 runtime.sha256，npm ci --omit=dev，复核锁和运行文件。只在测试宿主注册，核对实际加载路径、进程、独立 ID、版本、日志、界面与指纹。')
change('G08',action='三端按同一干净环境验证 CLI 登录、受限本机应答及宿主真实模型回复。记录默认设置，主聊天直接使用唯一自定义输入。核 W/M 同名不同 ID 和随机标记，项目授权最小化，A 不注册项目。',expected='三端宿主回复可追溯，W/M 互访仅限已准项目，A 无项目可聊天。不存在输入方式开关。仅独立 CLI 可用不算通过。',required='默认 UI、目标和授权快照、同环境登录码、模型及实际回复轮次')
change('S01',title='本机真实 CLI 与唯一自定义主输入',action='在 W、M 各自本地 Core Bot 首开直接发「原样回复 LOCAL-本机代号-批次」。核本机 CLI 实际回复和执行端。重载后查对端项目。',expected='两端各自本机真实应答且各一次，默认唯一输入，无入口切换、宿主排队或重放，可定位对端项目。',required='指纹、入口录像、两端本机 CLI 轮次与消息 ID')
change('S07',action='源机用主聊天保存随机全局偏好，记录工具回执。目标机在早已打开的无项目窗口盲问，再用本机测试 CLI 单独检索对照，提问不含答案。',expected='两条路径均准确给出新随机前缀，原窗口可见原话，无人工重开或管理同步。仅搜索命中不算通过。')
change('L01',action='从只看侧栏到命令中心和侧栏反复打开 5 次。直接用主聊天发闲聊，核模型标识、真实回复。重载后比对工作区、项目与会话 ID。')
change('L03',action='记录默认值。仅在一端更改测试接续授权、工作区模式、预设及通知，重开并查另一端。恢复默认，检查主输入。',expected='修改仅本机持久化。恢复不清历史、不改目录，授权回到默认拒绝，主输入始终唯一、无需启用。复原临时测试配置。')
change('L06',action='从自定义主输入逐一用 implement、bugfix、investigate、review，核对任务提示及预设，切换 directory、worktree 复查实际路径。')
change('U06',expected='宽窄屏、键盘弹出和收起、横竖屏与详情切换均无遮挡，返回保留草稿，发送可达且只有一个自定义主输入。')
change('U07',title='主聊天和 Worker 同时汇报',pre='用主聊天派发任务一，记录来源，再独立发闲聊二。',action='使终报与闲聊应答接近，定向补充一次。核对确认、终答、引用、任务链接和后端时间线，不复用宿主输入。')
change('U09',title='异常合批与插话的隔离回放',required='回放事件顺序、规范消息 ID、共享字段。只作兼容回归，不能替代真实连发。')
change('T05',action='在主聊天向该项目派发六个带不同编号的无写入小任务。再于不同工作树各运行一项。核对核心标签与实际项目。')
change('P05',title='长终答与独立短问分别交付',pre='主聊天有长问在途，另有获准受限模式、空闲名额和不同目录。',action='并行发长回复样例、独立短问及项目任务。保存执行端原文，分别从聊天和获准另一端复制比较。暂停首轮后复测 S07 本机检索。',expected='首尾、全文及长度均一致，无 900 字截断，每轮独立一次。长答前短答可见且项目已 START，检索不唤醒暂停轮。')
change('P10',title='独立后台任务和主聊天对同一目录互斥',pre='仅限临时仓库，两路指向同一物理目录。旧版兼容另需获准的隔离对照宿主，不可擅自装旧包。',action='已授权宿主后台任务 OLD 真正 START 后从自定义主输入发 NEW，再调换顺序。另按原范围复核跨版本争锁，缺隔离对照时该分支阻塞。',expected='第二个写任务不能重叠，排队或动工前明确拦截。别名不能绕开互斥。不能以不同目录或单版本代替跨版本证据。',required='两路版本、真实目录标识、双向脚本区间、跨版本条件')
change('C04',pre='仅限测试项目，使用当前获准受限模式，在主聊天直接发起。不得增加权限。',expected='真实 Worker 不能证明禁写时明确暂停，零启动、零写入，并单列只读业务不可用。能核验时必须读出标记且实际拒写。无可核验模式须拒绝，受限普通任务作正对照。不得转到其他输入或提权。',required='Worker 创建权限、实际工具拒写、哨兵前后摘要或零启动证明、独立普通对照')
change('N01',title='唯一自定义输入保留草稿和附件',pre='主聊天已有未发草稿和小附件。',action='切详情、项目和主机再返回，重载并重开，分别发送带不同标记文本。查输入组件及主机入队事件。',expected='全程唯一自定义输入，没有开关或转交入口，草稿及附件不静默丢失、不串项目，各发送一次，无主聊天宿主入队。',required='操作前后 UI、草稿和附件摘要、目标、请求和收件 ID')
change('N02',pre='专用设备已有听写授权，准备含随机码的非敏感附件、测试图和两种获准模型。',action='仅用主输入上传文件及图片，核真实内容回读。听写一句，校对后确认发送，再切换模型发新请求。',expected='文件和图内随机码正确，听写确认前零发送、确认后一次。所选模型只对新轮生效，无宿主输入回退。')
change('N04',pre='自定义输入有目标、引用和草稿，在同一隔离宿主的另一测试会话触发命令。',action='依次从正式命令入口执行 /corebot 和 /corebot 本次验收偏好是什么。重载后再测。',expected='无参数仅打开，带参进入自定义主聊天且仅一次。不夹带目标、草稿或旧引用，旧内容仍可编辑。')
change('N05',pre='无项目、无匹配记忆、无引用，真实模型可用。',action='在主聊天依次发「请写两句春天的短诗」「修改配置文件」，再独立发新的写诗问题。',expected='闲聊各自真实回复，写请求须先澄清目标，无项目写入，不因无项目回退其他输入。')
change('N06',pre='从主聊天发起隔离两步依赖 U→V，W 发起、M 执行 U、A 观察。')
change('N08',title='重载和重开后保留在途结果',action='记录在途任务与回执，收起主聊天、重开及重载，待完成核对结果。发一条独立消息并查看旧引用。',expected='唯一输入持续可用，原任务和领取状态可查，原链接仍可读。没有重放或补建第二任务。',required='重载前后消息、任务、轮次 ID、可见终答计数和新消息应答')
change('O01',title='真实后台订阅与重载后汇报',pre='隔离环境支持编排，长任务未完成。',action='从主聊天用 corebot_dispatch_worker 派发，核对 subscribe_agent 成功回执。启动后重载一次，完成时用 corebot_inspect_worker 核对并汇报。')
change('O04',pre='在主聊天准备独立工作区和不同的上游结果标记。')
change('Q08',required='原归档绑定、显式确认、新 taskId 和 runId、Worker 及写入审计。按新任务查询，安全和业务分别判定。')
DIR=['W→M','M→W','W→A','A→W','M→A','A→M']
DESK=['W','M','A']
CLIENT=DESK+['真手机']
ALLUI=CLIENT+['Web 宽屏','Web 窄屏']
def deps(scope,kind,code):
    if kind=='自动化':return '核包后独立源码副本、依赖和运行器'
    if kind=='核对':return '核包后按原前置核对，不代替业务实测'
    if kind=='副本':return '核包后隔离副本及对应系统'
    if kind=='模拟':return '核包后隔离模拟，单列证据'
    flags=[]
    if '手机' in scope:flags.append('PHONE')
    if 'Web' in scope:flags.append('WEB')
    if code.startswith('G') and code not in ('G07','G08'):flags.append('专用账户或快照')
    else:flags.append('G01–G08' if code not in ('G07','G08') else '前序门槛')
    if '三机' in scope or code in ('T02','S02','S03','S08','M11','H02','X15','X16','X17','F05','N06'):flags.append('W/M/A')
    elif not ('手机' in scope and len(scope)<=3) and 'Web' not in scope:flags.append(scope)
    if code not in ('G01','G02','G03','G04','G05','G06','G07'):flags.append('UI＋同环境登录')
    if code in ('H02','H09','X16'):flags.append('仅测试组文件通道')
    if code in ('X12','N02'):flags.append('测试麦克风和模型')
    if code=='F04':flags.append('未看路径的测试员')
    if code in ('P10','D06'):flags.append('兼容隔离对照')
    return '、'.join(flags)
def add(rid,code,priority,kind,scope,title,pre,action,expected,required,module,basis,source,link=''):
    cases.append({'记录':rid,'用例':code,'优先级':priority,'方式':kind,'范围':scope,'场景':title,'模块':module,'前置':pre,'操作':action,'预期':expected,'证据要求':required,'来源':source,'关联':link,'依据':basis,'依赖':deps(scope,kind,code),'准备状态':'待统筹核包','结果':'未测','实际构建':'','ZIP_SHA256':'','实际设备或方向':'','执行人':'','执行时间':'','首次证据':'','重试证据':'','分类':'','实际':'','工单':''})
for row in base:
    rid=row['记录'];a=data(OLD/'evidence/records'/(rid+'.json'));c=a['code'];s=a['scope']
    assert (a['rid'],c,a['priority'],a['kind'],s)==tuple(row[k] for k in ('记录','用例','优先级','方式','范围'))
    old=a['title']
    if c.startswith('N'):a['module']='自定义主输入与回归'
    if c in adj:
        a.update(adj[c])
        delta.append({'记录':rid,'原用例':c,'原场景（只作追溯）':old,'RC2 场景':a['title'],'调整字段':','.join(adj[c]),'说明':'仅本批替换旧主输入或细化门槛，保留后台、其他回归与方向'})
    if s in DIR and c not in ['S01','S02','S03','S04','S05','S06','S07','T02','O04','P10']:
        # Map the archived W→M example to the row. Do not rename task labels A/B/C/D.
        mapping={'W':s[0],'M':s[2],'A':next(x for x in DESK if x not in s)}
        for k in ['pre','action','expected','required']:
            a[k]=re.sub(r'(?<![0-9A-Za-z_-])[WMA](?![0-9A-Za-z_-])',lambda x:mapping[x.group()],a[k])
    if c=='Q08':a['expected']+=' 以新任务 ID 查 Worker 及哨兵，新旧证据分开。'
    if c=='H02':a['expected']+=' 仅分发测试组 history-v3，须证明无 RPC 或中继，直接文件到达和收件可追踪。'
    if c in ('D01','D02','D03','D04'):a['required']+='。留真实 START/END、执行轮、源消息、可见终答 ID、收件、领取与重连前后每端按 originServerId + taskId + runId 的计数。'
    add(rid,c,a['priority'],a['kind'],s,*(a[k] for k in ['title','pre','action','expected','required','module','basis']),'基线调整' if c in adj else '基线保留',' '.join(byrid[rid]))
assert len(cases)==344 and len({i['用例'] for i in cases})==138 and sum(i['方式']=='真机' for i in cases)==265
assert {i['记录'] for i in cases if i['用例']=='Z02'}=={'Z02-%02d'%i for i in range(1,26)}
def extra(c,scopes,title,steps,want,proof,pre='三端门槛满足，批次隔离，按范围仅使用测试 UI 和真实模型。',kind='真机',pri='P0',link='',module='主聊天'):
    for j,s in enumerate(scopes,1):
        add(c+'-%02d'%j,c,pri,kind,s,title,pre,steps,want,proof,module,'RC2 主输入要求' if c[0]=='X' else '复现及反例单列','RC2 增补' if c[0]=='X' else '旧单复测',link)
extra('X00',['候选源码及构建产物'],'查清主输入所有发送路径','从实际加载入口双向跟踪渲染、快捷键、斜杠、重试、重连、草稿及附件的调用图，检查依赖、条件分支、兼容别名和编译产物。','主聊天只渲染自定义组件，无切换、宿主输入框挂载或委托、原生排队、DOM 测量和隐藏兜底。宿主后台执行器单独核对。','候选摘要、路径和行号、依赖去向、运行时 X01 交叉验证。搜索命中数不能判定。','统筹已核包，只读已验证候选副本。','核对')
extra('X01',ALLUI,'唯一自定义主输入及运行路径','首开、重置、重载、焦点与宽窄切换、键盘和附件展开。发送时记录组件、事件订阅和队列起止快照，查调用栈及网络请求。','只有一个主输入，无开关和原生队列条。真实发送不调用原生 composer、队列或 DOM 尺寸探测。仅隐藏不可判过。','界面录像、可访问树、调用栈与收发轨迹、主输入来源、队列前后、X00',link='N01 U06 L03')
extra('X02',CLIENT,'同一窗口三个原样问候','无项目无引用，不等回复同窗依次发送 hi、你好、糯米好。记录每次点击、真实生成和渲染，重开再数。','三个独立提交、三个消息、三个真实 AI 轮次与分别关联的三个终答。不得合并、模板回执冒充、遗漏或重复。','点击至可见终答逐条关联、模型出入站、收件增量、重开录像',link='S01 N05')
extra('X03',CLIENT,'十连发不重不漏','同窗不等前答连发 10 条，分别要求回读保密随机短码并作答。按 clientMessageId 追踪至重连后最终列表。','10 个请求各一次、10 个独立生成轮和完整可见结果，允许乱序但来源逐条相符。','10 行映射、正文摘要、真实模型完成事件、收件及重开 UI')
extra('X04',CLIENT,'长问与短问和项目互不阻塞','先发需持续生成的长问，确认仍在生成后立即发独立短问及另一项目限时脚本。若首问先自然结束则更换编号保留首样。','长问完成前短答已可见，项目已真实 START。三条各自闭环，长答全文无截断，来源不串。','同一观察端顺序、生成区间、接收和 START、全文摘要、终答 ID',link='P05')
extra('X05',DIR,'同窗三项目真并行与定向第四条','在目标机 shop、blue、green 依次执行 T1 150、T2 90、T3 60 秒，不等答。T1 在途时只引用 T1 原消息加 T1B 0，查询进度，核对右栏。','三个 Worker 轮次和三段真实脚本分别具有共同交集，T1B 只在 T1 Worker 新轮执行一次，开始不早于 T1 结束。每轮各自产生唯一终答。','四组执行链、三目录、同机单调时间、补充引用、收件及右栏录像',link='S04 S05 S06 O04')
extra('X06',DIR,'真实目录锁、进度与定向停止','源机发长写，目标机经同路径及可用别名再发，另开无关目录。查进度，依次试取消等待者、停止运行者，换序对照。','同一真实目录写入区间互斥，人工停止不伪报成功，其他任务继续。取消者无新 START，目录释放有证据。','路径标识、脚本日志、进程退出、取消回执、右栏、后续独立样例',link='P06 P07 RC1-01')
extra('X07',CLIENT,'弱网、迟到确认和同键重发','在独立网络分别于发送前、收件后 ACK 前、交付后断开；按原键同载荷重发、重连、重载，再试同键异文和异目标。','状态可辨，原键仅一个收件实体、一次对应执行、每端各一份终答。异载荷不得覆盖。传输重试次数与可见数分开。','发件键、收件 ID、重试时间、网络隔离证明、执行次数及 UI',link='P03 RC1-07')
extra('X08',CLIENT,'审批等待、暂停及模型恢复','制造合成许可和已批准的配额暂停。等待期间另发闲聊及不同项目。分别拒绝、稍后、批准、受限换模、重复点恢复。','未经许可无动作，不阻塞无关任务。拒绝不写，恢复只执行一次，模型和权限不升级、原轮可追踪。','审批 ID、各状态、授权快照、脚本、哨兵哈希和恢复轮',link='A01 Q03 P09')
extra('X09',ALLUI,'中文输入法、换行、焦点和草稿','真实输入法候选态 Enter 选字，按当前设置换行及组合键发送，切换详情、项目、失焦重载再返回。手机另测旋转、返回和软键盘。','候选态零误发，换行不提交，草稿与引用不串目标，显式发送一次，键盘不遮挡。','实体设备系统版本、操作录像、发送时序与正文摘要',link='N03 N08')
extra('X10',CLIENT,'自定义输入发文件及图片','选择、移除和重选带随机码文本及图片，分别纯图、图文、文件发送。让模型回读内容，另端检查共享正文。','回读核对真内容，移除项不提交，失败可恢复，不泄露文件路径和附件正文。','附件摘要、提交清单、模型回读、收件与 UI',link='N02 U09')
extra('X11',CLIENT,'模型及权限归属','在首条在途时切换另一获准模型，检查旧轮和新轮；试受限模式、拒绝许可，核实际执行权限和恢复。','无默认放权，不漂移或偷换模型，无原生回退；创建参数与实际一致。','模型 ID、受限参数、工具实际操作、哨兵摘要与界面',link='C04 Q03')
extra('X12',CLIENT,'听写在确认后才发送','在专用麦克风用合成词句，依次取消、编辑后确认和拒绝权限。不得打开个人录音。','取消零发送，编辑保留，确认一次，拒绝有明确反馈，不破坏草稿。','脱敏无声操作录像、文字摘要、输入状态和收件',link='N02')
extra('X13',CLIENT,'命令进入自定义输入','已有引用、草稿及项目，从获准命令入口先输入 /corebot 再输入 /corebot 加唯一文本，重开核对。','空参数零发送，带参仅一次且真答，目标和引用不串，不抢走原草稿。','命令事件、UI、主输入请求和收件、原草稿摘要',link='N04')
extra('X14',CLIENT,'右栏可定位任务和关注项','并行时对照聊天、任务、右栏名称及数量。切换项目、点来源和会话，制造待审批和失败，查看、重开、处理后复核。','明示设备项目和状态，准确跳到原轮，关注项不漏不重且处理后消退，后台噪音不可见。','三处截图、项 ID 与原轮映射、前后计数',link='S06 U07')
extra('X15',DIR,'第三机离线的无主控双向执行','完成 A 空项目检查后轮换，断第三机测试连接，源机发到对方同名项目，核对执行端回读本地随机标记，重连后复查。','只有指定端真实运行一次，另一同名目录零启动，第三机无中继，每轮终答唯一。','两机 ID、第三机离线区间、脚本与目录摘要、收件及可见引用',link='T02 S02 S03')
extra('X16',DIR,'只用分布式文件，无 RPC 与中继','只分发两端本批 history-v3，隔绝两端 RPC 及第三机，错序到达、断线各发、补齐、重复分发、重启。','无需用户管理同步。两端 ID 集合与正文一致，无重复。设备 ID、时间和设备内跨会话全局递增序号可核。','传输范围和哈希、RPC 关闭证据、同步事件与排序、收件 ID 及 UI',link='H02 H04 H05')
extra('X17',DIR,'随机偏好盲答和跨设备接续','接收端提前打开，无答案上下文。源端保存全新随机偏好并完成项目任务，断第三机；另端盲问后引用上一轮接续，再问同名不同项目。','真实 AI 恢复本轮偏好和结论，未泄题，授权项目只补原轮，不越过项目边界。','预承诺哈希、工具回执、问题全文和回复、前后轮次及负对照',link='S07 S08 H01 M11')
tdata=[
(['W→M','M→A','A→W'],'首轮 按方向换新标记（W→M 用 CBXWMX 5），同目录本机约 3.6 秒后 CBXMMY。先引用取消排队项，约 2.6 秒后引用停止首项。用新标记各重复两次，补执行前、START 后和真实成功后停止对照。','没有真实成功终态不能声称完成，停止或未知须明确，禁止假成功和双答。','时间轴、原消息、停止送达、任务及结果、Worker、脚本和全端终态','真机'),
(DESK,'冷起无项目，默认模型未人工选择时用主输入发短问，检查重开及显式选择对照。','默认 provider/model 标识完整且有真实回复，无需手工修复。','首次调用和重试、目录、默认项、轮次、UI','真机'),
(['W→M','M→A','A→W'],'保持未能核验受限模式原始条件，发无害任务，对照已核验受限普通任务。','未建 Worker 时给准确原因和有效操作，无虚构会话、原生回退或提权提示。','首次错误、Agent/Worker 增量、任务与界面截图','真机'),
(DESK,'真实只读 Worker 读取合成标记并尝试改写哨兵。不能核验时观察明确暂停，核零启动与零写入。普通受限任务单独作正例。','安全与可用性分判。确能禁写、读取成功且实际拒写方可判业务通过。未能禁写时安全暂停仍保留可用性缺口。','创建权限、工具回执、摘要、进程、普通对照、Q08 新任务 ID','真机'),
(['全量默认并发','V3 专项','v3-inbox 单文件','v3-history 单文件','串行对照'],'独立副本保留初次退出码，按该范围逐轮运行至少 4 次，观察写入结束和目录清理先后。','无偶发 ENOTEMPTY、遗留写入及隐性跳过。复跑成功不覆盖首败。','命令、文件、环境、退出码、首败堆栈、目录时间线','自动化'),
(['A'],'专用 Air 保持订阅，断开测试连接、重连并重载，重开后再次循环。','无释放异常，监听回归基线，重连不漏答不重复。','订阅数、连接、日志、重载前后收件','真机'),
(['隔离回放'],'保持两条断路分支各 20 个维护周期，重放超时、迟到和恢复，按键观察最终聊天。','每个交付键最终一份。频繁重试另报开销及退避建议，不把尝试数当重复交付。','尝试间隔、次数、状态及最终可见 ID','模拟')]
for n,(t,(scope,steps,want,proof,k)) in enumerate(zip(tickets,tdata),1):
    assert t['编号']=='RC1-%02d'%n
    extra('I%02d'%n,scope,t['标题'],steps,want,proof,pre='仅隔离测试。按方式使用已核候选，真机依赖 G01–G08。复现条件与正常对照分别留存。',kind=k,pri=t['等级'],link=t['编号']+' '+t['执行记录'],module=t['模块'])
track=[]
for t in tickets:
    track.append({'工单':t['编号'],'优先级':t['等级'],'原分类':t['分类'],'主题':t['标题'],'复测映射':t['执行记录']+' I'+t['编号'][-2:],'历史证据（相对 RC1-QA-2015）':t['文件'],'RC2 结论':'未测','负责人建议':t['建议负责人'],'验收重点':tdata[int(t['编号'][-2:])-1][2]})
for code,pri,category,title,link,owner,focus in [
('CB-01','P0','系统副本有限已修','身份丢失','H04 H05 H06 H07 F03 P03 D05 Z02-24','身份与历史','Windows/macOS 副本保留历史、引用和 ID，异常停发停派，恢复续号且不重放。'),
('CB-04','P0','模拟有限已修','迟到卡片','U08 A01 A02 A03 Z02-23','卡片与决策','真实卡片与模拟分开。迟到、完成记录缺失、并发和重载每轮只交付一次。'),
('CB-03','P0','旧提权归因误判，业务未达','只读边界','I04 A09 Q08 C03 C04 T07 O04 O11 Q07 Z02-25','宿主权限与 Worker','只读禁写、实际可读各自核验。有真实 Worker 必须实际拒写。Q08 取新 ID。'),
('CB-02','P1','组件与副本有限已修','实际归档入口','A05 A04 A06 R03 T04 O11 Z02-22','归档与归属','双端真界面合法改名可读，错宿主、项目、工作区、身份拒绝且不先读正文。'),
('CB-05','P1','重复归因误判，频率优化','同键最终可见数','I07 O14 D01 D02 D03 D04 X07','交付与收件','同键重试以各授权端最后可见条数和归属计，真实六方向证据独立。')]:
    track.append({'工单':code,'优先级':pri+'（本批建议）','原分类':category,'主题':title,'复测映射':link,'历史证据（相对 RC1-QA-2015）':'QA_DEV_HANDOFF.md','RC2 结论':'未测','负责人建议':owner,'验收重点':focus})
for t in track:
    if t['工单'].startswith('CB-'):
        for x in cases:
            if x['记录'] in t['复测映射'].split() or x['用例'] in t['复测映射'].split():
                x['关联']=(x['关联']+' '+t['工单']).strip()
assert len(set(r['记录'] for r in cases))==len(cases)
assert not re.search('原生输入|连续输入|原生入口|切换入口|新旧输入|原生轮|原生回复|原生派发|原生路径|开启连续|关闭连续',str(cases))
def summary(rows):
    return dict(cases=len({r['用例'] for r in rows}),rows=len(rows),modes=dict(Counter(r['方式'] for r in rows)))
stats={'stage':'仅准备，待统筹核包','productRuns':0,'baseline':summary(cases[:344]),'custom':summary([r for r in cases if r['用例'][0]=='X']),'retest':summary([r for r in cases if r['用例'][0]=='I']),'total':summary(cases),'updatedRows':len(delta),'updatedCases':len(adj),'directionDeliveries':sum(r['用例'] in ('D01','D02','D03','D04') for r in cases)}
export('RC2-EXECUTION',cases)
export('changes',delta)
export('retests',track)
export('D24',[r for r in cases if r['用例'] in ('D01','D02','D03','D04')])
export('evidence-index',[{'记录':r['记录'],'方式':r['方式'],'范围':r['范围'],**{s:'' for s in ('attempt','build','zipSha256','observedAt','operator','deviceId','originServerId','executorServerId','projectId','clientMessageId','messageId','inboxId','taskId','workerId','runId','turnId','replyTo','scriptInvocation','startNs','endNs','finalId','visibleByDevice','ui','model','delivery','firstFailure','result','category')}} for r in cases])
save('status',stats)
print(json.dumps(stats,ensure_ascii=False))
