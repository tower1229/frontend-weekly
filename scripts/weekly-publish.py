"""Coordinate reviewed weekly, technical and standby releases. Keep writes explicit."""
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
from weekly_artifacts import (MIB, PUBLIC_ARTIFACT, artifact_proof, budget, continuity, hydrate,
                              prepare_replay, read, require_version, save)

m = importlib.import_module('weekly-monday')
direct, git, run, require = m.direct, m.git, m.run, m.require
ROOT, LOCAL = m.ROOT, m.ROOT/'.weekly-local'
routes = importlib.import_module('weekly-targets')
technical = importlib.import_module('weekly-technical')
EDGE, retry, fetch = routes.EDGE, routes.retry, routes.fetch
SMOKE = 'scripts/weekly-smoke.mjs'


def live(inspection=None,*,inventory=None):
    if routes.target() == 'edge':
        return routes.public_marker('edge',inventory=inventory)
    if inspection is None:
        inspection=retry(lambda:direct.inspect(False))
        require(inspection.get('ready') is True,'接收器未就绪，检查旧入口和待恢复状态')
    return routes.public_marker('aliyun', expected=inspection['current'])


def standby_marker():
    status, data, _ = retry(lambda:direct.origin_fetch('weekly-release.json'))
    require(status == 200, '待机阿里云回执不可读')
    marker = json.loads(data)
    require_version(marker['commit'])
    return direct.digest(data), marker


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


def cutover_hosts():
    # The maintenance name cannot prove that TLS and both public vhosts work.
    return tuple(dict.fromkeys((*direct.HOSTS,*direct.origin_hosts())))


def check_image(host, name, digest, destination, response):
    status,data,loc = response
    if status in (301,302,307,308):
        immutable='https://'+EDGE+'/media/'+digest+'/'+destination
        if loc == immutable:
            return  # verify-weekly-edge-candidate checks the immutable URL.
        # A previously inactive Aliyun site may have skipped several releases.
        # Check the actual bytes behind the public-path fallback too.
        require(loc=='https://'+EDGE+'/'+destination and name==destination and
                name.startswith(('img/bing/', 'img/issues/', 'img/previews/')),host+'/'+name)
        status,data,_=retry(lambda:fetch(EDGE,destination))
    require(status==200 and direct.digest(data)==digest,host+'/'+name)


def old_links(inv,*,origin=False,cutover=False):
    paths = [(n,h) for n,_,h in inv['edge'] if n.startswith('img/') and
             (cutover or not n.startswith('img/previews/'))]
    snapshot = read(ROOT/'docs/astro-migration-baseline.json')
    originals = dict(paths)
    aliases = [(alias.lstrip('/'), originals[asset.lstrip('/')], asset.lstrip('/'))
               for alias,asset in snapshot['vuepressImagesByDigest'].items()]
    checks = [(name,digest,name) for name,digest in paths] + aliases
    def batch(host, entries):
        c = http.client.HTTPSConnection(host,timeout=20)
        try:
            for n,h,destination in entries:
                response=retry(lambda: direct.origin_fetch(n,host) if origin else fetch(host,n,c))
                check_image(host,n,h,destination,response)
        finally:
            c.close()
    hosts=(cutover_hosts() if cutover else direct.origin_hosts()) if origin else direct.HOSTS
    with ThreadPoolExecutor(6) as pool:
        jobs = [pool.submit(batch,h,checks[i::3]) for h in hosts for i in range(3)]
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
    inventory = read(target/'inventory.json')
    marker = (target/'weekly-release.json').read_bytes()
    provider = routes.target()
    require(report.get('provider', provider) == provider, '验收目标与发刊记录不同')
    report['public_files'] = {host:routes.verify_host(host,provider,inventory,marker) for host in direct.HOSTS}
    report['verified_per_host'] = len(inventory[provider])
    report['old_links_per_host'] = old_links(inventory)
    run('node',SMOKE,report['issue'],target/'weekly-release.json',str(report['count']))
    routes.public_marker(provider, expected=direct.digest(marker), inventory=inventory)
    if report.get('mode')=='standby':
        report['standby_files']={host:routes.verify_host(host,'aliyun',inventory,marker,origin=True)
                                 for host in direct.origin_hosts()}
        report['standby_links']=old_links(inventory,origin=True)
    report['browser'] = 'ok'


