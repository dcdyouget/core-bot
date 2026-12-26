from pathlib import Path as P
import datetime,json,hashlib,csv,os,collections
R=P('run');get=lambda f:json.loads(P(f).read_text());lg=lambda d,k:get(R/'logs'/f'{d}-{k}.json')['data'];D='WMA'
def dump(f,x):
 with open(f,'x') as h:json.dump(x,h,indent=2,ensure_ascii=False)
def tsv(f,rows):
 with open(f,'x',encoding='utf-8-sig')as h:
  w=csv.DictWriter(h,fieldnames=list(rows[0]),delimiter='\t');w.writeheader();w.writerows(rows)
b=get('prep/approved.json');p=b['build'];combos=[]
for pair in ('WM','WA','MA'):
 for d in pair:
  e=pair.replace(d,'')
  for i in range(1,5):
   a=lg(d,f'd0{i}{pair}');v=lg(e,f'd0{i}{pair}');rec=lg(d,f'recv{i}{pair}')
   k=a['msg']['message'];tasks=[t for t in v['accept']['tasks']if t['source']==k]
   z=tasks[0]if tasks else {};f=[m for m in rec['receipt']if m['user']==k]
   combos.append(dict(build=p,case='D0'+str(i),route=d+'→'+e,at=a['at'],origin=z.get('origin'),target=z.get('target'),message=k,task=z.get('id'),run=z.get('run'),turn=z.get('turn'),worker=z.get('worker'),publisher=z.get('publisher'),starts=len(v.get('start',[])),responses=[u for m in f for u in m.get('answers',[])],evidence=f'run/logs/{d}-d0{i}{pair}.json run/logs/{e}-d0{i}{pair}.json run/logs/{d}-recv{i}{pair}.json'))
tsv('run/checks/24.tsv',combos)
rows=[]
for d in D:
 for k in ['install','original','plan21','planslocal','bind21','cross1','cross2','cross3','soloScroll','features','lifeweb','projectQs','concept','newmemory','prefpaged','pageEnd','attach2','readOnly','roCheck','private2','lcycle','taskDedupe','final21']:
  f=R/f'logs/{d}-{k}.json'
  if f.exists():
   a=lg(d,k);rows.append(dict(构建=p,检查=k,设备=d,执行人='Codex QA',时间=a.get('at'),取证完成=a.get('ok',False),路径=str(f)))
tsv('run/checks/host-index.tsv',rows)
snap=[lg(d,'pageEnd')for d in D]
close={d:lg(d,'final21')['stats'] for d in D}
assert all(lg(d,'haltmesh')['stopped'] and not lg(d,'final21')['grants'] and not close[d]['jobs'] and not close[d]['decisions']and not set(close[d]['tasks'])-{'failed','completed','canceled'} for d in D)
auto=[P(f).read_text().strip()for f in (R/'auto').glob('*.rc')];assert len(auto)==54 and all(r=='0' for r in auto)
assert len(combos)==24
q=dict(**b,complete=False,release=False,blocker='RC2.1-B03',sources=get('run/gate/verified.json'),closed=close,automation={'tests':444,'files':30,'checks':54},delivery={'attempted':24,'workers':sum(bool(x['worker']) for x in combos),'starts':sum(x['starts'] for x in combos),'oneResponse':sum(len(x['responses'])==1 for x in combos)},history={'n':[x['count']for x in snap],'uniqueHashes':len(set(x['canonical']for x in snap)),'orders':len(set(x['order']for x in snap)),'dups':[x['duplicates']for x in snap]},login={d:lg(d,'boot21')['login'] for d in D},mark='中间版提前封存，余项按新通知转 RC2.2 独立执行')
dump('summary.json',q)
P('QA_DEV_HANDOFF.md').write_text(f"""# {p} · 中间验收简报
协调人改发 RC2.2 后停止追加本构建测试。全量未测完，暂缓发布。此前 RC2 另见同级 CB-261226-E53E-RC2-QA/QA_DEV_HANDOFF.md。余项全部在新批建账，旧通过不结转。执行人 Codex QA，三端均属隔离共存，缺独立系统身份及空白认证。
- 发布阻塞 RC2.1-B03 已按协调人定级升为 P0。原单保留初判。固定首绑竞态 12/12，首次未取消，W 一条和 M 两条真机观察相符，后续停止单列。详见 tickets/RC2.1-B03.md、run/sim/bind1.log、bind0.log 及 run/logs/*-bind21.json。
- 三台运行路径及摘要见 run/logs/*-install.json，A 首装另见 A-inst21.json。独立源码类型检查及 30 文件全套 444 项均通过，54 条命令返回零。W 的符号链接权限和 0666 对 0600 断言、A 的 Git worktree --orphan 不支持，记录在 *-off21.json、*-trace21.json。独立副本部分不通过，未定性为功能回归。
- B01 原五链及两条补充分支未再观察到矛盾回执，见 run/checks/stop-chains.json。B02 三机 1/2/12 步登记、13 拒绝、双组停止、重载核对见 *-plan21.json 和 *-planslocal.json。Web 首次定位及结构重载干扰保留，后续 run/real/plan3、run/synthetic/plan2 分列。UX01 保持 W 默认，明确选择 M 模型后同一原文仅一单，见 W-ux21、WM 两端 uxcheck。
- 三端未登录，*-original.json 为问候与十连发加第十一项的快速拒因。真实生成、项目脚本 START、真实终答不能判通过。六向 24 组逐键见 run/checks/24.tsv，收到的是停止相关回复，无法替代真实完成。独立合成问答、满载定向取消与重开见 run/synthetic/burst2 和 events-18979.jsonl。
- 仅 history-v3 分发时三端 767 条，摘要及顺序一致，无重复，*-pageEnd、*-pagedWM/MA/WA、*-reEdits、*-reForget 各自为证。真实模型盲答未证实。U03 三端加载旧页与未读跳转，W 瞬时滚动位置误判见 run/ui/W-soloScroll-8.jpg，非缺陷。M02/M03 三端独立副本 19 项检查各通过，*-newmemory。A06 三端受保护入口隐藏，普通任务和 Q08 新任务 ID 分列 run/sim/native21.tap。只读拒绝保持零 Worker、哨兵不变，业务未实现，见 *-readOnly、*-roCheck。
- UR01 本机 Web 文件和听写确认见 *-attach2。M 合成回环 TXT、PNG、JPEG 转码并收到答复，确实断开和恢复后的单次回执见 run/synthetic/files4、rct-18979.jsonl。首轮 files3 回执未取回与恢复时点保留。*-private2 和 M-privloop2 未检出标记。独立录音未提供，未验证系统口述、手机及真实模型理解。
- 三台授权、连接、桥接与在途核清见 run/checks/closure.log、*-final21、*-haltmesh。回环末次独立审计命令不支持，保留失败；最终页面和网络事件见 files4。已停合成服务，见 run/checks/loopstate.log。保留根和登录入口。无产品修改、日常实例变更、提交、推送。
- run/checks/host-index.tsv 记录取证状态，不等于用例通过。SHA256SUMS.txt 包含脱敏记录和脚本，排除设备连接材料、临时依赖、缓存、临时环境及原始传输分片。绝不转发 netkeys.json。
""")
