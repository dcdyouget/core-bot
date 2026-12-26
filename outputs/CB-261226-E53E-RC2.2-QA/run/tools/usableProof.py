from pathlib import Path as P
import csv,json
def read(f):return json.loads(P(f).read_text())
def log(d,k):return read('run/logs/'+d+'-'+k+'.json')['data']
prog=[]
for d in 'WMA':
 if d!='M':
  hello=log(d,'loop-greet')['records'];burst=log(d,'syn-ten')
  assert not burst['unfinished'] and log(d,'syn-standby')['ok'] and log(d,'loop-load')['actual']['matched']
  assert len(hello)==3 and len(burst['records'])==12
  req=hello+burst['records']
  assert len(set(x[0]for x in req))==15 and all(len(x[5])==1 and x[5][0][1].startswith('SYNTH-'+x[1].split()[0]+'-')for x in req)
  assert req[3][5][0][2]>req[4][5][0][2]
  assert all(x[-1]==0 for x in burst['events'])
  p=[f'run/logs/{d}-{k}.json'for k in ['loop-load','loop-greet','loop-ten','syn-ten','syn-standby']]
 else:
  m=read('run/checks/synthetic-M.json');assert all(z['content'][0].startswith('SYNTH-'+z['text'].split()[0]+'-')for z in m)
  ev=[json.loads(l)for l in open('run/synthetic/events-19979.jsonl')]
  ends={e['marker']:e['time']for e in ev if e['event']=='end'};assert ends['QALONG_01']>ends['QASHORT_01']
  p=['run/logs/M-loopinstall.json','run/synthetic/main/index.json','run/synthetic/events-19979.jsonl','run/checks/synthetic-M.json','run/checks/synstate.log']
 prog.append(dict(device=d,questions=15,hello=3,longShort=2,burst=10,unique=15,shortFirst=True,evidence=p))
result=dict(build=read('prep/approved.json')['build'],scope='本地 QA 试用。非系统级空白认证',ready='可打开和试发。真实模型及项目执行未验通。',entry='login/ready.md',fresh=read('run/checks/hosts.json'),synthetic=prog,workers=read('run/checks/routes.json'),memory=read('run/checks/history.json'),realGeneration=0,scriptStart=0,scopeHold='B03 按用户要求暂缓',results='以同批 QA_DEV_HANDOFF.md 与 summary.json 为准')
P('login/usability.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
P('USABILITY.md').write_text(f"""# {result['build']} 可用性快报
**本机可打开试发，暂不能确认真实 AI 可用。** [三台入口及专用登录命令](login/ready.md) · [核对明细](login/usability.json)。请仅使用本机对应的 19871、19872、19873，合成服务已停。
- W、M、A 官方 Web 逐台输入 hi、你好、糯米好、长短问和 11 条普通输入。三台的问候和编号请求各 14 条都只回了一次未登录提示。主机实际执行目录及 Web 版本见 [三机复核](run/checks/hosts.json)。运行账户属于共存隔离，未认证空白系统。
- 独立回环使用真实二进制和合成答复。各端三问、长短交错和十连发均分别回挂，短问先回，共 45 项。W/A 首次十连发的第十项在测试程序提前关闭回环时中断，重开显示“问答被中断，未自动重发。”保留首次记录，换标记复测闭合。
- 三机六向、18 个独立任务各取得目标 Worker，未出现脚本 START；没有真实任务成功终答，[逐项 ID](run/checks/worker-18.tsv)。W→M 首试未派发，选项滚动入视口后 [新标记单次派发](tickets/UX01-recheck.md)。[同名目标切换](run/checks/UX04.json) 双向阻止错发，手动切回保留引用及草稿，明确再发各一次。
- 仅文件分发时三端历史各 242 条，内容和顺序摘要一致。随机偏好、修改及遗忘 [六向到达](run/checks/history.json)。模型盲答仍缺登录。三机只读保护阻止执行，业务仍不可用。
- 三机 TXT、PNG、JPEG 选择与超限保护、听写确认的编辑和取消都已操作。M 独立回环三类文件有答复，故障注入恢复连接后只查回执未多传。未证明模型识别、系统真口述、独立录音和真手机。没有放宽权限。
- 用户暂缓 B03 和扩展停止，相关结果不设为当前试用门槛。其余可执行范围及发布建议见本批正式报告。""")
print('reviewed',len(prog))
