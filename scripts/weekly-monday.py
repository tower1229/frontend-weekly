"""Scheduled editorial checks, Edge readback and signed direct publication."""
import argparse
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from zipfile import ZipFile
import sys

ROOT = Path(__file__).resolve().parents[1]
DEPLOY = ROOT/'deploy/aliyun'
sys.path.insert(0,str(DEPLOY))
import direct

BJT = timezone(timedelta(hours=8))
REGISTRY = 'content/editions.json'
MINIMUM = json.loads(Path(__file__).with_name('weekly-policy.json').read_bytes())['minimumRecommendations']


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
    # Only tracked inputs and the actual publication roots can affect the candidate.
    return (not git('status','--porcelain','--untracked-files=no') and
            not git('ls-files','--others','--exclude-standard','--','[0-9][0-9][0-9][0-9]/*.md','src','content','public','astro.config.mjs','package.json','yarn.lock'))


def require_weekly_count(count):
    require(type(MINIMUM) is int and MINIMUM > 0 and type(count) is int and count >= MINIMUM,
            f'周一发刊至少需要 {MINIMUM} 篇有效推荐')


def editorial(issue, date, root=None, output=None):
    args=['node','scripts/check-issue.mjs',issue,'--date',date,'--json']
    if output is not None:
        args.extend(['--built',str(output)])
    proc=subprocess.run(args,cwd=root or ROOT,capture_output=True,text=True)
    result=json.loads(proc.stdout)
    require(proc.returncode==0 and result.get('status') in ('ready','deferred'),result.get('reason','核稿失败'))
    if result['status'] == 'ready':
        require_weekly_count(result.get('count'))
    return result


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
    direct.archive_candidate(archive)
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
    ap=argparse.ArgumentParser(description='仅核稿，正式投递由 weekly-publish 统一执行')
    ap.add_argument('mode',choices=['check'])
    ap.add_argument('--date',default=datetime.now(BJT).date().isoformat())
    args=ap.parse_args()
    print(json.dumps(editorial(latest(),args.date),ensure_ascii=False))


if __name__=='__main__':
    main()
