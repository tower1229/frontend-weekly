"""One local writer for a reviewed dev commit. All production writes are explicit stages."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import fcntl
import http.client
import importlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
from urllib.parse import quote, unquote
from zipfile import ZipFile

m = importlib.import_module('weekly-monday')
direct, git, run, require = m.direct, m.git, m.run, m.require
ROOT, LOCAL = m.ROOT, m.ROOT/'.weekly-local'
EDGE = 'static.frontend-weekly.com'
MIB = 1024 ** 2
SMOKE = 'scripts/weekly-smoke.mjs'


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


def retry(fn):
    for i in range(3):
        try:
            return fn()
        except (OSError, http.client.HTTPException):
            if i == 2:
                raise
            time.sleep(2 ** i)


def fetch(host, name, conn=None):
    c = conn or http.client.HTTPSConnection(host, timeout=20)
    try:
        c.request('GET','/'+quote(name),headers={'Cache-Control':'no-cache'})
        response = c.getresponse()
        body = response.read()
        if response.status in (408,429,500,502,503,504):
            raise OSError('transient HTTP '+str(response.status))
        return response.status, body, unquote(response.getheader('Location',''))
    except Exception:
        c.close()
        raise
    finally:
        if not conn:
            c.close()


def live(inspection=None):
    if inspection is None:
        inspection=retry(lambda:direct.inspect(False))
        require(inspection.get('ready') is True,'接收器未就绪，检查旧入口和待恢复状态')
    version = inspection['current']
    for host in direct.HOSTS:
        status, data, _ = retry(lambda: fetch(host,'weekly-release.json'))
        require(status == 200 and direct.digest(data) == version,'双域发布回执不一致')
    return version, json.loads(data)


def previous(version, marker, inventory=None):
    paths = [inventory] if inventory else [*LOCAL.glob('*/inventory.json'), *LOCAL.glob('*-inventory.json')]
    for path in paths:
        inv = read(path)
        if inv.get('commit') != marker['commit']:
            continue
        digest, rows = direct.previous_inventory(path)
        if digest != version:
            continue
        require(direct.digest(rows) == marker['edge']['candidateBeforeManifestSha256'],'上期主站清单损坏')
        edge = json.dumps(inv['edge'], ensure_ascii=False, separators=(',',':')).encode()
        require(direct.digest(edge) == marker['edge']['inventorySha256'],'上期 Edge 清单损坏')
        return path
    raise ValueError('找不到与线上回执匹配的上期归档，禁止猜测期号')


def remote():
    output = git('ls-remote','origin','refs/heads/master','refs/heads/dev')
    refs = {name.split('/')[-1]:sha for sha,name in (row.split() for row in output.splitlines())}
    return refs['dev'],refs['master']


def guard(head):
    require(git('branch','--show-current')=='dev' and git('rev-parse','HEAD')==head and m.clean(),
            'dev 工作区或提交变化')
    for f in ('MERGE_HEAD','CHERRY_PICK_HEAD','rebase-merge','rebase-apply'):
        require(not (ROOT/git('rev-parse','--git-path',f)).exists(),'存在未完成的 Git 操作')


def ancestors(parent, child):
    git('merge-base','--is-ancestor',parent,child)


def require_version(sha):
    require(isinstance(sha,str) and re.fullmatch('[0-9a-f]{40}',sha),'需要完整提交标识')
    return sha


def registry(commit):
    return json.loads(git('show',require_version(commit)+':'+m.REGISTRY))


def check_migration(previous,commit,issue):
    ancestors(previous,commit)
    pinned=read(ROOT/'content/v2-inventory.json')
    require(previous!=commit and pinned['commit']==previous,'纯迁移仅接收已锁定的旧站基准')
    editions=registry(commit)
    public={n[:-5] for n,_,_ in pinned['aliyun']
            if re.fullmatch(r'[0-9]{4}/(?:phase-[1-9][0-9]*|[0-9]{4}-[0-9]{2}-[0-9]{2})\.html',n)}
    keys=[e['key'] for e in editions]
    require(keys[-1]==issue and len(keys)==len(public) and set(keys)==public,'迁移不能改变已发期刊集合')
    changed=git('diff','--no-renames','--name-only',previous,commit,'--','[0-9][0-9][0-9][0-9]/*.md','public/img')
    require(not changed,'纯迁移不能改变历史稿件、媒体或带入新稿')


def candidate_commit(head,issue,date):
    """The same parent, tree, identity, date and message produce one reviewable commit."""
    records=registry(head)
    m.check_order(records[-1]['key'],issue)
    require(datetime.strptime(date,'%Y-%m-%d').date().isoformat()==date,'拟发刊日期无效')
    raw=git('show',head+':'+m.REGISTRY)
    require(raw.rstrip().endswith(']'),'公开登记表结束符缺失')
    content=(raw.rstrip()[:-1].rstrip()+',\n  '+json.dumps({'key':issue,'date':date},separators=(',',':'))+'\n]\n').encode()
    require(json.loads(content)==records+[{'key':issue,'date':date}],'登记增量错误')
    identity={'GIT_AUTHOR_NAME':'weekly-publisher','GIT_COMMITTER_NAME':'weekly-publisher',
              'GIT_AUTHOR_EMAIL':'weekly-publisher@users.noreply.github.com',
              'GIT_COMMITTER_EMAIL':'weekly-publisher@users.noreply.github.com',
              'GIT_AUTHOR_DATE':date+'T00:00:00+08:00','GIT_COMMITTER_DATE':date+'T00:00:00+08:00'}
    with tempfile.TemporaryDirectory(prefix='weekly-index-') as tmp:
        env={**os.environ,**identity,'GIT_INDEX_FILE':str(Path(tmp)/'index')}
        def plumbing(*args,data=None):
            return subprocess.check_output(['git',*args],cwd=ROOT,env=env,input=data).decode().strip()
        plumbing('read-tree',head)
        blob=plumbing('hash-object','-w','--stdin',data=content)
        plumbing('update-index','--cacheinfo','100644,'+blob+','+m.REGISTRY)
        tree=plumbing('write-tree')
        commit=plumbing('commit-tree',tree,'-p',head,'-m','Publish '+issue+' on '+date)
    require(git('diff','--name-only',head,commit)==m.REGISTRY,'候选含登记表以外改动')
    return commit


def prepare_replay(folder,commit,issue):
    folder.mkdir(mode=0o700)
    paths=['src','content','public','scripts','deploy/aliyun/legacy-phase4-baseline.json','package.json','yarn.lock',
           'docs/astro-migration-baseline.json',
           'astro.config.mjs','tsconfig.json','tools.md','program.md','index.md','[0-9][0-9][0-9][0-9]/*.md']
    with tempfile.TemporaryDirectory(prefix='weekly-build-') as tmp:
        src=Path(tmp).resolve()
        with subprocess.Popen(['git','archive',require_version(commit),'--',*paths],cwd=ROOT,stdout=subprocess.PIPE) as proc:
            subprocess.run(['tar','-xf','-','-C',src],stdin=proc.stdout,check=True)
            require(proc.wait()==0,'git archive failed')
        require((src/'yarn.lock').read_bytes()==(ROOT/'yarn.lock').read_bytes(),
                '该提交需要匹配其锁文件的独立构建环境')
        (src/'node_modules').symlink_to(ROOT/'node_modules',target_is_directory=True)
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


def budget(old,new,zip_bytes,used):
    direct.check_rows(old['aliyun'],legacy=True)
    direct.check_rows(new['aliyun'])
    previous_files={n:(s,h) for n,s,h in old['aliyun']}
    files={n:(s,h) for n,s,h in new['aliyun']}
    media=lambda inv:{n:h for n,_,h in inv['edge'] if n.startswith(('img/','media/'))}
    require(media(old).items()<=media(new).items(),'已发布媒体被删改')
    for n,value in previous_files.items():
        if n.endswith('.html'): require(n in files,'历史页面缺失 '+n)
        if n.startswith(('assets/','_astro/','pagefind/','img/')) and n in files:
            require(files[n]==value,'静态资源同名异内容 '+n)
    require(0<zip_bytes<=16*MIB,'ZIP 超出限制')
    expanded=sum(s for s,_ in files.values())
    backup=sum(s for s,_ in previous_files.values())
    preserved=[n for n in files if n not in previous_files and n.startswith(('_astro/','pagefind/','img/'))]
    # The private journal includes both inventories, the new marker and any pre-existing immutable paths.
    metadata=len(direct.canonical([old['aliyun'],new['aliyun'],preserved]))+2*files.get('weekly-release.json',(0,''))[0]+512
    delta=sum(s-previous_files.get(n,(0,''))[0] for n,(s,_) in files.items())
    require(isinstance(used,(int,float)) and used>0,'请提供当前虚拟主机实际用量（MiB）')
    peak=used+(zip_bytes+expanded+backup+metadata)/MIB
    growth=sum(max(0,previous_files[n][0]-files[n][0]) for n in files.keys()&previous_files.keys())
    rollback_peak=used+(backup+metadata+delta+growth+max(s for s,_ in previous_files.values()))/MIB
    require(max(peak,rollback_peak)+10<=200,'虚拟主机容量不足，需至少 10 MiB 余量')
    return dict(estimated_peak_MiB=round(peak,2),recovery_peak_MiB=round(rollback_peak,2),
                backup_bytes=backup,backup_metadata_max_bytes=metadata,estimated_delta_bytes=delta,
                expected_removed=0,files=len(files),zip_bytes=zip_bytes)


def wait_edge(receipt, timeout=600):
    until = time.monotonic()+timeout
    while True:
        status, data, _ = retry(lambda: fetch(EDGE,'weekly-edge.json'))
        require(status in (200,404),'Edge HTTP '+str(status))
        if status == 200:
            remote_marker = json.loads(data)
            if remote_marker.get('commit')==receipt['commit']:
                require(remote_marker==receipt,'同一提交的 Edge 构建摘要不一致')
                return
        require(time.monotonic()<until,'等待 Edge 构建超时')
        time.sleep(10)


def old_links(inv):
    # Generated thumbnails have no legacy Aliyun URL. Edge verified both paths before publication.
    paths = [(n,h) for n,_,h in inv['edge'] if n.startswith('img/') and not n.startswith('img/previews/')]
    snapshot = read(ROOT/'docs/astro-migration-baseline.json')
    originals = dict(paths)
    aliases = [(alias.lstrip('/'), originals[asset.lstrip('/')], asset.lstrip('/'))
               for alias,asset in snapshot['vuepressImagesByDigest'].items()]
    checks = [(name,digest,name) for name,digest in paths] + aliases
    def batch(host, entries):
        c = http.client.HTTPSConnection(host,timeout=20)
        try:
            for n,h,destination in entries:
                status,data,loc = retry(lambda: fetch(host,n,c))
                require((status==200 and direct.digest(data)==h) or
                        (status in (301,302,308) and loc=='https://'+EDGE+'/media/'+h+'/'+destination),host+'/'+n)
        finally:
            c.close()
    with ThreadPoolExecutor(6) as pool:
        jobs = [pool.submit(batch,h,checks[i::3]) for h in direct.HOSTS for i in range(3)]
        for job in jobs:
            job.result()
    return len(checks)


def next_draft(issue,head):
    guard(head)
    year,number = map(int,re.findall(r'\d+',issue))
    if (datetime.now(m.BJT) + m.timedelta(days=7)).year > year:
        year,number = year+1,0
    name = f'{year}/phase-{number+1}.md'
    path = ROOT/name
    path.parent.mkdir(exist_ok=True)
    with path.open('x') as out:
        out.write(f'# 开发者周刊：{year}-{number+1} 期\n')
    git('add','--',name)
    git('commit','-m','Start draft '+name,'--',name)
    git('push','origin','HEAD:refs/heads/dev')
    require(remote()==(git('rev-parse','HEAD'),head),'草稿推送后远端发生变化')
    return name


def archive(folder, commit):
    target = LOCAL/commit
    target.mkdir(mode=0o700,exist_ok=True)
    for name in ('inventory.json','prepared.json','release.zip','weekly-edge.json','candidate/weekly-release.json'):
        dst = target/Path(name).name
        src = folder/name
        if not dst.exists():
            tmp = dst.with_suffix('.part')
            shutil.copyfile(src,tmp)
            tmp.replace(dst)
        require(dst.read_bytes()==src.read_bytes(),'归档已有不同内容 '+name)
    return target


def verify_public(target,report):
    direct.verify(target/'release.zip',False,True)
    report['verified_per_host'] = report['files']
    require(live()[0]==direct.digest((target/'weekly-release.json').read_bytes()),'发布后回执不一致')
    report['old_links_per_host'] = old_links(read(target/'inventory.json'))
    for host in direct.HOSTS:
        status,_,_=retry(lambda:fetch(host,'weekly-missing-'+report['commit']+'.html'))
        require(status==404,host+' 实际缺页状态异常')
    run('node',SMOKE,report['issue'],target/'weekly-release.json',str(report['count']))
    report['browser'] = 'ok'


def today():
    return datetime.now(m.BJT).date().isoformat()


def progress(report,stage):
    report['stage']=stage
    record={key:report[key] for key in ('stage','issue','previous','commit','archive_sha256','backup','intent_id',
                                        'verified_per_host','browser','draft') if key in report}
    if path:=os.getenv('WEEKLY_PROGRESS'):
        save(Path(path),record)
    print('weekly',json.dumps(record,separators=(',',':')),flush=True)
    summary=os.environ.get('GITHUB_STEP_SUMMARY')
    if summary:
        with open(summary,'a') as out:
            # Only opaque hashes, route identifiers and stage names are public.
            for key,value in record.items(): print(f'- {key} `{value}`',file=out)
            print(file=out)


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


def check_weekly_state(selection,refs,*,advanced=False):
    require(os.environ.get('GITHUB_EVENT_NAME')=='schedule' and os.environ.get('GITHUB_REF')=='refs/heads/master'
            and os.environ.get('GITHUB_RUN_ATTEMPT')=='1' and os.environ.get('WEEKLY_PUBLISH_ENABLED')=='true',
            '仅允许已启用的周一定时首次执行')
    require(m.monday(datetime.now(m.BJT)) and today()==selection['date'],'已跨过拟发刊周一')
    require(selection['base']==os.environ.get('GITHUB_SHA'),'受信默认分支已变化')
    expected=(selection['commit'],selection['commit']) if advanced else (selection['head'],selection['base'])
    require(refs==expected,'远端分支发生变化，需核对上次发布记录')


def execute(args,report):
    actions=importlib.import_module('weekly-actions')
    inputs=args.actions_dir.resolve()
    selection=read(inputs/'selection.json')
    commit=require_version(selection['commit'])
    issue=selection['issue']
    migration=bool(args.migrate)
    require(re.fullmatch('[0-9]{4}/phase-[1-9][0-9]*',issue),'期号无效')
    report.update(commit=commit,issue=issue,mode='migration' if migration else 'weekly')
    progress(report,'preflight')
    require(artifact_proof(inputs)==args.proof and re.fullmatch('[a-f0-9]{64}',args.proof or ''),'两次独立构建摘要不符')
    refs=remote()
    if migration:
        require(selection['mode']=='migration' and args.migrate==commit and args.previous_marker==selection['previous'],
                '批准的迁移提交或上期回执不符')
        require(not os.environ.get('GITHUB_ACTIONS') and refs[1]==commit and git('rev-parse','HEAD')==commit
                and m.clean(),'纯迁移须在批准提交与 master 一致的干净检出手动执行')
        require(registry(commit)[-1]['key']==issue,'纯迁移不能改变期号')
    else:
        require(selection['mode']=='weekly','此入口仅允许周一候选')
        if os.getenv('GITHUB_ACTIONS')=='true' and not args.preflight:
            intent_id=os.getenv('WEEKLY_INTENT_ID','')
            require(intent_id.isdecimal(),'缺少持久化的投递意图')
            intent=read(inputs.parent/'weekly-intent.json')
            require(intent['proof']==args.proof and intent['commit']==commit and
                    intent['run']==os.environ['GITHUB_RUN_ID'],'投递意图与本次运行不符')
            report['intent_id']=intent_id
        check_weekly_state(selection,refs)
        head,base=refs
        guard(head)
        require(actions.check_inputs(base,head)==issue,'稿件不一致')
        require(candidate_commit(head,issue,selection['date'])==commit,'独立计算的发布提交不一致')
    count=selection['count']
    require(type(count) is int and count>=0,'核稿计数无效')
    old_hash,marker=live()
    require(old_hash==selection['previous'],'双域回执已变化')
    previous_path=previous(old_hash,marker,inputs/'previous.json')
    if migration:
        require(marker['issue']==issue and marker['commit']!=commit,'纯迁移须沿用上期期号')
        check_migration(marker['commit'],commit,issue)
    else:
        require(marker['commit']==selection['base'] and registry(selection['base'])[-1]['key']==marker['issue'],
                '受信分支与线上版本不一致，只读核对')
        m.check_order(marker['issue'],issue)
    report.update(previous=old_hash,count=count)
    folder=inputs/'out'
    hydrate(folder)
    digest=m.validate(folder,issue,commit)
    inv=read(folder/'inventory.json')
    report.update(budget(read(previous_path),inv,(folder/'release.zip').stat().st_size,args.used_mib))
    report['archive_sha256']=digest
    if args.preflight:
        report.update(status='preflight_ok')
        return
    target=archive(folder,commit)
    require(not (target/'sending.json').exists(),'已有发送意图，先做只读复核')
    require(remote()==refs and live()[0]==old_hash,'分支或双域回执漂移')
    if not migration:
        check_weekly_state(selection,refs)
        progress(report,'push_intent')
        git('push','--atomic','origin',commit+':refs/heads/dev',commit+':refs/heads/master')
        check_weekly_state(selection,remote(),advanced=True)
    progress(report,'edge')
    wait_edge(read(target/'weekly-edge.json'))
    run('node','scripts/verify-weekly-edge-candidate.mjs',folder/'candidate',folder/'inventory.json',previous_path)
    if migration:
        require(remote()==refs,'迁移窗口内分支已变化')
    else:
        check_weekly_state(selection,remote(),advanced=True)
        guard(selection['head'])
    require(live()[0]==old_hash and m.validate(folder,issue,commit)==digest,'签发前候选或上期变化')
    progress(report,'sending')
    save(target/'sending.json',report)
    result=direct.publish(folder/'release.zip',digest,False,previous_path)
    save(target/'receipt.json',result)
    report.update(backup=result['backup'],removed=result['removed'],cleaned=result['cleaned'])
    progress(report,'verify')
    verify_public(target,report)
    if not migration:
        require(remote()==(commit,commit),'已发刊，分支已变化，请只核对下期草稿')
        git('merge','--ff-only',commit)
        progress(report,'draft')
        report['draft']=next_draft(issue,commit)
    report['status']='published'
    progress(report,'done')
    if not migration and os.getenv('GITHUB_ACTIONS')=='true':
        with open(os.environ['GITHUB_OUTPUT'],'a') as out:
            print('commit='+commit,file=out)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--actions-dir',type=Path,help='经独立核验的公开候选')
    parser.add_argument('--proof',default=os.environ.get('WEEKLY_PROOF'),help='独立构建的候选摘要')
    parser.add_argument('--migrate',metavar='REVIEWED_SHA',help='仅换站，保留上期期号与草稿')
    parser.add_argument('--previous-marker',help='纯迁移窗口批准的上期回执 SHA-256')
    parser.add_argument('--verify',metavar='COMMIT',help='只读核对本地归档的候选')
    parser.add_argument('--preflight',action='store_true')
    parser.add_argument('--used-mib',type=float,default=os.environ.get('WEEKLY_USED_MIB') or None)
    args=parser.parse_args()
    os.chdir(ROOT)
    LOCAL.mkdir(mode=0o700,exist_ok=True)
    with (LOCAL/'publish.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        report=dict(status='stopped',started=datetime.now(m.BJT).isoformat())
        try:
            if args.verify:
                require(not args.migrate,'复核不能同时执行迁移')
                target=LOCAL/require_version(args.verify)
                if args.actions_dir:
                    require(artifact_proof(args.actions_dir)==args.proof,'存档摘要不符')
                    selection=read(args.actions_dir/'selection.json')
                    require(selection['commit']==args.verify,'存档提交不符')
                    out=args.actions_dir/'out'
                    hydrate(out)
                    digest=m.validate(out,selection['issue'],args.verify)
                    target=archive(out,args.verify)
                    report.update(commit=args.verify,issue=selection['issue'],files=len(read(out/'inventory.json')['aliyun']),
                                  archive_sha256=digest,count=selection['count'])
                else:
                    report.update(read(target/'sending.json'))
                require(direct.digest((target/'release.zip').read_bytes())==report['archive_sha256'],'归档损坏')
                verify_public(target,report)
                report.update(status='verified',stage='done')
            else:
                require(args.actions_dir and args.proof,'请提供已独立核实的候选及其摘要')
                execute(args,report)
        except Exception as exc:
            report['error']=str(exc)[:300]
            raise
        finally:
            report['finished']=datetime.now(m.BJT).isoformat()
            save(LOCAL/'latest-report.json',report)
            if report.get('commit') and (LOCAL/report['commit']).is_dir() and not args.preflight:
                save(LOCAL/report['commit']/('verification.json' if args.verify else 'report.json'),report)
            print(json.dumps(report,ensure_ascii=False),flush=True)


if __name__=='__main__':
    try:
        main()
    except (ValueError,OSError,subprocess.CalledProcessError,http.client.HTTPException) as exc:
        raise SystemExit(str(exc)) from None
