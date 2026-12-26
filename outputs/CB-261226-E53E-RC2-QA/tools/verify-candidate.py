"""Use only after an explicit coordinator handoff. Reads a single confirmed ZIP. Does not install or unpack."""
from pathlib import Path, PurePosixPath
from datetime import datetime,timezone
import sys,json,hashlib,zipfile,re,stat
Q=Path(__file__).resolve().parents[1]
def check(c,m):
    if not c:raise ValueError(m)
def verify():
    p=Q/'prep/approved.json'
    check(p.is_file() and not p.is_symlink(),'未收到正式 RC2 签收信息，未访问任何候选包')
    a=json.loads(p.read_text())
    check(a.get('approvedByCoordinator') is True and 'RC2' in a['build'] and 'RC1' not in a['build'],'非本次交付')
    digest=a['sha256']
    check(re.fullmatch('[0-9a-f]{64}',digest) and digest!='d2e7d71cf76324e92af82e701922b240ac7cda47301796c8116d2bd0d88def2c','缺有效 RC2 摘要或为旧包')
    z=Path(a['zip'])
    check(z.is_absolute() and z.suffix.lower()=='.zip' and not z.is_symlink() and z.resolve()==z,'仅接受交付指定 ZIP 的绝对真实路径')
    h=hashlib.sha256()
    with z.open('rb') as f:
        for buf in iter(lambda:f.read(1<<20),b''):h.update(buf)
        check(h.hexdigest()==digest,'候选摘要不符，停止')
        f.seek(0)
        with zipfile.ZipFile(f) as archive:
            names=[]
            for i in archive.infolist():
                path=PurePosixPath(i.filename)
                check(not path.is_absolute() and '..' not in path.parts and '\\' not in i.filename and ':' not in i.filename and not stat.S_ISLNK(i.external_attr>>16),'ZIP 路径需人工核查')
                if not i.is_dir():names.append(i.filename)
            check(len(names)==len(set(x.casefold() for x in names)),'跨平台路径冲突')
            keys=['package-lock.json','runtime.sha256','tests/V3_ACCEPTANCE.md','tests/QA_TEST_CASES.md','tests/QA_DEV_HANDOFF.md']
            index={k:[x for x in names if x==k or x.endswith('/'+k)] for k in keys}
            return dict(build=a['build'],sha256=digest,zip=z.name,size=z.stat().st_size,at=datetime.now(timezone.utc).isoformat(),files=len(names),index=index,scope='仅外层 ZIP 首检。核对随包清单、锁、运行副本和真实加载路径后另判 G04/G05。')
if __name__=='__main__':
    try:print(json.dumps(verify(),indent=2,ensure_ascii=False))
    except (KeyError,ValueError,OSError,zipfile.BadZipFile) as e:print(str(e),file=sys.stderr);sys.exit(2)
