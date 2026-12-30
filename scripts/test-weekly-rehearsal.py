"""Rehearse the 2026 migration and first 2027 issue in disposable local repositories.

Run from a reviewed Git commit with the pinned v2 release ZIP. No network, signer,
user branch, or production checkout is used. The test date and illustration are fixtures.
"""
import importlib
import json
import os
import shutil
import subprocess
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch
from zipfile import ZipFile

a = importlib.import_module('weekly-actions')
p, m = a.p, a.m
source = p.ROOT
baseline = p.read(source/'docs/astro-migration-baseline.json')['source']
date, issue = '2027-01-04', '2027/phase-1'
fixture = """---
headline: 跨年离线演练
---
# 开发者周刊：2027-1 期

[![演练图片](/img/bing/20270104.jpg)](https://www.bing.com/search?q=fixture&date=20270104)

摄影：离线演练占位，沿用历史测试图片

## 读与写

- [原有次序](https://example.invalid/first)

> 公开导读留在第一栏中。

- [读后想法](https://example.invalid/second)

审稿时记下了 AmberBibliography。第二段落也应该完整。

这是评论的第二段。

> 备用导读 MarigoldConfidential 不应被展示。

## 工具

- [独立的第二栏](https://example.invalid/third)

另一条评论仍在第二栏。

> 另一条备用导读。

手记里的示例 `<img src="/img/example-only.png">` 保留原文。

![本期示例插图](/img/issues/2027/phase-1/figure.png)

![外站示例插图](https://example.invalid/notes.png)
""" + ''.join(f'\n- [补充选文 {i}](https://example.invalid/read/{i})\n\n> 独立导读。\n' for i in range(4))


class Monday(datetime):
    @classmethod
    def now(cls, tz=None):
        return cls(2027, 1, 4, 8, 30, tzinfo=tz)


def old_release():
    name = baseline['releaseCommit']
    path = Path(os.getenv('WEEKLY_PREVIOUS_ARCHIVE', source/'.weekly-local'/name/'release.zip')).resolve()
    inventory = p.read(source/'content/v2-inventory.json')['aliyun']
    with ZipFile(path) as archive:
        assert len(archive.namelist()) == len(inventory)
        for file, size, digest in inventory:
            data = archive.read(file)
            assert len(data) == size and p.direct.digest(data) == digest, file
        receipt = archive.read('weekly-release.json')
    return p.direct.digest(receipt), json.loads(receipt)


def create_worktree(work, commit, objects):
    repo, remote = work/'checkout', work/'local.git'
    for folder, extra, metadata in [(repo, [], repo/'.git'), (remote, ['--bare'], remote)]:
        subprocess.run(['git', 'init', '-q', '-b', 'master', *extra, folder], check=True)
        (metadata/'objects/info/alternates').write_text(str(objects) + '\n')
        (metadata/'info/exclude').write_text('node_modules\n')
    git = m.git
    git('config', 'user.name', 'Offline rehearsal')
    git('config', 'user.email', 'offline@example.invalid')
    git('config', 'core.hooksPath', str(work/'no-hooks'))
    git('remote', 'add', 'origin', str(remote))
    assert Path(git('remote', 'get-url', '--push', 'origin')).resolve() == remote
    git('read-tree', commit)
    # Drop the real draft in the disposable index before any file is checked out.
    git('update-index', '--force-remove', '--', issue + '.md')
    tree = git('write-tree')
    main = git('commit-tree', tree, '-p', baseline['masterCommit'], '-m', 'Offline migration fixture')
    git('update-ref', 'refs/heads/master', main)
    git('checkout-index', '--all')
    (repo/'node_modules').symlink_to(source/'node_modules', target_is_directory=True)
    assert not (repo/'2027').exists()
    p.check_migration(baseline['releaseCommit'], main, baseline['issue'])
    git('push', '-q', 'origin', 'master', baseline['devCommit'] + ':refs/heads/dev')
    return main


