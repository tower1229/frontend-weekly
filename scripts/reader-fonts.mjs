// Work from rendered, public text. Source Markdown can contain unused intros
// and the working directory can contain unregistered drafts.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { load } from 'cheerio'
import { create } from 'fontkitten'
import fontverter from 'fontverter'
import subsetFont from 'subset-font'

const require = createRequire(import.meta.url)
const family = '@fontsource-variable/noto-serif-sc'
const sources = new Map()
const selectors = [
  '.masthead-title', '.footer-brand', 'main :is(h1,h2,h3,h4)',
  '.home-archive', '.home-archive-year', '.issue-card-number', '.archive-number',
  '.issue-dateline time', '.issue-neighbor b', '.entry-byline', '.entry-comment',
  '.edition-note', '.edition-project :is(strong,a)',
  '.legacy-content > ul:has(+ blockquote) > li:only-child > a:first-child',
]

export function serifCharacters($, elements = $(selectors.join(','))) {
  const ignored = 'pre, code, blockquote, [hidden], [aria-hidden=true], script, style'
  const visible = elements.filter((_, el) => !$(el).closest(ignored).length).clone()
  visible.find(ignored).remove()
  const letters = visible.text().match(/[\p{Script=Han}\u3001-\u301f\uff01-\uff60]/gu) ?? []
  return [...new Set(letters)].sort()
}

// Unpack each source once per process. Most pages only need the first set.
async function source(name) {
  if (!sources.has(name)) {
    const file = require.resolve(`${family}/files/noto-serif-sc-${name}-wght-normal.woff2`)
    sources.set(name, fontverter.convert(readFileSync(file), 'sfnt').then(buffer => ({
      buffer, characters: new Set(create(buffer).characterSet),
    })))
  }
  return sources.get(name)
}

export function fontLicense() {
  return [
    'Noto Serif SC · page subsets · https://github.com/notofonts/noto-cjk',
    '(c) 2017-2024 Adobe (http://www.adobe.com/).',
    readFileSync(require.resolve(family + '/LICENSE'), 'utf8'),
  ].join('\n')
}

// Unsupported characters are left to the browser's system fallback.
export async function* fontSelections($) {
  let remaining = serifCharacters($)
  // Only plain archive row titles and numbers have an invariant 700 weight.
  // Any nested markup, other heading or author comment keeps the full axis.
  const archiveRows = $('main.archive-page :is(.archive-details h3,.archive-number):not(:has(*))')
  const otherLetters = archiveRows.length
    ? new Set(serifCharacters($, $(selectors.join(',')).not(archiveRows))) : null
  const splitBold = otherLetters && remaining.some(c => !otherLetters.has(c))
  for (const name of ['chinese-simplified', 'extra']) {
    if (!remaining.length) break
    const { buffer, characters } = await source(name)
    const letters = remaining.filter(c => characters.has(c.codePointAt(0)))
    if (!letters.length) continue
    remaining = remaining.filter(c => !characters.has(c.codePointAt(0)))
    const variable = otherLetters ? letters.filter(c => otherLetters.has(c)) : letters
    if (variable.length) yield { buffer, letters: variable, weight: '200 900' }
    // A 700 face can be selected anywhere on this page, including the footer.
    // Cover every page character at 700 as well as the other roles' exact weights.
    if (splitBold) yield { buffer, letters, weight: '700' }
  }
}

export async function withReaderFonts(html, emit) {
  const $ = load(html)
  const faces = []
  for await (const { buffer, letters, weight } of fontSelections($)) {
    const bytes = await subsetFont(buffer, letters.join(''), {
      targetFormat: 'woff2', noHinting: true, keepFeatures: [],
      preserveNameIds: [0, 7, 8, 9, 10, 11, 12, 13, 14],
      variationAxes: weight === '700' ? { wght: 700 } : undefined,
    })
    const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16)
    const path = '/_astro/serif.' + hash + '.woff2'
    const range = letters.map(c => 'U+' + c.codePointAt(0).toString(16)).join(',')
    const url = emit(path, bytes)
    faces.push(`@font-face{font-family:"Weekly Serif SC";font-style:normal;font-weight:${weight};font-display:swap;src:url("${url}") format("woff2");unicode-range:${range}}`)
  }
  if (!faces.length) return html
  assert($('head style[data-weekly-serif]').length === 0 && html.includes('</head>'))
  return html.replace('</head>', '<style data-weekly-serif>' + faces.join('') + '</style></head>')
}
