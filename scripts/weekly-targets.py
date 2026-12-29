"""Read-only acceptance of a selected route. DNS is never changed by a release."""
from concurrent.futures import ThreadPoolExecutor
import http.client
import importlib
import json
import os
import re
import time
from urllib.parse import quote, unquote

m = importlib.import_module('weekly-monday')
direct, require = m.direct, m.require
EDGE = 'static.frontend-weekly.com'


def target():
    name = os.environ.get('WEEKLY_TARGET', 'aliyun')
    require(name in ('edge', 'aliyun'), 'WEEKLY_TARGET 必须为 edge 或 aliyun')
    return name


def retry(fn):
    for attempt in range(3):
        try:
            return fn()
        except (OSError, http.client.HTTPException):
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def fetch(host, name, conn=None):
    require(host in (*direct.HOSTS, EDGE), '未授权的站点')
    client = conn or http.client.HTTPSConnection(host, timeout=20)
    try:
        client.request('GET', '/' + quote(name), headers={'Cache-Control': 'no-cache'})
        response = client.getresponse()
        body = response.read()
        if response.status in (408, 429, 500, 502, 503, 504):
            raise OSError('transient HTTP ' + str(response.status))
        if response.status == 200:
            direct.verify_type(name, response.getheader('Content-Type', '').split(';')[0].strip())
        return response.status, body, unquote(response.getheader('Location', ''))
    except Exception:
        client.close()
        raise
    finally:
        if not conn:
            client.close()


def edge_receipt(marker):
    edge = marker['edge']
    return {'commit': marker['commit'], 'build': edge['build'], 'inventorySha256': edge['inventorySha256']}


def assert_route(host, provider, marker, get, inventory):
    """The marker is shared. Distinguish origins using their different home pages."""
    status, body, _ = get('')
    require(status == 200, '首页响应异常 ' + host)
    aliyun_home = direct.digest(body) == marker['files']['index.html']
    if provider == 'aliyun':
        require(aliyun_home, '当前域名未指向匹配的阿里云版本 ' + host)
    else:
        require(inventory and direct.digest(direct.canonical(inventory['edge'])) == marker['edge']['inventorySha256'],
                'Edge 回执与清单不匹配')
        expected = {name: digest for name, _, digest in inventory['edge']}
        require(direct.digest(body) == expected.get('index.html'), 'Edge 首页摘要不符 ' + host)
        page = marker['issue'] + '.html'
        status, article, _ = get(page)
        require(status == 200 and direct.digest(article) == expected.get(page), 'Edge 当期摘要不符 ' + host)
        status, data, _ = get('weekly-edge.json')
        require(not aliyun_home and status == 200 and json.loads(data) == edge_receipt(marker),
                '当前域名未指向匹配的腾讯 Edge 版本 ' + host)


def public_marker(provider, *, expected=None, inventory=None):
    for host in direct.HOSTS:
        def get(name):
            return retry(lambda: fetch(host, name))
        status, data, _ = get('weekly-release.json')
        version = direct.digest(data)
        require(status == 200 and (expected is None or version == expected), '双域回执存在差异 ' + host)
        expected = version
        marker = json.loads(data)
        require(re.fullmatch('[a-f0-9]{40}', marker['commit']) and
                re.fullmatch('[0-9]{4}/phase-[1-9][0-9]*', marker['issue']), '无效的线上回执')
        assert_route(host, provider, marker, get, inventory)
    return version, marker


def verify_host(host, provider, inventory, marker_bytes, *, origin=False):
    """Compare real bytes, including history, on one production or standby host."""
    marker = json.loads(marker_bytes)
    require(provider in ('aliyun', 'edge') and inventory['commit'] == marker['commit'], '站点版本不符')
    require(not origin or provider == 'aliyun', '只有阿里云使用独立源站')
    rows = inventory[provider]
    expected = {name: digest for name, _, digest in rows}
    require(len(expected) == len(rows) and 'index.html' in expected, '站点清单重复或不完整')
    if provider == 'edge':
        require(direct.digest(direct.canonical(rows)) == marker['edge']['inventorySha256'], 'Edge 清单损坏')
        expected['weekly-release.json'] = direct.digest(marker_bytes)
    else:
        before = [row for row in rows if row[0] != 'weekly-release.json']
        require(direct.digest(direct.canonical(before)) == marker['edge']['candidateBeforeManifestSha256']
                and expected['weekly-release.json'] == direct.digest(marker_bytes), '阿里云清单损坏')
    for path, digest in list(expected.items()):
        if path == 'index.html' or re.fullmatch(r'\d{4}/index\.html', path):
            expected[path[:-10]] = digest

    def read(name, conn=None):
        return retry(lambda: direct.origin_fetch(name, host) if origin else fetch(host, name, conn))

    assert_route(host, provider, marker, read, inventory)
    require(read('weekly-missing-' + marker['commit'] + '.html')[0] == 404, '缺页未返回 404 ' + host)

    def batch(entries):
        client = None if origin else http.client.HTTPSConnection(host, timeout=20)
        try:
            for name, digest in entries:
                status, data, _ = read(name, client)
                require(status == 200 and direct.digest(data) == digest, '读回不符 ' + host + '/' + name)
        finally:
            if client:
                client.close()

    items = list(expected.items())
    with ThreadPoolExecutor(4) as pool:
        for future in [pool.submit(batch, items[i::4]) for i in range(4)]:
            future.result()
    # Prevent counting a mix of successive deployments as a single good version.
    status, data, _ = read('weekly-release.json')
    require(status == 200 and data == marker_bytes, '验收期间回执发生变化')
    return len(expected)
