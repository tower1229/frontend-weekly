"""Signed static publication. No editorial policy and no route changes."""
import argparse
import base64
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import http.client
import json
from pathlib import Path
import socket
import subprocess
import time
from urllib.parse import quote
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

BASE = Path(__file__).resolve().parent
HOSTS = ('frontend-weekly.com','www.frontend-weekly.com')
KEY = BASE.parents[1]/'.local-secrets/weekly-production-signing-v2.pem'
BLOCK = 1048576
ENDPOINT = '/weekly-release-intake-v2.php'


def require(ok, why):
    if not ok:
        raise ValueError(why)


def digest(data):
    return sha256(data).hexdigest()


def render(folder, key=KEY):
    pub = subprocess.check_output(['openssl','pkey','-in',key,'-pubout','-passin','pass:'],text=True).strip()
    require(pub.startswith('-----BEGIN PUBLIC KEY-----') and 'PRIVATE' not in pub,'key')
    code = (BASE/'aliyun-ingress.php').read_text()+'\n'+(BASE/'direct.php.in').read_text().replace('__PUBLIC_PEM__',pub)
    folder.mkdir(mode=0o700)
    path = folder/ENDPOINT[1:]
    path.write_text(code)
    print('receiver',digest(path.read_bytes()),path.stat().st_size)


def package(site, inventory, archive):
    rows = json.loads(inventory.read_bytes())['aliyun']
    files = sorted(p.relative_to(site).as_posix() for p in site.rglob('*') if p.is_file())
    require(files==[r[0] for r in rows] and sum(r[1] for r in rows)<=32*BLOCK,'inventory')
    require(not any(p.is_symlink() for p in site.rglob('*')),'linked input')
    with ZipFile(archive,'x',allowZip64=False) as z:
        for name,size,h in rows:
            data=(site/name).read_bytes()
            require(len(data)==size and digest(data)==h,name)
            item=ZipInfo(name)
            item.create_system=3
            item.external_attr=0o100644<<16
            z.writestr(item,data,compress_type=ZIP_DEFLATED,compresslevel=6)
    print('archive',digest(archive.read_bytes()),archive.stat().st_size,len(rows))


def headers(key,op,epoch,h,index,data):
    require(not key.is_symlink() and key.stat().st_mode&0o077==0,'signer permissions')
    fields={'Op':op,'Id':str(epoch),'Hash':h,'Index':str(index)}
    signed='\n'.join(['weekly-direct-v2',*fields.values(),digest(data)]).encode()
    proof=subprocess.check_output(['openssl','dgst','-sha256','-sign',key,'-passin','pass:'],input=signed)
    fields['Proof']=base64.b64encode(proof).decode()
    return {'X-Weekly-'+k:v for k,v in fields.items()}


def connection(host,origin):
    c=http.client.HTTPSConnection(host,timeout=60)
    if origin:
        c._create_connection=lambda *a,**k:socket.create_connection(('60.205.35.244',443),20)
    return c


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
    for host in HOSTS:
        epoch=int(time.time())
        post(host,origin,'inspect',epoch,'0'*64,invalid=True)
        result=post(host,origin,'inspect',epoch,'0'*64)
        require(result['protocol']=='weekly-direct-v2' and result['zip'] is True,'protocol')
        print(host,result,flush=True)
        results.append(result)
    require(results[0]==results[1],'different public roots')
    return results[0]


def previous_inventory(path):
    rows=json.loads(path.read_bytes())['aliyun']
    marker=[h for name,_,h in rows if name=='weekly-release.json']
    require(len(marker)==1,'previous release marker')
    body=json.dumps([row for row in rows if row[0]!='weekly-release.json'],separators=(',',':')).encode()
    require(len(body)<=BLOCK,'inventory too large')
    return marker[0],body


def publish(path,expected,origin,previous):
    data=path.read_bytes()
    require(0<len(data)<=16*BLOCK and digest(data)==expected,'pinned archive mismatch')
    with ZipFile(path) as z:
        count=len(z.namelist())
        require(z.testzip() is None and count==len(set(z.namelist())),'bad ZIP')
        marker=digest(z.read('weekly-release.json'))
    old,body=previous_inventory(previous)
    require(inspect(origin)['current']==old,'previous inventory is not live')
    epoch=int(time.time())
    for i,start in enumerate(range(0,len(data),BLOCK)):
        result=post(HOSTS[0],origin,'chunk',epoch,expected,i,data[start:start+BLOCK])
        require(result=={'chunk':i},'chunk not confirmed')
        print('chunk',i+1,flush=True)
    result=post(HOSTS[0],origin,'publish',epoch,expected,data=body)
    print(json.dumps(result),flush=True)
    removed=result.pop('removed',None)
    require(type(removed) is int and removed>=0,'missing cleanup receipt')
    require(result=={'published':True,'files':count,'sha256':expected,'cleaned':True},'check remote receipt')
    require(inspect(origin)['current']==marker,'release marker mismatch')
    return {**result,'removed':removed}


def verify(path,origin,full):
    with ZipFile(path) as z:
        receipt=json.loads(z.read('weekly-release.json'))
        names=z.namelist() if full else [*receipt['files'],'weekly-release.json','hashmap.json','sitemap.xml']
        def batch(host, subset):
            c=connection(host,origin)
            try:
                for name in subset:
                    for attempt in range(3):
                        try:
                            c.request('GET','/'+quote('' if name=='index.html' else name))
                            r=c.getresponse()
                            body=r.read()
                            break
                        except (OSError,http.client.HTTPException):
                            c.close()
                            if attempt==2: raise
                    require(r.status==200 and body==z.read(name),host+' '+name+' '+str(r.status))
            finally:
                c.close()
        with ThreadPoolExecutor(max_workers=6) as pool:
            tasks={h:[pool.submit(batch,h,names[i::3]) for i in range(3)] for h in HOSTS}
            for host, jobs in tasks.items():
                for job in jobs: job.result()
                print(host,len(names),'matches',flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--origin',action='store_true',help='use the verified Aliyun origin with normal TLS host verification')
    actions=parser.add_subparsers(dest='action',required=True)
    actions.add_parser('render').add_argument('folder',type=Path)
    actions.add_parser('inspect')
    pack=actions.add_parser('pack')
    pack.add_argument('site',type=Path)
    pack.add_argument('inventory',type=Path)
    pack.add_argument('archive',type=Path)
    send=actions.add_parser('publish')
    send.add_argument('archive',type=Path)
    send.add_argument('sha256')
    send.add_argument('--previous',type=Path,required=True)
    check=actions.add_parser('verify')
    check.add_argument('archive',type=Path)
    check.add_argument('--full',action='store_true')
    a=parser.parse_args()
    if a.action=='render': render(a.folder)
    if a.action=='pack': package(a.site,a.inventory,a.archive)
    if a.action=='inspect': inspect(a.origin)
    if a.action=='publish': publish(a.archive,a.sha256,a.origin,a.previous)
    if a.action=='verify': verify(a.archive,a.origin,a.full)
