"""Offline Beijing schedule, issue order and editorial status contract."""
from datetime import datetime
import importlib
import json
from types import SimpleNamespace
import unittest
from unittest.mock import patch

m=importlib.import_module('weekly-monday')


class Monday(unittest.TestCase):
    def test_beijing_boundaries(self):
        for instant,expected in [('2026-12-20T15:59:59+00:00',False),('2026-12-20T16:00:00+00:00',True),
                                 ('2026-12-21T15:59:59+00:00',True),('2026-12-21T16:00:00+00:00',False)]:
            self.assertEqual(m.monday(datetime.fromisoformat(instant)),expected)

    def test_order(self):
        m.check_order('2026/phase-4','2026/phase-5')
        m.check_order('2026/phase-4','2027/phase-1')
        for issue in ['2026/phase-4','2026/phase-6','2025/phase-1']:
            with self.assertRaises(ValueError): m.check_order('2026/phase-4',issue)

    def test_editorial(self):
        for status,count in [('ready',0),('ready',1),('ready',6),('ready',7),('ready',8),('deferred',0),('deferred',6),('error',0)]:
            result={'status':status,'count':count,'characters':180,'reason':'fixture'}
            response=SimpleNamespace(returncode=int(status=='error'),stdout=json.dumps(result))
            with patch.object(m.subprocess,'run',return_value=response) as run:
                if status=='ready' and count<7:
                    with self.assertRaisesRegex(ValueError,'至少需要 7'): m.editorial('2027/phase-1','2027-01-04')
                elif status=='error':
                    with self.assertRaisesRegex(ValueError,'fixture'): m.editorial('2027/phase-1','2027-01-04')
                else:
                    self.assertEqual(m.editorial('2027/phase-1','2027-01-04'),result)
                self.assertIn('--json',run.call_args.args[0])
                self.assertIn('2027-01-04',run.call_args.args[0])


if __name__=='__main__': unittest.main()
