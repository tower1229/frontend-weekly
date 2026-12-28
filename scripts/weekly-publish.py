"""One local writer for a reviewed dev commit. All production writes are explicit stages."""
import argparse
from contextlib import contextmanager, nullcontext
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
import sys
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


def live():
    version = retry(lambda: direct.inspect(False))['current']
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


def check_master(live_commit, master, head, actions=False):
    if master in (live_commit, head):
        return
    # The scheduled workflow has to land on the default branch before its
    # first run. Only the automation files may differ from the signed release.
    require(actions and master == os.environ.get('GITHUB_SHA'), '远端 master 与线上版本不符')
    ancestors(live_commit, master)
    changed = git('diff', '--no-renames', '--name-only', live_commit, master).splitlines()
    require(changed and set(changed) <= {
        '.github/workflows/weekly-publish.yml', '.github/weekly-actions.txt',
        'scripts/weekly-publish.py', 'scripts/weekly-actions.py', 'scripts/test-weekly-actions.py',
    }, 'master 存在发刊自动化以外的未上线改动')


def count_articles(issue):
    result = subprocess.run(['node','scripts/check-issue.mjs',issue],cwd=ROOT,
                            text=True, capture_output=True)
    print(result.stdout.strip(),flush=True)
    match = re.search(r'：(\d+) 篇',result.stdout)
    require(match and (not result.returncode or '未达门槛' in result.stderr),
            result.stderr.strip() or '核稿失败')
    return int(match[1])


def prepare_replay(folder, commit, issue):
    # Export tracked build inputs only. Never edit or hide the next draft in dev.
    folder.mkdir(mode=0o700)
    src = folder/'source'
    src.mkdir()
    paths = ['.vitepress/config.mts','*.md','public','scripts','deploy/aliyun','package.json','yarn.lock']
    with subprocess.Popen(['git','archive',commit,'--',*paths],cwd=ROOT,stdout=subprocess.PIPE) as proc:
        subprocess.run(['tar','-xf','-','-C',src],stdin=proc.stdout,check=True)
        require(proc.wait()==0,'git archive failed')
    # Vue scoped CSS includes paths relative to the project. A symlink changes
    # those IDs. APFS clones keep paths identical without duplicating file data.
    modules = src/'node_modules'
    if sys.platform == 'darwin':
        subprocess.run(['cp','-cR',ROOT/'node_modules',modules],check=True)
    else:
        shutil.copytree(ROOT/'node_modules',modules,symlinks=True)
    subprocess.run(['node','scripts/build-weekly.mjs','--outDir',folder/'dist'],cwd=src,
                   env={**os.environ,'WEEKLY_ARCHIVE_COMMIT':commit},check=True)
    run('node','scripts/check-issue.mjs',issue,'--built',folder/'dist')
    run('node','scripts/weekly-edge-candidate.mjs',folder/'dist',commit,issue,
        folder/'candidate',folder/'inventory.json')
    digest = m.rehearse(folder/'candidate',folder)
    save(folder/'prepared.json',dict(issue=issue,commit=commit,archive=digest,
                                   inventory=direct.digest((folder/'inventory.json').read_bytes())))


def budget(old,new,zip_bytes,used):
    previous_files = {n:(s,h) for n,s,h in old['aliyun']}
    files = {n:(s,h) for n,s,h in new['aliyun']}
    media = lambda inv: {n:h for n,_,h in inv['edge'] if n.startswith(('img/','media/'))}
    require(media(old).items() <= media(new).items(),'已发布媒体被删改')
    for n,value in previous_files.items():
        if n.endswith('.html'):
            require(n in files,'历史页面缺失 '+n)
        if n.startswith('assets/') and n in files:
            require(files[n]==value,'静态资源同名异内容 '+n)
    unpacked = sum(s for s,_ in files.values())
    require(0 < zip_bytes <= 16*MIB and unpacked <= 32*MIB and len(files)<=1500
            and all(0<s<=8*MIB for s,_ in files.values()),'超过接收器限制')
    removed = [n for n in previous_files.keys()-files.keys() if n.startswith('assets/')]
    delta = sum(s-previous_files.get(n,(0,''))[0] for n,(s,_) in files.items())
    delta -= sum(previous_files[n][0] for n in removed)
    peak = used + (zip_bytes+unpacked)/MIB
    require(0 < used and peak+10 <= 200,'虚拟主机容量不足，需至少 10 MiB 余量')
    return dict(estimated_peak_MiB=round(peak,2),estimated_delta_bytes=delta,
                expected_removed=len(removed),files=len(files),zip_bytes=zip_bytes)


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
    paths = [(n,h) for n,_,h in inv['edge'] if n.startswith('img/')]
    def batch(host, entries):
        c = http.client.HTTPSConnection(host,timeout=20)
        try:
            for n,h in entries:
                status,data,loc = retry(lambda: fetch(host,n,c))
                require((status==200 and direct.digest(data)==h) or
                        (status==302 and loc=='https://'+EDGE+'/media/'+h+'/'+n),host+'/'+n)
        finally:
            c.close()
    with ThreadPoolExecutor(6) as pool:
        jobs = [pool.submit(batch,h,paths[i::3]) for h in direct.HOSTS for i in range(3)]
        for job in jobs:
            job.result()
    return len(paths)


