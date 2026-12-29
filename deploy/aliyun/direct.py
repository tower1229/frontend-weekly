"""Signed static publication. No editorial policy and no route changes."""
import argparse
import base64
from concurrent.futures import ThreadPoolExecutor
import fcntl
import http.client
import io
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import tempfile
import time
from urllib.parse import quote, unquote
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

from weekly_payload import (BASE, BLOCK, SCRIPT_SUFFIX, STATIC, STYLE_ASSET, V2_ASSET,
                            canonical, check_rows, digest, require, validate_candidate)

HOSTS = ('frontend-weekly.com','www.frontend-weekly.com')
ALIYUN_HOST = 'aliyun-origin.frontend-weekly.com'
ALIYUN_IP = '60.205.35.244'
KEY = BASE.parents[1]/'.local-secrets/weekly-production-signing-v2.pem'
PROTOCOL = 'weekly-direct-v3'
ENDPOINT = '/weekly-release-intake-v3.php'


def restore_local(backup):
    """Restore a verified server-side backup under the shared lock, with no HTTP operation."""
    backup=backup.absolute()
    private=backup.parent
    root=private.parent/'public'
    require(backup.resolve()==backup and re.fullmatch(r'backup-[a-f0-9]{64}',backup.name)
            and private.name=='.weekly-direct' and private.stat().st_mode&0o077==0
            and root.is_dir() and root.resolve()==root,'backup location')
    backup_id=backup.name.removeprefix('backup-')
    with (private/'lock').open('r+b') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        pending=private/'v3-pending'
        require(not pending.exists() or pending.read_text()==backup_id,'another release is pending')
        rotation=private/'v31-rotation.json'
        state=None
        if rotation.exists() or rotation.is_symlink():
            require(rotation.is_file() and not rotation.is_symlink() and rotation.stat().st_size<=4096,'rotation journal')
            state=json.loads(rotation.read_bytes())
            require(isinstance(state,dict) and state.get('phase') in ('awaiting','retiring','finalized','restored') and
                    re.fullmatch('[0-9a-f]{64}',state.get('marker','')),'rotation journal')
        manifest=json.loads((backup/'backup.json').read_bytes())
        before,after=manifest['previous'],manifest['candidate']
        check_rows(before,legacy=True)
        check_rows(after)
        originals={}
        def verify_marker(rows,raw):
            by_name={n:h for n,_,h in rows}
            require(digest(raw)==by_name['weekly-release.json'],'backup marker')
            inventory=canonical([r for r in rows if r[0]!='weekly-release.json'])
            require(digest(inventory)==json.loads(raw)['edge']['candidateBeforeManifestSha256'],'backup inventory')
            return by_name
        for index,(name,size,h) in enumerate(before):
            src=backup/('item-'+str(index))
            require(src.resolve()==src and src.is_file() and src.stat().st_size==size
                    and digest(src.read_bytes())==h,'damaged backup: '+name)
            originals[name]=src
        old=verify_marker(before,originals['weekly-release.json'].read_bytes())
        new=verify_marker(after,manifest['candidateMarker'].encode())
        epoch=manifest['epoch']
        require(re.fullmatch('[0-9]{10}',epoch) and
                digest((old['weekly-release.json']+new['weekly-release.json']+epoch).encode())==backup_id,
                'backup identity')
        keep=set(manifest['preserved'])
        require(keep<=new.keys()-old.keys() and all(n.startswith(('_astro/','pagefind/','img/')) for n in keep),
                'preserved inventory')
        require(not (root/'weekly-release-intake-v2.php').exists(),'disable the v2 writer before restoring')
        # Preflight every path before changing even one. A missing candidate-only file is
        # normal after interrupted publication. A changed third-party file is never touched.
        for name in old.keys()|new.keys():
            path=root/name
            require(path.resolve()==path,'linked destination: '+name)
            if path.exists():
                require(path.is_file() and digest(path.read_bytes()) in {old.get(name),new.get(name)},
                        'unexpected current bytes: '+name)
            else:
                require(name not in old and name not in keep,'missing managed file: '+name)
        pending.write_text(backup_id)
        quarantine=backup/'withdrawn'
        quarantine.mkdir(mode=0o700,exist_ok=True)
        require(quarantine.resolve()==quarantine,'quarantine path')

        def install(name):
            path=root/name
            if digest(path.read_bytes())==old[name]:
                return
            with tempfile.NamedTemporaryFile(dir=private,delete=False) as tmp:
                staged=Path(tmp.name)
            try:
                shutil.copyfile(originals[name],staged)
                require(digest(staged.read_bytes())==old[name],'restore copy: '+name)
                staged.chmod(0o644)
                os.replace(staged,path)
            finally:
                staged.unlink(missing_ok=True)

        def priority(name):
            if name=='index.html': return 4
            if name in ('sitemap.xml','rss.xml'): return 3
            return 2 if name.endswith('.html') else 1
        for name in sorted(old.keys()-{'weekly-release.json'},key=lambda n:(priority(n),n)):
            install(name)
        for index,(name,_,_) in enumerate(after):
            if name not in old and name not in keep and (root/name).exists():
                target=quarantine/str(index)
                require(not target.exists() and not target.is_symlink(),'quarantine occupied')
                os.rename(root/name,target)
        install('weekly-release.json')
        for name,h in old.items():
            require(digest((root/name).read_bytes())==h,'restore verification: '+name)
        if state and (state['marker']!=old['weekly-release.json'] or state['phase'] not in ('finalized','restored')):
            # A restored backup now also owns withdrawn files. Never nominate it for automatic removal.
            with tempfile.NamedTemporaryFile(dir=private,delete=False) as tmp:
                tmp.write(canonical({'phase':'restored','marker':old['weekly-release.json'],'keep':None,'prior':None}))
                journal=Path(tmp.name)
            try: os.replace(journal,rotation)
            finally: journal.unlink(missing_ok=True)
        pending.unlink()
        return {'restored':old['weekly-release.json'],'files':len(old),'backup':backup_id}


