"""Offline regression tests. No use of production credentials or the network."""
import importlib
from datetime import datetime
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import json
import shutil
import sys

driver=importlib.import_module('weekly-monday')


class Monday(unittest.TestCase):
    def test_beijing_boundaries(self):
        for instant,expected in [('2026-12-20T15:59:59+00:00',False),
                                 ('2026-12-20T16:00:00+00:00',True),
                                 ('2026-12-21T15:59:59+00:00',True),
                                 ('2026-12-21T16:00:00+00:00',False)]:
            self.assertEqual(driver.monday(datetime.fromisoformat(instant)),expected)

    def test_order(self):
        driver.check_order('2026/phase-4','2026/phase-5')
        driver.check_order('2026/phase-4','2027/phase-1')
        for issue in ['2026/phase-4','2026/phase-6','2025/phase-1']:
            with self.assertRaises(ValueError):
                driver.check_order('2026/phase-4',issue)

    def test_scheduled_publish(self):
        # Rehearse orchestration with a local frozen bundle and no remote writes.
        from os import environ
        if 'WEEKLY_FIXTURE' not in environ:
            self.skipTest('set WEEKLY_FIXTURE to a prepared local phase 4 fixture')
        fixture=Path(environ['WEEKLY_FIXTURE'])
        with TemporaryDirectory() as tmp:
            out=Path(tmp).resolve()
            shutil.copytree(fixture/'site',out/'candidate')
            shutil.copy(fixture/'inventory.json',out/'inventory.json')
            (out/'dist').symlink_to(fixture/'edge')
            archive=driver.rehearse(out/'candidate',out)
            issue='2026/phase-4'
            commit=driver.PHASE4
            (out/'prepared.json').write_text(json.dumps({'issue':issue,'commit':commit,
              'archive':archive,'inventory':driver.sha256((out/'inventory.json').read_bytes()).hexdigest()}))
            def git(*args):
                return {'branch':'dev','rev-parse':commit,'ls-files':issue+'.md'}[args[0]]
            real_run=driver.run
            def run(*args,**kwargs):
                if args[1]=='scripts/verify-weekly-edge-candidate.mjs':
                    return real_run('node','scripts/test-weekly-pipeline.mjs',*args[2:],out/'dist')
                return real_run(*args,**kwargs)
            with patch.object(sys,'argv',['weekly-monday','publish','--dir',tmp,'--previous',str(fixture/'inventory.json')]), \
                    patch.object(driver,'latest',return_value=issue), patch.object(driver,'git',git), \
                    patch.object(driver,'clean',return_value=True),patch.object(driver,'monday',return_value=True), \
                    patch.object(driver,'run',run),patch.object(driver,'current_issue',side_effect=['2026/phase-3','2026/phase-3',issue]), \
                    patch.object(driver.direct,'publish') as publish,patch.object(driver.direct,'verify') as verify:
                driver.main()
                publish.assert_called_once_with(out/'release.zip',archive,False,fixture/'inventory.json')
                verify.assert_called_once_with(out/'release.zip',False,True)

    def test_count(self):
        with TemporaryDirectory() as directory:
            root=Path(directory)
            (root/'scripts').mkdir()
            (root/'2026').mkdir()
            checker=root/'scripts/check-issue.mjs'
            checker.write_bytes((driver.ROOT/'scripts/check-issue.mjs').read_bytes())
            articles=[f'- [Title {i}](https://example.org/{i})\n\n> 一句导读。\n' for i in range(7)]
            for count,accepted in [(6,False),(7,True)]:
                (root/'2026/phase-1.md').write_text('## 技术实践\n'+'\n'.join(articles[:count])+
                    '\n## 行业周边\n\n## 加群交流\n- [footer](https://example.org/footer)\n\n> 页尾')
                result=subprocess.run(['node',checker,'2026/phase-1'],capture_output=True)
                self.assertEqual(result.returncode==0,accepted)

if __name__=='__main__':
    unittest.main()
