"""Exercise the trusted illustration gate with local Git objects and candidate artifacts."""
from hashlib import sha256
import importlib
import json
from pathlib import Path
import struct
import subprocess
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile
import zlib


media = importlib.import_module('weekly-illustrations')
ISSUE = '2027/phase-1'
NAME = 'img/issues/' + ISSUE + '/figure.png'
OLD = 'img/issues/2026/phase-6/previous.png'


def png(value):
    def chunk(name, data):
        return struct.pack('!I', len(data)) + name + data + struct.pack('!I', zlib.crc32(name + data))

    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('!IIBBBBB', 1, 1, 8, 2, 0, 0, 0)) +
            chunk(b'IDAT', zlib.compress(bytes([0, value, 0, 0]))) + chunk(b'IEND', b''))


def rows(name, data):
    digest = sha256(data).hexdigest()
    return [[name, len(data), digest], [f'media/{digest}/{name}', len(data), digest]]


class Illustrations(unittest.TestCase):
    def setUp(self):
        self.sandbox = Path(self.enterContext(TemporaryDirectory(prefix='weekly-media-test-')))
        self.repo = self.sandbox / 'repo'
        self.repo.mkdir()
        self.git('init', '-q', '-b', 'master')
        self.git('config', 'user.name', 'fixture')
        self.git('config', 'user.email', 'fixture@example.invalid')
        self.git('config', 'commit.gpgsign', 'false')
        self.git('config', 'core.hooksPath', str(self.sandbox / 'no-hooks'))
        self.write('content/editions.json', b'[{"key":"2026/phase-6","legacy":false}]\n')
        self.write('2026/phase-6.md', b'# prior\n')
        self.write('public/' + OLD, png(1))
        self.base = self.commit()
        self.git('switch', '-q', '-c', 'dev')
        self.write(ISSUE + '.md',
                   b'# next\n\n[![cover](/img/bing/20270104.png)](https://www.bing.com/search?q=test)\n'
                   b'\n![figure](/img/issues/2027/phase-1/figure.png)\n')
        self.write('public/img/bing/20270104.png', png(2))
        self.image = png(3)
        self.write('public/' + NAME, self.image)
        self.head = self.commit()
        self.folder = self.sandbox / 'weekly-input'
        self.out = self.folder / 'out'

    def git(self, *args):
        return subprocess.check_output(['git', *args], cwd=self.repo, text=True).strip()

    def write(self, filename, data, *, root=None):
        path = (root or self.repo) / filename
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        return path

    def commit(self):
        self.git('add', '.')
        self.git('commit', '-qm', 'fixture')
        return self.git('rev-parse', 'HEAD')

    def check_inputs(self, head=None):
        return media.check_inputs(self.base, head or self.head, root=self.repo)

    def draft_zip(self, html, extras=()):
        with ZipFile(self.out / 'release.zip', 'w') as archive:
            archive.writestr(ISSUE + '.html', html)
            for name in extras:
                archive.writestr(name, self.image)

    def candidate(self, *, dist=True):
        old_rows = rows(OLD, png(1))
        latest_rows = rows(NAME, self.image)
        edge = old_rows + latest_rows
        self.inventory = {'origin': media.EDGE, 'edge': edge, 'aliyun': []}
        self.write('previous.json', json.dumps({'edge': old_rows}).encode(), root=self.folder)
        self.write('inventory.json', json.dumps(self.inventory).encode(), root=self.out)
        self.immutable = latest_rows[1][0]
        self.figure = f'<img src="{media.EDGE}/{self.immutable}">'
        self.draft_zip(f'<article class="prose edition-content">{self.figure}</article>')
        if dist:
            self.write(ISSUE + '.html', f'<article class="edition-content"><img src="/{NAME}"></article>'.encode(),
                       root=self.out / 'dist')
            for name, *_ in latest_rows:
                self.write(name, self.image, root=self.out / 'dist')
        return [{'path': NAME, 'bytes': len(self.image), 'sha256': sha256(self.image).hexdigest()}]

    def check_artifact(self):
        return media.check_artifact(self.base, self.head, ISSUE, self.folder, root=self.repo)

    def test_public_candidate_and_signature_stage_without_dist(self):
        self.assertEqual(self.check_inputs(), ISSUE)
        expected = self.candidate(dist=False)
        self.assertEqual(self.check_artifact(), expected)
        self.assertEqual(self.candidate(), expected)
        self.assertEqual(self.check_artifact(), expected)
        self.assertEqual(self.git('rev-parse', 'HEAD'), self.head)
        self.assertEqual(self.git('status', '--porcelain'), '')

    def test_historic_change_out_of_scope_path_or_format(self):
        examples = [
            ('public/' + OLD, png(8), '仅接收新增普通文件'),
            ('2026/phase-6.md', '# 改历史稿'.encode(), '仅接收新增普通文件'),
            ('public/img/issues/2027/phase-2/hidden.png', png(8), '未审核的非稿件改动'),
            ('public/img/issues/2027/phase-1/sub/image.png', png(8), '未审核的非稿件改动'),
            ('public/img/issues/2027/phase-1/photo%20copy.png', png(8), '未审核的非稿件改动'),
            ('public/img/issues/2027/phase-1/bad.jpeg', png(8), '文件头与扩展名不符'),
            ('public/img/issues/2027/phase-1/current-copy.png', self.image, '内容重复'),
            ('public/img/issues/2027/phase-1/old-copy.png', png(1), '内容重复'),
        ]
        for name, data, error in examples:
            with self.subTest(name=name):
                self.write(name, data)
                with self.assertRaisesRegex(ValueError, error):
                    self.check_inputs(self.commit())
                self.git('switch', '-q', '--detach', self.head)

    def test_symlink_and_executable_are_rejected_in_git(self):
        symlink = self.repo / ('public/' + NAME).replace('figure', 'pointer')
        symlink.symlink_to('figure.png')
        with self.assertRaisesRegex(ValueError, '仅接收新增普通文件'):
            self.check_inputs(self.commit())
        self.git('switch', '-q', '--detach', self.head)
        data = self.write('public/' + NAME.replace('figure', 'executable'), self.image)
        data.chmod(0o755)
        with self.assertRaisesRegex(ValueError, '仅接收新增普通文件'):
            self.check_inputs(self.commit())

    def test_nested_recommendation_preserves_edition_scope_in_both_outputs(self):
        expected = self.candidate()
        first = '<article class="edition-entry">推荐一</article>'
        entry = '<article class="edition-entry">{}</article>'
        outer = '<article class="prose edition-content"><section>{}</section></article>'
        for body in ['{}' + first, entry, first + '{}', first + '{}' + first]:
            with self.subTest(body=body):
                self.draft_zip(outer.format(body.format(self.figure)))
                html = outer.format(body.format(f'<img src="/{NAME}">'))
                self.write(ISSUE + '.html', html.encode(), root=self.out / 'dist')
                self.assertEqual(self.check_artifact(), expected)
        for html in [outer.format(first) + self.figure,
                     self.figure + outer.format(first),
                     outer.format(entry.format(self.figure) + self.figure),
                     outer.format(entry.format(self.figure)).removesuffix('</article>')]:
            with self.subTest(html=html):
                self.draft_zip(html)
                with self.assertRaisesRegex(ValueError, '插图'):
                    self.check_artifact()

    def test_missing_duplicate_alias_and_non_body_references(self):
        self.candidate(dist=False)
        html_cases = [
            '',
            self.figure,
            f'<article class="edition-content">{self.figure}{self.figure}</article>',
            f'<article class="edition-content">{self.figure.replace("figure.png", "other.png")}</article>',
            f'<article class="edition-content">{self.figure.replace("figure.png", "%66igure.png")}</article>',
            f'<article class="edition-content"><a href="{media.EDGE}/{self.immutable}">仅链接</a></article>',
        ]
        for html in html_cases:
            with self.subTest(html=html):
                self.draft_zip(html)
                with self.assertRaisesRegex(ValueError, '插图'):
                    self.check_artifact()

    def test_tampered_bytes_and_carried_extra_asset(self):
        self.candidate()
        self.write(self.immutable, png(9), root=self.out / 'dist')
        with self.assertRaisesRegex(ValueError, '构建插图字节不一致'):
            self.check_artifact()
        self.candidate()
        for name in ['img/issues/2027/phase-2/private.png', 'media/' + '0' * 64 + '/' + NAME]:
            with self.subTest(name=name):
                original = self.inventory['edge']
                self.inventory['edge'] = original + rows(name, png(9))
                self.write('inventory.json', json.dumps(self.inventory).encode(), root=self.out)
                with self.assertRaisesRegex(ValueError, 'Edge 插图清单'):
                    self.check_artifact()
                self.inventory['edge'] = original
        self.candidate()
        self.draft_zip(f'<article class="edition-content">{self.figure}</article>', extras=[NAME])
        with self.assertRaisesRegex(ValueError, '主站包夹带插图文件'):
            self.check_artifact()


if __name__ == '__main__':
    unittest.main()
