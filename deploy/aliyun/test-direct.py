"""Exercise the rendered receiver with private test keys and a disposable filesystem. No network."""
import argparse
import io
import os
import json
from pathlib import Path
import subprocess
import tempfile
import time
import warnings
from unittest.mock import patch
from zipfile import ZipFile, ZipInfo
import direct
from test_payload import (capacity_checks, content_marker, fixture, font_checks,
                          marker, rows, with_inline_fonts, zip_bytes)


def run(php,archive,previous_archive,previous_inventory=None):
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
            inventory=previous_inventory or direct.BASE.parents[1]/'content/v2-inventory.json'
            expected=json.loads(inventory.read_bytes())['aliyun']
            direct.check_rows(expected,legacy=True)
            with ZipFile(previous_archive) as z:
                assert sorted(z.namelist())==[r[0] for r in expected]
                old={n:z.read(n) for n in z.namelist()}
            assert rows(old)==expected,'previous archive differs from pinned public inventory'
        assets=[n for n in old if n.startswith(('assets/','_astro/','pagefind/'))]
        dependency=next((n for n in assets if n not in files),None)
        if dependency is None:
            dependency=next(n for n in assets if files.get(n)==old[n])
        for name,b in {**old,'.htaccess':b'preserve','custom.txt':b'preserve'}.items():
            (public/name).parent.mkdir(parents=True,exist_ok=True)
            (public/name).write_bytes(b)
        epoch=int(time.time())-100
        archive_hash='0'*64

        def request(op,index=0,body=b'',bad=False,*,shared=True,host=None,request_id=None,request_hash=None):
            fields=direct.headers(key,op,request_id or epoch,request_hash or archive_hash,index,body)
            request_env={'HTTP_HOST':host or direct.HOSTS[0],'HTTP_X_FORWARDED_PROTO':'https',
                         'REQUEST_METHOD':'POST','SCRIPT_NAME':direct.ENDPOINT}
            request_env.update({'HTTP_'+n.upper().replace('-','_'):v for n,v in fields.items()})
            if bad:
                request_env['HTTP_X_WEEKLY_PROOF']='bad'
            (work/'request.json').write_text(json.dumps(request_env))
            (work/'body').write_bytes(body)
            # Mirror the actual shared host for the entire delivery and rollback.
            flags=['-d','disable_functions=disk_free_space,chmod,chown'] if shared else []
            return json.loads(subprocess.check_output([php,*flags,'request.php'],cwd=work))

        def local_post(host,origin,op,request_id,request_hash,index=0,data=b'',invalid=False):
            result=request(op,index,data,invalid,host=host,request_id=request_id,request_hash=request_hash)
            assert result=={'error':'proof'} if invalid else 'error' not in result,result
            return result

        def envelope(previous):
            return direct.canonical({'marker':direct.digest(previous['weekly-release.json']),
                'rows':rows({n:b for n,b in previous.items() if n!='weekly-release.json'})})

        def finish(publication,candidate,previous=None):
            args={'backup':publication['backup'],'marker':direct.digest(candidate['weekly-release.json']),'previousBackup':previous}
            return request('finalize',body=direct.canonical(args))

        def precheck(previous,candidate,data,prior_backup=None):
            info=json.loads(envelope(previous)); info['previousBackup']=prior_backup
            info['plan']={'zip':len(data),'expanded':sum(map(len,candidate.values())),'files':len(candidate),
                'parents':sum(n.count('/') for n in candidate),'markerBytes':len(candidate['weekly-release.json'])}
            return request('preflight',body=direct.canonical(info))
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
        assert request('inspect',host=direct.ALIYUN_HOST)['current']==info['current']
        assert request('inspect',host='other.invalid')==[]
        with patch.dict(os.environ,{'WEEKLY_ALIYUN_HOST':''}):
            assert direct.origin_hosts()==direct.HOSTS
        with patch.dict(os.environ,{'WEEKLY_ALIYUN_HOST':direct.ALIYUN_HOST}):
            assert direct.origin_hosts()==(direct.ALIYUN_HOST,)
        with patch.dict(os.environ,{'WEEKLY_ALIYUN_HOST':'other.invalid'}):
            try: direct.origin_hosts()
            except ValueError: pass
            else: raise AssertionError('untrusted Aliyun hostname')
        for legacy_origin in [True,False]:
            with patch.object(direct.socket,'create_connection') as dial:
                c=direct.connection(direct.ALIYUN_HOST,legacy_origin)
                c._create_connection(('dns.invalid',443)); c.close()
                dial.assert_called_once_with((direct.ALIYUN_IP,443),20)
        plan=precheck(old,files,payload)
        assert plan['ready'] and plan['quota']['fits'] and plan['quota']['capacityBytes']==200000000
        assert plan['quota']['peakBytes']>=plan['quota']['usedBytes']+len(payload)+sum(map(len,files.values()))+sum(map(len,old.values()))
        assert not private.exists()
        # Drive the real client through the PHP fixture; the only substituted boundary is HTTP.
        with tempfile.TemporaryDirectory() as checkout:
            archive_path=Path(checkout)/'release.zip'; archive_path.write_bytes(payload)
            inventory=Path(checkout)/'inventory.json'; inventory.write_bytes(direct.canonical({'aliyun':rows(old)}))
            with patch.object(direct,'post',side_effect=local_post) as transport, patch.dict(os.environ,{'WEEKLY_ALIYUN_HOST':''}):
                planned=direct.preflight(archive_path,direct.digest(payload),False,inventory)
                assert planned['candidateMarker']==direct.digest(files['weekly-release.json'])
                assert [call.args[0] for call in transport.call_args_list]==list(direct.HOSTS)
            def different_root(host,*args,**kwargs):
                result=local_post(host,*args,**kwargs)
                if host==direct.HOSTS[1]: result['rootIdentity']='a'*64
                return result
            with patch.object(direct,'post',side_effect=different_root), patch.dict(os.environ,{'WEEKLY_ALIYUN_HOST':''}):
                try: direct.preflight(archive_path,direct.digest(payload),False,inventory)
                except ValueError as exc: assert 'different Aliyun roots' in str(exc)
                else: raise AssertionError('accepted different Aliyun virtual hosts')
        with patch.object(direct,'connection') as factory, patch.dict(os.environ,{'WEEKLY_ALIYUN_HOST':direct.ALIYUN_HOST}):
            response=factory.return_value.getresponse.return_value
            response.status=301; response.read.return_value=b''; response.getheader.return_value='/moved%20path'
            assert direct.origin_fetch('old')==(301,b'','/moved path')
            factory.assert_called_once_with(direct.ALIYUN_HOST)
            response.status=200; response.read.return_value=b'{}'
            response.getheader.side_effect=lambda name,default: 'application/json; charset=UTF-8' if name=='Content-Type' else default
            assert direct.origin_fetch('weekly-release.json')==(200,b'{}','')
            response.getheader.side_effect=lambda name,default: 'text/html; charset=UTF-8' if name=='Content-Type' else default
            try: direct.origin_fetch('weekly-release.json')
            except ValueError as exc: assert 'Content-Type' in str(exc)
            else: raise AssertionError('accepted HTML for the origin release marker')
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
        low=precheck(old,files,payload)
        assert not low['ready'] and not low['quota']['fits'] and 'space' in low['blockers']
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
        release=json.loads(invalid.pop('weekly-release.json'))
        issue=release['issue']
        old_fields={k:release[k] for k in ('issueSequence',) if k in release}
        invalid['weekly-release.json']=content_marker(invalid,issue,**old_fields)
        assert attempt(zip_bytes(invalid),old_envelope)=={'error':'unregistered_page'}
        missing=dict(files)
        missing.pop('weekly-release.json')
        del missing[next(n for n in missing if n.endswith('.pf_index'))]
        missing['weekly-release.json']=content_marker(missing,issue,**old_fields)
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
        awaiting=request('inspect')
        assert not awaiting['ready'] and awaiting['rotation']=='awaiting'
        assert 'awaiting_finalize' in precheck(files,files,payload)['blockers']
        assert finish(first,files)==finish(first,files)=={'finalized':True,'backup':first['backup'],
            'retired':None,'marker':direct.digest(files['weekly-release.json'])}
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
        fields={}
        if not archive:
            sequence=[issue,next_issue,'2027/phase-1','2027/phase-2']
            next_issue=sequence[-1]
            for page_key in ('2027/index',*sequence[2:]): updated[page_key+'.html']=b'<html>new year</html>'
            fields={'issueSequence':sequence}
        elif 'issueSequence' in prior:
            fields={'issueSequence':[*prior['issueSequence'],next_issue]}
        updated['index.html']=f'<html><a href="/{next_issue}.html">Next</a></html>'.encode()
        if not archive:
            for seq,omit,add,error in [
                ([],None,None,'issue_sequence'), (None,None,None,'issue_sequence'),
                (dict(enumerate(sequence)),None,None,'issue_sequence'),
                (sequence[1:],None,None,'issue_sequence'), (sequence[:-1],None,None,'issue_sequence'),
                ([issue,'2026/phase-8',*sequence[2:]],None,None,'issue_sequence'),
                ([issue,'2028/phase-1',next_issue],None,None,'issue_sequence'),
                ([issue,'2027/phase-1','2026/phase-7',next_issue],None,None,'issue_sequence'),
                (sequence,'2027/phase-1.html',None,'history'),(sequence,'2027/index.html',None,'history'),
                (sequence,None,'2027/phase-3.html','unregistered_page'),
                (sequence,None,'2025/index.html','unregistered_page'),
                (sequence,None,'2025/2025-01-01.html','unregistered_page'),
            ]:
                invalid=dict(updated)
                if omit: del invalid[omit]
                if add: invalid[add]=b'<html>extra</html>'
                invalid['weekly-release.json']=content_marker(invalid,next_issue,issueSequence=seq)
                data=zip_bytes(invalid)
                try: direct.archive_candidate(io.BytesIO(data))
                except ValueError as exc: assert 'issue sequence' in str(exc)
                else: raise AssertionError('accepted invalid issue sequence or page set')
                assert attempt(data,envelope(files))=={'error':error}
        updated['weekly-release.json']=content_marker(updated,next_issue,**fields)
        direct.archive_candidate(io.BytesIO(zip_bytes(updated)))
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
        interrupted['weekly-release.json']=content_marker(interrupted,issue,**old_fields)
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
        script.write_text(receiver)
        # Rehearse ownership migration from the existing v3 receiver. Its real receipt is
        # the only way to identify the old backup; never infer ownership from a filename.
        prior=attempt(payload,old_envelope)
        assert prior['published']
        assert finish(prior,files)['finalized']
        journal=private/'v31-rotation.json'
        journal.rename(work/'old-test-ledger')
        update_payload=zip_bytes(updated)
        assert precheck(files,updated,update_payload,prior['backup'])['ready']
        second=attempt(update_payload,envelope(files))
        assert second['published']
        managed=private/('backup-'+prior['backup'])
        current=private/('backup-'+second['backup'])
        unknown=private/('backup-'+'f'*64)
        unknown.mkdir(); (unknown/'note').write_bytes(b'manual copy')
        (managed/'manual').write_bytes(b'operator file')
        assert finish(second,updated,prior['backup'])=={'error':'backup_unknown'}
        assert (managed/'manual').read_bytes()==b'operator file'
        (managed/'manual').unlink()
        item=current/'item-0'; original=item.read_bytes()
        item.write_bytes(b'invalid')
        assert finish(second,updated,prior['backup'])=={'error':'backup_bytes'}
        assert managed.is_dir()
        item.write_bytes(original)
        pending=private/'v3-pending'
        pending.write_text(second['backup'])
        assert finish(second,updated,prior['backup'])=={'error':'writer_unavailable'} and managed.is_dir()
        pending.unlink()
        current_page=public/'index.html'
        current_page.write_bytes(b'unexpected')
        assert finish(second,updated,prior['backup'])=={'error':'live_bytes'} and managed.is_dir()
        current_page.write_bytes(updated['index.html'])
        # Stop midway through retirement, then leave an unrecognized object in quarantine.
        # A retry must protect that object, bind the same directory and keep the new backup.
        removal="ensure_ok(unlink($path),'retirement');"
        assert receiver.count(removal)==1
        script.write_text(receiver.replace(removal,removal+" if ($item==='item-1') throw new RuntimeException('test_stop');"))
        assert finish(second,updated,prior['backup'])=={'error':'test_stop'}
        script.write_text(receiver)
        quarantine=private/('v31-retiring-'+prior['backup'])
        assert request('inspect')['rotation']=='retiring' and current.is_dir() and not (quarantine/'item-1').exists()
        (quarantine/'manual').write_text('operator file')
        assert finish(second,updated,prior['backup'])=={'error':'backup_unknown'} and (quarantine/'manual').is_file()
        (quarantine/'manual').unlink()
        receipt=finish(second,updated,prior['backup'])
        assert receipt=={'finalized':True,'backup':second['backup'],'retired':prior['backup'],
            'marker':direct.digest(updated['weekly-release.json'])},receipt
        with tempfile.TemporaryDirectory() as checkout:
            source=Path(checkout)/'release.zip'; source.write_bytes(update_payload)
            def verify_origin(archive,origin,full):
                assert full
                with ZipFile(archive) as z:
                    assert all((public/n).read_bytes()==z.read(n) for n in z.namelist())
            with patch.object(direct,'post',side_effect=local_post), patch.object(direct,'verify',side_effect=verify_origin):
                assert direct.finalize(source,direct.digest(update_payload),False,second,previous_backup=prior['backup'])==receipt
            with patch.object(direct,'post') as transport, patch.object(direct,'verify',side_effect=ValueError('origin readback failed')):
                try: direct.finalize(source,direct.digest(update_payload),False,second)
                except ValueError as exc: assert 'origin readback failed' in str(exc)
                else: raise AssertionError('finalized without source readback')
                transport.assert_not_called()
        assert finish(second,updated,prior['backup'])==receipt and not managed.exists()
        assert current.is_dir() and (unknown/'note').read_bytes()==b'manual copy'
        # The next generation is already managed and rotates without supplying a legacy ID.
        latest=dict(updated)
        latest['archive.html']+=b'\n'
        latest.pop('weekly-release.json')
        latest['weekly-release.json']=content_marker(latest,next_issue,**fields)
        third=attempt(zip_bytes(latest),envelope(updated))
        assert third['published'] and current.is_dir()
        confirmed=finish(third,latest)
        assert confirmed['retired']==second['backup'] and not current.exists()
        if not archive:
            rewind=dict(files); rewind.pop('weekly-release.json')
            rewind['weekly-release.json']=content_marker(rewind,issue,issueSequence=[issue])
            data=zip_bytes(rewind)
            (work/'rewind.zip').write_bytes(data)
            (work/'new-inventory.json').write_bytes(direct.canonical({'aliyun':rows(latest)}))
            with patch.object(direct,'post') as transport:
                try: direct.preflight(work/'rewind.zip',direct.digest(data),False,work/'new-inventory.json')
                except ValueError as exc: assert 'previously published' in str(exc)
                else: raise AssertionError('rewind accepted by client preflight')
                transport.assert_not_called()
            assert attempt(data,envelope(latest))=={'error':'previous_page'}
            verify(latest)
            print('issueSequence: signed same-year/cross-year catch-up, exact page set, stale candidate and MIME verified')
        restore(third,updated)
        assert request('inspect')['rotation']=='restored' and not finish(second,updated).get('finalized')
        print('single managed backup: signed preflight, origin pinning, explicit legacy receipt, guarded/idempotent finalize, rollback OK')
        print('OK: previous release to v3 to next v3, two complete rollbacks and interrupted publication,',len(files),'candidate files')


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('archive',nargs='?',type=Path)
    p.add_argument('--previous-archive',type=Path)
    p.add_argument('--previous-inventory',type=Path,help='reviewed inventory for a previous v3 archive')
    p.add_argument('--php',default='php')
    args=p.parse_args()
    run(args.php,args.archive,args.previous_archive,args.previous_inventory)
