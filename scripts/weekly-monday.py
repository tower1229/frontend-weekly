"""Scheduled editorial checks, Edge readback and signed direct publication."""
import argparse
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile
import sys

ROOT = Path(__file__).resolve().parents[1]
DEPLOY = ROOT/'deploy/aliyun'
sys.path.insert(0,str(DEPLOY))
import direct

BJT = timezone(timedelta(hours=8))
PHASE4 = json.loads((DEPLOY/'legacy-phase4-baseline.json').read_text())['sourceCommit']


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def run(*args, capture=False):
    return subprocess.run(args, cwd=ROOT, check=True, text=True,
                          stdout=subprocess.PIPE if capture else None).stdout


def git(*args):
    return run('git', *args, capture=True).strip()


def latest():
    issues = [p.relative_to(ROOT).with_suffix('').as_posix() for p in ROOT.glob('20[0-9][0-9]/phase-*.md')]
    return max(issues, key=lambda n: tuple(map(int,re.findall(r'\d+', n))))


def monday(now):
    return now.astimezone(BJT).weekday() == 0


def rehearse(candidate, work):
    archive=work/'release.zip'
    direct.package(candidate,work/'inventory.json',archive)
    with ZipFile(archive) as z:
        require(z.testzip() is None,'ZIP integrity failure')
        for n in z.namelist():
            require(z.read(n)==(candidate/n).read_bytes(),n)
    print('ZIP entries OK. Nothing uploaded.')
    return sha256(archive.read_bytes()).hexdigest()


def clean():
    # Untracked historical deployment experiments are not inputs to VitePress.
    return (not git('status','--porcelain','--untracked-files=no') and
            not git('ls-files','--others','--exclude-standard','--','*.md','public','.vitepress','*.mts','*.ts','*.vue',':(exclude)docs/weekly-production.md'))


def current_issue():
    import http.client
    seen=[]
    for host in direct.HOSTS:
        client=http.client.HTTPSConnection(host,timeout=20)
        try:
            client.request('GET','/weekly-release.json',headers={'Cache-Control':'no-cache'})
            response=client.getresponse()
            require(response.status==200,'cannot confirm live issue')
            seen.append(json.loads(response.read(8192)))
        finally:
            client.close()
    require(seen[0]==seen[1],'inconsistent production versions')
    return seen[0]['issue']


def check_order(previous,issue):
    year,num=map(int,re.findall(r'\d+',previous))
    require(issue in (f'{year}/phase-{num+1}',f'{year+1}/phase-1'),'already published or unexpected issue')


def validate(root,issue,commit):
    archive=root/'release.zip'
    archive_hash=sha256(archive.read_bytes()).hexdigest()
    require(json.loads((root/'prepared.json').read_text())=={'commit':commit,'issue':issue,'archive':archive_hash,
        'inventory':sha256((root/'inventory.json').read_bytes()).hexdigest()},'unverified candidate')
    manifest=json.loads((root/'inventory.json').read_bytes())
    require(manifest['commit']==commit,'wrong inventory commit')
    with ZipFile(archive) as z:
        marker=json.loads(z.read('weekly-release.json'))
        require(marker['commit']==commit and marker['issue']==issue,'wrong release')
        require(z.namelist()==[row[0] for row in manifest['aliyun']],'unexpected ZIP entries')
        for name,size,digest in manifest['aliyun']:
            data=z.read(name)
            require(len(data)==size and sha256(data).hexdigest()==digest and
                    data==(root/'candidate'/name).read_bytes(),'changed ZIP or candidate')
    return archive_hash


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('mode',choices=['check','rehearse','prepare','verify-edge','publish'])
    ap.add_argument('--dir',type=Path)
    ap.add_argument('--previous',type=Path,action='append',default=[])
    args=ap.parse_args()
    if args.mode=='rehearse':
        require(args.dir is not None,'supply frozen phase 4 dist via --dir')
        with TemporaryDirectory(prefix='weekly-preflight-') as tmp:
            root=Path(tmp)
            run('node','scripts/check-issue.mjs','2026/phase-4','--built',args.dir.resolve())
            run('node','scripts/weekly-edge-candidate.mjs',args.dir.resolve(),PHASE4,
                '2026/phase-4',root/'candidate',root/'inventory.json')
            rehearse(root/'candidate',root)
        return
    issue=latest()
    run('node','scripts/check-issue.mjs',issue)
    require(monday(datetime.now(BJT)),'Not Beijing Monday')
    require(git('branch','--show-current')=='dev','use dev')
    require(clean(),'clean committed input required')
    check_order(current_issue(),issue)
    commit=git('rev-parse','HEAD')
    require(git('ls-files','--',issue+'.md')==issue+'.md','untracked draft')
    if args.mode=='check':
        print('Editorial gates passed; not published:',issue,commit)
        return
    require(args.dir is not None,'use --dir outside repository')
    root=args.dir.resolve()
    require(root!=ROOT and ROOT not in root.parents,'output must be outside repository')
    if args.mode=='prepare':
        root.mkdir(mode=0o700)
        run('npm','run','build','--','--outDir',root/'dist')
        run('node','scripts/check-issue.mjs',issue,'--built',root/'dist')
        run('node','scripts/weekly-edge-candidate.mjs',root/'dist',commit,issue,
            root/'candidate',root/'inventory.json')
        require(git('rev-parse','HEAD')==commit and clean(),'source changed')
        archive_hash=rehearse(root/'candidate',root)
        (root/'prepared.json').write_text(json.dumps({'commit':commit,'issue':issue,'archive':archive_hash,
             'inventory':sha256((root/'inventory.json').read_bytes()).hexdigest()}))
        return
    require(args.previous,"supply last published inventory with --previous")
    archive=root/'release.zip'
    archive_hash=validate(root,issue,commit)
    run('node','scripts/verify-weekly-edge-candidate.mjs',root/'candidate',root/'inventory.json',
        *(p.resolve() for p in args.previous))
    print('Edge verified.')
    if args.mode=='publish':
        require(monday(datetime.now(BJT)) and clean() and git('rev-parse','HEAD')==commit,
                'Monday or source changed')
        run('node','scripts/check-issue.mjs',issue,'--built',root/'dist')
        check_order(current_issue(),issue)
        direct.publish(archive,archive_hash,False,args.previous[0])
        direct.verify(archive,False,True)
        require(current_issue()==issue,'live issue mismatch')
        print('Published and verified:',issue,commit)


if __name__=='__main__':
    try:
        main()
    except (ValueError,OSError,subprocess.CalledProcessError) as exc:
        raise SystemExit(str(exc)) from None
