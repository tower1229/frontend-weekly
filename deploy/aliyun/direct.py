"""Signed static publication. No editorial policy and no route changes."""
import argparse
import base64
from concurrent.futures import ThreadPoolExecutor
import fcntl
from hashlib import sha256
from html.parser import HTMLParser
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
from urllib.parse import quote
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

BASE = Path(__file__).resolve().parent
HOSTS = ('frontend-weekly.com','www.frontend-weekly.com')
KEY = BASE.parents[1]/'.local-secrets/weekly-production-signing-v2.pem'
BLOCK = 1048576
PROTOCOL = 'weekly-direct-v3'
ENDPOINT = '/weekly-release-intake-v3.php'
# This same expression is embedded in the rendered PHP receiver.
STATIC = (r'(?:(?:index|404|archive|tools|program)\.html|'
          r'[0-9]{4}/(?:index|phase-[1-9][0-9]*|[0-9]{4}-[0-9]{2}-[0-9]{2})\.html|'
          r'(?:sitemap|rss)\.xml|(?:robots|llms|noto-serif-sc-license)\.txt|favicon\.svg|weekly-release\.json|'
          r'img/bing/[0-9]{8}\.(?:jpe?g|webp|png)|'
          r'_astro/[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+\.(?:css|js|woff2)|'
          r'pagefind/[0-9a-f]{16}/(?:pagefind(?:-(?:worker|highlight))?\.js|'
          r'pagefind-(?:component-ui|ui|modular-ui)\.(?:js|css)|'
          r'pagefind-entry\.json|pagefind\.[A-Za-z0-9_-]+\.pf_meta|wasm\.[A-Za-z0-9_-]+\.pagefind|'
          r'fragment/[A-Za-z0-9_-]+\.pf_fragment|index/[A-Za-z0-9_-]+\.pf_index))')
V2_ASSET = r'(?:hashmap\.json|assets/(?:chunks/)?[A-Za-z0-9_@-]+(?:\.[A-Za-z0-9_@-]+)*\.(?:js|css|woff2))'
SCRIPT_SUFFIX = r'\.(?:php[0-9]*|phtml|phar|cgi|pl|shtml|asp|py)\.'
STYLE_ASSET = r'\burl\(\s*(["\x27]?)/(_astro/[^"\x27()\s?#]+)(?:[?#][^"\x27()\s]*)?\1\s*\)'


def require(ok, why):
    if not ok:
        raise ValueError(why)


def digest(data):
    return sha256(data).hexdigest()


def check_rows(rows, *, legacy=False):
    require(isinstance(rows,list) and 0<len(rows)<=1500,'file count')
    last=''
    total=0
    for name,size,h in rows:
        require(last<name and len(name)<=240 and not re.search(SCRIPT_SUFFIX,name,re.I)
                and (re.fullmatch(STATIC,name) or (legacy and re.fullmatch(V2_ASSET,name))), 'inventory path: '+name)
        require(type(size) is int and 0<size<=8*BLOCK and re.fullmatch('[0-9a-f]{64}',h),'inventory row: '+name)
        last=name
        total+=size
    require(total<=32*BLOCK,'expanded size')


def canonical(value):
    return json.dumps(value,ensure_ascii=False,separators=(',',':')).encode()


def subset_font(name):
    return name.startswith('_astro/serif.') and name.endswith('.woff2')


class PageLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.assets=set()
        self.links=set()
        self.in_style=False

    def handle_starttag(self,tag,attrs):
        if tag=='style': self.in_style=True
        for attr,value in attrs:
            if value and attr in ('src','href'):
                path=re.split('[?#]',value,maxsplit=1)[0]
                if path.startswith(('/pagefind/','/_astro/')):
                    self.assets.add(path[1:])
                if tag=='a' and attr=='href':
                    self.links.add(path)

    def handle_endtag(self,tag):
        if tag=='style': self.in_style=False

    def handle_data(self,data):
        if self.in_style:
            css=re.sub(r'/\*.*?\*/','',data,flags=re.S)
            self.assets.update(ref[2] for ref in re.finditer(STYLE_ASSET,css,re.I))