def synchronize_draft(main):
    git = m.git
    # Reproduce the actual modify/delete conflict, including the development
    # branch's old VitePress metadata, inside the isolated repository only.
    dev = baseline['devCommit']
    git('switch', '-q', '-c', 'dev', dev)
    draft = m.ROOT/(issue + '.md')
    before = draft.read_bytes()
    merge = subprocess.run(['git', 'merge', '--no-commit', '--no-ff', main], cwd=m.ROOT)
    obsolete = '.vitepress/config.mts'
    assert merge.returncode == 1 and git('diff', '--name-only', '--diff-filter=U') == obsolete
    assert git('hash-object', obsolete) == git('rev-parse', dev + ':' + obsolete)
    git('rm', '-q', '--', obsolete)
    assert git('diff', '--cached', '--name-only', main) == issue + '.md'
    git('commit', '-qm', 'Keep the dev draft and retire the obsolete renderer')
    assert draft.read_bytes() == before and a.check_inputs(main, git('rev-parse', 'HEAD')) == issue
    print('verified dev merge', dev, 'unchanged draft blob', git('hash-object', issue + '.md'))
    # From here on only the disposable checkout is given synthetic content.
    draft.write_text('# 开发者周刊：2027-1 期\n')
    assert m.editorial(issue, date, m.ROOT)['status'] == 'deferred'
    if os.getenv('WEEKLY_EXERCISE_PREVIEW'):
        m.run('node', 'scripts/test-weekly-preview.mjs', issue, 'empty')
    cover = m.ROOT/'public/img/bing/20270104.jpg'
    shutil.copyfile(cover.with_name('20261228.jpg'), cover)
    illustration = m.ROOT/'public/img/issues/2027/phase-1/figure.png'
    illustration.parent.mkdir(parents=True)
    illustration.write_bytes(importlib.import_module('test-weekly-illustrations').png(79))
    draft.write_text(fixture.replace('headline:', 'hold: true\nheadline:'))
    assert m.editorial(issue, date, m.ROOT)['status'] == 'deferred'
    draft.write_text(fixture)
    assert m.editorial(issue, date, m.ROOT)['count'] == 7
    git('add', '--', issue + '.md', 'public/img/bing/20270104.jpg', str(illustration))
    git('commit', '-qm', 'Completed synthetic submission')
    git('push', '-q', 'origin', 'dev')
    head = git('rev-parse', 'HEAD')
    assert a.check_inputs(main, head) == issue
    assert p.remote() == (head, main)
    return head


def check_visible(root, published):
    assert (root/'dist/2027/phase-1.html').exists() == published
    assert (root/'dist/img/bing/20270104.jpg').exists() == published
    assert (root/'candidate/2027/phase-1.html').exists() == published
    illustration = 'img/issues/2027/phase-1/figure.png'
    assert (root/'dist'/illustration).exists() == published
    assert not (root/'candidate'/illustration).exists()
    if published:
        digest = p.direct.digest((root/'dist'/illustration).read_bytes())
        assert ('https://' + p.EDGE + '/media/' + digest + '/' + illustration) in (root/'candidate/2027/phase-1.html').read_text()
    for tree in ['candidate', 'dist']:
        for path in (root/tree).rglob('*'):
            if not path.is_file() or path.suffix not in ('.html', '.txt', '.xml', '.json'):
                continue
            text = path.read_text()
            assert 'MarigoldConfidential' not in text and '另一条备用导读' not in text, path
            if not published:
                assert all(word not in text for word in ['2027/phase-1', 'AmberBibliography', '20270104.jpg']), path
        if published:
            for name in ['2027/phase-1.html', 'rss.xml']:
                body = (root/tree/name).read_text()
                assert '/img/example-only.png' in body and 'https://example.invalid/notes.png' in body
                assert body.index('AmberBibliography') < body.index('公开导读留在第一栏中') < body.index('另一条评论仍在第二栏')
            for name in ['index.html', 'archive.html', 'llms.txt', 'sitemap.xml', '2026/phase-6.html']:
                assert '/2027/phase-1.html' in (root/tree/name).read_text()
    if os.getenv('WEEKLY_EXERCISE_PREVIEW'):
        m.run('node', 'scripts/test-weekly-search.mjs', root/'dist', 'published' if published else 'draft')
        if published:
            m.run('node', 'scripts/test-weekly-edge.mjs', root/'dist', root/'candidate', '--browser')


