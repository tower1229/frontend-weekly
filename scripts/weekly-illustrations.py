"""Read-only release checks for next-issue inputs and their rendered illustrations."""
import argparse
from dataclasses import dataclass
from hashlib import sha256
from html.parser import HTMLParser
from importlib import import_module
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import unquote, urlsplit
from zipfile import ZipFile


monday = import_module('weekly-monday')
ROOT = Path(__file__).resolve().parents[1]
ISSUE = r'[0-9]{4}/phase-[1-9][0-9]*'
IMAGE = r'[A-Za-z0-9_-]+\.(?:jpe?g|png|webp)'
COVER = r'public/img/bing/[0-9]{8}\.(?:jpe?g|png|webp)'
EDGE = 'https://static.frontend-weekly.com'
NAMESPACE = 'img/issues/'
SCOPED_URL = re.compile(r'(?:^|/)img(?:/|%2f)issues(?:/|%2f)', re.IGNORECASE)


@dataclass(frozen=True)
class Illustration:
    name: str
    size: int
    digest: str

    @property
    def immutable(self):
        return f'media/{self.digest}/{self.name}'


def require(condition, message):
    if not condition:
        raise ValueError(message)


def git(root, *args):
    return subprocess.check_output(['git', *args], cwd=root)


def signature(data, ext):
    if ext == 'png':
        return data.startswith(b'\x89PNG\r\n\x1a\n')
    if ext in ('jpg', 'jpeg'):
        return data.startswith(b'\xff\xd8\xff')
    return data.startswith(b'RIFF') and data[8:12] == b'WEBP'


def illustration(root, filename, oid):
    name = filename.removeprefix('public/')
    ext = name.rsplit('.', 1)[1]
    digest = sha256()
    size = 0
    with subprocess.Popen(['git', 'cat-file', 'blob', oid], cwd=root, stdout=subprocess.PIPE) as process:
        prefix = process.stdout.read(12)
        # Read to EOF before checking format, so the child cannot block on a pipe.
        digest.update(prefix)
        size += len(prefix)
        for chunk in iter(lambda: process.stdout.read(1024 * 1024), b''):
            digest.update(chunk)
            size += len(chunk)
        require(process.wait() == 0, '无法读取本期插图 Git 对象 ' + filename)
    require(signature(prefix, ext), '本期插图文件头与扩展名不符 ' + filename)
    return Illustration(name, size, digest.hexdigest())


def input_manifest(master, head, root):
    for commit in (master, head):
        require(isinstance(commit, str) and re.fullmatch(r'[0-9a-f]{40}', commit), '需要完整提交标识')
    require(master != head, 'dev 与 master 相同，先核对上次发刊，禁止自动重发')
    git(root, 'merge-base', '--is-ancestor', master, head)
    diff = git(root, 'diff', '--raw', '-z', '--no-renames', '--abbrev=40', master, head, '--')
    records = diff.split(b'\0')[:-1]
    require(len(records) % 2 == 0, 'Git 变更记录格式无效')
    drafts = []
    covers = []
    files = {}
    invalid = []
    for metadata, raw_name in zip(records[::2], records[1::2], strict=True):
        filename = raw_name.decode('utf-8')
        fields = metadata.decode('ascii').split()
        if len(fields) != 5 or fields[0:2] != [':000000', '100644'] or fields[4] != 'A':
            invalid.append(filename)
            continue
        if re.fullmatch(ISSUE + r'\.md', filename):
            drafts.append(filename)
        elif re.fullmatch(COVER, filename):
            covers.append(filename)
        files[filename] = fields[3]
    allowed = set(drafts + covers)
    if len(drafts) == 1:
        pattern = 'public/' + NAMESPACE + re.escape(drafts[0][:-3]) + '/' + IMAGE
        allowed.update(name for name in files if re.fullmatch(pattern, name))
    extra = sorted(set(files) - allowed)
    if invalid or extra:
        raise ValueError('dev 有未审核的非稿件改动，仅接收新增普通文件：' +
                         json.dumps(sorted(invalid + extra), ensure_ascii=False))
    require(len(drafts) <= 1, '存在多个候选期刊')
    require(drafts, '缺少唯一下一期稿件')
    require(len(covers) <= 1, 'dev 有未审核的非稿件改动：存在多个新增封面')
    draft = drafts[0]
    issue = draft[:-3]
    registry = json.loads(git(root, 'show', master + ':' + monday.REGISTRY))
    monday.check_order(registry[-1]['key'], issue)

    reserved = set()
    if covers:
        cover = covers[0]
        draft_source = git(root, 'show', head + ':' + draft).decode('utf-8')
        # The editorial inspector verifies this cover's rendered origin and pixels.
        first_picture = re.search(r'!\[[^\]\n]*\]\((/img/bing/[^)\s]+)\)', draft_source)
        require(first_picture and 'public' + first_picture[1] == cover, '新增封面与本期封面不符')
        reserved.add(files[cover])

    del files[draft]
    for cover in covers:
        del files[cover]
    if not files:
        return issue, []

    prior = git(root, 'ls-tree', '-r', '-z', master, '--', 'public/img')
    reserved.update(row.split(b'\t', 1)[0].split()[2].decode('ascii') for row in prior.split(b'\0') if row)
    case_insensitive = set()
    images = []
    for filename, oid in sorted(files.items()):
        require(filename.lower() not in case_insensitive, '本期插图文件名仅大小写不同 ' + filename)
        require(oid not in reserved, '本期插图内容重复 ' + filename)
        case_insensitive.add(filename.lower())
        reserved.add(oid)
        images.append(illustration(root, filename, oid))
    return issue, images


