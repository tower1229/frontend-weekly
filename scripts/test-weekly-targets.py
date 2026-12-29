"""Offline provider checks. One common identity, different expected origin bytes."""
import importlib
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

p = importlib.import_module('weekly-publish')
switch = importlib.import_module('weekly-switch')
r, d = p.routes, p.direct
COMMIT = 'a'*40
ISSUE = '2026/phase-6'


def rows(files):
    return [[name,len(body),d.digest(body)] for name,body in sorted(files.items())]


class Routes(unittest.TestCase):
    def setUp(self):
        self.folder = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, WEEKLY_TARGET='aliyun'))
        self.ali = {'index.html': b'origin html', '2026/index.html': b'year', ISSUE+'.html': b'text'}
        self.edge = {**self.ali, 'index.html': b'edge html', 'assets/img/old.abcde123.png': b'photo'}
        self.marker = dict(commit=COMMIT, issue=ISSUE, entryCount=2, files={'index.html':d.digest(self.ali['index.html'])},
            edge=dict(build='b'*64, candidateBeforeManifestSha256=d.digest(d.canonical(rows(self.ali))),
                      inventorySha256=d.digest(d.canonical(rows(self.edge)))))
        self.identity = d.canonical(self.marker)
        self.ali['weekly-release.json'] = self.identity
        self.inv = dict(commit=COMMIT, edge=rows(self.edge), aliyun=rows(self.ali))
        self.edge['weekly-release.json'] = self.identity
        self.edge['weekly-edge.json'] = d.canonical(r.edge_receipt(self.marker))
        p.save(self.folder/'inventory.json', self.inv)
        (self.folder/'weekly-release.json').write_bytes(self.identity)
        self.public = {host:self.ali for host in d.HOSTS}
        self.public[r.EDGE] = self.edge
        self.enterContext(patch.object(r,'fetch',side_effect=self.serve))
        self.enterContext(patch.object(d,'origin_fetch',side_effect=lambda n,h: self.get(self.ali,n)))
        self.enterContext(patch.object(p,'old_links',return_value=182))
        self.enterContext(patch.object(p,'registry',return_value=[{'key':ISSUE}]))
        self.enterContext(patch.object(p,'remote',return_value=('d'*40,COMMIT)))
        self.browser = self.enterContext(patch.object(p,'run'))

    def get(self, files, path):
        name = path+'index.html' if not path or path.endswith('/') else path
        if name not in files:
            return 404,b'missing',''
        return 200,files[name],''

    def serve(self,host,name,conn=None):
        return self.get(self.public[host],name)

    def test_readonly_switch_both_directions(self):
        with patch.object(d,'publish') as send, patch.object(d,'inspect') as inspect:
            for destination,files in [('edge',self.edge),('aliyun',self.ali)]:
                self.assertTrue(switch.verify(self.folder,COMMIT,destination,'before')['standby'])
                self.public.update({h:files for h in d.HOSTS})
                os.environ['WEEKLY_TARGET'] = destination
                result = switch.verify(self.folder,COMMIT,destination,'after')
                self.assertEqual(result['writes'],0)
                self.assertEqual(result['browser'],'ok')
                self.browser.assert_called_once_with('node',p.SMOKE,ISSUE,(self.folder/'weekly-release.json').resolve(),'2')
                self.browser.reset_mock()
                self.assertEqual(len(result['public']),2)
            send.assert_not_called()
            inspect.assert_not_called()

    def test_browser_failure_after_cutover_stops_acceptance(self):
        self.public.update({h:self.edge for h in d.HOSTS})
        self.browser.side_effect=ValueError('search unavailable')
        with patch.dict(os.environ,WEEKLY_TARGET='edge'),self.assertRaisesRegex(ValueError,'search unavailable'):
            switch.verify(self.folder,COMMIT,'edge','after')

    def test_stale_provider_or_split_brain_fails_despite_shared_marker(self):
        self.public[d.HOSTS[1]] = self.edge
        for provider in ['edge','aliyun']:
            with self.assertRaises(ValueError):
                r.public_marker(provider, inventory=self.inv)
        self.public[d.HOSTS[0]] = self.edge
        with patch.dict(self.edge,{'index.html':b'old homepage'}),self.assertRaisesRegex(ValueError,'首页摘要'):
            r.public_marker('edge',inventory=self.inv)
        self.edge['weekly-edge.json'] = b'{}'
        with self.assertRaises(ValueError):
            r.public_marker('edge',inventory=self.inv)

    def test_stale_asset_missing_and_wrong_version_block_cutover(self):
        for path in ['assets/img/old.abcde123.png','2026/index.html',ISSUE+'.html','weekly-release.json']:
            with self.subTest(path=path),patch.dict(self.edge,{path:b'stale'}),self.assertRaises(ValueError):
                switch.verify(self.folder,COMMIT,'edge','before')
        with self.assertRaises(ValueError):
            switch.verify(self.folder,'b'*40,'edge','before')
        with self.assertRaises(ValueError):
            switch.verify(self.folder,COMMIT,'edge','after')

    def test_standby_readback_never_accepts_valid_edge_for_stale_aliyun(self):
        self.public.update({h:self.edge for h in d.HOSTS})
        report=dict(mode='standby',provider='edge',issue=ISSUE,count=1)
        with patch.dict(os.environ,WEEKLY_TARGET='edge'),patch.object(p,'run'), \
                patch.dict(self.ali, {ISSUE+'.html':b'old article'}), self.assertRaisesRegex(ValueError,'读回不符'):
            p.verify_public(self.folder,report)
        self.assertNotIn('browser',report)

    def test_maintenance_certificate_cannot_substitute_for_public_hosts(self):
        self.public.update({h:self.edge for h in d.HOSTS})
        with patch.dict(os.environ,WEEKLY_TARGET='edge',WEEKLY_ALIYUN_HOST=d.ALIYUN_HOST):
            before=switch.verify(self.folder,COMMIT,'aliyun','before')
            self.assertEqual(set(before['standby']),{d.ALIYUN_HOST,*d.HOSTS})
            def wrong_content(name,host):
                return self.get(self.edge if host==d.HOSTS[1] else self.ali, name)
            with patch.object(d,'origin_fetch',side_effect=wrong_content), self.assertRaisesRegex(ValueError,'阿里云'):
                switch.verify(self.folder,COMMIT,'aliyun','before')

    def test_archive_prefers_interrupted_standby_over_successful_public_release(self):
        target=self.folder/COMMIT
        target.mkdir()
        public=dict(provider='edge',commit=COMMIT,mode='technical')
        standby=dict(public,mode='standby')
        p.save(target/'intent.json',public)
        self.assertEqual(p.archived_intent(target),public)
        p.save(target/'standby-intent.json',standby)
        self.assertEqual(p.archived_intent(target),standby)
        p.save(target/'standby-intent.json',dict(standby,commit='b'*40))
        with self.assertRaisesRegex(ValueError,'提交不符'):
            p.archived_intent(target)

    def test_skipped_public_images_must_resolve_to_identical_edge_bytes(self):
        data=b'pixels'
        for name in ('img/bing/20270104.jpg','img/issues/2027/phase-1/figure.png','img/previews/800/bing/20261228.jpg.webp'):
            url='https://'+r.EDGE+'/'+name
            def verify(location):
                p.check_image(d.HOSTS[0],name,d.digest(data),name,(302,b'',location))
            with patch.object(p,'fetch',return_value=(200,data,'')) as get:
                verify(url)
                get.assert_called_once_with(r.EDGE,name)
                for wrong in [url+'?wrong',url+'/other',url.replace(r.EDGE,d.HOSTS[0])]:
                    with self.assertRaises(ValueError): verify(wrong)
                get.return_value=(200,b'wrong','')
                with self.assertRaises(ValueError): verify(url)

    def test_target_closed_and_edge_does_not_require_signer(self):
        with patch.dict(os.environ,WEEKLY_TARGET='unknown'),self.assertRaises(ValueError):
            r.target()
        self.public.update({h:self.edge for h in d.HOSTS})
        with patch.dict(os.environ,WEEKLY_TARGET='edge'),patch.object(d,'inspect') as inspect:
            self.assertEqual(p.live(inventory=self.inv),(d.digest(self.identity),self.marker))
            inspect.assert_not_called()


if __name__=='__main__':
    unittest.main()
