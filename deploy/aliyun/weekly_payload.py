"""The validated static package format shared by packing, transfer and recovery."""
from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import Path
import re

BASE = Path(__file__).resolve().parent
BLOCK = 1048576
# This same expression is embedded in the rendered PHP receiver.
STATIC = (r'(?:(?:index|404|archive|tools|program)\.html|'
          r'[0-9]{4}/(?:index|phase-[1-9][0-9]*|[0-9]{4}-[0-9]{2}-[0-9]{2})\.html|'
          r'(?:sitemap|rss)\.xml|(?:robots|llms|noto-serif-sc-license)\.txt|favicon\.svg|weekly-release\.json|'
          r'img/bing/[0-9]{8}\.(?:jpe?g|webp|png)|'
          r'_astro/[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+\.(?:css|js|woff2)|'
          r'pagefind/[0-9a-f]{16}/(?:pagefind(?:-(?:worker|highlight))?\.js|'
          r'pagefind-(?:component-ui|ui|modular-ui)\.(?:js|css)|'
          r'pagefind-entry\.json|pagefind\.[A-Za-z0-9_-]+\.pf_meta|wasm\.[A-Za-z0-9_-]+\.pagefind|'
          r'fragment/[A-Za-z0-9_-]+\.pf_fragment|index/[A-Za-z0-9_-]+\.pf_index))')
V2_ASSET = r'(?:hashmap\.json|assets/(?:chunks/)?[A-Za-z0-9_@-]+(?:\.[A-Za-z0-9_@-]+)*\.(?:js|css|woff2))'
SCRIPT_SUFFIX = r'\.(?:php[0-9]*|phtml|phar|cgi|pl|shtml|asp|py)\.'
STYLE_ASSET = r'\burl\(\s*(["\x27]?)/(_astro/[^"\x27()\s?#]+)(?:[?#][^"\x27()\s]*)?\1\s*\)'


def require(ok, why):
    if not ok:
        raise ValueError(why)


def digest(data):
    return sha256(data).hexdigest()


def check_rows(rows, *, legacy=False):
    require(isinstance(rows,list) and 0<len(rows)<=1500,'file count')
    last=''
    total=0
    for name,size,h in rows:
        require(last<name and len(name)<=240 and not re.search(SCRIPT_SUFFIX,name,re.I)
                and (re.fullmatch(STATIC,name) or (legacy and re.fullmatch(V2_ASSET,name))), 'inventory path: '+name)
        require(type(size) is int and 0<size<=8*BLOCK and re.fullmatch('[0-9a-f]{64}',h),'inventory row: '+name)
        last=name
        total+=size
    require(total<=32*BLOCK,'expanded size')


def canonical(value):
    return json.dumps(value,ensure_ascii=False,separators=(',',':')).encode()


def subset_font(name):
    return name.startswith('_astro/serif.') and name.endswith('.woff2')


def sequenced_pages(sequence, issue, history):
    require(isinstance(sequence,list) and 0<len(sequence)<=1500 and
            sequence[0]=='2026/phase-6' and sequence[-1]==issue,'issue sequence endpoints')
    # The frozen phase-4 baseline predates the last public issue before the sequence.
    pages=history|{'2026/phase-5.html','archive.html'}
    last_year,last_number=2026,5
    for key in sequence:
        parts=isinstance(key,str) and re.fullmatch(r'([0-9]{4})/phase-([1-9][0-9]{0,3})',key)
        require(parts,'issue sequence key')
        year,number=map(int,parts.groups())
        require((year,number) in ((last_year,last_number+1),(last_year+1,1)),'issue sequence order')
        pages.add(key+'.html')
        last_year,last_number=year,number
    return pages|{name[:4]+'/index.html' for name in pages if re.match('[0-9]{4}/',name)}


class PageLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.assets=set()
        self.links=set()
        self.in_style=False

    def handle_starttag(self,tag,attrs):
        if tag=='style': self.in_style=True
        for attr,value in attrs:
            if value and attr in ('src','href'):
                path=re.split('[?#]',value,maxsplit=1)[0]
                if path.startswith(('/pagefind/','/_astro/')):
                    self.assets.add(path[1:])
                if tag=='a' and attr=='href':
                    self.links.add(path)

    def handle_endtag(self,tag):
        if tag=='style': self.in_style=False

    def handle_data(self,data):
        if self.in_style:
            css=re.sub(r'/\*.*?\*/','',data,flags=re.S)
            self.assets.update(ref[2] for ref in re.finditer(STYLE_ASSET,css,re.I))


def validate_candidate(rows,read):
    check_rows(rows)
    hashes={name:h for name,_,h in rows}
    release=json.loads(read('weekly-release.json'))
    issue=release['issue']
    require(re.fullmatch(r'[0-9]{4}/phase-[1-9][0-9]*',issue),'issue')
    edge=release['edge']
    require(edge['origin']=='https://static.frontend-weekly.com' and re.fullmatch('[a-f0-9]{40}',release['commit'])
            and all(re.fullmatch('[a-f0-9]{64}',edge[n]) for n in ('build','inventorySha256')),'release')
    before=[r for r in rows if r[0]!='weekly-release.json']
    require(digest(canonical(before))==edge['candidateBeforeManifestSha256'],'candidate inventory')
    require(len(canonical({'marker':hashes['weekly-release.json'],'rows':before}))<=BLOCK,'next inventory too large')
    cover=[n for n in hashes if n.startswith('img/')]
    require(len(cover)==1 and edge['image']==f"{edge['origin']}/media/{hashes[cover[0]]}/{cover[0]}",'cover')
    page=issue+'.html'
    require(release['files']=={n:hashes[n] for n in ['index.html',page,cover[0]]},'pinned files')
    history=json.loads((BASE/'legacy-phase4-baseline.json').read_bytes())
    pages={n for n,_,_ in history['entries'] if n.endswith('.html')}
    if 'issueSequence' in release:
        require(sequenced_pages(release['issueSequence'],issue,pages)==
                {n for n in hashes if n.endswith('.html')},'issue sequence HTML inventory')
    years={n[:4]+'/index.html' for n in hashes if re.match('[0-9]{4}/',n)}
    require((pages|years|{'archive.html','rss.xml','sitemap.xml','robots.txt','llms.txt','favicon.svg'})<=hashes.keys(),
            'missing required content')
    for name in hashes:
        if subset_font(name):
            require(name==f'_astro/serif.{hashes[name][:16]}.woff2','font digest: '+name)
            data=read(name)
            require(len(data)>48 and data[:4]==b'wOF2' and int.from_bytes(data[8:12],'big')==len(data)
                    and data[12:14]!=b'\x00\x00' and data[14:16]==b'\x00\x00','font header: '+name)
        if not name.endswith('.html'):
            continue
        html=read(name).decode()
        links=PageLinks()
        links.feed(html)
        require('</html>' in html.lower() and links.assets<=hashes.keys(),'page dependencies: '+name)
        if any(subset_font(asset) for asset in links.assets):
            require('noto-serif-sc-license.txt' in hashes,'font license: '+name)
        if name=='index.html':
            require('/'+page in links.links,'navigation')
    search=[(n.split('/',2),size,h) for n,size,h in rows if n.startswith('pagefind/')]
    relative=[[parts[2],size,h] for parts,size,h in search]
    version=digest(canonical(relative))[:16]
    require({parts[1] for parts,_,_ in search}=={version},'search version')
    index={r[0] for r in relative}
    require({'pagefind.js','pagefind-entry.json'}<=index and any(n.startswith('fragment/') for n in index)
            and any(n.startswith('index/') for n in index),'search index')
    entry=json.loads(read(f'pagefind/{version}/pagefind-entry.json'))
    require(isinstance(entry['version'],str) and entry['languages'],'search entry')
    for lang in entry['languages'].values():
        require(lang['page_count']>0 and f"pagefind.{lang['hash']}.pf_meta" in index
                and f"wasm.{lang.get('wasm') or 'unknown'}.pagefind" in index,'search language')