def next_draft(issue,head):
    guard(head)
    year,number = map(int,re.findall(r'\d+',issue))
    if (datetime.now(m.BJT) + m.timedelta(days=7)).year > year:
        year,number = year+1,0
    name = f'{year}/phase-{number+1}.md'
    path = ROOT/name
    footer = (ROOT/(issue+'.md')).read_text().split('## 加群交流\n',1)[1]
    path.parent.mkdir(exist_ok=True)
    with path.open('x') as out:
        out.write(f'# 前端周刊：{year}-{number+1} 期\n\n## 技术实践\n\n## 行业周边\n\n## 加群交流\n'+footer)
    git('add','--',name)
    git('commit','-m','Start draft '+name,'--',name)
    git('push','origin','HEAD:refs/heads/dev')
    require(remote()==(git('rev-parse','HEAD'),head),'草稿推送后远端发生变化')
    return name


@contextmanager
def workspace():
    folder = Path(tempfile.mkdtemp(prefix='weekly-publish-')).resolve()
    try:
        yield folder
    finally:
        # Our own child processes have exited. Preserve a directory in use by another reader.
        check = subprocess.run(['lsof','+D',folder],capture_output=True)
        if check.returncode==1 and not check.stdout and not check.stderr:
            shutil.rmtree(folder)
        else:
            print('临时目录占用情况需核实，保留',folder)


def archive(folder, commit):
    target = LOCAL/commit
    target.mkdir(mode=0o700,exist_ok=True)
    for name in ('inventory.json','prepared.json','release.zip','dist/weekly-edge.json','candidate/weekly-release.json'):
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
    run('node',SMOKE,report['issue'],target/'weekly-release.json',str(report['count']))
    report['browser'] = 'ok'


