// The GitHub Pages project lives below its repository name. Convert only its
// deployment artifact; official and Edge receipts continue to describe dist.
import assert from 'node:assert/strict'
import { constants, copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { load } from 'cheerio'

export const pagesBase = '/frontend-weekly'

const local = url => /^\/(?!\/)/.test(url) ? pagesBase + url : url
const loaderPattern = /^\/pagefind\/[0-9a-f]{16}\/pagefind\.js$/
const cssUrl = /(\burl\(\s*['"]?)(\/(?!\/)[^\s'")]+)/gi

function rewriteCss(css) {
  return css.replace(cssUrl, (_, start, url) => start + local(url))
}

function rewriteSrcset(list) {
  // A source URL may itself contain commas (for example a data URL). Consume
  // each URL token before looking for its descriptor and candidate separator.
  return list.replace(/(\S+?)(?=\s|$|,(?:\s|$))([^,]*)(,|$)/g, (_, url, descriptor, separator) =>
    local(url) + descriptor + separator)
}

function rewriteHtml(html, loaders) {
  const $ = load(html)
  const attributes = ['href', 'src', 'poster', 'action']
  for (const attr of attributes) {
    $('[' + attr + ']').each((_, element) => {
      const tag = $(element)
      if (element.name === 'link' && tag.attr('rel') === 'canonical') return
      tag.attr(attr, local(tag.attr(attr)))
    })
  }
  $('[srcset], [imagesrcset]').each((_, element) => {
    const tag = $(element)
    for (const attr of ['srcset', 'imagesrcset']) {
      if (tag.attr(attr)) tag.attr(attr, rewriteSrcset(tag.attr(attr)))
    }
  })
  $('style, [style]').each((_, element) => {
    const tag = $(element)
    if (element.name === 'style') tag.text(rewriteCss(tag.text()))
    if (tag.attr('style')) tag.attr('style', rewriteCss(tag.attr('style')))
  })
  $('meta[http-equiv="refresh"]').each((_, element) => {
    const tag = $(element)
    tag.attr('content', (tag.attr('content') ?? '').replace(
      /^(\s*\d+\s*;\s*url\s*=\s*['"]?)(\/(?!\/).*)$/i, (_, start, url) => start + local(url),
    ))
  })
  // Astro bundles the homepage's old archive-bookmark redirect inline.
  $('script[type="module"]:not([src])').each((_, element) => {
    const tag = $(element)
    tag.text(tag.text().replace(/(location\.replace\(\s*['"\x60])\/archive\.html/g, '$1' + pagesBase + '/archive.html'))
  })
  $('[data-pagefind-src]').each((_, element) => {
    const tag = $(element)
    const loader = tag.attr('data-pagefind-src')
    assert.match(loader, loaderPattern, 'Unexpected Pages search loader')
    loaders.add(loader.slice(1))
    tag.attr('data-pagefind-src', local(loader.replace(/pagefind\.js$/, 'pages.js')))
  })

  const robots = $('head meta[name="robots"]')
  if (!robots.length) $('head').append('<meta name="robots" content="noindex">')
  else if (!/\bnoindex\b/i.test(robots.attr('content') ?? '')) {
    const directives = (robots.attr('content') ?? '').split(',').map(value => value.trim())
      .filter(value => value && !/^(index|all)$/i.test(value))
    robots.attr('content', [...directives, 'noindex'].join(', '))
  }
  return $.html()
}

export function buildPagesMirror(source, target) {
  const input = realpathSync(source)
  const destination = resolve(target)
  const output = join(realpathSync(dirname(destination)), basename(destination))
  assert(input !== output && !input.startsWith(output + sep) && !output.startsWith(input + sep),
    'Pages needs an output outside its input directory')
  assert(lstatSync(join(input, 'index.html')).isFile(), 'Pages input must have index.html')
  mkdirSync(output)
  const loaders = new Set()
  let pages = 0

  function copy(folder) {
    for (const dirent of readdirSync(join(input, folder), { withFileTypes: true })) {
      const name = join(folder, dirent.name)
      const from = join(input, name)
      const to = join(output, name)
      assert(dirent.isDirectory() || dirent.isFile(), 'Unsupported Pages entry ' + name)
      if (name === 'weekly-edge.json' || name === 'weekly-release.json' || name === 'assets') continue
      if (dirent.isDirectory()) {
        mkdirSync(to)
        copy(name)
      } else if (name.endsWith('.html')) {
        writeFileSync(to, rewriteHtml(readFileSync(from, 'utf8'), loaders), { flag: 'wx' })
        pages += 1
      } else if (name.endsWith('.css')) {
        writeFileSync(to, rewriteCss(readFileSync(from, 'utf8')), { flag: 'wx' })
      } else {
        copyFileSync(from, to, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL)
      }
    }
  }

  copy('')
  assert(loaders.size, 'No Pagefind loader found in Pages input')
  for (const loader of loaders) {
    assert(lstatSync(join(output, loader)).isFile(), 'Missing Pagefind loader ' + loader)
    // Keep Pagefind's generated loader, WASM and fragments byte-for-byte intact.
    const wrapper = [
      "import { options, search } from './pagefind.js';",
      'await options({ baseUrl: ' + JSON.stringify(pagesBase + '/') + ' });',
      'export { search };',
      '',
    ].join('\n')
    writeFileSync(join(output, dirname(loader), 'pages.js'), wrapper, { flag: 'wx' })
  }
  return { pages, indexes: loaders.size }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [input, output, ...extra] = process.argv.slice(2)
  assert(input && output && !extra.length, 'Usage: node scripts/pages-mirror.mjs <dist> <pages-output>')
  console.log(buildPagesMirror(input, output))
}