def render(folder, key=KEY):
    pub = subprocess.check_output(['openssl','pkey','-in',key,'-pubout','-passin','pass:'],text=True).strip()
    require(pub.startswith('-----BEGIN PUBLIC KEY-----') and 'PRIVATE' not in pub,'key')
    baseline=json.loads((BASE/'legacy-phase4-baseline.json').read_bytes())
    history=[n for n,_,_ in baseline['entries'] if n.endswith('.html')]
    template=(BASE/'direct.php.in').read_text()
    for token,value in {'__PUBLIC_PEM__':pub,'__STATIC__':STATIC,'__V2_ASSET__':V2_ASSET,
                        '__SCRIPT_SUFFIX__':SCRIPT_SUFFIX,'__STYLE_ASSET__':STYLE_ASSET,
                        '__HISTORY__':canonical(history).decode()}.items():
        require(template.count(token)==1,token)
        template=template.replace(token,value)
    require(template.count('__ALIYUN_HOST__')==2,'dedicated host template')
    template=template.replace('__ALIYUN_HOST__',ALIYUN_HOST)
    code=(BASE/'aliyun-ingress.php').read_text()+'\n'+template
    folder.mkdir(mode=0o700)
    path = folder/ENDPOINT[1:]
    path.write_text(code)
    print('receiver',digest(path.read_bytes()),path.stat().st_size)


def package(site, inventory, archive):
    rows = json.loads(inventory.read_bytes())['aliyun']
    files = sorted(p.relative_to(site).as_posix() for p in site.rglob('*') if p.is_file())
    require(files==[r[0] for r in rows] and sum(r[1] for r in rows)<=32*BLOCK,'inventory')
    require(not any(p.is_symlink() for p in site.rglob('*')),'linked input')
    require(not site.is_symlink(),'linked site')
    validate_candidate(rows,lambda name:(site/name).read_bytes())
    with archive.open('xb') as output:
        try:
            with ZipFile(output,'w',allowZip64=False) as z:
                for name,size,h in rows:
                    data=(site/name).read_bytes()
                    require(len(data)==size and digest(data)==h,name)
                    item=ZipInfo(name)
                    item.create_system=3
                    item.external_attr=0o100644<<16
                    z.writestr(item,data,compress_type=ZIP_DEFLATED,compresslevel=6)
            require(output.tell()<=16*BLOCK,'archive size')
        except BaseException:
            archive.unlink()
            raise
    print('archive',digest(archive.read_bytes()),archive.stat().st_size,len(rows))