def execute(args,report):
    head = git('rev-parse','HEAD')
    guard(head)
    replay = args.replay
    actions = getattr(args, 'actions_dir', None)
    if actions:
        require(os.environ.get('GITHUB_EVENT_NAME') == 'schedule' and
                os.environ.get('GITHUB_REF') == 'refs/heads/master' and
                os.environ.get('GITHUB_RUN_ATTEMPT') == '1', '仅允许周一定时任务首次执行')
    commit = replay or head
    require(re.fullmatch('[0-9a-f]{40}',commit),'必须指定完整提交')
    report.update(commit=commit,mode='replay' if replay else 'weekly',stage='preflight')
    if not replay:
        require(m.monday(datetime.now(m.BJT)),'不在北京时间周一')
        issue = m.latest()
        report.update(issue=issue,count=count_articles(issue))
        if report['count']<7:
            report.update(status='deferred')
            return
    dev,master = remote()
    if actions:
        require((dev,master) == (head,os.environ['GITHUB_SHA']), '构建后分支发生变化')
    ancestors(dev,head)
    ancestors(master,commit)
    ancestors(commit,head)
    old_hash,marker = live()
    previous_path = previous(old_hash,marker,actions/'previous.json' if actions else None)
    old = read(previous_path)
    if replay:
        issue = marker['issue']
        require(master in (marker['commit'],commit) and commit!=marker['commit'],'演练必须基于当前线上版本并使用新提交')
        require(git('rev-parse',commit+'^')==marker['commit'],'演练提交必须直接继承线上版本')
        changes = git('diff','--name-only',marker['commit'],commit).splitlines()
        require(changes and all(n.startswith('scripts/') or n in ('AGENTS.md','deploy/aliyun/direct.py')
                                for n in changes),'演练不能修改周刊内容')
        require(not git('diff',head,commit,'--',issue+'.md','scripts','deploy/aliyun','package.json','yarn.lock'),
                '演练与 dev 工具或正文不同')
        report.update(issue=issue,count=count_articles(issue))
        require(report['count']>=7,'演练期不满足篇数要求')
    else:
        m.check_order(marker['issue'],issue)
        check_master(marker['commit'],master,head,bool(actions))
        require(git('ls-files','--',issue+'.md')==issue+'.md','待发布正文未提交')
    require(git('diff','--name-only',marker['commit'],commit,'--','.local-secrets','.weekly-local','docs/weekly-production.md')=='','私有材料不得发布')
    report.update(previous=marker['commit'],url='https://frontend-weekly.com/'+issue+'.html')
    require(shutil.disk_usage(tempfile.gettempdir()).free>300*MIB,'本地临时空间不足')
    run('node',SMOKE,'--check')
    if master!=commit:
        git('push','--dry-run','--atomic','origin',head+':refs/heads/dev',commit+':refs/heads/master')
    # Stage immutable files before publishing. A lost POST response is never retried.
    with (nullcontext(actions) if actions else workspace()) as tmp:
        folder = Path(tmp).resolve()/'out'
        report['stage']='build'
        if actions:
            # Never execute a VitePress build with the production key available.
            run('node','scripts/check-issue.mjs',issue,'--built',folder/'dist')
        elif replay:
            prepare_replay(folder,commit,issue)
        else:
            run(sys.executable,'-B','scripts/weekly-monday.py','prepare','--dir',folder)
        digest = m.validate(folder,issue,commit)
        inv = read(folder/'inventory.json')
        if replay:
            require(inv['edge']==old['edge'],'演练构建与线上页面或媒体存在差异')
        used = args.used_mib if args.used_mib is not None else sum(s for _,s,_ in old['aliyun'])/MIB+32
        report.update(budget(old,inv,(folder/'release.zip').stat().st_size,used))
        report.update(archive_sha256=digest,capacity_source='panel' if args.used_mib is not None else 'inventory + 32 MiB reserve')
        guard(head)
        require(remote()==(dev,master),'构建期间远端变动')
        if args.preflight:
            report.update(status='preflight_ok')
            return
        target = archive(folder,commit)
        require(not (target/'sending.json').exists(),'已有发包记录，只能先执行 --verify')
        require(live()[0]==old_hash,'线上版本在准备期间发生变化')
        if not replay:
            require(m.monday(datetime.now(m.BJT)),'已跨过周一')
        report['stage']='push'
        if master!=commit:
            print('快进推送已验收提交',commit,flush=True)
            git('push','--atomic','origin',head+':refs/heads/dev',commit+':refs/heads/master')
        require(remote()==(head,commit),'快进结果不符合预期')
        report['stage']='edge'
        receipt = read(target/'weekly-edge.json')
        print('等待 Edge 部署回执',flush=True)
        wait_edge(receipt)
        start = time.monotonic()
        run('node','scripts/verify-weekly-edge-candidate.mjs',folder/'candidate',folder/'inventory.json',previous_path)
        report.update(edge_seconds=round(time.monotonic()-start,1),edge_paths=inv['media']*2)
        require(m.validate(folder,issue,commit)==digest,'候选内容变化')
        guard(head)
        require(remote()==(head,commit),'签名前远端变化')
        require(count_articles(issue)==report['count'],'正文发生变化')
        run('node','scripts/check-issue.mjs',issue,'--built',folder/'dist')
        require(replay or m.monday(datetime.now(m.BJT)),'已跨过周一')
        report['stage']='send'
        save(target/'sending.json',report)
        result = direct.publish(folder/'release.zip',digest,False,previous_path)
        save(target/'receipt.json',result)
        report.update(removed=result['removed'],cleaned=result['cleaned'])
        report['stage']='verify'
        verify_public(target,report)
        guard(head)
        require(remote()==(head,commit),'发布完成，分支已变化，需核对草稿')
        if not replay:
            report['stage']='draft'
            report['draft'] = next_draft(issue,head)
        report.update(status='published',stage='done')


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    mode=parser.add_mutually_exclusive_group()
    mode.add_argument('--replay',metavar='SHA',help='explicit, same-content production rehearsal')
    mode.add_argument('--verify',metavar='SHA',help='read back an archived attempt, no writes to production')
    mode.add_argument('--actions-dir',type=Path,help='validated inputs from the unsigned GitHub Actions build')
    parser.add_argument('--preflight',action='store_true',help='stop before pushing or publishing')
    parser.add_argument('--used-mib',type=float,help='fresh panel usage, otherwise conservative inventory estimate')
    args=parser.parse_args()
    os.chdir(ROOT)
    LOCAL.mkdir(mode=0o700,exist_ok=True)
    with (LOCAL/'publish.lock').open('a') as lock:
        try:
            fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:
            raise ValueError('已有发布任务运行，停止重复执行') from None
        report=dict(status='stopped',started=datetime.now(m.BJT).isoformat())
        try:
            if args.verify:
                require(re.fullmatch('[a-f0-9]{40}',args.verify),'必须指定完整提交')
                target = LOCAL/args.verify
                report.update(read(target/'sending.json'),stage='verify')
                require(direct.digest((target/'release.zip').read_bytes())==report['archive_sha256'],'归档损坏')
                verify_public(target,report)
                report.update(status='verified')
            else:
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
    except (ValueError, OSError, subprocess.CalledProcessError, http.client.HTTPException) as exc:
        raise SystemExit(str(exc)) from None