def prepare_twice(work, label, previous, main=None):
    target = work/label
    migration = dict(migrate=main, previous_marker=previous[0]) if main else {}
    with patch.object(a, 'public_marker', return_value=previous):
        proof = a.build(target, **migration)
        with TemporaryDirectory(dir=work) as tmp, patch.dict(os.environ, {'EXPECTED_PROOF': proof}):
            assert a.build(Path(tmp)/'independent', **migration) == proof
    selection = p.read(target/'selection.json')
    out = target/'out'
    check_visible(out, not main)
    m.validate(out, selection['issue'], selection['commit'])
    print('rehearsal', label, 'proof', proof, 'ZIP', p.read(out/'prepared.json')['archive'], flush=True)
    return target, proof


def exercise(work, main, previous):
    migrated, proof = prepare_twice(work, 'migration', previous, main)
    migration = SimpleNamespace(actions_dir=migrated, proof=proof, used_mib=90, migrate=main,
                                previous_marker=previous[0], preflight=False)
    p.LOCAL.mkdir()
    report = {}
    with patch.dict(os.environ, GITHUB_ACTIONS=''), patch.object(p, 'live', return_value=previous), \
         patch.object(p, 'wait_edge'), patch.object(p, 'run') as edge, patch.object(p, 'verify_public') as verify, \
         patch.object(p.direct, 'publish', return_value=dict(backup='fixture', removed=0, cleaned=0)) as send:
        p.execute(migration, report)
        send.assert_called_once()
        edge.assert_called_once()
        verify.assert_called_once()
    assert p.remote() == (baseline['devCommit'], main) and 'draft' not in report
    assert report['issue'] == baseline['issue']
    print(json.dumps({'offline': True, 'delivery': 'stub', 'migration': report}, ensure_ascii=False))
    old = (migrated/'out/candidate/weekly-release.json').read_bytes()
    marker = (p.direct.digest(old), json.loads(old))
    head = synchronize_draft(main)
    with TemporaryDirectory(dir=work) as tmp:
        if os.getenv('WEEKLY_EXERCISE_PREVIEW'):
            m.run('node', 'scripts/test-weekly-preview.mjs', issue, 'full')
        draft = Path(tmp)/'draft'
        p.prepare_replay(draft, head, baseline['issue'])
        check_visible(draft, False)
        assert p.read(draft/'inventory.json')['edge'] == p.read(migrated/'out/inventory.json')['edge']
    env = dict(GITHUB_SHA=main, WEEKLY_DATE=date, GITHUB_REF='refs/heads/master',
               GITHUB_EVENT_NAME='schedule', GITHUB_RUN_ATTEMPT='1', WEEKLY_PUBLISH_ENABLED='true')
    with patch.dict(os.environ, env), patch.object(p, 'datetime', Monday):
        target, proof = prepare_twice(work, 'next', marker)
        selected = p.read(target/'selection.json')
        commit = selected['commit']
        assert selected['head'] == head and selected['count'] == 7
        assert p.git('rev-parse', commit + '^') == head
        assert p.git('diff', '--name-only', head, commit) == m.REGISTRY
        assert p.remote() == (head, main)
        # Only the six public files are available on the signing runner.
        inbox = work/'inbox'
        (inbox/'out').mkdir(parents=True)
        for file in p.PUBLIC_ARTIFACT:
            shutil.copyfile(target/file, inbox/file)
        assert p.artifact_proof(inbox) == proof
        args = SimpleNamespace(actions_dir=inbox, proof=proof, used_mib=90, migrate=None,
                               previous_marker=None, preflight=False)
        report = {}
        os.environ.update(GITHUB_ACTIONS='true', GITHUB_RUN_ID='101', WEEKLY_PROOF=proof,
                          WEEKLY_INTENT_ID='1001', WEEKLY_PROGRESS=str(work/'progress.json'),
                          GITHUB_OUTPUT=str(work/'job-output.txt'))
        a.intent(inbox)
        # All pushes use the temporary file-only remote. Delivery is a stub.
        with patch.object(p, 'live', return_value=marker), patch.object(p, 'wait_edge'), \
             patch.object(p, 'run') as edge, patch.object(p, 'verify_public') as verify, \
             patch.object(p.direct, 'publish', return_value=dict(backup='fixture', removed=0, cleaned=0)) as send:
            p.execute(args, report)
            edge.assert_called_once()
            send.assert_called_once()
            verify.assert_called_once()
        assert p.read(work/'progress.json')['stage'] == 'done'
        assert (work/'job-output.txt').read_text().strip() == 'commit=' + commit
        dev, master = p.remote()
        assert master == commit and p.git('rev-parse', dev + '^') == commit
        assert p.git('diff', '--name-only', commit, dev) == '2027/phase-2.md'
        assert p.git('show', dev + ':2027/phase-2.md') == '# 开发者周刊：2027-2 期'
        assert p.git('show', dev + ':2027/phase-1.md') == fixture.strip()
        assert p.registry(dev) == p.registry(head) + [dict(key=issue, date=date)]
        print(json.dumps({'offline': True, 'delivery': 'stub', 'base': main, 'dev': head,
                          'candidate': commit, 'draft': dev, 'result': report}, ensure_ascii=False))