def headers(key,op,epoch,h,index,data):
    require(not key.is_symlink() and key.stat().st_mode&0o077==0,'signer permissions')
    fields={'Op':op,'Id':str(epoch),'Hash':h,'Index':str(index)}
    signed='\n'.join([PROTOCOL,*fields.values(),digest(data)]).encode()
    proof=subprocess.check_output(['openssl','dgst','-sha256','-sign',key,'-passin','pass:'],input=signed)
    fields['Proof']=base64.b64encode(proof).decode()
    return {'X-Weekly-'+k:v for k,v in fields.items()}


def origin_hosts():
    host=os.environ.get('WEEKLY_ALIYUN_HOST') or None
    require(host in (None,ALIYUN_HOST),'unapproved Aliyun maintenance hostname')
    return (host,) if host else HOSTS


def connection(host,origin=True):
    # The legacy boolean remains accepted. DNS never decides the destination of an Aliyun request.
    require(host in (*HOSTS,ALIYUN_HOST),'unapproved Aliyun hostname')
    c=http.client.HTTPSConnection(host,timeout=60)
    c._create_connection=lambda *a,**k:socket.create_connection((ALIYUN_IP,443),20)
    return c


def origin_fetch(name,host=None):
    host=origin_hosts()[0] if host is None else host
    c=connection(host)
    try:
        c.request('GET','/'+quote(name),headers={'Cache-Control':'no-cache'})
        r=c.getresponse()
        if r.status in (408,429,500,502,503,504):
            raise OSError('transient HTTP '+str(r.status))
        if r.status==200:
            verify_type(name,r.getheader('Content-Type','').split(';')[0].strip())
        return r.status,r.read(),unquote(r.getheader('Location',''))
    finally: c.close()


def post(host,origin,op,epoch,h,index=0,data=b'',invalid=False):
    c=connection(host,origin)
    fields=headers(KEY,op,epoch,h,index,data)
    if invalid:
        fields['X-Weekly-Proof']='invalid'
    try:
        c.request('POST',ENDPOINT,body=data,headers=fields)
        r=c.getresponse()
        result=json.loads(r.read(4096))
        if invalid:
            require(r.status==403 and result.get('error')=='proof','invalid signature accepted')
        else:
            require(r.status==200,f'{op} HTTP {r.status}: {result.get("error","unexpected")}')
        return result
    finally:
        c.close()


def inspect(origin):
    results=[]
    for host in origin_hosts():
        epoch=int(time.time())
        post(host,origin,'inspect',epoch,'0'*64,invalid=True)
        result=post(host,origin,'inspect',epoch,'0'*64)
        require(result['protocol']==PROTOCOL and result['zip'] is True,'protocol')
        require(result.get('storage') in ('filesystem','host-quota'),
                '接收器未通过空间检查，请核对入口版本、主机余量及目录可读性')
        if result.get('ready') is True:
            require(result.get('stagingClean') is True and result.get('uploadActive') is False,
                    '接收器未确认上传窗口及暂存目录状态')
        print(host,result,flush=True)
        results.append(result)
    require(all(r==results[0] for r in results),'different Aliyun roots')
    return results[0]


def previous_inventory(path):
    rows=json.loads(path.read_bytes())['aliyun']
    check_rows(rows,legacy=True)
    marker=[h for name,_,h in rows if name=='weekly-release.json']
    require(len(marker)==1,'previous release marker')
    body=canonical([row for row in rows if row[0]!='weekly-release.json'])
    require(len(body)<=BLOCK,'inventory too large')
    return marker[0],body


def archive_candidate(source):
    with ZipFile(source) as z:
        items=sorted(z.infolist(),key=lambda item:item.filename)
        rows=[[i.filename,i.file_size,'0'*64] for i in items]
        check_rows(rows)
        for row,i in zip(rows,items):
            require(not (i.external_attr&16) and (i.create_system!=3 or
                    ((i.external_attr>>16)&0o170000) in (0,0o100000)),'archive file type')
            row[2]=digest(z.read(i))
        validate_candidate(rows,z.read)
        return len(rows),digest(z.read('weekly-release.json'))


def pinned_payload(path,expected):
    with path.open('rb') as source:
        data=source.read(16*BLOCK+1)
    require(0<len(data)<=16*BLOCK and digest(data)==expected,'pinned archive mismatch')
    return data


