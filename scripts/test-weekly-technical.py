"""Fast-forward release tests using only an isolated Git repository and local remote."""
from hashlib import sha256
import importlib
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

p = importlib.import_module('weekly-publish')
t = p.technical
ISSUE = '2026/phase-6'
DRAFT = '2027/phase-1.md'
PREVIOUS = '1'*64


class Technical(unittest.TestCase):
    def setUp(self):
        work = Path(self.enterContext(TemporaryDirectory()))
        self.root = work/'fixture'
        self.root.mkdir()
        self.enterContext(patch.object(p.m,'ROOT',self.root))
        self.enterContext(patch.object(p,'ROOT',self.root))
        self.enterContext(patch.dict(os.environ,GITHUB_ACTIONS='',GIT_CONFIG_GLOBAL=os.devnull,
            GIT_CONFIG_NOSYSTEM='1',GIT_ALLOW_PROTOCOL='file',WEEKLY_TARGET='aliyun'))
        self.git = t.git
        self.git('init','-q','-b','master')
        self.git('config','user.name','Fixture')
        self.git('config','user.email','fixture@example.invalid')
        self.git('init','-q','--bare',str(work/'remote'))
        self.git('remote','add','origin',str(work/'remote'))
        self.save('content/editions.json','[{"key":"2026/phase-6"}]')
        self.save(ISSUE+'.md','# Released')
        self.base = self.commit('base')
        self.git('switch','-qc','dev')
        self.save(DRAFT,'# Private draft\n\nUnpublished note\n')
        self.head = self.commit('draft')
        self.git('push','-q','origin','master','dev')
        self.git('switch','-qc','technical',self.base)
        self.save('src/styles.css','body { color: black; }')
        self.update = self.commit('maintenance')
        self.refs = (self.head,self.base)

    def save(self,name,text):
        path = self.root/name
        path.parent.mkdir(exist_ok=True,parents=True)
        path.write_text(text)

    def commit(self,message):
        self.git('add','.')
        self.git('commit','-qm',message)
        return self.git('rev-parse','HEAD')

    def selection(self):
        return t.selection(self.base,self.head,self.update,ISSUE,PREVIOUS)

    def test_updates_code_only_and_preserves_dev_draft(self):
        record = self.selection()
        self.assertEqual(record,self.selection())
        self.assertEqual(p.remote(),self.refs)
        t.verify(record,p.remote(),self.update,PREVIOUS)
        merged,public = p.advance(record,self.refs,{})
        self.assertEqual(p.remote(),(merged,public))
        self.assertEqual(public,self.update)
        self.assertEqual(self.git('ls-tree',public,'--',DRAFT),'')
        self.assertEqual(self.git('diff','--name-only',public,merged),DRAFT)
        self.assertEqual(self.git('rev-parse',merged+':'+DRAFT),self.git('rev-parse',self.head+':'+DRAFT))
        self.assertEqual(p.registry(public),p.registry(self.base))
        self.assertEqual(self.git('rev-parse',merged+'^1'),self.head)
        self.assertEqual(self.git('rev-parse',merged+'^2'),public)
        self.assertEqual(t.media.check_inputs(public,merged,root=self.root),'2027/phase-1')
        with self.assertRaises(ValueError):
            t.verify(record,p.remote(),self.update,PREVIOUS)

    def test_rejects_wrong_parent_marker_or_mutated_merge(self):
        record=self.selection()
        for refs,commit,old in [(self.refs,self.base,PREVIOUS),(self.refs,self.update,'9'*64),
                                ((self.base,self.base),self.update,PREVIOUS)]:
            with self.assertRaises(ValueError):
                t.verify(record,refs,commit,old)
        record['dev_after']=self.head
        with self.assertRaises(ValueError):
            t.verify(record,self.refs,self.update,PREVIOUS)
        self.assertEqual(p.remote(),self.refs)

    def test_rejects_private_history_even_if_tree_restored(self):
        self.save(DRAFT,'secret')
        self.commit('forbidden intermediate draft')
        self.git('rm','-q',DRAFT)
        self.update=self.commit('remove draft')
        with self.assertRaisesRegex(ValueError,'中间提交'):
            self.selection()
        self.assertEqual(p.remote(),self.refs)

    def test_preserves_issue_and_media_and_refuses_mixed_dev_changes(self):
        for path in ['src/static/img/issues/2028/phase-1/extra.jpg','docs/astro-migration-baseline.json',
                     'public/img/bing/20270101.png',ISSUE+'.md','content/editions.json','tools.md']:
            with self.subTest(path=path):
                self.git('switch','-q','--detach',self.update)
                self.save(path,'forbidden')
                bad=self.commit('edit content')
                with self.assertRaises(ValueError):
                    t.check_scope(self.base,bad)
        self.git('switch','-q','dev')
        self.save('scripts/extra.py','print(1)')
        dev = self.commit('unreviewed code')
        with self.assertRaises(ValueError):
            t.prepare_refs(self.base,dev,self.update)

    def test_only_exact_reviewed_site_codes_can_join_originals(self):
        self.git('switch','-q','dev')
        codes = []
        for name in ['img/a/weekly-wechat.png', 'img/a/weekly-qq.png']:
            data = b'\x89PNG\x00' + name.encode() + b'\r\n'
            path = self.root/'public'/name
            path.parent.mkdir(parents=True,exist_ok=True)
            path.write_bytes(data)
            codes.append([name,len(data),sha256(data).hexdigest()])
        site = self.commit('original site codes')
        cover = ['img/bing/20261228.jpg',100,'a'*64]
        previous = dict(commit=self.base,edge=[cover])
        record = dict(mode='technical',provider='edge',base=self.base,commit=self.update,site_import=site)
        def check(rows, **changes):
            t.check_originals(previous,dict(commit=self.update,edge=rows),dict(record,**changes))

        with patch.object(t,'SITE_BASE',self.base),patch.object(t,'SITE_CHANGE',site), \
                patch.dict(os.environ,WEEKLY_SITE_IMPORT=site):
            rows = [cover,*codes]
            check(rows)
            for invalid in (codes, rows[:-1], rows+[codes[0]], rows+[['img/issues/other.png',1,'a'*64]],
                            [cover,codes[0],[codes[1][0],codes[1][1],'b'*64]],
                            [[cover[0],cover[1]+1,cover[2]],*codes]):
                with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                    check(invalid)
            for change in [dict(provider='aliyun'),dict(mode='weekly'),dict(site_import=None),
                           dict(site_import=self.head),dict(base=self.head),dict(commit=site)]:
                with self.subTest(change=change), self.assertRaises(ValueError):
                    check(rows,**change)
            with patch.dict(os.environ,WEEKLY_SITE_IMPORT=''), self.assertRaises(ValueError):
                check(rows)

    def test_explicit_site_import_keeps_later_draft_and_rejects_other_changes(self):
        self.git('switch','-q','dev')
        self.save('src/styles.css','body { color: black; }')
        site=self.commit('site')
        self.save(DRAFT,'# Newer draft with another submission')
        head=self.commit('later contribution')
        with self.assertRaises(ValueError):
            t.prepare_refs(self.base,head,self.update)
        with patch.object(t,'SITE_BASE',self.base),patch.object(t,'SITE_CHANGE',site), \
                patch.dict(os.environ,WEEKLY_SITE_IMPORT=site):
            merged=t.prepare_refs(self.base,head,self.update)
            self.assertEqual(merged,t.prepare_refs(self.base,head,self.update))
            self.assertEqual(self.git('rev-parse',merged+'^1'),head)
            self.assertEqual(self.git('rev-parse',merged+'^2'),self.update)
            self.assertEqual(self.git('diff','--name-only',self.update,merged),DRAFT)
            self.assertEqual(self.git('diff','--name-only',head,merged,'--',DRAFT),'')
            self.assertEqual(p.remote(),self.refs)
            self.save('other.py','unapproved')
            extra=self.commit('extra')
            with self.assertRaisesRegex(ValueError,'other.py'):
                t.prepare_refs(self.base,extra,self.update)
            self.save('src/styles.css','body { color: red; }')
            with self.assertRaisesRegex(ValueError,'已变化'):
                t.prepare_refs(self.base,self.commit('changed'),self.update)

    def test_remote_schedule_and_target_must_be_frozen(self):
        with self.assertRaises(ValueError):
            t.require_paused('aliyun')
        with patch.object(t,'git',return_value='git@github.com:tower1229/frontend-weekly.git'), \
                patch.object(subprocess,'check_output') as get:
            get.side_effect=[b'{"value":"true"}']
            with self.assertRaisesRegex(ValueError,'暂停'):
                t.require_paused('edge')
            get.side_effect=[b'{"value":"false"}',b'{"value":"edge"}']
            with self.assertRaisesRegex(ValueError,'目标'):
                t.require_paused('aliyun')
            stopped=[b'{"value":"false"}',b'{"value":"aliyun"}']
            get.side_effect=stopped+[b'{"total_count":1}']
            with self.assertRaisesRegex(ValueError,'未完成'):
                t.require_paused('aliyun')
            get.side_effect=stopped+[b'{"total_count":0}']*5
            t.require_paused('aliyun')

    def test_requires_clean_checked_out_reviewed_version(self):
        with patch.dict(os.environ,GITHUB_ACTIONS='true'),self.assertRaises(ValueError):
            self.selection()
        self.save('scripts/unknown.py','pass')
        with self.assertRaises(ValueError):
            self.selection()


if __name__=='__main__':
    unittest.main()
