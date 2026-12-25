// 외부 API나 실제 DB를 건드리지 않고 로컬 인증, 조회 범위, 잠금 화면을 검사한다.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { openStore } from './storage.mjs'
import { createAdmin } from './admin.mjs'
import { today } from './operations.mjs'
const db = await openStore({ url: null, file: ':memory:' })
const { server, password } = createAdmin(db)
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + server.address().port
let browser
try {
  const query = (headers) =>
    fetch(base + '/report', { method: 'POST', headers })
  const auth = { Authorization: 'Bearer ' + password }
  assert.equal((await query({})).status, 401)
  assert.equal((await query({ Authorization: 'Bearer bad' })).status, 401)
  assert.equal(
    (await query({ ...auth, Origin: 'https://example.com' })).status,
    403,
  )
  assert.equal((await fetch(base + '/.env')).status, 404)
  await db.count('search')
  assert.equal(await db.apiCount(), 0)
  await db.count('api')
  assert.equal(await db.apiCount(), 1)
  await db.remember(
    'test',
    '새모험가',
    '루나',
    '제논',
    { date: today(), power: 123456 },
    { power: 234567, selected: 2 },
    // 인증 후에만 실제 착용과 미착용 계산값을 구별해서 볼 수 있다.
    [
      { power: 123456, actual: true, role: 'hunt' },
      { power: 234567, actual: false, role: 'boss' },
    ],
  )
  await db.dailyPower('test', today(), 'all', { power: 123456 })
  const report = await (await query(auth)).json()
  assert.equal(report.total, 1)
  assert.equal(report.counts.length, 2)
  assert.equal(report.records[0].peak, 123456)
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage()
  await page.goto(base)
  assert.ok(!(await page.isVisible('#dashboard')))
  await page.fill('#password', password)
  await page.click('#login button')
  await page.waitForSelector('#people button', { timeout: 5000 })
  assert.match(await page.innerText('#people'), /새모험가/)
  assert.match(await page.innerText('#people'), /234,567/)
  assert.match(
    await page.innerText('#calculator'),
    /사냥 · 넥슨 원본 · 123,456/,
  )
  assert.match(
    await page.innerText('#calculator'),
    /보스 · 미착용 추정 · 234,567/,
  )
  await page.fill('#filter', '다른이름')
  await page.click('#search button')
  await page.getByText('검색 결과 없음').waitFor({ timeout: 3000 })
  await page.click('#logout')
  await page.waitForSelector('#login')
  assert.ok(!(await page.isVisible('#dashboard')))
  console.log('PASS  관리자 인증, 검색 집계, 장비 기록, 닉네임 필터와 잠금')
} finally {
  await browser?.close()
  server.close()
  await db.close()
}