def main():
    if not __debug__:
        raise RuntimeError('演练不可关闭断言')
    if any(os.getenv(key) for key in ('GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE', 'GIT_OBJECT_DIRECTORY')):
        raise RuntimeError('请在普通检出中执行隔离演练')
    commit = p.git('rev-parse', 'HEAD')
    p.require(m.clean(), '须在已审查的干净 Git 提交上演练')
    previous = old_release()
    objects = Path(p.git('rev-parse', '--path-format=absolute', '--git-path', 'objects'))
    safe = dict(GIT_ALLOW_PROTOCOL='file', GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL=os.devnull,
                GIT_CONFIG_COUNT='0', GIT_AUTHOR_DATE='2026-12-29T12:00:00+08:00',
                GIT_COMMITTER_DATE='2026-12-29T12:00:00+08:00', ASTRO_TELEMETRY_DISABLED='1')
    with TemporaryDirectory(prefix='weekly-cross-year-') as tmp, patch.dict(os.environ, safe), \
            patch.object(p.direct, 'preflight', return_value={'quota':{'chargedBytes':90*p.MIB,'peakBytes':130*p.MIB}}), \
            patch.object(p.direct, 'finalize', return_value={'retired':None}):
        os.environ['WEEKLY_TARGET']='aliyun'
        work = Path(tmp).resolve()
        for name in ('EXPECTED_PROOF', 'GITHUB_OUTPUT', 'GITHUB_STEP_SUMMARY', 'WEEKLY_PREVIEW_DRAFT', 'WEEKLY_PROGRESS'):
            os.environ.pop(name, None)
        repo = work/'checkout'
        with patch.object(m, 'ROOT', repo), patch.object(p, 'ROOT', repo), \
             patch.object(p, 'LOCAL', repo/'.weekly-local'):
            main = create_worktree(work, commit, objects)
            exercise(work, main, previous)


if __name__ == '__main__':
    main()
