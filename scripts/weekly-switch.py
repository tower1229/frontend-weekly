"""Read-only readiness and cutover checks. Never edit DNS or enable a publisher."""
import argparse
import importlib
import json
from pathlib import Path

p = importlib.import_module('weekly-publish')
routes, direct, require = p.routes, p.direct, p.require


def verify(folder, commit, destination, phase):
    marker_bytes = (folder/'weekly-release.json').read_bytes()
    marker = json.loads(marker_bytes)
    digest = direct.digest(marker_bytes)
    inventory = p.read(folder/'inventory.json')
    require(commit == marker['commit'] == p.remote()[1], '切换基准、发布回执和 master 不一致')
    p.previous(digest, marker, folder/'inventory.json')
    require(p.registry(commit)[-1]['key'] == marker['issue'], '公开期号不符')
    active = routes.target()
    require((active == destination) == (phase == 'after'), '当前目标与切换阶段不一致')
    routes.public_marker(active, expected=digest, inventory=inventory)
    public = {host: routes.verify_host(host, active, inventory, marker_bytes) for host in direct.HOSTS}
    count = p.old_links(inventory, cutover=True)
    # The static project URL stays on Tencent when the main domains move.
    # Aliyun must answer over its own pinned TLS connection regardless of DNS.
    standby = {}
    if phase == 'before':
        if destination == 'edge':
            standby[routes.EDGE] = routes.verify_host(routes.EDGE, 'edge', inventory, marker_bytes)
        else:
            for host in p.cutover_hosts():
                standby[host] = routes.verify_host(host, 'aliyun', inventory, marker_bytes, origin=True)
            p.old_links(inventory, origin=True, cutover=True)
    if phase == 'after':
        if destination == 'aliyun':
            standby[routes.EDGE] = routes.verify_host(routes.EDGE, 'edge', inventory, marker_bytes)
        count_entries = marker.get('entryCount')
        require(type(count_entries) is int and count_entries >= 0, '共用回执缺少正文篇数')
        p.run('node',p.SMOKE,marker['issue'],(folder/'weekly-release.json').resolve(),str(count_entries))
    routes.public_marker(active, expected=digest, inventory=inventory)
    require(p.remote()[1] == commit, '核对期间 master 已变化')
    return dict(phase=phase, active=active, destination=destination, commit=commit, issue=marker['issue'],
                public=public, standby=standby, historical_links=count, marker=digest, writes=0,
                browser='ok' if phase == 'after' else 'pending')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('phase', choices=['before', 'after'])
    parser.add_argument('--to', choices=['edge', 'aliyun'], required=True)
    parser.add_argument('--commit', required=True)
    parser.add_argument('--archive', type=Path, required=True, help='含回执及清单的已验收归档目录')
    args = parser.parse_args()
    print(json.dumps(verify(args.archive, p.require_version(args.commit), args.to, args.phase), ensure_ascii=False))
