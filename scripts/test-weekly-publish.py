"""Publisher fault injection. Git writes, HTTP, the signer and the production clock are mocked."""
import importlib
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

p=importlib.import_module('weekly-publish')
a=importlib.import_module('weekly-actions')
BASE,HEAD,C='a'*40,'b'*40,'c'*40
OLD,PROOF,ARCHIVE='d'*64,'e'*64,'f'*64
ISSUE='2027/phase-1'


class Publish(unittest.TestCase):
    def test_alias_targets_and_types(self):
        inv = p.read(p.ROOT/'content/v2-inventory.json')
        routes = p.read(p.ROOT/'docs/astro-migration-baseline.json')['vuepressImagesByDigest']
        old = {n:h for n,_,h in inv['edge'] if n.startswith('img/')}
        def redirect(host,path,connection):
            target=routes.get('/'+path,'/'+path)
            return 301,b'','https://'+p.EDGE+'/media/'+old[target[1:]]+target
        with patch.object(p,'fetch',side_effect=redirect) as fetch:
            count=p.old_links(inv)
            self.assertEqual(count,len(old)+len(routes))
            self.assertEqual(fetch.call_count,2*count)
            fetch.side_effect=lambda *_:(301,b'','https://'+p.EDGE+'/')
            with self.assertRaises(ValueError): p.old_links(inv)
        p.direct.verify_type('pagefind.js','text/javascript')
        p.direct.verify_type('rss.xml','application/rss+xml')
        with self.assertRaises(ValueError): p.direct.verify_type('pagefind.js','text/html')

    def test_not_ready_receiver_blocks_before_branch_change(self):
        with patch.object(p.direct,'inspect',return_value={'ready':False}),patch.object(p,'fetch') as get:
            with self.assertRaisesRegex(ValueError,'未就绪'): p.live()
            get.assert_not_called()

    def test_capacity_and_retention(self):
        h='a'*64
        old=dict(aliyun=[['assets/old.js',2,h],['index.html',10,h]],edge=[['img/a.png',10,h]])
        new=dict(aliyun=[['index.html',15,'b'*64]],edge=old['edge'])
        result=p.budget(old,new,10,12)
        self.assertEqual(result['estimated_delta_bytes'],5)
        self.assertEqual(result['backup_bytes'],12)
        self.assertEqual(result['expected_removed'],0)
        self.assertEqual(p.budget(old,new,16*p.MIB,12)['zip_bytes'],16*p.MIB)
        for args in [(new,10,195),(new,16*p.MIB+1,12),(dict(new,edge=[]),10,12),
                     (dict(new,aliyun=[]),10,12),(new,10,None)]:
            with self.assertRaises(ValueError): p.budget(old,*args)

    def test_match_previous_by_digest(self):
        with TemporaryDirectory() as tmp:
            inventory=Path(tmp)/'inventory.json'
            h='a'*64
            source={'commit':BASE,'edge':[['img/中文.pdf',2,h]],'aliyun':[['index.html',2,h],['weekly-release.json',2,OLD]]}
            p.save(inventory,source)
            _,raw=p.direct.previous_inventory(inventory)
            marker={'commit':BASE,'edge':{'candidateBeforeManifestSha256':p.direct.digest(raw),
                                          'inventorySha256':p.direct.digest(p.direct.canonical(source['edge']))}}
            self.assertEqual(p.previous(OLD,marker,inventory),inventory)
            for key in marker['edge']:
                with self.subTest(key=key),patch.dict(marker['edge'],{key:'0'*64}),self.assertRaises(ValueError):
                    p.previous(OLD,marker,inventory)

    def test_wait_and_mismatch(self):
        expected={'commit':C,'build':'ok'}
        with patch.object(p.time,'sleep'),patch.object(p,'fetch',side_effect=[
            TimeoutError(),(404,b'',None),(200,b'{"commit":"old"}',None),(200,json.dumps(expected).encode(),None),
            (200,json.dumps({'commit':C,'build':'different'}).encode(),None)]):
            p.wait_edge(expected)
            with self.assertRaises(ValueError): p.wait_edge(expected)


