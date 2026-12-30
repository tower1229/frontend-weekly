"""A reviewed, same-issue code release. No draft ever enters the public tree."""
from hashlib import sha256
import importlib
import os
import json
import re
import subprocess

m = importlib.import_module('weekly-monday')
media = importlib.import_module('weekly-illustrations')
require, git = m.require, m.git


def changes(base, tip):
    return subprocess.check_output(['git', 'diff', '--raw', '-z', '--no-renames', '--no-abbrev', base, tip],
                                   cwd=m.ROOT)


def check_scope(base, commit):
    require(base != commit and git('merge-base', base, commit) == base,
            '技术版本必须从当前线上提交快进')
    # Block draft leakage via merged dev history even if a later commit removes the file.
    paths = ('content', 'public', 'src/static', 'docs/astro-migration-baseline.json', 'deploy/aliyun/legacy-phase4-baseline.json', 'index.md', 'program.md', 'tools.md', '[0-9][0-9][0-9][0-9]/*')
    require(not git('rev-list', '--full-history', base + '..' + commit, '--', *paths),
            '技术更新不能带入期稿、公开登记表、常青页或原始媒体，含中间提交')
    require(not git('diff', '--name-only', base, commit, '--', *paths), '技术更新改变了已发内容')


# One reviewed import only. The ordinary publication and technical checks
# never accept a mixed tree. Retire this bridge after both refs advance.
SITE_BASE = 'e517b342fa7c7a67c6c0fa870207ed28e562ceed'
SITE_CHANGE = '8b347127f1c930160afdef7e20d681ae2e5bd12d'
SITE_CODES = ('img/a/weekly-qq.png', 'img/a/weekly-wechat.png')


def check_originals(previous, candidate, selection):
    def originals(inventory):
        return [(name, size, digest) for name, size, digest in inventory['edge']
                if name.startswith('img/') and not name.startswith('img/previews/')]

    expected = originals(previous)
    if selection.get('site_import') is not None:
        # The already verified projection pins the source blobs and the dev parent.
        # Compare the emitted bytes too. Both codes must be new and present exactly once.
        require(selection['mode'] == 'technical' and selection['provider'] == 'edge'
                and selection['site_import'] == os.environ.get('WEEKLY_SITE_IMPORT') == SITE_CHANGE
                and selection['base'] == previous['commit'] == SITE_BASE
                and selection['commit'] == candidate['commit'], '社群图片与批准的技术版本不符')
        require(not any(name in SITE_CODES for name, _, _ in expected), '已有社群图片不能重复迁移')
        for name in SITE_CODES:
            data = subprocess.check_output(['git', 'cat-file', 'blob', SITE_CHANGE + ':public/' + name], cwd=m.ROOT)
            expected.append((name, len(data), sha256(data).hexdigest()))
    require(sorted(originals(candidate)) == sorted(expected), '技术发布不能更改原图或加入未审核的图片')


def editorial_projection(base, head, commit, site):
    require(base == SITE_BASE and site == SITE_CHANGE and git('merge-base', head, site) == site,
            '仅限原线上版本及已审核的站点提交')
    parent = git('rev-parse', site + '^')
    media.check_inputs(base, parent, root=m.ROOT)
    paths = git('diff', '--name-only', '--no-renames', parent, site).splitlines()
    require(not git('diff', '--name-only', site, head, '--', *paths), '待迁移的站点文件已变化')
    for path in paths:
        if path.startswith('public/'):
            require(path.removeprefix('public/') in SITE_CODES
                    and git('rev-parse', site + ':' + path) == git('rev-parse', commit + ':src/assets/' + path[7:]),
                    '社群图片须原样迁移到站点资源目录')
        else:
            require(git('diff', '--name-only', base, commit, '--', path)
                    and git('ls-tree', commit, '--', path), '技术候选缺少原站点更新 ' + path)
    # Apply only the inverse of the exact, unchanged site patch to a temporary
    # Git tree. No index, branch, worktree or existing commit is modified.
    tree = git('merge-tree', '--write-tree', '--merge-base=' + site, head, parent)
    return git('commit-tree', tree, '-p', base, '-m', 'Verify draft without approved site patch')


def prepare_refs(base, head, commit):
    """Create only a local deterministic merge object, preserving exact draft blobs."""
    check_scope(base, commit)
    site = os.environ.get('WEEKLY_SITE_IMPORT')
    if head == base and not site:
        return commit
    draft = editorial_projection(base, head, commit, site) if site else head
    media.check_inputs(base, draft, root=m.ROOT)
    tree = git('merge-tree', '--write-tree', draft, commit)
    require(re.fullmatch('[0-9a-f]{40}', tree), '开发分支无法无冲突合并')
    require(changes(commit, tree) == changes(base, draft), '合入开发分支后在编稿发生变化')
    timestamp = git('show', '-s', '--format=%cI', commit)
    env = dict(os.environ)
    for role in ('AUTHOR', 'COMMITTER'):
        env['GIT_' + role + '_NAME'] = 'weekly-maintainer'
        env['GIT_' + role + '_EMAIL'] = 'weekly-maintainer@users.noreply.github.com'
        env['GIT_' + role + '_DATE'] = timestamp
    return subprocess.check_output(
        ['git', 'commit-tree', tree, '-p', head, '-p', commit, '-m', 'Sync reviewed site update, preserving the draft'],
        cwd=m.ROOT, env=env, text=True).strip()


def require_paused(provider):
    """Technical and standby changes never toggle scheduling themselves."""
    repo = 'tower1229/frontend-weekly'
    remote = git('remote', 'get-url', '--push', 'origin')
    require(remote in {f'git@github.com:{repo}.git', f'https://github.com/{repo}.git',
                       f'https://github.com/{repo}'}, '手动发布仅允许已审核的周刊仓库')

    def read(path):
        output = subprocess.check_output(
            ['gh', 'api', '--hostname', 'github.com', f'repos/{repo}/actions/' + path],
            cwd=m.ROOT, timeout=30)
        return json.loads(output)

    require(read('variables/WEEKLY_PUBLISH_ENABLED')['value'] == 'false', '技术更新前须暂停自动发刊')
    require(read('variables/WEEKLY_TARGET')['value'] == provider, '仓库与本机选定的部署目标不一致')
    for state in ('in_progress', 'queued', 'waiting', 'requested', 'pending'):
        runs = read('workflows/weekly-publish.yml/runs?per_page=1&status=' + state)
        require(runs['total_count'] == 0, '有未完成的周刊工作流，保持暂停')


def check_checkout(commit):
    require(not os.environ.get('GITHUB_ACTIONS') and git('rev-parse', 'HEAD') == commit and m.clean()
            and not git('ls-files', '--others', '--exclude-standard', '--', 'scripts', 'deploy', '.github'),
            '需要手动执行，当前检出必须是已审核、干净的技术提交')


def selection(base, head, commit, issue, previous):
    check_checkout(commit)
    merged = prepare_refs(base, head, commit)
    return dict(mode='technical', base=base, head=head, commit=commit, issue=issue,
                previous=previous, dev_after=merged, date=None, site_import=os.environ.get('WEEKLY_SITE_IMPORT'))


def verify(record, refs, commit, previous):
    require(record['mode'] == 'technical' and commit == record['commit'] and previous == record['previous'],
            '技术更新未绑定批准的提交和上期回执')
    require(refs == (record['head'], record['base']), '技术更新审核后分支发生变化')
    expected = selection(record['base'], record['head'], commit, record['issue'], previous)
    require(all(record.get(key) == value for key, value in expected.items()), '技术更新或合并结果发生变化')
