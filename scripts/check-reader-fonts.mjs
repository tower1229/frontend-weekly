import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { create } from 'fontkitten'
import { fontLicense, fontSelections } from './reader-fonts.mjs'

// Check the actual font tables, not just the stylesheet or a file extension.
export function fontAudit(files) {
  const used = new Set()
  return {
    async checkPage(path, $) {
      assert.equal($('link[as=font]').length, 0, 'No unconditional font preload on ' + path)
      const style = $('head style[data-weekly-serif]')
      assert.equal(style.length, 1, path)
      const rules = style.text().split('@font-face').slice(1)
      for await (const { letters, weight } of fontSelections($)) {
        const rule = rules.shift()
        assert.match(rule, /font-display:swap;/, path)
        assert(rule.includes(`font-weight:${weight};`), path)
        const match = rule.match(/url\("\/(_astro\/serif\.([a-f0-9]{16})\.woff2)"\) format\("woff2"\);unicode-range:([^}]+)\}$/)
        assert(match, path)
        const [, name, hash, range] = match
        const bytes = files.get(name)
        assert(bytes && bytes.toString('ascii', 0, 4) === 'wOF2', name)
        assert.equal(createHash('sha256').update(bytes).digest('hex').slice(0, 16), hash, name)
        const points = new Set(letters.map(c => c.codePointAt(0)))
        assert.deepEqual(new Set(range.split(',').map(code => Number(code.replace(/^U\+/, '0x')))), points, path)
        // U+FFFF terminates a format 4 cmap and isn't a rendered character.
        const font = create(bytes)
        assert.deepEqual(new Set(font.characterSet.filter(n => n !== 0xffff)), points, name)
        if (weight === '700') {
          assert.equal(font.variationAxes.wght, undefined, name)
          assert.equal(font['OS/2'].usWeightClass, 700, name)
        } else {
          assert.equal(font.variationAxes.wght?.min, 200, name)
          assert.equal(font.variationAxes.wght.max, 900, name)
        }
        used.add(name)
      }
      assert.equal(rules.length, 0, path)
    },
    finish() {
      assert.equal(files.get('noto-serif-sc-license.txt')?.toString(), fontLicense())
      const fonts = [...files.keys()].filter(name => name.endsWith('.woff2'))
      assert.deepEqual(used, new Set(fonts), 'Unreferenced font file')
      return { fonts: used.size, fontBytes: fonts.reduce((sum, file) => sum + files.get(file).length, 0) }
    },
  }
}
