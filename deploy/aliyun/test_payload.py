"""Minimal packages, valid font subsets and boundary tests for the wire format."""
import io
import json
from zipfile import ZipFile, ZIP_DEFLATED
import direct


def rows(files):
    return [[n,len(b),direct.digest(b)] for n,b in sorted(files.items())]


def marker(files):
    return {'candidateBeforeManifestSha256':direct.digest(direct.canonical(rows(files)))}


def zip_bytes(files):
    output=io.BytesIO()
    with ZipFile(output,'w',compression=ZIP_DEFLATED) as z:
        for name,data in files.items():
            z.writestr(name,data)
    return output.getvalue()


def content_marker(files,issue,**fields):
    cover=next(n for n in files if n.startswith('img/bing/'))
    edge={'origin':'https://static.frontend-weekly.com','build':'c'*64,'inventorySha256':'a'*64,
          'image':'https://static.frontend-weekly.com/media/'+direct.digest(files[cover])+'/'+cover,**marker(files)}
    return direct.canonical({'issue':issue,'commit':'b'*40,'edge':edge,**fields,
                             'files':{n:direct.digest(files[n]) for n in ['index.html',issue+'.html',cover]}})


def fixture():
    history=json.loads((direct.BASE/'legacy-phase4-baseline.json').read_bytes())
    html=b'<html><body>history</body></html>'
    files={n:html for n,_,_ in history['entries'] if n.endswith('.html')}
    for name in list(files):
        if '/' in name:
            files[name.split('/')[0]+'/index.html']=html
    issue='2026/phase-6'
    files.update({'index.html':f'<html><a href="/{issue}.html">Latest</a></html>'.encode(),
                  issue+'.html':html,'2026/phase-5.html':html,'archive.html':html,'rss.xml':b'<rss/>','sitemap.xml':b'<urlset/>',
                  'favicon.svg':b'<svg/>','robots.txt':b'User-agent: *','llms.txt':b'# Weekly',
                  'img/bing/20261228.jpg':b'non-production-cover'})
    index={'pagefind-entry.json':direct.canonical({'version':'1.6.0','languages':{
               'zh-cn':{'hash':'zh-cn_abcd1234','wasm':None,'page_count':1}}}),
           'pagefind.js':b'/* loader */','pagefind.zh-cn_abcd1234.pf_meta':b'metadata',
           'wasm.unknown.pagefind':b'test-wasm','fragment/zh-cn_abcd1234.pf_fragment':b'fragment',
           'index/zh-cn_abcd1234.pf_index':b'index'}
    prefix='pagefind/'+direct.digest(direct.canonical(rows(index)))[:16]+'/'
    files.update({prefix+n:b for n,b in index.items()})
    files['weekly-release.json']=content_marker(files,issue)
    return files


def with_inline_fonts(files, error=None):
    candidate=dict(files)
    release=json.loads(candidate.pop('weekly-release.json'))
    issue=release['issue']
    styles=[]
    for number in (1,2):
        # Transport fixture: a WOFF2 header with a distinct opaque payload for each URL.
        data=b'wOF2\x00\x01\x00\x00'+(49).to_bytes(4,'big')+b'\x00\x01'+bytes(34)+bytes([number])
        if number==2 and error=='font_header':
            data=b'html'+data[4:]
        name='_astro/serif.'+direct.digest(data)[:16]+'.woff2'
        styles.append(f'@font-face{{font-family:Subset{number};src:url("/{name}") format("woff2")}}')
        candidate[name]=data
        if number==2 and error=='reference':
            del candidate[name]
        if number==2 and error=='font_digest':
            candidate[name]=data[:-1]+b'x'
    page=issue+'.html'
    style=('<style>'+''.join(styles)+'</style>').encode()
    html=candidate[page]
    if b'</head>' in html:
        candidate[page]=html.replace(b'</head>',style+b'</head>',1)
    else:
        candidate[page]=html.replace(b'<html>',b'<html><head>'+style+b'</head>',1)
    if error=='font_license':
        candidate.pop('noto-serif-sc-license.txt',None)
    else:
        candidate.setdefault('noto-serif-sc-license.txt',b'fixture license')
    fields={k:release[k] for k in ('issueSequence',) if k in release}
    candidate['weekly-release.json']=content_marker(candidate,issue,**fields)
    return candidate


def font_checks():
    base=fixture()
    direct.archive_candidate(io.BytesIO(zip_bytes(base)))  # Previous v3, without the font or its license.
    for error,message in [(None,None),('reference','page dependencies'),('font_digest','font digest'),
                          ('font_header','font header'),('font_license','font license')]:
        candidate=with_inline_fonts(base,error)
        try:
            direct.archive_candidate(io.BytesIO(zip_bytes(candidate)))
        except ValueError as exc:
            assert message and message in str(exc),(error,exc)
        else:
            assert message is None,error
    name='_astro/serif.123456789abcdef0.woff2'
    direct.verify_type(name,'font/woff2')
    for mime in ('text/html','application/octet-stream',None):
        try:
            direct.verify_type(name,mime)
        except ValueError:
            pass
        else:
            raise AssertionError('invalid WOFF2 MIME accepted: '+str(mime))
    print('inline WOFF2: multiple references, missing file, incorrect digest/header/MIME, conditional license OK')


def capacity_checks():
    def accepted(entries):
        try:
            direct.check_rows(entries)
            return True
        except ValueError:
            return False
    def asset(i,size):
        return [f'_astro/site.{i:04}.js',size,'a'*64]
    maximum=direct.BLOCK*8
    assert accepted([asset(i,maximum) for i in range(4)])
    assert not accepted([asset(i,maximum) for i in range(4)]+[asset(4,1)])
    assert not accepted([asset(0,maximum+1)])
    assert accepted([asset(i,1) for i in range(1500)])
    assert not accepted([asset(i,1) for i in range(1501)])
    for length,wanted in [(240,True),(241,False)]:
        name='_astro/'+('a'*(length-len('_astro/.v.js')))+'.v.js'
        assert accepted([[name,1,'a'*64]])==wanted
    for invalid in ['private.txt','_astro/app.php.a.js','2027/draft.html','pagefind/unversioned/pagefind.js']:
        assert not accepted([[invalid,1,'a'*64]])
    assert not accepted([])
    print('capacity: 1500 files, 32 MiB expanded, 8 MiB per file, 240-byte names and over-limit cases')



if __name__=='__main__':
    capacity_checks()
    font_checks()
