"""Generate the signed-off offline component scope only. Do not import prior versions."""
import json,pathlib,hashlib,shutil,collections,datetime,struct
P=pathlib.Path
root=P.cwd();assert root.name=='CB-RC23-QA'
d=P('evidence/close-d')
def read(p):return json.loads(P(p).read_text())
def save(p,x):
 with P(p).open('x') as f: json.dump(x,f,ensure_ascii=False,indent=2); f.write('\n')
def sha(f):return hashlib.sha256(P(f).read_bytes()).hexdigest()
fp=read(d/'hashes.json');end=read(d/'hashes-end.json')
assert fp==end and not fp['changed']
assert all(sha(root.parent.parent/k)==v for k,v in fp['files'].items())
for k,v in read('evidence/status-e/hashes.json')['files'].items():assert fp['files'][k]==v
suite=read(d/'tests.json');cases=read(d/'cases.json');rpc=read(d/'requests.json')
assert len(suite)==33 and all(i['status']=='passed' for i in suite)
assert len(rpc)==44 and all(i['valid'] and 'finished' in i for i in rpc)
assert sorted(i for c in cases.values() for i in c['requestIndices'])==list(range(len(rpc)))
assert read(d/'end.json')[:2]==[[],[]] and not list(P('runtime/tmp').iterdir())
assert all(p['anchor']==p['afterEsc'] and p['closed'] for p in cases['Q17']['panel'].values())
assert cases['Q18']['afterChoice']['focus']=='思考程度'
assert all(row['edge']['overlap']<=0 for w,row in cases['Q26'].items() if w.isdigit())
assert cases['Q31']['refusal']['writes']==cases['Q31']['refusal']['launches']==0
pairs=[]
P('compare').mkdir()
for tag,native,actual,width in [('desktop','wide-default','desktop',816),('narrow','narrow-default','narrow-bar',390),('fast','wide-priority','desktop-fast',816)]:
 rr={'view':tag,'width':width,'height':128}
 for column,src in [('native',P('baselines/paired')/(native+'.png')),('candidate',d/(actual+'.png'))]:
  dst=P('compare')/(column+'-'+tag+'.png')
  assert struct.unpack('>II',src.read_bytes()[16:24])==(width,128)
  shutil.copyfile(src,dst);assert sha(src)==sha(dst)
  rr[column]=str(dst);rr[column+'Source']=str(src)
 pairs.append(rr)
save('compare/index.json',pairs)
criteria=[]
def criterion(name,note,keys,files):
 ids=['Q%02d'%k for k in keys]
 paths=[str(d/'cases.json')]+[str(d/x) for x in files]
 assert all(k in cases for k in ids) and all(P(s).is_file() for s in paths)
 criteria.append(dict(name=name,status='passed',note=note,evidence=str(d/'cases.json')+' · '+', '.join(ids),caseIds=ids,paths=paths,scope='official-web-component / intercepted RPC'))