def preflight(path,expected,origin,previous,*,previous_backup=None):
    """Read-only signed estimate for this archive; call before advancing publication refs."""
    archive=pinned_payload(path,expected)
    count,marker=archive_candidate(io.BytesIO(archive))
    old,body=previous_inventory(previous)
    require(old!=marker,'candidate already live')
    with ZipFile(io.BytesIO(archive)) as z:
        if 'issueSequence' in json.loads(z.read('weekly-release.json')):
            old_pages={n for n,_,_ in json.loads(body) if n.endswith('.html')}
            require('2026/phase-5.html' in old_pages,'missing previously published phase-5')
            require(old_pages<=set(z.namelist()),'candidate omits previously published pages')
        plan={'zip':len(archive),'expanded':sum(i.file_size for i in z.infolist()),'files':count,
              'parents':sum(n.count('/') for n in z.namelist()),'markerBytes':z.getinfo('weekly-release.json').file_size}
    require(previous_backup is None or (isinstance(previous_backup,str) and re.fullmatch('[0-9a-f]{64}',previous_backup)),
            'invalid previous backup receipt')
    data=canonical({'marker':old,'rows':json.loads(body),'plan':plan,'previousBackup':previous_backup})
    require(len(data)<=BLOCK,'preflight inventory too large')
    reports=[]
    for host in origin_hosts():
        report=post(host,origin,'preflight',int(time.time()),expected,data=data)
        require(report.get('protocol')==PROTOCOL and report.get('requestedArchive')==expected and
                report.get('current')==old,'preflight identity')
        print(host,json.dumps(report,ensure_ascii=False),flush=True)
        quota=report.get('quota') or {}
        require(report.get('ready') is True and report.get('zip') is True and quota.get('fits') is True and
                report.get('stagingClean') is True and report.get('uploadActive') is False,
                'Aliyun preflight blocked: '+str(report.get('blockers')))
        identity=report.get('rootIdentity')
        require(isinstance(identity,str) and re.fullmatch('[0-9a-f]{64}',identity) and
                all(r['rootIdentity']==identity and r['backup']==report['backup'] for r in reports),'different Aliyun roots')
        reports.append(report)
    return {**reports[-1],'candidateMarker':marker,'files':count}


def finalize(path,expected,origin,receipt,*,previous_backup=None):
    """Caller authorizes retirement only after the required public-domain checks pass."""
    archive=pinned_payload(path,expected)
    count,marker=archive_candidate(io.BytesIO(archive))
    backup=receipt.get('backup')
    require(receipt.get('published') is True and receipt.get('cleaned') is True and receipt.get('removed')==0
            and receipt.get('files')==count and receipt.get('sha256')==expected and
            isinstance(backup,str) and re.fullmatch('[0-9a-f]{64}',backup),'publication receipt')
    require(previous_backup is None or (isinstance(previous_backup,str) and previous_backup!=backup and
            re.fullmatch('[0-9a-f]{64}',previous_backup)),'invalid previous backup receipt')
    verify(io.BytesIO(archive),origin,True)
    data=canonical({'backup':backup,'marker':marker,'previousBackup':previous_backup})
    result=post(origin_hosts()[0],origin,'finalize',int(time.time()),expected,data=data)
    require(result.get('finalized') is True and result.get('backup')==backup and result.get('marker')==marker and
            (previous_backup is None or result.get('retired')==previous_backup),'finalize receipt')
    return result


def publish(path,expected,origin,previous):
    plan=preflight(path,expected,origin,previous)
    data=pinned_payload(path,expected)
    count,marker=plan['files'],plan['candidateMarker']
    old,body=previous_inventory(previous)
    require(old==plan['current'],'previous inventory changed after preflight')
    body=canonical({'marker':old,'rows':json.loads(body)})
    require(len(body)<=BLOCK,'previous inventory envelope too large')
    epoch=int(time.time())
    for i,start in enumerate(range(0,len(data),BLOCK)):
        result=post(origin_hosts()[0],origin,'chunk',epoch,expected,i,data[start:start+BLOCK])
        require(result=={'chunk':i},'chunk not confirmed')
        print('chunk',i+1,flush=True)
    result=post(origin_hosts()[0],origin,'publish',epoch,expected,data=body)
    print(json.dumps(result),flush=True)
    backup=digest((old+marker+str(epoch)).encode())
    require(result=={'published':True,'files':count,'sha256':expected,'cleaned':True,
                     'removed':0,'backup':backup},'check remote receipt')
    require(inspect(origin)['current']==marker,'release marker mismatch')
    return result


