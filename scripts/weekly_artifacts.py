"""Rebuild and compare sealed release inputs without sending them to a provider."""
import importlib
import json
import math
import os
from pathlib import Path
import re
import subprocess
import tempfile
from zipfile import ZipFile

m = importlib.import_module('weekly-monday')
direct, require = m.direct, m.require
MIB = 1024 ** 2

PUBLIC_ARTIFACT=('selection.json','previous.json','out/prepared.json','out/inventory.json',
                 'out/weekly-edge.json','out/release.zip')


def artifact_proof(folder):
    entries=[]
    for name in PUBLIC_ARTIFACT:
        data=(folder/name).read_bytes()
        entries.append([name,len(data),direct.digest(data)])
    return direct.digest(direct.canonical(entries))


def read(path):
    return json.loads(path.read_bytes())


def save(path, value):
    tmp = path.with_suffix('.tmp')
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2)+'\n')
    tmp.replace(path)


def require_version(sha):
    require(isinstance(sha,str) and re.fullmatch('[0-9a-f]{40}',sha),'需要完整提交标识')
    return sha


def prepare_replay(folder,commit,issue):
    folder.mkdir(mode=0o700)
    paths=['src','content','public','scripts','deploy/aliyun/legacy-phase4-baseline.json','package.json','yarn.lock',
           'docs/astro-migration-baseline.json',
           'astro.config.mjs','tsconfig.json','tools.md','program.md','index.md','[0-9][0-9][0-9][0-9]/*.md']
    with tempfile.TemporaryDirectory(prefix='weekly-build-') as tmp:
        src=Path(tmp).resolve()
        with subprocess.Popen(['git','archive',require_version(commit),'--',*paths],cwd=m.ROOT,stdout=subprocess.PIPE) as proc:
            subprocess.run(['tar','-xf','-','-C',src],stdin=proc.stdout,check=True)
            require(proc.wait()==0,'git archive failed')
        require((src/'yarn.lock').read_bytes()==(m.ROOT/'yarn.lock').read_bytes(),
                '该提交需要匹配其锁文件的独立构建环境')
        (src/'node_modules').symlink_to(m.ROOT/'node_modules',target_is_directory=True)
        env={**os.environ,'WEEKLY_ARCHIVE_COMMIT':commit}
        env.pop('WEEKLY_PREVIEW_DRAFT',None)
        def build(*args):
            subprocess.run(['node',*args],cwd=src,env=env,check=True)
        build('scripts/build-weekly.mjs','--outDir',folder/'dist')
        checked=subprocess.run(['node','scripts/check-issue.mjs',issue,'--built',folder/'dist','--json'],
                               cwd=src,env=env,text=True,stdout=subprocess.PIPE)
        result=json.loads(checked.stdout)
        require(checked.returncode==0 and result.get('status')=='ready',result.get('reason','候选构建核稿失败'))
        build('scripts/check-site.mjs',folder/'dist')
        build('scripts/weekly-edge-candidate.mjs',folder/'dist',commit,issue,folder/'candidate',folder/'inventory.json')
        build('scripts/check-site.mjs',folder/'dist',folder/'candidate')
    archive_hash=m.rehearse(folder/'candidate',folder)
    save(folder/'prepared.json',dict(issue=issue,commit=commit,archive=archive_hash,
                                    inventory=direct.digest((folder/'inventory.json').read_bytes())))
    return archive_hash


def continuity(old,new,zip_bytes):
    direct.check_rows(old['aliyun'],legacy=True)
    direct.check_rows(new['aliyun'])
    previous_files={n:(s,h) for n,s,h in old['aliyun']}
    files={n:(s,h) for n,s,h in new['aliyun']}
    media=lambda inv:{n:h for n,_,h in inv['edge'] if n.startswith(('img/','media/','assets/img/'))}
    require(media(old).items()<=media(new).items(),'已发布媒体被删改')
    for n,value in previous_files.items():
        if n.endswith('.html'): require(n in files,'历史页面缺失 '+n)
        if n.startswith(('assets/','_astro/','pagefind/','img/')) and n in files:
            require(files[n]==value,'静态资源同名异内容 '+n)
    require(0<zip_bytes<=16*MIB,'ZIP 超出限制')
    return previous_files,files


def budget(old,new,zip_bytes,used):
    previous_files,files=continuity(old,new,zip_bytes)
    expanded=sum(s for s,_ in files.values())
    backup=sum(s for s,_ in previous_files.values())
    preserved=[n for n in files if n not in previous_files and n.startswith(('_astro/','pagefind/','img/'))]
    # The private journal includes both inventories, the new marker and any pre-existing immutable paths.
    metadata=len(direct.canonical([old['aliyun'],new['aliyun'],preserved]))+2*files.get('weekly-release.json',(0,''))[0]+512
    delta=sum(s-previous_files.get(n,(0,''))[0] for n,(s,_) in files.items())
    require(isinstance(used,(int,float)) and math.isfinite(used) and used>0,'请提供当前虚拟主机实际用量（MiB）')
    peak=used+(zip_bytes+expanded+backup+metadata)/MIB
    growth=sum(max(0,previous_files[n][0]-files[n][0]) for n in files.keys()&previous_files.keys())
    rollback_peak=used+(backup+metadata+delta+growth+max(s for s,_ in previous_files.values()))/MIB
    require(max(peak,rollback_peak)+10<=200,'虚拟主机容量不足，需至少 10 MiB 余量')
    return dict(estimated_peak_MiB=round(peak,2),recovery_peak_MiB=round(rollback_peak,2),
                backup_bytes=backup,backup_metadata_max_bytes=metadata,estimated_delta_bytes=delta,
                expected_removed=0,files=len(files),zip_bytes=zip_bytes)


def hydrate(folder):
    candidate=folder/'candidate'
    archive=folder/'release.zip'
    require(0<archive.stat().st_size<=16*MIB,'ZIP 超出限制')
    direct.archive_candidate(archive)
    if candidate.exists(): return
    candidate.mkdir(mode=0o700)
    with ZipFile(archive) as z:
        for name in z.namelist():
            path=candidate/name
            path.parent.mkdir(exist_ok=True,parents=True)
            with path.open('xb') as out: out.write(z.read(name))
