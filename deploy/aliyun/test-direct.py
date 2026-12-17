"""Offline signed direct publication, using only a disposable key and temporary public tree."""
import argparse
import io
import json
from pathlib import Path
import subprocess
import tempfile
import time
from zipfile import ZipFile
import direct

p=argparse.ArgumentParser()
p.add_argument('archive',type=Path)
p.add_argument('--php',default='php')
a=p.parse_args()
data=a.archive.read_bytes()
with tempfile.TemporaryDirectory() as tmp:
    work=Path(tmp)
    key=work/'key.pem'
    subprocess.run(['openssl','genrsa','-out',key,'3072'],check=True)
    key.chmod(0o600)
    public=work/'public'
    direct.render(public,key)
    script=public/direct.ENDPOINT[1:]
    subprocess.run([a.php,'-l',script.name],cwd=public,check=True)
    script.write_text(script.read_text().replace('php://input','body'))
    (work/'request.php').write_text("""<?php
$_SERVER=json_decode(file_get_contents('request.json'),true);
$_SERVER['DOCUMENT_ROOT']=__DIR__.'/public';
require __DIR__.'/public/weekly-release-intake-v2.php';
""")
    (public/'index.html').write_bytes(b'original')
    (public/'legacy.txt').write_bytes(b'keep')
    def request(op,i=0,body=b'',bad=False):
        fields=direct.headers(key,op,epoch,sha,i,body)
        req={'HTTP_HOST':direct.HOSTS[0],'HTTP_X_FORWARDED_PROTO':'https',
             'REQUEST_METHOD':'POST','SCRIPT_NAME':direct.ENDPOINT}
        req.update({'HTTP_'+n.upper().replace('-','_'):v for n,v in fields.items()})
        if bad: req['HTTP_X_WEEKLY_PROOF']='bad'
        (work/'request.json').write_text(json.dumps(req))
        (work/'body').write_bytes(body)
        return json.loads(subprocess.check_output([a.php,'request.php'],cwd=work))
    epoch=int(time.time())
    sha=direct.digest(data)
    assert request('inspect',bad=True)=={'error':'proof'}
    info=request('inspect'); assert info.get('zip'),info
    assert request('chunk',0,data[:100])=={'chunk':0}
    assert request('publish')=={'error':'digest'}
    assert (public/'index.html').read_bytes()==b'original'
    epoch+=1
    for i,start in enumerate(range(0,len(data),direct.BLOCK)):
        assert request('chunk',i,data[start:start+direct.BLOCK])=={'chunk':i}
    result=request('publish')
    print(result,flush=True)
    assert result['published'] and result['cleaned']
    with ZipFile(a.archive) as z:
        for name in z.namelist(): assert (public/name).read_bytes()==z.read(name)
    assert request('publish')=={'error':'stale'}
    assert (public/'legacy.txt').read_bytes()==b'keep'
    buf=io.BytesIO()
    with ZipFile(buf,'w') as z:
        z.writestr('index.html','bad')
        z.writestr('weekly-release.json','{}')
        z.writestr('.htaccess','forbidden')
    epoch+=1
    sha=direct.digest(buf.getvalue())
    previous=(public/'index.html').read_bytes()
    assert request('chunk',0,buf.getvalue())=={'chunk':0}
    assert request('publish')=={'error':'path'}
    assert previous==(public/'index.html').read_bytes()
    print('invalid proof, incomplete ZIP, all files, replay, old links, protected paths OK')