def today():
    return datetime.now(m.BJT).date().isoformat()


def progress(report,stage):
    report['stage']=stage
    record={key:report[key] for key in ('stage','provider','mode','issue','previous','commit','archive_sha256','backup','intent_id',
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


def check_weekly_state(selection,refs,*,advanced=False):
    require(os.environ.get('GITHUB_EVENT_NAME')=='schedule' and os.environ.get('GITHUB_REF')=='refs/heads/master'
            and os.environ.get('GITHUB_RUN_ATTEMPT')=='1' and os.environ.get('WEEKLY_PUBLISH_ENABLED')=='true',
            '仅允许已启用的周一定时首次执行')
    m.require_weekly_count(selection.get('count'))
    require(m.monday(datetime.now(m.BJT)) and today()==selection['date'],'已跨过拟发刊周一')
    require(selection['base']==os.environ.get('GITHUB_SHA'),'受信默认分支已变化')
    expected=(selection['commit'],selection['commit']) if advanced else (selection['head'],selection['base'])
    require(refs==expected,'远端分支发生变化，需核对上次发布记录')


def check_capacity(folder,previous_path,digest,report,prior_backup):
    path = folder/'release.zip'
    old, new = read(previous_path), read(folder/'inventory.json')
    if report['mode']=='technical':
        def originals(inv):
            return {(n,length,h) for n,length,h in inv['edge']
                    if n.startswith('img/') and not n.startswith('img/previews/')}
        require(originals(old)==originals(new),'技术发布不能更改原图或加入新插图')
    if report['provider']=='edge' and report['mode']!='standby':
        continuity(old,new,path.stat().st_size)
        report.update(files=len(new['edge']),zip_bytes=path.stat().st_size)
        return
    preflight=direct.preflight(path,digest,False,previous_path,previous_backup=prior_backup)
    quota=preflight['quota']
    report['host_peak_MiB']=round(quota['peakBytes']/MIB,2)
    report.update(budget(old,new,path.stat().st_size,quota['chargedBytes']/MIB))


def approve_manual_update(args,selection,refs):
    commit=selection['commit']
    if selection['mode']=='technical':
        technical.verify(selection,refs,args.update,args.previous_marker)
    else:
        require(selection['mode']=='standby' and args.sync_aliyun==commit and
                selection['previous']==args.previous_marker and selection['provider']=='edge',
                '待机同步未绑定当前 Edge 提交和旧版阿里云回执')
        technical.check_checkout(commit)
        require(refs==(selection['head'],commit) and selection['base']==commit,'待机同步的基准分支发生变化')
    require(registry(commit)[-1]['key']==selection['issue'],'技术版本与已发刊登记不符')


def advance(selection,refs,report):
    mode=selection['mode']
    if mode in ('standby','migration'):
        return refs
    if mode=='weekly':
        check_weekly_state(selection,refs)
    commit=selection['commit']
    dev=selection.get('dev_after',commit) if mode=='technical' else commit
    progress(report,'push_intent')
    git('push','--atomic','origin',dev+':refs/heads/dev',commit+':refs/heads/master')
    require(remote()==(dev,commit),'发布分支没有同步到批准的提交')
    return dev,commit


def execute(args,report):
    actions=importlib.import_module('weekly-actions')
    inputs=args.actions_dir.resolve()
    selection=read(inputs/'selection.json')
    commit=require_version(selection['commit'])
    issue=selection['issue']
    migration=bool(args.migrate)
    update=bool(getattr(args,'update',None))
    standby=bool(getattr(args,'sync_aliyun',None))
    provider=routes.target()
    require(selection['provider']==provider,'候选构建与批准的部署目标不一致')
    deploying=provider=='aliyun' or standby
    previous_backup=getattr(args,'previous_backup',None)
    require(deploying or not previous_backup,'Edge 发布不处理阿里云备份')
    require(re.fullmatch('[0-9]{4}/phase-[1-9][0-9]*',issue),'期号无效')
    report.update(commit=commit,issue=issue,mode=selection['mode'],provider=provider)
    progress(report,'preflight')
    require(artifact_proof(inputs)==args.proof and re.fullmatch('[a-f0-9]{64}',args.proof or ''),'两次独立构建摘要不符')
    refs=remote()
    if update or standby:
        require(selection['mode']==('standby' if standby else 'technical'),'手动发布模式与候选不符')
        approve_manual_update(args,selection,refs)
        technical.require_paused(provider)
    elif migration:
        require(provider=='aliyun','旧站迁移仅支持阿里云')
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
            require(intent['proof']==args.proof and intent['commit']==commit and intent.get('provider')==provider and
                    intent['run']==os.environ['GITHUB_RUN_ID'],'投递意图与本次运行不符')
            report['intent_id']=intent_id
        check_weekly_state(selection,refs)
        head,base=refs
        guard(head)
        require(actions.check_inputs(base,head)==issue,'稿件不一致')
        require(candidate_commit(head,issue,selection['date'])==commit,'独立计算的发布提交不一致')
    count=selection['count']
    require(type(count) is int and count>=0,'核稿计数无效')
    def prior():
        if standby:
            return standby_marker()
        return live(inventory=read(inputs/'previous.json')) if provider=='edge' else live()
    old_hash,marker=prior()
    require(old_hash==selection['previous'],'双域回执已变化')
    previous_path=previous(old_hash,marker,inputs/'previous.json')
    if standby:
        ancestors(marker['commit'],commit)
        require(marker['commit']!=commit,'同一版本不得重复投递')
    elif migration:
        require(marker['issue']==issue and marker['commit']!=commit,'纯迁移须沿用上期期号')
        check_migration(marker['commit'],commit,issue)
    else:
        require(marker['commit']==selection['base'] and registry(selection['base'])[-1]['key']==marker['issue'],
                '受信分支与线上版本不一致，只读核对')
        if update:
            require(issue==marker['issue'],'技术更新不能改变期号')
        else:
            m.check_order(marker['issue'],issue)
    report.update(previous=old_hash,count=count)
    folder=inputs/'out'
    hydrate(folder)
    digest=m.validate(folder,issue,commit)
    marker_path=folder/'candidate/weekly-release.json'
    if selection['mode']=='weekly':
        actual=read(marker_path).get('entryCount')
        m.require_weekly_count(actual)
        require(actual==count,'候选篇数与核稿不符')
    public_hash=direct.digest(marker_path.read_bytes())
    if standby:
        require(live(inventory=read(folder/'inventory.json'))[0]==public_hash,'待机同步候选与当前 Edge 正式版本不符')
    check_capacity(folder,previous_path,digest,report,previous_backup)
    report['archive_sha256']=digest
    if args.preflight:
        report.update(status='preflight_ok')
        return
    target=archive(folder,commit)
    require(not (target/'sending.json').exists(),'已有发送意图，先做只读复核')
    if update or standby:
        technical.require_paused(provider)
    require(prior()[0]==old_hash and remote()==refs,'分支或双域回执漂移')
    save(target/('standby-intent.json' if standby else 'intent.json'),report)
    advanced=advance(selection,refs,report)
    progress(report,'edge')
    wait_edge(read(target/'weekly-edge.json'))
    run('node','scripts/verify-weekly-edge-candidate.mjs',folder/'candidate',folder/'inventory.json',previous_path)
    require(remote()==advanced,'发布窗口内分支已变化')
    if selection['mode']=='weekly':
        check_weekly_state(selection,advanced,advanced=True)
        guard(selection['head'])
    require(m.validate(folder,issue,commit)==digest,'候选内容变化')
    if deploying:
        require(prior()[0]==old_hash,'阿里云上期回执变化')
        if standby:
            require(live(inventory=read(folder/'inventory.json'))[0]==public_hash,'Edge 正式站已变化')
        if update or standby:
            require(remote()==advanced,'发送前远端分支已变化')
        progress(report,'sending')
        save(target/'sending.json',report)
        result=direct.publish(folder/'release.zip',digest,False,previous_path)
        save(target/'receipt.json',result)
        report.update(backup=result['backup'],removed=result['removed'],cleaned=result['cleaned'])
    progress(report,'verify')
    verify_public(target,report)
    if deploying:
        progress(report,'finalize')
        rotation=direct.finalize(folder/'release.zip',digest,False,result,previous_backup=previous_backup)
        save(target/'finalized.json',rotation)
        report['retired']=rotation.get('retired')
    if selection['mode']=='weekly':
        require(remote()==(commit,commit),'已发刊，分支已变化，请只核对下期草稿')
        git('merge','--ff-only',commit)
        progress(report,'draft')
        report['draft']=next_draft(issue,commit)
    report['status']='published'
    progress(report,'done')
    if selection['mode']=='weekly' and os.getenv('GITHUB_ACTIONS')=='true':
        with open(os.environ['GITHUB_OUTPUT'],'a') as out:
            print('commit='+commit,file=out)


def archived_intent(target):
    # A standby operation can follow an Edge release of exactly the same SHA.
    # An interrupted handoff must never silently fall back to a public-only check.
    if (target/'standby-intent.json').exists():
        intent=read(target/'standby-intent.json')
        require(intent.get('mode')=='standby' and intent.get('provider')=='edge','待机投递记录不符')
    else:
        intent=read(target/('sending.json' if (target/'sending.json').exists() else 'intent.json'))
    require(intent.get('commit')==target.name,'投递记录提交不符')
    return intent


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--actions-dir',type=Path,help='经独立核验的公开候选')
    parser.add_argument('--proof',default=os.environ.get('WEEKLY_PROOF'),help='独立构建的候选摘要')
    mode=parser.add_mutually_exclusive_group()
    mode.add_argument('--update',metavar='REVIEWED_SHA',help='手动技术更新，保持期号和在编稿')
    mode.add_argument('--sync-aliyun',metavar='EDGE_SHA',help='同步已验收的 Edge 版本到待机阿里云')
    mode.add_argument('--migrate',metavar='REVIEWED_SHA',help='仅换站，保留上期期号与草稿')
    parser.add_argument('--previous-marker',help='纯迁移窗口批准的上期回执 SHA-256')
    mode.add_argument('--verify',metavar='COMMIT',help='只读核对本地归档的候选')
    parser.add_argument('--preflight',action='store_true')
    parser.add_argument('--previous-backup',help='首次受信旧备份 ID，显式批准后才认领')
    args=parser.parse_args()
    os.chdir(ROOT)
    LOCAL.mkdir(mode=0o700,exist_ok=True)
    with (LOCAL/'publish.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        report=dict(status='stopped',started=datetime.now(m.BJT).isoformat())
        try:
            if args.verify:
                require(not args.previous_backup,'复核不得请求清理备份')
                target=LOCAL/require_version(args.verify)
                if args.actions_dir:
                    require(artifact_proof(args.actions_dir)==args.proof,'存档摘要不符')
                    selection=read(args.actions_dir/'selection.json')
                    require(selection['commit']==args.verify,'存档提交不符')
                    if (target/'standby-intent.json').exists():
                        require(selection['mode']=='standby','该提交有待机记录，请使用对应的待机候选或仅指定提交复核')
                    out=args.actions_dir/'out'
                    hydrate(out)
                    digest=m.validate(out,selection['issue'],args.verify)
                    target=archive(out,args.verify)
                    report.update(commit=args.verify,issue=selection['issue'],provider=selection['provider'],mode=selection['mode'],files=len(read(out/'inventory.json')['aliyun']),
                                  archive_sha256=digest,count=selection['count'])
                else:
                    report.update(archived_intent(target))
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
                key='verification.json' if args.verify else 'report.json'
                save(LOCAL/report['commit']/('standby-'+key if report.get('mode')=='standby' else key),report)
            print(json.dumps(report,ensure_ascii=False),flush=True)


if __name__=='__main__':
    try:
        main()
    except (ValueError,OSError,subprocess.CalledProcessError,http.client.HTTPException) as exc:
        raise SystemExit(str(exc)) from None
