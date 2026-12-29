"""Trust the master checkout. Candidate builds, including the independent rebuild, are unsigned."""
import argparse
import importlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory

p=importlib.import_module('weekly-publish')
m,git,require=p.m,p.git,p.require


def check_inputs(master,head):
    require(master!=head,'dev 与 master 相同，先核对上次发刊，禁止自动重发')
    p.ancestors(master,head)
    draft=None
    cover=None
    for entry in git('diff','--raw','--no-renames',master,head).splitlines():
        fields,path=entry.split('\t',1)
        parts=fields.split()
        require(parts[1]=='100644' and parts[-1]=='A','仅接收新增普通文件：'+path)
        if re.fullmatch(r'[0-9]{4}/phase-[1-9][0-9]*\.md',path):
            require(draft is None,'存在多个候选期刊')
            draft=path
        else:
            require(cover is None and re.fullmatch(r'public/img/bing/[0-9]{8}\.(?:jpe?g|webp|png)',path),
                    'dev 有未审核的非稿件改动：'+path)
            cover=path
    require(draft,'缺少唯一下一期稿件')
    issue=draft[:-3]
    m.check_order(p.registry(master)[-1]['key'],issue)
    if cover:
        source=git('show',head+':'+draft)
        # The editorial inspector verifies the linked cover, its date, image bytes and attribution.
        first_image=re.search(r'!\[[^\]\n]*\]\((/img/bing/[^)\s]+)\)',source)
        require(first_image and 'public'+first_image[1]==cover,'新增封面与本期封面不符')
    return issue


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


def build(folder,*,migrate=None,previous_marker=None):
    folder.mkdir(mode=0o700)
    version,marker=public_marker()
    if migrate:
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
    rebuild_previous(folder,version,marker)
    p.prepare_replay(folder/'out',commit,issue)
    if migrate:
        script=("import {load} from 'cheerio'; import {readFileSync} from 'node:fs'; "
                "const $=load(readFileSync(process.argv[1])); "
                "console.log($('main .edition-entry').length || $('main li > a:first-child').length)")
        selection['count']=int(subprocess.check_output(['node','--input-type=module','-e',script,
            folder/'out/candidate'/(issue+'.html')],cwd=p.ROOT,text=True))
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
    candidate=p.candidate_commit(selection['head'],selection['issue'],selection['date'])
    require(candidate==selection['commit'],'待签发提交不符')
    details={key:selection[key] for key in ('base','head','issue','date','previous','commit')}
    details.update(proof=proof,action='intent',run=os.environ['GITHUB_RUN_ID'],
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
    inspection=p.retry(lambda:p.direct.inspect(False))
    version,marker=p.live(inspection)
    expected=p.read(folder/'manual.json')
    require(expected=={'marker':version,'commit':marker['commit'],'issue':marker['issue']},'准备后上期回执已变化')
    p.previous(version,marker,folder/'previous.json')
    print(json.dumps({'action':'read_only_preflight','protocol':inspection['protocol'],'writer_ready':inspection['ready'],
                      'previous':version,'commit':marker['commit'],'issue':marker['issue']},ensure_ascii=False))



if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('step',choices=['select','attach','build','check','prepare-check','prepare-migration','intent'])
    parser.add_argument('--dir',type=Path)
    parser.add_argument('--commit')
    parser.add_argument('--previous-marker')
    args=parser.parse_args()
    if args.step in ('select','attach'):
        select(editorial=args.step=='select')
    else:
        directory=args.dir or Path(os.environ['RUNNER_TEMP'])/'weekly-input'
        if args.step=='intent': intent(directory)
        elif args.step=='check': check(directory)
        elif args.step=='prepare-check': prepare_check(directory)
        elif args.step=='prepare-migration':
            require(args.commit and args.previous_marker,'需要批准的迁移提交及上期回执')
            build(directory.resolve(),migrate=args.commit,previous_marker=args.previous_marker)
        else: build(directory.resolve())
