"""Exercise the rendered receiver with private test keys and a disposable filesystem. No network."""
import argparse
import io
import json
from pathlib import Path
import subprocess
import tempfile
import time
import warnings
from unittest.mock import patch
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import direct


def rows(files):
    return [[n,len(b),direct.digest(b)] for n,b in sorted(files.items())]


def marker(files):
    return {'candidateBeforeManifestSha256':direct.digest(direct.canonical(rows(files)))}


def zip_bytes(files):
    output=io.BytesIO()
    with ZipFile(output,'w',compression=ZIP_DEFLATED) as z:
        for name,data in files.items():
            z.writestr(name,data)
    return output.getvalue()


def content_marker(files,issue):
    cover=next(n for n in files if n.startswith('img/bing/'))
    edge={'origin':'https://static.frontend-weekly.com','build':'c'*64,'inventorySha256':'a'*64,
          'image':'https://static.frontend-weekly.com/media/'+direct.digest(files[cover])+'/'+cover,**marker(files)}
    return direct.canonical({'issue':issue,'commit':'b'*40,'edge':edge,
                             'files':{n:direct.digest(files[n]) for n in ['index.html',issue+'.html',cover]}})


def fixture():
    history=json.loads((direct.BASE/'legacy-phase4-baseline.json').read_bytes())
    html=b'<html><body>history</body></html>'
    files={n:html for n,_,_ in history['entries'] if n.endswith('.html')}
    for name in list(files):
        if '/' in name:
            files[name.split('/')[0]+'/index.html']=html
    issue='2026/phase-6'
    files.update({'index.html':f'<html><a href="/{issue}.html">Latest</a></html>'.encode(),
                  issue+'.html':html,'archive.html':html,'rss.xml':b'<rss/>','sitemap.xml':b'<urlset/>',
                  'favicon.svg':b'<svg/>','robots.txt':b'User-agent: *','llms.txt':b'# Weekly',
                  'img/bing/20261228.jpg':b'non-production-cover'})
    index={'pagefind-entry.json':direct.canonical({'version':'1.6.0','languages':{
               'zh-cn':{'hash':'zh-cn_abcd1234','wasm':None,'page_count':1}}}),
           'pagefind.js':b'/* loader */','pagefind.zh-cn_abcd1234.pf_meta':b'metadata',
           'wasm.unknown.pagefind':b'test-wasm','fragment/zh-cn_abcd1234.pf_fragment':b'fragment',
           'index/zh-cn_abcd1234.pf_index':b'index'}
    prefix='pagefind/'+direct.digest(direct.canonical(rows(index)))[:16]+'/'
    files.update({prefix+n:b for n,b in index.items()})
    files['weekly-release.json']=content_marker(files,issue)
    return files


def with_inline_fonts(files, error=None):
    candidate=dict(files)
    issue=json.loads(candidate.pop('weekly-release.json'))['issue']
    styles=[]
    for number in (1,2):
        # Transport fixture: a WOFF2 header with a distinct opaque payload for each URL.
        data=b'wOF2\x00\x01\x00\x00'+(49).to_bytes(4,'big')+b'\x00\x01'+bytes(34)+bytes([number])
        if number==2 and error=='font_header':
            data=b'html'+data[4:]
        name='_astro/serif.'+direct.digest(data)[:16]+'.woff2'
        styles.append(f'@font-face{{font-family:Subset{number};src:url("/{name}") format("woff2")}}')
        candidate[name]=data
        if number==2 and error=='reference':
            del candidate[name]
        if number==2 and error=='font_digest':
            candidate[name]=data[:-1]+b'x'
    page=issue+'.html'
    style=('<style>'+''.join(styles)+'</style>').encode()
    html=candidate[page]
    if b'</head>' in html:
        candidate[page]=html.replace(b'</head>',style+b'</head>',1)
    else:
        candidate[page]=html.replace(b'<html>',b'<html><head>'+style+b'</head>',1)
    if error=='font_license':
        candidate.pop('noto-serif-sc-license.txt',None)
    else:
        candidate.setdefault('noto-serif-sc-license.txt',b'fixture license')
    candidate['weekly-release.json']=content_marker(candidate,issue)
    return candidate


def font_checks():
    base=fixture()
    direct.archive_candidate(io.BytesIO(zip_bytes(base)))  # Previous v3, without the font or its license.
    for error,message in [(None,None),('reference','page dependencies'),('font_digest','font digest'),
                          ('font_header','font header'),('font_license','font license')]:
        candidate=with_inline_fonts(base,error)
        try:
            direct.archive_candidate(io.BytesIO(zip_bytes(candidate)))
        except ValueError as exc:
            assert message and message in str(exc),(error,exc)
        else:
            assert message is None,error
    name='_astro/serif.123456789abcdef0.woff2'
    direct.verify_type(name,'font/woff2')
    for mime in ('text/html','application/octet-stream',None):
        try:
            direct.verify_type(name,mime)
        except ValueError:
            pass
        else:
            raise AssertionError('invalid WOFF2 MIME accepted: '+str(mime))
    print('inline WOFF2: multiple references, missing file, incorrect digest/header/MIME, conditional license OK')


