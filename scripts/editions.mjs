// The registry is an allow-list, ordered from oldest to newest. A checkout
// never makes unpublished content public by discovering files on disk.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const datePattern = /^\d{4}-\d{2}-\d{2}$/
const issuePattern = /^(\d{4})\/(?:phase-([1-9]\d*)|(\d{4}-\d{2}-\d{2}))$/

export function readEditions(root = process.cwd()) {
  const records = JSON.parse(readFileSync(join(root, 'content/editions.json'), 'utf8'))
  assert(Array.isArray(records) && records.length > 0, '期刊登记表为空')
  const seen = new Set()
  let last = null
  for (const record of records) {
    const { key, date, legacy } = record
    const match = issuePattern.exec(key)
    assert(match && !seen.has(key), '无效或重复期号 ' + key)
    assert(legacy === true || legacy === undefined, '历史标记无效 ' + key)
    if (date !== undefined) {
      assert(typeof date === 'string' && datePattern.test(date) &&
        new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) === date, '日期无效 ' + key)
    }
    if (match[3]) assert(match[3] === date && date.startsWith(match[1]) && legacy, '日期稿文件名不符')
    if (last) {
      assert(key.localeCompare(last.key, 'en', { numeric: true }) > 0, '期序错误 ' + key)
      assert(!legacy || last.legacy, '不应在新刊后补登为旧稿')
    }
    if (!legacy) {
      assert(last && date && match[2], '新刊缺少期号或发刊日期')
      assert(isNext(last.key, key), '未按期序登记 ' + key)
      assert(!last.date || date > last.date, '发刊日期须晚于上期 ' + key)
    }
    seen.add(key)
    last = record
  }
  return records
}

export function isNext(previous, next) {
  const prior = issuePattern.exec(previous)
  const current = issuePattern.exec(next)
  if (!prior?.[2] || !current?.[2]) return false
  return (prior[1] === current[1] && Number(prior[2]) + 1 === Number(current[2])) ||
    (Number(prior[1]) + 1 === Number(current[1]) && current[2] === '1')
}

export function canonicalPaths(records) {
  return ['/', '/archive.html', '/program.html', '/tools.html',
    ...records.map(({ key }) => '/' + key + '.html')]
}

export function publishedYears(records) {
  return [...new Set(records.map(({ key }) => key.slice(0, 4)))].reverse()
}
