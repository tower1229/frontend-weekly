"""Offline checks for workflow trust boundaries and the split build."""
import importlib
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

actions = importlib.import_module('weekly-actions')
p = actions.p
LIVE, MASTER, DEV = 'a'*40, 'b'*40, 'c'*40


class WeeklyActions(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, GITHUB_SHA=MASTER, GITHUB_EVENT_NAME='schedule',
                                     GITHUB_REF='refs/heads/master', GITHUB_RUN_ATTEMPT='1'))
        self.directory = Path(self.enterContext(TemporaryDirectory()))
        self.args = SimpleNamespace(replay=None, actions_dir=self.directory, preflight=True, used_mib=None)

    def test_content_only(self):
        def check(mode, path):
            row = ':000000 ' + mode + ' 0000000 abcdef0 A\t' + path
            with patch.object(actions, 'git', return_value=row), patch.object(p, 'ancestors'):
                actions.check_inputs(MASTER, DEV)
        for path in ('2027/phase-1.md', '.vitepress/config.mts', 'public/img/bing/20270104.jpg'):
            check('100644', path)
        for mode, path in [('120000','2027/phase-1.md'), ('000000','2027/phase-1.md'),
                           ('100644','scripts/weekly-publish.py'), ('100644','.npmrc')]:
            with self.assertRaises(ValueError):
                check(mode, path)
        with self.assertRaises(ValueError):
            actions.check_inputs(MASTER, MASTER)

    def test_bootstrap_only_for_reviewed_automation(self):
        with patch.object(p, 'ancestors'), patch.object(p, 'git', return_value='.github/workflows/weekly-publish.yml') as git:
            p.check_master(LIVE, MASTER, DEV, actions=True)
            with self.assertRaises(ValueError):
                p.check_master(LIVE, MASTER, DEV)
            git.return_value += '\nindex.md'
            with self.assertRaises(ValueError):
                p.check_master(LIVE, MASTER, DEV, actions=True)

    def test_no_publication_for_manual_or_repeated_runs(self):
        with patch.object(p, 'git', return_value=DEV), patch.object(p, 'guard'), patch.object(p, 'live') as live:
            for event, attempt in [('workflow_dispatch','1'), ('schedule','2')]:
                with patch.dict(os.environ, GITHUB_EVENT_NAME=event, GITHUB_RUN_ATTEMPT=attempt):
                    with self.assertRaisesRegex(ValueError, '首次执行'):
                        p.execute(self.args, {})
            live.assert_not_called()

    def test_manual_checks_authenticated_receipt_only(self):
        marker = dict(commit=MASTER, issue='2026/phase-6')
        with patch.dict(os.environ, GITHUB_EVENT_NAME='workflow_dispatch'), \
                patch.object(actions, 'git', return_value=DEV) as git, patch.object(p, 'guard'), \
                patch.object(p, 'remote', return_value=(DEV, MASTER)), \
                patch.object(p, 'live', return_value=('version', marker)), \
                patch.object(p, 'previous') as previous, patch.object(p.m, 'latest', return_value='2027/phase-1'), \
                patch.object(p, 'count_articles', return_value=9), patch.object(p.m, 'run') as run, \
                patch.object(p.direct, 'publish') as publish:
            actions.check(self.directory)
            previous.assert_called_once_with('version', marker, self.directory/'previous.json')
            git.assert_called_once_with('rev-parse', 'HEAD')
            run.assert_called_once_with('node', p.SMOKE, marker['issue'], self.directory/'verified.json', '9')
            publish.assert_not_called()

    def test_preflight_rechecks_candidate_without_executing_site_code(self):
        issue = '2027/phase-1'
        folder = self.directory/'out'
        folder.mkdir()
        (folder/'release.zip').write_bytes(b'test')
        for name, value in dict(guard=None, ancestors=None, count_articles=7,
                                live=('version',dict(commit=MASTER,issue='2026/phase-6')),
                                previous=self.directory/'previous.json', read={'aliyun':[]},
                                budget={}).items():
            self.enterContext(patch.object(p, name, return_value=value))
        self.enterContext(patch.object(p.m, 'monday', return_value=True))
        self.enterContext(patch.object(p.m, 'latest', return_value=issue))
        validate = self.enterContext(patch.object(p.m, 'validate', return_value='digest'))
        run = self.enterContext(patch.object(p, 'run'))
        def git(*args):
            if args[0] == 'push':
                self.assertIn('--dry-run', args)
            return {'rev-parse':DEV, 'ls-files':issue+'.md'}.get(args[0], '')
        self.enterContext(patch.object(p, 'git', git))
        remote = self.enterContext(patch.object(p, 'remote', return_value=(DEV,MASTER)))
        report = {}
        p.execute(self.args, report)
        self.assertEqual(report['status'], 'preflight_ok')
        validate.assert_called_once_with(folder, issue, DEV)
        self.assertEqual([call.args[1] for call in run.call_args_list], [p.SMOKE, 'scripts/check-issue.mjs'])
        remote.return_value = ('d'*40, MASTER)
        with self.assertRaisesRegex(ValueError, '分支发生变化'):
            p.execute(self.args, {})


if __name__ == '__main__':
    unittest.main()