def check_inputs(master, head, *, root=None):
    """Validate immutable Git inputs without npm and return the next issue key."""
    issue, _ = input_manifest(master, head, Path(root or ROOT))
    return issue


class RenderedIllustrations(HTMLParser):
    def __init__(self, expected):
        super().__init__()
        self.expected = expected
        self.body_depth = 0
        self.pictures = set()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        # Every recommendation is a nested article. Closing it must leave
        # siblings in the outer edition body eligible for illustrations.
        if tag == 'article' and (self.body_depth or 'edition-content' in (attrs.get('class') or '').split()):
            self.body_depth += 1
        field = 'src' if tag == 'img' else 'href' if tag == 'a' else None
        value = attrs.get(field, '')
        if not value:
            return
        url = urlsplit(value)
        if url.hostname and unquote(url.hostname).rstrip('.') not in {
            'frontend-weekly.com', 'www.frontend-weekly.com', 'static.frontend-weekly.com'
        }:
            return
        path = unquote(url.path).replace('\\', '/')
        if not SCOPED_URL.search(path):
            return
        name = self.expected.get(value)
        require(name is not None, '构建正文含未登记或别名插图路径 ' + value)
        if tag == 'img':
            require(self.body_depth and name not in self.pictures, '插图须在正文内唯一出现 ' + name)
            self.pictures.add(name)

    def handle_endtag(self, tag):
        if tag == 'article' and self.body_depth:
            self.body_depth -= 1


def check_html(data, paths):
    parser = RenderedIllustrations(paths)
    parser.feed(data.decode('utf-8'))
    parser.close()
    require(parser.body_depth == 0, '插图所在正文未闭合')
    require(parser.pictures == set(paths.values()), '构建正文的插图引用与新增文件不一致')


def image_rows(rows):
    scoped = {}
    for name, size, digest in rows:
        if name.startswith(NAMESPACE) or (name.startswith('media/') and '/' + NAMESPACE in name):
            require(name not in scoped, 'Edge 插图行重复 ' + name)
            scoped[name] = (size, digest)
    return scoped


def check_artifact(master, head, issue, folder, *, root=None):
    """Match compiled issue HTML and published Edge inventory with the same Git bytes."""
    selected, images = input_manifest(master, head, Path(root or ROOT))
    require(selected == issue, '构建插图的期号与 Git 输入不符')
    folder = Path(folder)
    out = folder / 'out'
    previous = json.loads((folder / 'previous.json').read_bytes())
    inventory = json.loads((out / 'inventory.json').read_bytes())
    require(inventory.get('origin') == EDGE, '构建插图的 Edge 地址不符')
    expected_rows = image_rows(previous['edge'])
    for image in images:
        for name in (image.name, image.immutable):
            require(name not in expected_rows, '本期插图路径已发布 ' + name)
            expected_rows[name] = (image.size, image.digest)
    require(image_rows(inventory['edge']) == expected_rows, 'Edge 插图清单与上期和本期 Git 字节不一致')
    require(not image_rows(inventory['aliyun']), '主站包不得包含本期或历史插图原文件')

    with ZipFile(out / 'release.zip') as archive:
        page = issue + '.html'
        require(archive.namelist().count(page) == 1, '主站包缺少唯一本期正文')
        require(not image_rows((name, 0, '') for name in archive.namelist()), '主站包夹带插图文件')
        check_html(archive.read(page), {EDGE + '/' + image.immutable: image.name for image in images})

    dist = out / 'dist'
    if dist.is_dir():
        check_html((dist / page).read_bytes(), {'/' + image.name: image.name for image in images})
        for image in images:
            for name in (image.name, image.immutable):
                data = (dist / name).read_bytes()
                require(len(data) == image.size and sha256(data).hexdigest() == image.digest, '构建插图字节不一致 ' + name)

    return [{'path': image.name, 'bytes': image.size, 'sha256': image.digest} for image in images]


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('master')
    parser.add_argument('head')
    parser.add_argument('--root', type=Path)
    parser.add_argument('--artifact', type=Path)
    args = parser.parse_args()
    try:
        selected_issue = check_inputs(args.master, args.head, root=args.root)
    except (ValueError, subprocess.CalledProcessError) as exc:
        parser.exit(1, json.dumps({'status': 'blocked', 'reason': str(exc)}, ensure_ascii=False) + '\n')
    result = {'issue': selected_issue}
    if args.artifact:
        result['illustrations'] = check_artifact(args.master, args.head, selected_issue, args.artifact, root=args.root)
    print(json.dumps(result, ensure_ascii=False))
