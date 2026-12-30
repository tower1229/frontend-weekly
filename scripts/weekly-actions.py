"""Trust the master checkout. Candidate builds, including the independent rebuild, are unsigned."""
import argparse
import importlib
import json
import os
from pathlib import Path
import re
import shutil
from tempfile import TemporaryDirectory

p=importlib.import_module('weekly-publish')
m,git,require=p.m,p.git,p.require


media=importlib.import_module('weekly-illustrations')
technical=importlib.import_module('weekly-technical')


def check_inputs(master,head):
    return media.check_inputs(master,head,root=p.ROOT)


def select(*,editorial=True):
    master=os.environ['GITHUB_SHA']
    require(git('rev-parse','HEAD')==git('rev-parse','origin/master')==master,'默认分支已变化')
    head=git('rev-parse','origin/dev')
    require(os.environ.get('EXPECTED_DEV',head)==head,'构建后 dev 已变化')
    issue=check_inputs(master,head)
    git('switch','--no-track','-c','dev',head)
    p.guard(head)
    if editorial:
        date=p.today()
        result=m.editorial(issue,date)
        if result['status']=='ready':
            m.require_weekly_count(result.get('count'))
        with open(os.environ['GITHUB_OUTPUT'],'a') as out:
            print(f'head={head}',file=out)
            print(f"ready={str(result['status']=='ready' and os.environ['GITHUB_EVENT_NAME']=='schedule').lower()}",file=out)
            print(f'date={date}',file=out)
        print(json.dumps(result,ensure_ascii=False))
    return master,head,issue


def public_marker():
    receipts=[]
    for host in p.direct.HOSTS:
        status,data,_=p.retry(lambda:p.fetch(host,'weekly-release.json'))
        require(status==200,'读取线上回执失败 '+host)
        receipts.append(data)
    require(receipts[0]==receipts[1],'双域回执存在差异')
    marker=json.loads(receipts[0])
    p.require_version(marker['commit'])
    require(re.fullmatch('[0-9]{4}/phase-[1-9][0-9]*',marker['issue']),'无效线上期号')
    return p.direct.digest(receipts[0]),marker


def rebuild_previous(folder,version,marker):
    pinned=p.ROOT/'content/v2-inventory.json'
    if pinned.is_file() and p.read(pinned)['commit']==marker['commit']:
        inventory=p.previous(version,marker,pinned)
        shutil.copyfile(inventory,folder/'previous.json')
        return
    with TemporaryDirectory(prefix='weekly-previous-') as tmp:
        root=Path(tmp)/'prior'
        p.prepare_replay(root,marker['commit'],marker['issue'])
        shutil.copyfile(p.previous(version,marker,root/'inventory.json'),folder/'previous.json')


def build(folder,*,migrate=None,previous_marker=None,update=None,inventory=None,standby=False):
    folder.mkdir(mode=0o700)
    version,marker=public_marker()
    if update:
        commit=p.require_version(update)
        head,base=p.remote()
        require(marker['commit']==base and p.registry(base)[-1]['key']==marker['issue'],'技术更新前 master 与线上不符')
        issue=marker['issue']
        if standby:
            require(p.routes.target()=='edge' and base==commit, '只可从当前 Edge 正式版本同步待机阿里云')
            technical.check_checkout(commit)
            version,marker=p.standby_marker()
            p.ancestors(marker['commit'],commit)
            require(marker['commit']!=commit,'阿里云已经是当前版本，只做读回')
            selection=dict(mode='standby',base=base,head=head,commit=commit,issue=issue,
                           previous=version,date=None)
        else:
            selection=technical.selection(base,head,commit,issue,version)
        require(previous_marker==version,'批准的旧版本回执不符')
    elif migrate:
        commit=p.require_version(migrate)
        require(previous_marker==version,'批准的上期回执不符')
        require(git('rev-parse','HEAD')==commit,'需检出经审核的纯迁移提交')
        p.check_migration(marker['commit'],commit,marker['issue'])
        issue=marker['issue']
        selection=dict(mode='migration',commit=commit,previous=version,issue=issue,date=None)
    else:
        base=os.environ['GITHUB_SHA']
        head=git('rev-parse','HEAD')
        require(marker['commit']==base,'master 与双域回执不符，需只读核对上次运行')
        require(p.registry(base)[-1]['key']==marker['issue'],'登记表与线上期号不符')
        issue=check_inputs(base,head)
        date=os.environ['WEEKLY_DATE']
        editorial=m.editorial(issue,date)
        require(date==p.today() and editorial['status']=='ready','期稿或核稿日期已变化')
        commit=p.candidate_commit(head,issue,date)
        selection=dict(mode='weekly',base=base,head=head,commit=commit,issue=issue,date=date,previous=version,count=editorial['count'])
    selection['provider']=p.routes.target()
    if update and inventory:
        # A signed release identity pins both historical inventories. Changing
        # the dependency lock must never rebuild old code with new packages.
        previous=p.previous(version,marker,inventory)
        shutil.copyfile(previous,folder/'previous.json')
    else:
        rebuild_previous(folder,version,marker)
    p.prepare_replay(folder/'out',commit,issue)
    count=p.read(folder/'out/candidate/weekly-release.json')['entryCount']
    require(type(count) is int and count>=0, '站点正文篇数无效')
    if not (migrate or update):
        media.check_artifact(base,head,issue,folder,root=p.ROOT)
        m.require_weekly_count(count)
        require(count==selection['count'], '站点正文篇数与核稿不符')
    else:
        selection['count']=count
    shutil.copyfile(folder/'out/dist/weekly-edge.json',folder/'out/weekly-edge.json')
    p.save(folder/'selection.json',selection)
    proof=p.artifact_proof(folder)
    if os.environ.get('EXPECTED_PROOF'):
        require(proof==os.environ['EXPECTED_PROOF'],'独立构建与首份候选摘要不同')
    print('public candidate',commit,proof)
    if os.environ.get('GITHUB_OUTPUT'):
        with open(os.environ['GITHUB_OUTPUT'],'a') as out: print('proof='+proof,file=out)
    return proof


