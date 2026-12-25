// 실제 장비 연동 점검용. 7일 조회 1회(넥슨 API 29건)를 사용하므로 기본 npm test와 분리한다.
// 실행: node --env-file=.env check-gear.mjs
import { chromium } from 'playwright-core'
import { once } from 'node:events'
import assert from 'node:assert/strict'
process.env.PORT = '0'
// 원본 응답을 대조하는 검사에서는 DB에 저장된 날짜를 다시 쓰지 않는다.
process.env.CACHE_MODE = 'memory'
// 같은 요청의 응답을 복제해 넥슨 원본과 화면을 독립적으로 대조한다. 별도 API 호출은 없다.
const original = globalThis.fetch
const byDate = new Map()
globalThis.fetch = async (input, init) => {
  const res = await original(input, init)
  const url = new URL(input)
  if (url.pathname.endsWith('/character/stat') && res.ok) {
    const data = await res.clone().json()
    byDate.set(
      url.searchParams.get('date') ??
        new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10),
      Number(data.final_stat.find((x) => x.stat_name === '전투력').stat_value),
    )
  }
  return res
}
const { server } = await import('./server.mjs')
if (!server.listening) await once(server, 'listening')
let browser
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.goto('http://127.0.0.1:' + server.address().port)
  await page.fill('input', '아델')
  await page.press('input', 'Enter')
  await page.waitForSelector('article:first-child .portrait canvas')
  // 보스 기록이 있는 첫 카드로 이동한다. 사냥 장비로 아이콘 검사를 대신하지 않는다.
  const first = await page.evaluate(() => rows.findIndex((r) => r.bossDate))
  assert.ok(first >= 0, '보스 착용 표본이 필요합니다.')
  await page.evaluate((i) => go(i, true), first)
  for (const slot of ['칭호', '안드로이드']) {
    await page.waitForSelector('#gearDock [data-slot="' + slot + '"] img', {
      timeout: 6000,
    })
    await page.click('#gearDock [data-slot="' + slot + '"]')
    console.log(slot, await page.innerText('#stats .itemName'))
    await page.keyboard.press('Escape')
  }
  await page.screenshot({ path: 'fixed-gear.jpg', quality: 92 })
  const cards = await page
    .locator('article:not(:last-child)')
    .evaluateAll((nodes) =>
      nodes.map((n) => ({
        day: n.dataset.bossDate,
        calculated: n.dataset.calculated === 'true',
        power: n.querySelector('.power b').textContent,
      })),
    )
  assert.equal(cards.length, 7)
  for (const card of cards) {
    if (!card.day) {
      if (card.calculated) assert.match(card.power, /^≈ /)
      else assert.equal(card.power, '—')
      continue
    }
    const match = card.power
      .replaceAll(',', '')
      .match(/^(?:(\d+)억\s*)?(?:(\d+)만\s*)?(\d+)?$/)
    assert.equal(
      (+match[1] || 0) * 1e8 + (+match[2] || 0) * 1e4 + (+match[3] || 0),
      byDate.get(card.day),
    )
  }
  console.log('PASS  7일 전투력 원본과 표시 일치', cards[0])
  const weapon = '#gearDock [data-slot="무기"]'
  await page.waitForSelector(weapon + ' img')
  // 이미지 자체의 로드 성공과 아이콘이 슬롯 안에 놓이는지 둘 다 확인한다.
  assert.ok(
    await page.locator(weapon).evaluate((button) => {
      const img = button.querySelector('img'),
        box = button.getBoundingClientRect(),
        rect = img.getBoundingClientRect()
      return (
        img.naturalWidth > 0 &&
        rect.width > 20 &&
        rect.x >= box.x &&
        rect.right <= box.right &&
        rect.top >= box.top &&
        rect.bottom <= box.bottom
      )
    }),
  )
  await page.waitForTimeout(1000)
  await page.screenshot({ path: 'equipment.jpg', quality: 92 })
  await page.click('#gearDock [data-slot="무기"]')
  await page.waitForSelector('.summary img')
  assert.match(await page.innerText('#stats'), /잠재옵션/)
  await page.screenshot({ path: 'options.jpg', quality: 92 })
  console.log('PASS  실제 장비 아이콘 및 무기 옵션')
  await page.keyboard.press('Escape')
  if (!cards[0].day || !cards.at(-1).day) {
    console.log('첫날 보스 기록이 없어 양쪽 비교 생략')
  } else {
    await page.click('#timeline button:last-child')
    await page.waitForFunction(
      () => document.querySelector('article:last-child').style.opacity === '1',
    )
    await page.click('#gearDock .gearPanel:first-child [data-slot="무기"]')
    await page.waitForSelector('.gearColumn:last-child .summary img')
    assert.equal(await page.locator('.gearColumn .summary img').count(), 2)
    await page.screenshot({ path: 'gear-pair.jpg', quality: 92 })
  }
} finally {
  await browser?.close()
  server.close()
}