def verify_type(name, content_type):
    # Pagefind's compressed fragments are opaque responses, not standalone WebAssembly.
    ext = Path(name or 'index.html').suffix
    expected = {'.html': ['text/html'], '.css': ['text/css'],
                '.js': ['text/javascript', 'application/javascript'],
                '.json': ['application/json'], '.txt': ['text/plain'],
                '.svg': ['image/svg+xml'], '.xml': ['application/xml', 'text/xml', 'application/rss+xml']}
    if name.startswith('_astro/') and ext=='.woff2':
        require(content_type=='font/woff2',name+' unexpected Content-Type '+str(content_type))
    if ext in expected:
        require(content_type in expected[ext],name+' unexpected Content-Type '+str(content_type))


def verify(path,origin,full):
    with ZipFile(path) as z:
        receipt=json.loads(z.read('weekly-release.json'))
        names=z.namelist() if full else [*receipt['files'],'weekly-release.json','rss.xml','sitemap.xml']
        names=[*dict.fromkeys(names),'']
        def batch(host, subset):
            c=connection(host,origin)
            try:
                for name in subset:
                    for attempt in range(3):
                        try:
                            c.request('GET','/'+quote(name),headers={'Cache-Control':'no-cache'})
                            r=c.getresponse()
                            body=r.read()
                            break
                        except (OSError,http.client.HTTPException):
                            c.close()
                            if attempt==2: raise
                    require(r.status==200 and body==z.read(name or 'index.html'),host+' /'+name+' '+str(r.status))
                    verify_type(name,r.headers.get_content_type())
                    if re.fullmatch(r'[0-9]{4}/index\.html',name):
                        c.request('GET','/'+name[:5],headers={'Cache-Control':'no-cache'})
                        alias=c.getresponse()
                        require(alias.status==200 and alias.read()==body,host+' /'+name[:5])
            finally:
                c.close()
        with ThreadPoolExecutor(max_workers=6) as pool:
            tasks={h:[pool.submit(batch,h,names[i::3]) for i in range(3)] for h in origin_hosts()}
            for host, jobs in tasks.items():
                for job in jobs: job.result()
                print(host,len(names),'matches',flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--origin',action='store_true',help='use the verified Aliyun origin with normal TLS host verification')
    actions=parser.add_subparsers(dest='action',required=True)
    actions.add_parser('render').add_argument('folder',type=Path)
    actions.add_parser('inspect')
    actions.add_parser('restore-local',help='restore a verified private backup on its own filesystem').add_argument('backup',type=Path)
    pack=actions.add_parser('pack')
    pack.add_argument('site',type=Path)
    pack.add_argument('inventory',type=Path)
    pack.add_argument('archive',type=Path)
    send=actions.add_parser('publish')
    send.add_argument('archive',type=Path)
    send.add_argument('sha256')
    send.add_argument('--previous',type=Path,required=True)
    plan=actions.add_parser('preflight')
    plan.add_argument('archive',type=Path)
    plan.add_argument('sha256')
    plan.add_argument('--previous',type=Path,required=True)
    plan.add_argument('--previous-backup')
    done=actions.add_parser('finalize')
    done.add_argument('archive',type=Path)
    done.add_argument('sha256')
    done.add_argument('--receipt',type=Path,required=True)
    done.add_argument('--previous-backup')
    check=actions.add_parser('verify')
    check.add_argument('archive',type=Path)
    check.add_argument('--full',action='store_true')
    a=parser.parse_args()
    if a.action=='render': render(a.folder)
    if a.action=='pack': package(a.site,a.inventory,a.archive)
    if a.action=='inspect': inspect(a.origin)
    if a.action=='restore-local': print(json.dumps(restore_local(a.backup)))
    if a.action=='publish': publish(a.archive,a.sha256,a.origin,a.previous)
    if a.action=='preflight': preflight(a.archive,a.sha256,a.origin,a.previous,previous_backup=a.previous_backup)
    if a.action=='finalize':
        print(json.dumps(finalize(a.archive,a.sha256,a.origin,json.loads(a.receipt.read_bytes()),previous_backup=a.previous_backup)))
    if a.action=='verify': verify(a.archive,a.origin,a.full)
