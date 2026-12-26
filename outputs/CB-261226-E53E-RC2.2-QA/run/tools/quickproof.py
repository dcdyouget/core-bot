from pathlib import Path as P
import json,hashlib,datetime,re,statistics
get=lambda p:json.loads(P(p).read_text())
R=P('run')
lg=lambda d,k:get(R/'logs'/f'{d}-{k}.json')['data']
def dump(p,x):
 with P(p).open('x')as h:json.dump(x,h,indent=2,ensure_ascii=False)
a=get('login/ready.json');v=get('run/gate/verified.json');env=[];stats=[]
for r in a:
 d=r['device'];st=lg(d,'loginCheck');assert r['login']=='node "'+st['entry']+'" login'
 x=lg(d,'install');w=lg(d,'greet');assert x['ok'] and w['serverId']==r['id']==x['actual']['serverId']and x['actual']['matched']and x['runtimeAfter']['n']==66 and x['build']==v['build']
 assert w['ok'] and len(w['actions'])==3
 z=lg(d,'original')['records'];initial=[m for m in z if m[1] in ['hi','你好','糯米好']];batch=[m for m in z if m[1].startswith('RC2'+d+'CAP')]
 assert len(z)==14 and len(batch)==11 and len({m[0]for m in z})==len(z)
 lat=[round(1000*(datetime.datetime.fromisoformat(m[-1][0][1].replace('Z','+00:00'))-datetime.datetime.fromisoformat(m[2].replace('Z','+00:00'))).total_seconds())for m in z if len(m[-1])==1 and '尚未登录' in m[-1][0][2]]
 stats.append(dict(device=d,cli=st['state'],actual=x['actual'],statusTime=st['at'],hello=len(initial),helloReplies=sum(len(z[-1])==1 for z in initial),cap=len(batch),rejections=len(lat),msMin=min(lat),msMax=max(lat),modelAnswers=0,web=w['browser'],evidence=[f'run/logs/{d}-{k}.json' for k in ['install','greet','ten','original','loginCheck','probe']]))
 env.append(dict(name=r['host'],status='passed',facts=dict(build=x['build'],sha=v['sha256'],device=d+' · '+r['id'])))
dump('run/checks/hosts.json',stats);dump('run/checks/provenance.json',env)
s=lg('W','uxRetry');w=lg('W','uxRead')['check'];m=lg('M','uxRead')['check']
assert len(w['messages'])==len(m['tasks'])==1 and len(w['tasks'])==0
u=w['messages'][0];t=m['tasks'][0];assert t['source']==u['id'] and u['task']==t['id'] and t['agent']['model']=='gpt-6.2-sol' and u['t']==s['input']
assert all(not lg(d,'uxOrigin')['matched'] and not lg(d,'uxLookup')['search']for d in 'WM')
out=dict(build=v['build'],first='UX21WMS',firstConfirmed=False,retry='UX22WMS',sender=u,receiver=t,model='gpt-6.2-sol',senderModel='gpt-6.3-astra',sourceMatches=True,scriptEvents=[e for f in m['files']for e in f['events']],evidence=['run/logs/W-ux22.json','run/ui/W-ux22-4.jpg','run/logs/W-uxRetry.json','run/logs/W-uxRead.json','run/logs/M-uxRead.json','run/logs/M-uxEnd.json'])
dump('run/checks/UX01.json',out)
P('tickets/UX01-recheck.md').write_text(f"""# UX01 · Windows 向 Mac mini 显式换模
{v['build']}，P1 体验项。首试 UX21WMS 与连发并行，截图 run/ui/W-ux22-4.jpg 的视口为连发气泡，未见模型按钮。脚本仅记录候选项存在和点击动作。两端全历史、搜索和任务均未找到该标记，当时双向在线，qa-shop 有控制授权。参见 run/logs/W-ux22.json、两端 uxOrigin、uxLookup、uxHosts 和 grantwm。不能证明首试成功，尚不能归责网络或插件。
复验 UX22WMS 在 W 官方 Web 选同名目标 M / qa-shop，保持默认 gpt-6.3-astra。提交「{s['input']}」。出现尚未派发提示，滚动选项到视口中央，点用 codex/gpt-6.2-sol 发送原文。界面右栏显示 M 的 qa-shop 运行 1 项，本机默认未变。W 请求键 {u['key']}，消息 {u['id']} 与 M source 一致，任务 {t['id']}，轮次 {t['run']}，Worker {t['worker']}，turn {t['turn']}。只见 M 单次建单，清理时取消。未取得选模前的持久化 ID、真实 START 或模型业务终答。
建议前端验收以新增气泡 / 原文、同键和执行机单个 Worker 交叉验证；脚本 click 成功不可直接记派发。完整对账 run/checks/UX01.json。""")
