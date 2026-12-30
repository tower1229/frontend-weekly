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
DEV_AFTER,DRIFT='1'*40,'2'*40
OLD,PROOF,ARCHIVE='d'*64,'e'*64,'f'*64
ISSUE='2027/phase-1'
RELEASED='2026/phase-6'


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
        root=Path(self.enterContext(TemporaryDirectory())).resolve()
        self.inputs=root/'input'
        out=self.inputs/'out'
        out.mkdir(parents=True)
        (out/'release.zip').write_bytes(b'fixture')
        (out/'candidate').mkdir()
        p.save(out/'candidate/weekly-release.json',{'entryCount':7})
        for name in ('inventory.json','weekly-edge.json'):p.save(out/name,{})
        p.save(self.inputs/'previous.json',{})
        self.target=root/'archive'
        self.target.mkdir()
        p.save(self.target/'weekly-edge.json',{})
        self.selection=dict(mode='weekly',provider='aliyun',base=BASE,head=HEAD,commit=C,issue=ISSUE,count=7,
                            previous=OLD,date='2027-01-04')
        p.save(self.inputs/'selection.json',self.selection)
        self.args=SimpleNamespace(actions_dir=self.inputs,proof=PROOF,used_mib=90,migrate=None,
                                  previous_marker=None,preflight=False)
        self.env=self.enterContext(patch.dict(os.environ,WEEKLY_TARGET='aliyun',GITHUB_SHA=BASE,GITHUB_REF='refs/heads/master',
             GITHUB_RUN_ATTEMPT='1',GITHUB_EVENT_NAME='schedule',WEEKLY_PUBLISH_ENABLED='true',GITHUB_ACTIONS='false',
             WEEKLY_PROGRESS='',GITHUB_STEP_SUMMARY=''))
        for obj,name,value in [
            (p,'artifact_proof',PROOF),(p,'today','2027-01-04'),(p.m,'monday',True),(p,'guard',None),
            (p,'candidate_commit',C),(a,'check_inputs',ISSUE),(p,'registry',[{'key':'2026/phase-6'}]),
            (p,'live',(OLD,dict(commit=BASE,issue='2026/phase-6'))),(p,'previous',self.inputs/'previous.json'),
            (p,'hydrate',None),(p.m,'validate',ARCHIVE),(p,'budget',{'files':1}),(p,'archive',self.target),
            (p,'run',None),(p,'wait_edge',None),(p,'verify_public',None),(p,'next_draft','2027/phase-2.md'),
            (p.direct,'preflight',dict(quota=dict(chargedBytes=50*p.MIB,peakBytes=90*p.MIB))),
            (p.direct,'finalize',dict(finalized=True,retired=None)),
            (p.direct,'publish',dict(backup='backup',removed=0,cleaned=True))]:
            mock=self.enterContext(patch.object(obj,name,return_value=value))
            setattr(self,name,mock)
        self.refs=(HEAD,BASE)
        self.expected_dev=C
        self.enterContext(patch.object(p,'remote',side_effect=lambda:self.refs))
        def git(*args):
            if args[0]=='push':
                self.assertEqual(args,('push','--atomic','origin',self.expected_dev+':refs/heads/dev',C+':refs/heads/master'))
                self.refs=(self.expected_dev,C)
            return ''
        self.git=self.enterContext(patch.object(p,'git',side_effect=git))

    def prepare_manual_candidate(self, mode):
        os.environ['WEEKLY_TARGET']='edge'
        os.environ['GITHUB_ACTIONS']=''
        self.selection.update(mode=mode,provider='edge',issue=RELEASED,date=None)
        self.registry.return_value=[{'key':RELEASED}]
        self.paused=self.enterContext(patch.object(p.technical,'require_paused'))
        self.checkout=self.enterContext(patch.object(p.technical,'check_checkout'))
        self.plan_refs=self.enterContext(patch.object(p.technical,'prepare_refs',return_value=DEV_AFTER))
        self.previous_path=self.inputs/'previous.json'
        self.out=self.inputs/'out'
        self.release_zip=self.out/'release.zip'
        edge_image=['img/bing/20261222.jpg',4,OLD]
        p.save(self.previous_path,dict(commit=BASE,aliyun=[['index.html',5,OLD]],
                                     edge=[edge_image,['index.html',6,OLD]]))
        self.inventory=dict(commit=C,aliyun=[['index.html',8,ARCHIVE]],
                            edge=[edge_image,['index.html',9,ARCHIVE]])
        p.save(self.out/'inventory.json',self.inventory)
        self.edge_receipt=dict(commit=C,build=ARCHIVE,inventorySha256=p.direct.digest(p.direct.canonical(self.inventory['edge'])))
        p.save(self.target/'weekly-edge.json',self.edge_receipt)
        old=dict(commit=BASE,issue=RELEASED)
        if mode=='technical':
            self.args.update=C
            self.selection['dev_after']=self.expected_dev=DEV_AFTER
            self.live.return_value=(OLD,old)
        else:
            self.args.sync_aliyun=C
            self.selection['base']=C
            self.refs=(HEAD,C)
            old_bytes=p.direct.canonical(old)
            self.selection['previous']=p.direct.digest(old_bytes)
            self.origin_fetch=self.enterContext(patch.object(p.direct,'origin_fetch',return_value=(200,old_bytes,None)))
            current=self.out/'candidate/weekly-release.json'
            p.save(current,dict(commit=C,issue=RELEASED))
            self.live.return_value=(p.direct.digest(current.read_bytes()),p.read(current))
        self.args.previous_marker=self.selection['previous']
        p.save(self.inputs/'selection.json',self.selection)

    def test_ordinary_update_cannot_add_a_site_code(self):
        self.prepare_manual_candidate('technical')
        self.inventory['edge'].append(['img/a/weekly-qq.png',12,OLD])
        p.save(self.out/'inventory.json',self.inventory)
        with self.assertRaisesRegex(ValueError,'技术发布不能更改原图'):
            p.execute(self.args,{})
        for action in (self.git,self.archive,self.publish,self.next_draft):
            action.assert_not_called()

    def test_edge_technical_updates_both_refs_without_draft_or_aliyun(self):
        self.prepare_manual_candidate('technical')
        report={}
        p.execute(self.args,report)

        self.assertEqual((report['mode'],report['provider'],report['issue'],report['status']),
                         ('technical','edge',RELEASED,'published'))
        self.checkout.assert_called_once_with(C)
        self.plan_refs.assert_called_once_with(BASE,HEAD,C)
        self.assertEqual(self.refs,(DEV_AFTER,C))
        self.git.assert_called_once_with('push','--atomic','origin',DEV_AFTER+':refs/heads/dev',C+':refs/heads/master')
        self.wait_edge.assert_called_once_with(self.edge_receipt)
        self.verify_public.assert_called_once_with(self.target,report)
        self.assertEqual(p.read(self.target/'intent.json')['issue'],RELEASED)
        for operation in (self.preflight,self.budget,self.publish,self.finalize,self.next_draft):
            operation.assert_not_called()
        for name in ('sending.json','receipt.json','finalized.json'):
            self.assertFalse((self.target/name).exists(),name)

    def test_edge_standby_signs_and_accepts_before_finalizing_without_ref_writes(self):
        self.prepare_manual_candidate('standby')
        report={}
        signed=self.publish.return_value

        def accept(target, current):
            self.assertIs(current,report)
            self.assertEqual(current['mode'],'standby')
            self.assertEqual(p.read(target/'receipt.json'),signed)
            self.finalize.assert_not_called()

        self.verify_public.side_effect=accept
        p.execute(self.args,report)

        self.assertEqual((report['mode'],report['provider'],report['issue'],report['status']),
                         ('standby','edge',RELEASED,'published'))
        self.assertEqual(self.refs,(HEAD,C))
        self.git.assert_called_once_with('merge-base','--is-ancestor',BASE,C)
        self.checkout.assert_called_once_with(C)
        self.plan_refs.assert_not_called()
        self.next_draft.assert_not_called()
        self.wait_edge.assert_called_once_with(self.edge_receipt)
        self.origin_fetch.assert_called_with('weekly-release.json')
        self.preflight.assert_called_once_with(self.release_zip,ARCHIVE,False,self.previous_path,previous_backup=None)
        self.publish.assert_called_once_with(self.release_zip,ARCHIVE,False,self.previous_path)
        self.verify_public.assert_called_once_with(self.target,report)
        self.finalize.assert_called_once_with(self.release_zip,ARCHIVE,False,signed,previous_backup=None)
        for name in ('standby-intent.json','sending.json','finalized.json'):
            self.assertTrue((self.target/name).is_file(),name)
        self.assertFalse((self.target/'intent.json').exists())

    def test_edge_technical_stops_when_shared_prior_receipt_changes(self):
        self.prepare_manual_candidate('technical')
        self.live.side_effect=[self.live.return_value,(PROOF,dict(commit=DRIFT,issue=RELEASED))]
        with self.assertRaisesRegex(ValueError,'回执漂移'):
            p.execute(self.args,{})
        self.assertEqual(self.refs,(HEAD,BASE))
        for operation in (self.git,self.wait_edge,self.publish,self.verify_public,self.finalize,self.next_draft):
            operation.assert_not_called()

    def test_edge_technical_stops_if_refs_change_during_second_pause_check(self):
        self.prepare_manual_candidate('technical')

        def pause(_provider):
            if self.paused.call_count==2:
                self.refs=(DRIFT,BASE)

        self.paused.side_effect=pause
        with self.assertRaisesRegex(ValueError,'分支'):
            p.execute(self.args,{})
        for operation in (self.git,self.wait_edge,self.publish,self.verify_public,self.finalize,self.next_draft):
            operation.assert_not_called()

    def test_standby_refuses_to_send_if_edge_shared_receipt_changed(self):
        self.prepare_manual_candidate('standby')
        self.live.side_effect=[self.live.return_value,(PROOF,dict(commit=DRIFT,issue=RELEASED))]
        with self.assertRaisesRegex(ValueError,'Edge 正式站已变化'):
            p.execute(self.args,{})
        self.wait_edge.assert_called_once_with(self.edge_receipt)
        self.assertFalse((self.target/'sending.json').exists())
        for operation in (self.publish,self.verify_public,self.finalize,self.next_draft):
            operation.assert_not_called()

    def test_standby_refuses_to_send_if_refs_change_during_final_edge_receipt_read(self):
        self.prepare_manual_candidate('standby')

        def current_edge(**_kwargs):
            if self.live.call_count==2:
                self.refs=(DRIFT,C)
            return self.live.return_value

        self.live.side_effect=current_edge
        with self.assertRaisesRegex(ValueError,'分支'):
            p.execute(self.args,{})
        self.assertFalse((self.target/'sending.json').exists())
        self.git.assert_called_once_with('merge-base','--is-ancestor',BASE,C)
        for operation in (self.publish,self.verify_public,self.finalize,self.next_draft):
            operation.assert_not_called()

    def test_edge_technical_failed_acceptance_stops_after_ref_push(self):
        self.prepare_manual_candidate('technical')
        self.verify_public.side_effect=ValueError('Edge 双域读回摘要不符')
        report={}
        with self.assertRaisesRegex(ValueError,'Edge 双域读回'):
            p.execute(self.args,report)
        self.assertEqual(self.refs,(DEV_AFTER,C))
        self.assertEqual(report['stage'],'verify')
        self.assertNotEqual(report.get('status'),'published')
        self.assertTrue((self.target/'intent.json').exists())
        self.assertFalse((self.target/'sending.json').exists())
        for operation in (self.publish,self.finalize,self.next_draft):
            operation.assert_not_called()

    def test_standby_failed_acceptance_keeps_receipt_without_finalizing_or_retrying(self):
        self.prepare_manual_candidate('standby')
        self.verify_public.side_effect=ValueError('待机读回摘要不符')
        report={}
        with self.assertRaisesRegex(ValueError,'待机读回'):
            p.execute(self.args,report)
        self.assertNotEqual(report.get('status'),'published')
        self.assertEqual(p.read(self.target/'receipt.json'),self.publish.return_value)
        self.assertFalse((self.target/'finalized.json').exists())
        with self.assertRaisesRegex(ValueError,'已有发送意图'):
            p.execute(self.args,{})
        self.publish.assert_called_once()
        self.verify_public.assert_called_once()
        self.finalize.assert_not_called()
        self.next_draft.assert_not_called()
        self.assertEqual(self.refs,(HEAD,C))

    def test_receiver_capacity_rejection_precedes_git_and_issuer(self):
        self.preflight.side_effect=ValueError('space')
        with self.assertRaisesRegex(ValueError,'space'):
            p.execute(self.args,{})
        self.git.assert_not_called()
        self.publish.assert_not_called()
        self.finalize.assert_not_called()

    def test_weekly_rejects_short_or_inconsistent_candidate_before_writes(self):
        for selected, rendered in [(0,0),(1,1),(6,6),(True,7),(7,6),(7,8),(7,None)]:
            with self.subTest(selected=selected, rendered=rendered):
                p.save(self.inputs/'selection.json',dict(self.selection,count=selected))
                p.save(self.inputs/'out/candidate/weekly-release.json',{'entryCount':rendered})
                with self.assertRaisesRegex(ValueError,'有效推荐|候选篇数'):
                    p.execute(self.args,{})
                for action in (self.git,self.publish,self.next_draft,self.archive):
                    action.assert_not_called()

    def test_edge_release_never_uses_aliyun_or_signer(self):
        os.environ['WEEKLY_TARGET']='edge'
        with self.assertRaisesRegex(ValueError,'部署目标'):
            p.execute(self.args,{})
        self.git.assert_not_called()
        self.selection['provider']='edge'
        p.save(self.inputs/'out/inventory.json',{'edge':[['index.html',7,ARCHIVE]]})
        p.save(self.inputs/'selection.json',self.selection)
        report={}
        with patch.object(p,'continuity'):
            p.execute(self.args,report)
        self.assertEqual(report['status'],'published')
        self.verify_public.assert_called_once()
        self.next_draft.assert_called_once()
        self.preflight.assert_not_called()
        self.publish.assert_not_called()
        self.finalize.assert_not_called()
        self.assertFalse((self.target/'sending.json').exists())

    def test_rotation_failure_does_not_publish_again_or_create_draft(self):
        self.finalize.side_effect=TimeoutError()
        with self.assertRaises(TimeoutError):
            p.execute(self.args,{})
        self.verify_public.assert_called_once()
        self.next_draft.assert_not_called()
        with self.assertRaises(ValueError):
            p.execute(self.args,{})
        self.publish.assert_called_once()

    def test_success_and_duplicate_run_stops(self):
        report={}
        p.execute(self.args,report)
        self.assertEqual(report['status'],'published')
        self.assertTrue((self.target/'sending.json').exists())
        self.assertTrue((self.target/'receipt.json').exists())
        self.publish.assert_called_once()
        self.next_draft.assert_called_once_with(ISSUE,C)
        self.finalize.assert_called_once()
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
            p.save(self.inputs.parent/'weekly-intent.json',dict(proof=PROOF,commit=C,provider='aliyun',run='44'))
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
        self.finalize.assert_not_called()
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
