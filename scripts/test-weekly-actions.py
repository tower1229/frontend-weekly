"""Offline trust boundaries and deterministic Git candidate construction."""
import importlib
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

a=importlib.import_module('weekly-actions')
p=a.p


class WeeklyActions(unittest.TestCase):
    def setUp(self):
        self.root=Path(self.enterContext(TemporaryDirectory()))
        self.git=lambda *args:subprocess.check_output(['git',*args],cwd=self.root,text=True).strip()
        self.git('init','-q','-b','master')
        self.git('config','user.name','fixture')
        self.git('config','user.email','fixture@example.invalid')
        self.git('config','commit.gpgsign','false')
        self.git('config','core.hooksPath',str(self.root/'no-hooks'))
        (self.root/'content').mkdir()
        (self.root/'content/editions.json').write_text('[\n  {"key":"2026/phase-6","legacy":true}\n]\n')
        self.git('add','content')
        self.git('commit','-qm','master')
        self.base=self.git('rev-parse','HEAD')
        self.git('switch','-qc','dev')
        (self.root/'2027').mkdir()
        (self.root/'2027/phase-1.md').write_text('# draft\n[![cover](/img/bing/20270104.jpg)](https://www.bing.com/)')
        cover=self.root/'public/img/bing/20270104.jpg'
        cover.parent.mkdir(parents=True)
        cover.write_bytes(b'fixture')
        self.git('add','2027','public')
        self.git('commit','-qm','H')
        self.head=self.git('rev-parse','HEAD')
        self.enterContext(patch.object(p,'ROOT',self.root))
        self.enterContext(patch.object(p,'git',self.git))
        self.enterContext(patch.object(a,'git',self.git))

    def test_independent_commit_and_no_worktree_changes(self):
        issue=a.check_inputs(self.base,self.head)
        first=p.candidate_commit(self.head,issue,'2027-01-04')
        second=p.candidate_commit(self.head,issue,'2027-01-04')
        self.assertEqual(first,second)
        self.assertEqual(self.git('rev-parse',first+'^'),self.head)
        self.assertEqual(self.git('rev-parse','HEAD'),self.head)
        self.assertEqual(self.git('status','--porcelain'),'')
        self.assertEqual(self.git('diff','--name-only',self.head,first),'content/editions.json')
        self.assertEqual(p.registry(first),p.registry(self.head)+[{'key':issue,'date':'2027-01-04'}])

    def test_rejects_extra_files_and_multiple_drafts(self):
        for name in ['2027/phase-2.md','tools.md','public/img/bing/20270105.jpg']:
            path=self.root/name
            path.write_text('unexpected')
            self.git('add',name)
            self.git('commit','-qm','extra')
            with self.assertRaises(ValueError): a.check_inputs(self.base,self.git('rev-parse','HEAD'))
            self.git('switch','-q','--detach',self.head)

    def test_all_unreviewed_paths_reported(self):
        for name in ('README.md','index.md','extra.py'):
            (self.root/name).write_text('site')
        self.git('add','.')
        self.git('commit','-qm','mixed')
        with self.assertRaisesRegex(ValueError,'README.md.*extra.py.*index.md'):
            a.check_inputs(self.base,self.git('rev-parse','HEAD'))

    def test_scheduled_selection_stops_before_build(self):
        output=self.root/'output'
        env=dict(GITHUB_SHA=self.base,GITHUB_EVENT_NAME='schedule',GITHUB_OUTPUT=str(output))
        def checkout(*args):
            if args==('rev-parse','origin/master') or args==('rev-parse','HEAD'): return self.base
            if args==('rev-parse','origin/dev'): return self.head
            if args[0]=='switch': return ''
            raise AssertionError(args)
        with patch.dict(os.environ,env),patch.object(a,'git',side_effect=checkout),patch.object(p,'guard'):
            for count in [0,1,6,7,8]:
                result={'status':'deferred' if count<7 else 'ready','count':count}
                with patch.object(p.m,'editorial',return_value=result):
                    a.select()
                self.assertIn('ready='+str(count>=7).lower(),output.read_text().splitlines()[-2])
            with patch.object(p.m,'editorial',return_value={'status':'ready','count':6}), \
                    self.assertRaisesRegex(ValueError,'至少需要 7'):
                a.select()

    def test_manual_preflight_reads_receiver_with_no_candidate_or_node(self):
        # Deliberately no selection.json, draft checkout, Node build or candidate package.
        self.git('switch','-q','master')
        self.git('update-ref','refs/remotes/origin/master',self.base)
        receipt={'commit':self.base,'issue':'2026/phase-6'}
        inspection={'ready':False,'protocol':'weekly-direct-v3','current':'d'*64}
        folder=self.root/'manual'
        env={'GITHUB_EVENT_NAME':'workflow_dispatch','GITHUB_REF':'refs/heads/master','GITHUB_SHA':self.base}
        with patch.dict(os.environ,env),patch.object(a,'public_marker',return_value=(inspection['current'],receipt)), \
                patch.object(a,'rebuild_previous') as previous_build,patch.object(p,'remote',return_value=(self.head,self.base)), \
                patch.object(p.direct,'inspect',return_value=inspection) as inspect, \
                patch.object(p,'live',return_value=(inspection['current'],receipt)) as live,patch.object(p,'previous') as previous, \
                patch.object(p.m,'editorial') as editorial,patch.object(p,'prepare_replay') as site_build, \
                patch.object(p.direct,'publish') as issuer:
            a.prepare_check(folder)
            with self.assertRaisesRegex(ValueError,'保持停发'):
                a.check(folder)
            previous_build.assert_called_once_with(folder,inspection['current'],receipt)
            inspect.assert_called_once_with(False)
            live.assert_called_once_with(inspection)
            previous.assert_called_once_with(inspection['current'],receipt,folder/'previous.json')
            editorial.assert_not_called()
            site_build.assert_not_called()
            issuer.assert_not_called()
            live.return_value=('different',receipt)
            with self.assertRaisesRegex(ValueError,'回执已变化'):a.check(folder)

    def test_public_previous_receipt_requires_both_domains(self):
        with patch.object(p,'fetch',side_effect=[(200,b'one',''),(200,b'two','')]):
            with self.assertRaisesRegex(ValueError,'双域'): a.public_marker()


if __name__=='__main__': unittest.main()