def intent(folder):
    """Record one candidate before the write job can receive its signing key."""
    selection=p.read(folder/'selection.json')
    proof=p.artifact_proof(folder)
    require(proof==os.environ['WEEKLY_PROOF'],'独立重建摘要不同')
    require(selection['mode']=='weekly','调度只接收周刊候选')
    p.check_weekly_state(selection,p.remote())
    media.check_artifact(selection['base'],selection['head'],selection['issue'],folder,root=p.ROOT)
    candidate=p.candidate_commit(selection['head'],selection['issue'],selection['date'])
    require(candidate==selection['commit'],'待签发提交不符')
    details={key:selection[key] for key in ('base','head','issue','date','previous','commit')}
    details.update(provider=selection['provider'],proof=proof,action='intent',run=os.environ['GITHUB_RUN_ID'],
                   archive=p.direct.digest((folder/'out/release.zip').read_bytes()))
    p.save(folder.parent/'weekly-intent.json',details)


def manual_master():
    require(os.environ.get('GITHUB_EVENT_NAME')=='workflow_dispatch' and
            os.environ.get('GITHUB_REF')=='refs/heads/master','仅限受信 master 手动预检')
    master=os.environ['GITHUB_SHA']
    require(git('rev-parse','HEAD')==git('rev-parse','origin/master')==master,'默认分支变化')
    return master


def prepare_check(folder):
    master=manual_master()
    version,marker=public_marker()
    p.ancestors(marker['commit'],master)
    folder.mkdir(mode=0o700)
    rebuild_previous(folder,version,marker)
    p.save(folder/'manual.json',{'marker':version,'commit':marker['commit'],'issue':marker['issue']})


def check(folder):
    master=manual_master()
    require(p.remote()[1]==master,'预检期间 master 变化')
    if p.routes.target()=='edge':
        version,marker=p.live(inventory=p.read(folder/'previous.json'))
        inspection={'protocol':'edge-git','ready':marker['commit']==master}
    else:
        inspection=p.retry(lambda:p.direct.inspect(False))
        version,marker=p.live(inspection)
        inspection['ready']=inspection.get('ready') is True and 'stagingClean' in inspection and marker['commit']==master
    expected=p.read(folder/'manual.json')
    require(expected=={'marker':version,'commit':marker['commit'],'issue':marker['issue']},'准备后上期回执已变化')
    p.previous(version,marker,folder/'previous.json')
    print(json.dumps({'action':'read_only_preflight','protocol':inspection['protocol'],'writer_ready':inspection['ready'],
                      'previous':version,'commit':marker['commit'],'issue':marker['issue']},ensure_ascii=False))
    require(inspection['ready'] is True,'当前接收器或分支未就绪，保持停发')



if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('step',choices=['select','attach','build','check','prepare-check','prepare-migration','prepare-update','prepare-standby','intent'])
    parser.add_argument('--dir',type=Path)
    parser.add_argument('--commit')
    parser.add_argument('--previous-marker')
    parser.add_argument('--inventory',type=Path,help='与原回执匹配的旧版 inventory.json')
    args=parser.parse_args()
    if args.step in ('select','attach'):
        select(editorial=args.step=='select')
    else:
        require(args.dir or os.getenv('RUNNER_TEMP'),'需指定 --dir 为独立候选目录')
        directory=args.dir or Path(os.environ['RUNNER_TEMP'])/'weekly-input'
        if args.step=='intent': intent(directory)
        elif args.step=='check': check(directory)
        elif args.step=='prepare-check': prepare_check(directory)
        elif args.step in ('prepare-update','prepare-standby'):
            require(args.commit and args.previous_marker and args.dir,'需要指定版本、上期回执及独立输出目录')
            build(directory.resolve(),update=args.commit,inventory=args.inventory,
                  previous_marker=args.previous_marker,standby=args.step=='prepare-standby')
        elif args.step=='prepare-migration':
            require(args.commit and args.previous_marker,'需要批准的迁移提交及上期回执')
            build(directory.resolve(),migrate=args.commit,previous_marker=args.previous_marker)
        else: build(directory.resolve())