criterion('模型','官方 ProviderIcon 实际渲染。非 Codex 主会话可选择本机 Codex。切换、新目录失效、空目录和显式取回均已核对。',[1,4,5,12,13,27,32],['desktop.png','changed-model.png','retake-fixed.png','requests.json'])
criterion('附件','TXT 走真实浏览器选择入口。PNG 和 JPEG 经合成粘贴、预览与转换。私密请求与普通请求分离，断线只查同号回执，确认前不重发。',[7,8,9,10,11,12,13,27],['private-context.png','preview-png.png','preview-jpeg.png','recovered.png','requests.json'])
criterion('思考程度','核对默认、high、max、ultra 和切换模型后的参数。档位来自空白离线 CLI 目录。执行端实际采用情况未测。',[3,4,6,18,33],['efforts.png','requests.json','projection.json'])
criterion('权限','仅问答拒发项目操作。实际 MessageInbox 返回同号未派发，未写入、未启动 Worker，UI 恢复原文。授权不足时普通问题仍能提交。',[3,20,21,31,32],['permission-ceiling.png','write-denied.png','requests.json'])
criterion('是否加速','官方 Fast 实际回调为 priority。快速、正常、默认映射为 priority、default、未设置。重复、缺项和不可用能力被拒绝。',[3,4,6,25,27],['desktop-fast.png','speed-menu.png','projection.json'])
criterion('上下文','模拟上次用量与当前模型绑定。换模型、私密附件、项目和过期会话均核对隔离，模型实耗未测。',[3,4,6,7,8,9,21],['context.png','private-context.png','projection.json'])
criterion('麦克风','浏览器禁麦、合成静音经 Web Audio、取消和迟到结果、降级与草稿编辑通过。实体口述与真实转写未测。',[22,23,24,29,30],['recording.png','dictation-draft.png','dictation-fallback.png','no-16k.png'])
criterion('发送','首条未完成可再发。十条不同 ID 在任一回执前到达，反序返回和重新挂载后每条均有一份合成回复。含键盘、组合输入事件、拒发与断线重试。',[2,14,15,16,17,18,19,25,28,31,32],['two-pending.png','two-return.png','ten-after-remount.png','requests.json'])
save('acceptance.json',criteria)
more=[
 dict(name='辅助技术读取当前选项',status='failed',note='P2 对照差异。高亮或对勾可见，浏览器无障碍树缺少当前选中状态。',evidence='tickets/RC23-QA-03.md'),
 dict(name='真实模型生成、执行并行、实际工具权限和用量',status='untested',note='未连接日常实例、真实账号、模型服务或 Worker。只验证到 RPC 请求及离线服务端分支。',evidence='evidence/close-d/run.json'),
 dict(name='真实口述、系统输入法、手机和读屏器',status='untested',note='使用隔离 Chromium、合成音源、组合输入事件和窄屏视口。',evidence='evidence/close-d/cases.json'),
 dict(name='封包和部署后复验',status='untested',note='只覆盖根工作树。封包后按文件指纹比对，部署按另行通知执行。',evidence='evidence/close-d/hashes.json')]
save('additional.json',more)
findings=[dict(title='Web 选中项缺少可读状态',severity='medium',file='client/controls.tsx',line=30,detail='当前思考与加速项有对勾。DOM 与浏览器无障碍树未暴露选中值，官方思考菜单暴露了当前选项。见 tickets/RC23-QA-03.md。',fix='用宿主支持的语义或动态名称传达当前值，复核实际无障碍树和键盘焦点。',status='open')]
save('findings.json',findings)
summary=dict(batch='CB-RC23-QA',scope='Root working tree · M offline browser · synthetic host · no deployment',asOf=datetime.datetime.now().astimezone().isoformat(timespec='seconds'),sourceFingerprint=fp['root'],sourceFiles=len(fp['files']),sourceChangedDuringRun=fp['changed'],web='Paseo 0.22.4',browser=read(d/'run.json')['version'],cliCatalog='Codex '+read('baselines/cli-projected.json')['version']+' · offline model/list',controlledChecks=dict(collections.Counter(t['status'] for t in suite)),featureRows=len(criteria),additionalFindings={'P2':1},rpc=dict(collections.Counter(t['method'] for t in rpc)),totalRpc=len(rpc),pending=0,realModelCalls=0,realWorkerRuns=0,officialAppStarted=False,closed=['Q12','Q18','Q26','priority capability','chat-mode refusal'],open=['RC23-QA-03'],readyForOfflineHandoff=True,releaseAssessment='仅完成浏览器和离线协议范围。尚无部署、真实模型和真机试用结论。',paths={'features':'acceptance.json','extra':'additional.json','source':str(d/'hashes.json'),'tests':str(d/'tests.json'),'cases':str(d/'cases.json'),'rpc':str(d/'requests.json'),'visuals':'compare/index.json','report':'REPORT.md'})
save('summary.json',summary)
print(summary['sourceFingerprint'][:16],summary['controlledChecks'],summary['totalRpc'],[x['view'] for x in pairs])