class Lifecycle(unittest.TestCase):
    def setUp(self):
        root=Path(self.enterContext(TemporaryDirectory()))
        self.inputs=root/'input'
        out=self.inputs/'out'
        out.mkdir(parents=True)
        (out/'release.zip').write_bytes(b'fixture')
        for name in ('inventory.json','weekly-edge.json'):p.save(out/name,{})
        p.save(self.inputs/'previous.json',{})
        self.target=root/'archive'
        self.target.mkdir()
        p.save(self.target/'weekly-edge.json',{})
        self.selection=dict(mode='weekly',base=BASE,head=HEAD,commit=C,issue=ISSUE,count=0,
                            previous=OLD,date='2027-01-04')
        p.save(self.inputs/'selection.json',self.selection)
        self.args=SimpleNamespace(actions_dir=self.inputs,proof=PROOF,used_mib=90,migrate=None,
                                  previous_marker=None,preflight=False)
        self.env=self.enterContext(patch.dict(os.environ,GITHUB_SHA=BASE,GITHUB_REF='refs/heads/master',
             GITHUB_RUN_ATTEMPT='1',GITHUB_EVENT_NAME='schedule',WEEKLY_PUBLISH_ENABLED='true',GITHUB_ACTIONS='false'))
        for obj,name,value in [
            (p,'artifact_proof',PROOF),(p,'today','2027-01-04'),(p.m,'monday',True),(p,'guard',None),
            (p,'candidate_commit',C),(a,'check_inputs',ISSUE),(p,'registry',[{'key':'2026/phase-6'}]),
            (p,'live',(OLD,dict(commit=BASE,issue='2026/phase-6'))),(p,'previous',self.inputs/'previous.json'),
            (p,'hydrate',None),(p.m,'validate',ARCHIVE),(p,'budget',{'files':1}),(p,'archive',self.target),
            (p,'run',None),(p,'wait_edge',None),(p,'verify_public',None),(p,'next_draft','2027/phase-2.md'),
            (p.direct,'publish',dict(backup='backup',removed=0,cleaned=True))]:
            mock=self.enterContext(patch.object(obj,name,return_value=value))
            setattr(self,name,mock)
        self.refs=(HEAD,BASE)
        self.enterContext(patch.object(p,'remote',side_effect=lambda:self.refs))
        def git(*args):
            if args[0]=='push':
                self.assertEqual(args,('push','--atomic','origin',C+':refs/heads/dev',C+':refs/heads/master'))
                self.refs=(C,C)
            return ''
        self.git=self.enterContext(patch.object(p,'git',side_effect=git))

    def test_success_and_duplicate_run_stops(self):
        report={}
        p.execute(self.args,report)
        self.assertEqual(report['status'],'published')
        self.assertTrue((self.target/'sending.json').exists())
        self.assertTrue((self.target/'receipt.json').exists())
        self.publish.assert_called_once()
        self.next_draft.assert_called_once_with(ISSUE,C)
        with self.assertRaises(ValueError): p.execute(self.args,{})
        self.publish.assert_called_once()

    def test_unknown_send_is_never_retried(self):
        self.publish.side_effect=TimeoutError()
        with self.assertRaises(TimeoutError): p.execute(self.args,{})
        self.assertTrue((self.target/'sending.json').exists())
        self.assertFalse((self.target/'receipt.json').exists())
        self.next_draft.assert_not_called()
        with self.assertRaises(ValueError): p.execute(self.args,{})
        self.publish.assert_called_once()

    def test_job_requires_persisted_intent_for_the_same_run(self):
        with patch.dict(os.environ,GITHUB_ACTIONS='true',GITHUB_RUN_ID='45',WEEKLY_INTENT_ID=''):
            with self.assertRaisesRegex(ValueError,'持久化'): p.execute(self.args,{})
            os.environ['WEEKLY_INTENT_ID']='12'
            p.save(self.inputs.parent/'weekly-intent.json',dict(proof=PROOF,commit=C,run='44'))
            with self.assertRaisesRegex(ValueError,'本次运行'): p.execute(self.args,{})
        self.publish.assert_not_called()
        self.assertEqual(self.refs,(HEAD,BASE))

    def test_edge_timeout_and_readback_failure(self):
        self.wait_edge.side_effect=TimeoutError()
        with self.assertRaises(TimeoutError): p.execute(self.args,{})
        self.publish.assert_not_called()
        self.next_draft.assert_not_called()

    def test_mismatched_domains_do_not_create_draft(self):
        self.verify_public.side_effect=ValueError('双域回读不同')
        with self.assertRaisesRegex(ValueError,'双域'): p.execute(self.args,{})
        self.publish.assert_called_once()
        self.next_draft.assert_not_called()

    def test_draft_conflict_requires_draft_only_recovery(self):
        self.next_draft.side_effect=ValueError('草稿已并发创建')
        with self.assertRaisesRegex(ValueError,'并发'): p.execute(self.args,{})
        self.assertTrue((self.target/'receipt.json').exists())
        with self.assertRaises(ValueError): p.execute(self.args,{})
        self.publish.assert_called_once()

    def test_disabled_repeat_manual_drift_and_cross_date(self):
        for values in [{'GITHUB_EVENT_NAME':'workflow_dispatch'},{'GITHUB_RUN_ATTEMPT':'2'},
                       {'WEEKLY_PUBLISH_ENABLED':'false'},{'GITHUB_SHA':HEAD}]:
            with patch.dict(os.environ,values),self.assertRaises(ValueError): p.execute(self.args,{})
        self.today.return_value='2027-01-05'
        with self.assertRaises(ValueError): p.execute(self.args,{})
        self.publish.assert_not_called()
        self.next_draft.assert_not_called()

    def test_bad_independent_artifact_proof(self):
        self.artifact_proof.return_value='other'
        with self.assertRaisesRegex(ValueError,'独立构建'):p.execute(self.args,{})
        self.git.assert_not_called()
        self.publish.assert_not_called()

    def test_preflight_stops_before_git_and_issuer(self):
        self.args.preflight=True
        report={}
        p.execute(self.args,report)
        self.assertEqual(report['status'],'preflight_ok')
        self.git.assert_not_called()
        self.publish.assert_not_called()

    def test_migration_preserves_branches_issue_and_draft(self):
        self.args.migrate=C
        self.args.previous_marker=OLD
        self.selection.update(mode='migration',issue='2026/phase-6',count=9)
        p.save(self.inputs/'selection.json',self.selection)
        self.refs=(HEAD,C)
        self.git.side_effect=lambda *args:C if args==('rev-parse','HEAD') else self.fail('unexpected git operation')
        with patch.object(p.m,'clean',return_value=True),patch.object(p,'check_migration') as scope,\
                patch.dict(os.environ,{'GITHUB_ACTIONS':''}):
            p.execute(self.args,{})
        scope.assert_called_once_with(BASE,C,'2026/phase-6')
        self.next_draft.assert_not_called()
        self.publish.assert_called_once()


if __name__=='__main__':unittest.main()
