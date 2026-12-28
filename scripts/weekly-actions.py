"""GitHub Actions adapter. Only the unprivileged build job executes site code."""
import argparse
import importlib
import json
import os
from pathlib import Path
import re
import shutil
import sys
from tempfile import TemporaryDirectory

p = importlib.import_module('weekly-publish')
m, git, require = p.m, p.git, p.require


def check_inputs(master, head):
    require(master != head, 'dev 与 master 相同，请先核对上次发刊及下期草稿，禁止自动重发')
    p.ancestors(master, head)
    # Check from the trusted master checkout, before loading anything from dev.
    for entry in git('diff', '--raw', '--no-renames', master, head).splitlines():
        fields, path = entry.split('\t', 1)
        require(fields.split()[1] == '100644' and re.fullmatch(
            r'(?:[0-9]{4}/phase-[1-9][0-9]*\.md|public/img/bing/[0-9]{8}\.(?:jpe?g|webp|png)|\.vitepress/config\.mts)',
            path), 'dev 有非稿件改动，请先在 master 审核并同步工具或配置：' + path)


def select():
    master = os.environ['GITHUB_SHA']
    require(git('rev-parse', 'HEAD') == git('rev-parse', 'origin/master') == master,
            '默认分支已变化')
    head = git('rev-parse', 'origin/dev')
    require(os.environ.get('EXPECTED_DEV', head) == head, '构建后 dev 已变化')
    check_inputs(master, head)
    git('switch', '--no-track', '-c', 'dev', head)
    p.guard(head)
    issue = m.latest()
    count = p.count_articles(issue)
    manual = os.environ['GITHUB_EVENT_NAME'] == 'workflow_dispatch'
    ready = manual or count >= 7
    if not ready:
        print('不足 7 篇，顺延本期。未使用签名私钥。')
    with open(os.environ['GITHUB_OUTPUT'], 'a') as out:
        print(f'head={head}', file=out)
        print(f'ready={str(ready).lower()}', file=out)


def rebuild_previous(folder):
    # Read-only public receipts pin the exact archive. The second job also
    # checks its hashes against the receiver's authenticated inspect response.
    receipts = []
    for host in p.direct.HOSTS:
        status, data, _ = p.retry(lambda: p.fetch(host, 'weekly-release.json'))
        require(status == 200, '读取线上回执失败 ' + host)
        receipts.append(data)
    require(receipts[0] == receipts[1], '双域回执存在差异')
    marker = json.loads(receipts[0])
    commit, issue = marker['commit'], marker['issue']
    require(re.fullmatch('[a-f0-9]{40}', commit) and re.fullmatch('[0-9]{4}/phase-[1-9][0-9]*', issue),
            '无效线上回执')
    master = os.environ['GITHUB_SHA']
    p.ancestors(commit, master)
    p.check_master(commit, master, git('rev-parse', 'HEAD'), actions=True)
    with TemporaryDirectory() as tmp:
        root = Path(tmp) / 'prior'
        p.prepare_replay(root, commit, issue)
        inventory = p.previous(p.direct.digest(receipts[0]), marker, root/'inventory.json')
        shutil.copyfile(inventory, folder/'previous.json')


def build(folder):
    folder.mkdir(mode=0o700)
    rebuild_previous(folder)
    if os.environ['GITHUB_EVENT_NAME'] == 'schedule':
        m.run(sys.executable, '-B', 'scripts/weekly-monday.py', 'prepare', '--dir', folder/'out')


def check(folder):
    """Manual runs exercise the real key and receiver without a release."""
    require(os.environ['GITHUB_EVENT_NAME'] == 'workflow_dispatch', '仅限手动预检')
    head = git('rev-parse', 'HEAD')
    p.guard(head)
    require(p.remote() == (head, os.environ['GITHUB_SHA']), '预检期间分支发生变化')
    version, marker = p.live()
    p.previous(version, marker, folder/'previous.json')
    p.check_master(marker['commit'], os.environ['GITHUB_SHA'], head, actions=True)
    m.check_order(marker['issue'], m.latest())
    count = p.count_articles(marker['issue'])
    require(count >= 7, '上期稿件不完整')
    receipt = folder/'verified.json'
    p.save(receipt, marker)
    m.run('node', p.SMOKE, marker['issue'], receipt, str(count))
    print('签名、双域回执、上期清单、浏览器验收通过。未推送或发刊。')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('step', choices=['select', 'build', 'check'])
    args = parser.parse_args()
    if args.step == 'select':
        select()
    else:
        directory = Path(os.environ['RUNNER_TEMP'])/'weekly-input'
        (build if args.step == 'build' else check)(directory)