def capacity_checks():
    def accepted(entries):
        try:
            direct.check_rows(entries)
            return True
        except ValueError:
            return False
    def asset(i,size):
        return [f'_astro/site.{i:04}.js',size,'a'*64]
    maximum=direct.BLOCK*8
    assert accepted([asset(i,maximum) for i in range(4)])
    assert not accepted([asset(i,maximum) for i in range(4)]+[asset(4,1)])
    assert not accepted([asset(0,maximum+1)])
    assert accepted([asset(i,1) for i in range(1500)])
    assert not accepted([asset(i,1) for i in range(1501)])
    for length,wanted in [(240,True),(241,False)]:
        name='_astro/'+('a'*(length-len('_astro/.v.js')))+'.v.js'
        assert accepted([[name,1,'a'*64]])==wanted
    for invalid in ['private.txt','_astro/app.php.a.js','2027/draft.html','pagefind/unversioned/pagefind.js']:
        assert not accepted([[invalid,1,'a'*64]])
    assert not accepted([])
    print('capacity: 1500 files, 32 MiB expanded, 8 MiB per file, 240-byte names and over-limit cases')


def run(php,archive,previous_archive):
    capacity_checks()
    font_checks()
    # A pre-fix endpoint can report ready despite unsupported host functions.
    for storage in (None, 'unavailable', 'unknown'):
        stale={'protocol':direct.PROTOCOL,'zip':True,'ready':True,'storage':storage}
        with patch.object(direct,'post',return_value=stale):
            try:
                direct.inspect(False)
            except ValueError as exc:
                assert '空间检查' in str(exc)
            else:
                raise AssertionError('accepted an unverified storage mode')
    stale.update(storage='host-quota')
    with patch.object(direct,'post',return_value=stale):
        try:
            direct.inspect(False)
        except ValueError as exc:
            assert '上传窗口' in str(exc)
        else:
            raise AssertionError('accepted an unknown upload state')
    if archive:
        with ZipFile(archive) as z:
            files={n:z.read(n) for n in z.namelist()}
            assert len(files)==len(z.namelist())
        payload=archive.read_bytes()
    else:
        files=with_inline_fonts(fixture())
        payload=zip_bytes(files)
    assert direct.archive_candidate(io.BytesIO(payload))==(len(files),direct.digest(files['weekly-release.json']))
    with tempfile.TemporaryDirectory() as tmp:
        work=Path(tmp).resolve()
        public=work/'public'
        private=work/'.weekly-direct'
        key=work/'key.pem'
        subprocess.run(['openssl','genrsa','-out',key,'3072'],check=True)
        key.chmod(0o600)
        direct.render(public,key)
        script=public/direct.ENDPOINT[1:]
        subprocess.run([php,'-l',str(script)],check=True)
        receiver=script.read_text().replace('php://input','body')
        script.write_text(receiver)
        (work/'request.php').write_text("""<?php
$_SERVER=json_decode(file_get_contents('request.json'),true);
$_SERVER['DOCUMENT_ROOT']=__DIR__.'/public';
require __DIR__.'/public/weekly-release-intake-v3.php';
""")
        old={'index.html':b'<html>VitePress</html>','assets/app.deadbeef.js':b'old app',
             'assets/index.md.12345678.lean.js':b'old lean module','hashmap.json':b'{"index.md":"12345678"}',
             'img/bing/19991231.jpg':b'old cover'}
        for name in files:
            if name[:4].isdigit() and '/' in name and not name.endswith('/index.html'):
                old[name]=b'<html>Previous issue</html>'
        old['weekly-release.json']=direct.canonical({'edge':marker(old)})
        if previous_archive:
            expected=json.loads((direct.BASE.parents[1]/'content/v2-inventory.json').read_bytes())['aliyun']
            direct.check_rows(expected,legacy=True)
            with ZipFile(previous_archive) as z:
                assert sorted(z.namelist())==[r[0] for r in expected]
                old={n:z.read(n) for n in z.namelist()}
            assert rows(old)==expected,'v2 archive differs from pinned public inventory'
        dependency=next(n for n in old if n.startswith('assets/') and n not in files)
        for name,b in {**old,'.htaccess':b'preserve','custom.txt':b'preserve'}.items():
            (public/name).parent.mkdir(parents=True,exist_ok=True)
            (public/name).write_bytes(b)
        epoch=int(time.time())-100
        archive_hash='0'*64

        def request(op,index=0,body=b'',bad=False,*,shared=True):
            fields=direct.headers(key,op,epoch,archive_hash,index,body)
            request_env={'HTTP_HOST':direct.HOSTS[0],'HTTP_X_FORWARDED_PROTO':'https',
                         'REQUEST_METHOD':'POST','SCRIPT_NAME':direct.ENDPOINT}
            request_env.update({'HTTP_'+n.upper().replace('-','_'):v for n,v in fields.items()})
            if bad:
                request_env['HTTP_X_WEEKLY_PROOF']='bad'
            (work/'request.json').write_text(json.dumps(request_env))
            (work/'body').write_bytes(body)
            # Mirror the actual shared host for the entire delivery and rollback.
            flags=['-d','disable_functions=disk_free_space,chmod,chown'] if shared else []
            return json.loads(subprocess.check_output([php,*flags,'request.php'],cwd=work))

        def envelope(previous):
            return direct.canonical({'marker':direct.digest(previous['weekly-release.json']),
                'rows':rows({n:b for n,b in previous.items() if n!='weekly-release.json'})})

        def attempt(data,prior,*,existing=()):
            nonlocal epoch,archive_hash
            epoch+=1
            archive_hash=direct.digest(data)
            for i,start in enumerate(range(0,len(data),direct.BLOCK)):
                assert request('chunk',i,data[start:start+direct.BLOCK])=={'chunk':i}
            result=request('publish',body=prior)
            assert not (private/'v3-payload.zip').exists()
            assert set(private.glob('item-*'))==set(existing)
            return result

        def verify(expected):
            for name,b in expected.items():
                assert (public/name).read_bytes()==b,name
            assert (public/'.htaccess').read_bytes()==b'preserve'
            assert (public/'custom.txt').read_bytes()==b'preserve'

        def restore(result,expected):
            backup=private/('backup-'+result['backup'])
            assert backup.is_dir() and backup.stat().st_mode&0o077==0
            start=time.monotonic()
            receipt=direct.restore_local(backup)
            assert receipt['restored']==direct.digest(expected['weekly-release.json'])
            verify(expected)
            print('recovered',len(expected),'files',receipt['restored'],f'{time.monotonic()-start:.3f}s')

        assert request('inspect',bad=True)=={'error':'proof'}
        info=request('inspect')
        assert info['protocol']==direct.PROTOCOL and info['zip'] and info['ready'] and info['storage']=='host-quota',info
        assert info['uploadActive'] is False and info['stagingClean'] is True
        native=request('inspect',shared=False)
        assert native['ready'] and native['storage'] in ('filesystem','host-quota'),native
        # Do not descend into links or ignore an unreadable account entry.
        alias=work/'account-link'
        alias.symlink_to(public,target_is_directory=True)
        blocked=request('inspect')
        assert not blocked['ready'] and blocked['storage']=='unavailable'
        alias.unlink()
        assert not private.exists(), 'inspect must be read-only'
        v2=public/'weekly-release-intake-v2.php'
        v2.write_text('fixture')
        assert not request('inspect')['ready']
        assert request('chunk',body=b'x')=={'error':'writer_unavailable'}
        v2.unlink()
        old_envelope=envelope(old)
        epoch+=1
        archive_hash=direct.digest(payload)
        # Test the real limit with a tiny test quota, not a large allocated file.
        quota='const HOST_QUOTA_BYTES = 200000000;'
        assert receiver.count(quota)==1
        script.write_text(receiver.replace(quota,'const HOST_QUOTA_BYTES = 10485760;'))
        assert not request('inspect')['ready']
        assert request('chunk',body=payload[:100])=={'error':'space'}
        assert (private/'v3-payload.zip').stat().st_size==0
        assert not (private/'v3-pending').exists()
        verify(old)
        script.write_text(receiver)
        state=private/'v3-state'
        original=state.read_bytes()
        busy=request('inspect')
        assert not busy['ready'] and busy['uploadActive'] is True and state.read_bytes()==original
        state.write_bytes(direct.canonical([int(time.time())-901,archive_hash,False]))
        expired=request('inspect')
        assert expired['ready'] and expired['uploadActive'] is False
        state.write_bytes(b'[]')
        assert not request('inspect')['ready'] and state.read_bytes()==b'[]'
        state.write_bytes(original)
        state.chmod(0o600)
        epoch+=1
        assert request('chunk',body=payload[:100])=={'chunk':0}
        assert request('chunk',body=payload[:100])=={'chunk':0}
        assert request('chunk',1,b'next')=={'error':'chunk_order'}
        assert request('publish',body=old_envelope)=={'error':'digest'}
        verify(old)
        duplicate=io.BytesIO()
        with warnings.catch_warnings(), ZipFile(duplicate,'w') as z:
            warnings.simplefilter('ignore',UserWarning)
            z.writestr('index.html',b'one')
            z.writestr('index.html',b'two')
        assert attempt(duplicate.getvalue(),old_envelope)=={'error':'path'}
        linked=io.BytesIO()
        with ZipFile(linked,'w') as z:
            link=ZipInfo('index.html')
            link.create_system=3
            link.external_attr=0o120777<<16
            z.writestr(link,b'test-link')
        assert attempt(linked.getvalue(),old_envelope)=={'error':'link'}
        assert attempt(payload,b'{}')=={'error':'previous'}
        assert attempt(zip_bytes({'unregistered.txt':b'x'}),old_envelope)=={'error':'path'}
        for error in ('reference','font_digest','font_header','font_license'):
            assert attempt(zip_bytes(with_inline_fonts(files,error)),old_envelope)=={'error':error}
        invalid={**files,'2026/phase-9999.html':b'<html></html>'}
        issue=json.loads(invalid.pop('weekly-release.json'))['issue']
        invalid['weekly-release.json']=content_marker(invalid,issue)
        assert attempt(zip_bytes(invalid),old_envelope)=={'error':'unregistered_page'}
        missing=dict(files)
        missing.pop('weekly-release.json')
        del missing[next(n for n in missing if n.endswith('.pf_index'))]
        missing['weekly-release.json']=content_marker(missing,issue)
        assert attempt(zip_bytes(missing),old_envelope).get('error') in ('search','search_version')
        (public/dependency).write_bytes(b'edited')
        assert attempt(payload,old_envelope)=={'error':'previous_bytes'}
        (public/dependency).write_bytes(old[dependency])
        verify(old)
        occupied=private/'item-0'
        occupied.write_bytes(b'preserve')
        blocked=request('inspect')
        assert not blocked['ready'] and not blocked['stagingClean']
        assert attempt(payload,old_envelope,existing=[occupied])=={'error':'stage_exists'}
        assert occupied.read_bytes()==b'preserve' and not (private/'v3-pending').exists()
        occupied.unlink()
        first=attempt(payload,old_envelope)
        assert first.get('published') and first['cleaned'] and first['removed']==0,first
        assert request('inspect')['ready']
        verify(files)
        assert all((public/n).stat().st_mode&0o777==0o644 for n in files)
        assert all(path.stat().st_mode&0o077==0 for path in private.rglob('*'))
        print('shared host: quota guard, 0644 static files, private backups, no disk_free_space/chmod/chown')
        assert (public/dependency).read_bytes()==old[dependency]
        assert request('publish',body=old_envelope)=={'error':'stale'}
        updated=dict(files)
        prior=json.loads(updated.pop('weekly-release.json'))
        year,num=prior['issue'].split('/phase-')
        next_issue=year+'/phase-'+str(int(num)+1)
        updated[next_issue+'.html']=b'<html>next issue</html>'
        updated['index.html']=f'<html><a href="/{next_issue}.html">Next</a></html>'.encode()
        updated['weekly-release.json']=content_marker(updated,next_issue)
        second=attempt(zip_bytes(updated),envelope(files))
        assert second.get('published') and second['removed']==0,second
        verify(updated)
        restore(second,files)
        assert not (public/(next_issue+'.html')).exists()
        restore(first,old)
        assert all(not (public/n).exists() for n in files.keys()-old.keys())
        # A distinct candidate is interrupted after installing pages but before the homepage and marker.
        interrupted=dict(files)
        interrupted.pop('weekly-release.json')
        interrupted[issue+'.html']+=b'\n'
        interrupted['weekly-release.json']=content_marker(interrupted,issue)
        site_write="ensure_ok(realpath($parent)===$parent && rename"
        assert receiver.count(site_write)==1
        script.write_text(receiver.replace(site_write,"if ($name==='index.html') throw new RuntimeException('test_stop'); "+site_write))
        result=attempt(zip_bytes(interrupted),old_envelope)
        assert result=={'error':'test_stop'},result
        verify({'weekly-release.json':old['weekly-release.json'],issue+'.html':interrupted[issue+'.html']})
        assert not request('inspect')['ready']
        restore({'backup':(private/'v3-pending').read_text()},old)
        assert request('inspect')['ready']
        assert all(not (public/n).exists() for n in interrupted.keys()-old.keys())
        print('OK: v2 to v3 to next v3, two complete rollbacks and interrupted publication,',len(files),'candidate files')


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('archive',nargs='?',type=Path)
    p.add_argument('--previous-archive',type=Path)
    p.add_argument('--php',default='php')
    args=p.parse_args()
    run(args.php,args.archive,args.previous_archive)