def validate_candidate(rows,read):
    check_rows(rows)
    hashes={name:h for name,_,h in rows}
    release=json.loads(read('weekly-release.json'))
    issue=release['issue']
    require(re.fullmatch(r'[0-9]{4}/phase-[1-9][0-9]*',issue),'issue')
    edge=release['edge']
    require(edge['origin']=='https://static.frontend-weekly.com' and re.fullmatch('[a-f0-9]{40}',release['commit'])
            and all(re.fullmatch('[a-f0-9]{64}',edge[n]) for n in ('build','inventorySha256')),'release')
    before=[r for r in rows if r[0]!='weekly-release.json']
    require(digest(canonical(before))==edge['candidateBeforeManifestSha256'],'candidate inventory')
    require(len(canonical({'marker':hashes['weekly-release.json'],'rows':before}))<=BLOCK,'next inventory too large')
    cover=[n for n in hashes if n.startswith('img/')]
    require(len(cover)==1 and edge['image']==f"{edge['origin']}/media/{hashes[cover[0]]}/{cover[0]}",'cover')
    page=issue+'.html'
    require(release['files']=={n:hashes[n] for n in ['index.html',page,cover[0]]},'pinned files')
    history=json.loads((BASE/'legacy-phase4-baseline.json').read_bytes())
    pages={n for n,_,_ in history['entries'] if n.endswith('.html')}
    years={n[:4]+'/index.html' for n in hashes if re.match('[0-9]{4}/',n)}
    require((pages|years|{'archive.html','rss.xml','sitemap.xml','robots.txt','llms.txt','favicon.svg'})<=hashes.keys(),
            'missing required content')
    for name in hashes:
        if subset_font(name):
            require(name==f'_astro/serif.{hashes[name][:16]}.woff2','font digest: '+name)
            data=read(name)
            require(len(data)>48 and data[:4]==b'wOF2' and int.from_bytes(data[8:12],'big')==len(data)
                    and data[12:14]!=b'\x00\x00' and data[14:16]==b'\x00\x00','font header: '+name)
        if not name.endswith('.html'):
            continue
        html=read(name).decode()
        links=PageLinks()
        links.feed(html)
        require('</html>' in html.lower() and links.assets<=hashes.keys(),'page dependencies: '+name)
        if any(subset_font(asset) for asset in links.assets):
            require('noto-serif-sc-license.txt' in hashes,'font license: '+name)
        if name=='index.html':
            require('/'+page in links.links,'navigation')
    search=[(n.split('/',2),size,h) for n,size,h in rows if n.startswith('pagefind/')]
    relative=[[parts[2],size,h] for parts,size,h in search]
    version=digest(canonical(relative))[:16]
    require({parts[1] for parts,_,_ in search}=={version},'search version')
    index={r[0] for r in relative}
    require({'pagefind.js','pagefind-entry.json'}<=index and any(n.startswith('fragment/') for n in index)
            and any(n.startswith('index/') for n in index),'search index')
    entry=json.loads(read(f'pagefind/{version}/pagefind-entry.json'))
    require(isinstance(entry['version'],str) and entry['languages'],'search entry')
    for lang in entry['languages'].values():
        require(lang['page_count']>0 and f"pagefind.{lang['hash']}.pf_meta" in index
                and f"wasm.{lang.get('wasm') or 'unknown'}.pagefind" in index,'search language')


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
        require(result['protocol']==PROTOCOL and result['zip'] is True,'protocol')
        require(result.get('storage') in ('filesystem','host-quota'),
                '接收器未通过空间检查，请核对入口版本、主机余量及目录可读性')
        if result.get('ready') is True:
            require(result.get('stagingClean') is True and result.get('uploadActive') is False,
                    '接收器未确认上传窗口及暂存目录状态')
        print(host,result,flush=True)
        results.append(result)
    require(results[0]==results[1],'different public roots')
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


def publish(path,expected,origin,previous):
    require(0<path.stat().st_size<=16*BLOCK,'archive size')
    data=path.read_bytes()
    require(digest(data)==expected,'pinned archive mismatch')
    count,marker=archive_candidate(io.BytesIO(data))
    old,body=previous_inventory(previous)
    live=inspect(origin)
    require(live['current']==old,'previous inventory is not live')
    require(live.get('ready') is True,'receiver is not ready for writes')
    body=canonical({'marker':old,'rows':json.loads(body)})
    require(len(body)<=BLOCK,'previous inventory envelope too large')
    epoch=int(time.time())
    for i,start in enumerate(range(0,len(data),BLOCK)):
        result=post(HOSTS[0],origin,'chunk',epoch,expected,i,data[start:start+BLOCK])
        require(result=={'chunk':i},'chunk not confirmed')
        print('chunk',i+1,flush=True)
    result=post(HOSTS[0],origin,'publish',epoch,expected,data=body)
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
    actions.add_parser('restore-local',help='restore a verified private backup on its own filesystem').add_argument('backup',type=Path)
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
    if a.action=='restore-local': print(json.dumps(restore_local(a.backup)))
    if a.action=='publish': publish(a.archive,a.sha256,a.origin,a.previous)
    if a.action=='verify': verify(a.archive,a.origin,a.full)
