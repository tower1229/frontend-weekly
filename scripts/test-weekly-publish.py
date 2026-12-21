"""Offline tests. No account or credentials required."""
import importlib
import unittest
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from types import SimpleNamespace

p = importlib.import_module('weekly-publish')


class Publish(unittest.TestCase):
    def setUp(self):
        self.inv = dict(aliyun=[['index.html',10,'a'],['assets/old.js',2,'b']],
                        edge=[['img/a.png',10,'x']],commit='old')

    def test_capacity_and_media(self):
        new = dict(self.inv,aliyun=[['index.html',15,'c']])
        self.assertEqual(p.budget(self.inv,new,10,12)['estimated_delta_bytes'],3)
        for args in [(new,10,195),(new,17*p.MIB,12),(dict(new,edge=[]),10,12),
                     (dict(new,aliyun=[]),10,12)]:
            with self.assertRaises(ValueError):
                p.budget(self.inv,*args)

    def test_match_previous_by_digest(self):
        with TemporaryDirectory() as tmp, patch.object(p,'LOCAL',Path(tmp)):
            path = Path(tmp)/'production'
            path.mkdir()
            inventory = path/'inventory.json'
            self.inv['aliyun'].append(['weekly-release.json',1,'right'])
            inventory.write_text(json.dumps(self.inv))
            _,rows = p.direct.previous_inventory(inventory)
            digest = lambda value:p.direct.digest(json.dumps(value,separators=(',',':')).encode())
            marker = dict(commit='old',edge=dict(candidateBeforeManifestSha256=p.direct.digest(rows),
                                                 inventorySha256=digest(self.inv['edge'])))
            self.assertEqual(inventory,p.previous('right',marker))
            with self.assertRaises(ValueError):
                p.previous('wrong',marker)
            inventory.write_text(json.dumps(dict(self.inv,edge=[])))
            with self.assertRaises(ValueError):
                p.previous('right',marker)

    def test_wait_and_mismatch(self):
        expected={'commit':'new','build':'ok'}
        with patch.object(p.time,'sleep'),patch.object(p,'fetch',side_effect=[
                TimeoutError(),(404,b'',None),(200,b'{"commit":"old"}',None),
                (200,json.dumps(expected).encode(),None),(200,b'{"commit":"new"}',None)]):
            p.wait_edge(expected)
            with self.assertRaises(ValueError):
                p.wait_edge(expected)

    def test_defer_without_remote_write(self):
        with patch.object(p,'guard'),patch.object(p,'git',return_value='a'*40),patch.object(p.m,'monday',return_value=True), \
                patch.object(p,'count_articles',return_value=6),patch.object(p,'remote') as remote:
            report={}
            p.execute(SimpleNamespace(replay=None),report)
            self.assertEqual(report['status'],'deferred')
            remote.assert_not_called()

    def test_reject_content_change(self):
        def git(*args):
            if args[0]=='diff':return '2026/phase-6.md'
            return 'a'*40
        with patch.object(p,'git',git),patch.object(p,'guard'),patch.object(p,'previous',return_value=Path('dummy')), \
                patch.object(p,'read'),patch.object(p,'remote',return_value=('a'*40,'a'*40)), \
                patch.object(p,'live',return_value=('hash',dict(commit='a'*40,issue='2026/phase-5'))):
            with self.assertRaisesRegex(ValueError,'演练不能修改'):
                p.execute(SimpleNamespace(replay='b'*40),{})


if __name__=='__main__':
    unittest.main()
