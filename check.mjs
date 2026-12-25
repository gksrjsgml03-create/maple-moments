import { sample } from './test-data.mjs'
import './check-history.mjs'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { compare } from './power.mjs'
// 외부 요청 없이 동일 장비, 상위 잠재, 비어 있는 프리셋을 확인한다.
const stats = {
  final_stat: Object.entries({
    STR: 10000,
    DEX: 3000,
    공격력: 1000,
    전투력: 1000000,
  }).map(([stat_name, stat_value]) => ({ stat_name, stat_value })),
}
const item = { item_total_option: { str: 100, attack_power: 50 } }
const equipment = {
  preset_no: 1,
  item_equipment: [item],
  item_equipment_preset_2: [{ ...item, potential_option_1: '공격력 : +12%' }],
  item_equipment_preset_3: [],
}
assert.deepEqual(compare(stats, equipment, '아델'), [1000000, 1120000, null])
equipment.item_equipment_preset_3 = [item]
assert.equal(compare(stats, equipment, '아델')[2], 1000000)
console.log('PASS  전투력 비율 계산과 빈 프리셋')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const p = await browser.newPage({
    viewport: { width: 1366, height: 768 },
    deviceScaleFactor: 0.625,
  })
  const errors = []
  p.setDefaultTimeout(5000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(new URL('./public/index.html', import.meta.url).href)
  await p.evaluate(() => document.fonts.ready)
  const shot = async (name) => {
    await p.waitForTimeout(950)
    await p.screenshot({ path: name + '.jpg' })
  }
  await shot('home')
  await p.fill('input', '별빛모험가')
  await p.press('input', 'Enter')
  await p.waitForTimeout(200)
  assert.match(await p.innerText('#status'), /API 키/)
  console.log('PASS  키 없이 검색 시 안내')
  assert.equal(await p.locator('#demo').count(), 0)
  // 실제 서비스에는 예시 진입점을 두지 않고 브라우저 테스트 안에서만 HTTP 응답을 대체한다.
  await p.route('http://moments.test/**', (route) => {
    const url = new URL(route.request().url())
    // 가상 환산 모델이 활성화된 마지막 카드의 지연 로딩을 확인한다.
    if (
      url.pathname === '/api/spec' &&
      url.searchParams.get('tab') === 'conversion'
    )
      return route.fulfill({
        json: {
          converted: 45678,
          hexaConverted: 43210,
          count: 3,
          peer: {
            powerIndex: 120,
            coreIndex: 105,
            date: '2025-02-01',
            count: 20,
            medianPower: 2000000,
            medianLevels: 100,
            levels: 105,
          },
        },
      })
    if (url.pathname === '/api/spec')
      return route.fulfill({
        json: {
          groups: [{ title: '장착 심볼', values: ['테스트 심볼 · Lv. 20'] }],
        },
      })
    if (url.pathname === '/api') {
      const result = {
        ...sample(url.searchParams.get('period')),
        fetchedAt: Date.now(),
        serverNow: Date.now(),
        refreshAt: Date.now() + 300000,
        name: url.searchParams.get('name'),
      }
      // 실측과 소수점 단위의 전일 증감을 확인할 가상 스탯이다.
      result.records.forEach((r, i) => {
        r.attributes = { STR: 10000 + i, '크리티컬 데미지': 160 - i / 10 }
        r.specId = 'test'
      })
      result.records.at(-1).peer = {
        powerIndex: 120,
        coreIndex: null,
        date: '2025-02-01',
        count: 20,
        medianPower: 2000000,
        medianLevels: 100,
        levels: null,
      }
      result.records.at(-1).conversion = {
        converted: 45678,
        hexaConverted: null,
        count: 3,
      }
      // 주간은 진행 상황이 있는 스트림, 연간은 일반 JSON을 사용해 두 경로를 모두 검증한다.
      if (url.searchParams.get('period') === 'year')
        return route.fulfill({ json: result })
      return route.fulfill({
        contentType: 'application/x-ndjson',
        body: [
          { waiting: 1 },
          { completed: 1, total: 7, preview: result.records.at(-1) },
          { result },
        ]
          .map((event) => JSON.stringify(event) + '\n')
          .join(''),
      })
    }
    return route.fulfill({
      path: 'public/' + (url.pathname.slice(1) || 'index.html'),
    })
  })
  await p.goto('http://moments.test/')
  await p.fill('input', '테스트')
  await p.press('input', 'Enter')
  await p.waitForSelector('article:first-child')
  await p.waitForFunction(() => !loading && dest === 0)
  assert.match(await p.textContent('article:nth-child(7) small'), /조회 .*KST/)
  assert.equal(await p.locator('#preset').count(), 0)
  // 서버가 알려 준 남은 시간 동안 비활성화하고, 만료 후 클릭하면 오늘 카드로 간다.
  assert.ok(await p.isDisabled('#refresh'))
  assert.match(await p.innerText('#refresh'), /↻ 0[45]:/)
  await p.evaluate(() => {
    availableAt = Date.now() - 1
    updateRefresh()
  })
  await p.click('#refresh')
  await p.waitForFunction(() => !loading && dest === last - 1)
  assert.ok(await p.isDisabled('#refresh'))
  await p.evaluate(() => go(0, true))
  // 이전 보스 원본은 별도 클릭 없이 카드와 장비판에 같은 착용일로 나타난다.
  await p.waitForSelector('article:first-child .power b')
  const worn = await p.getAttribute('article:first-child', 'data-boss-date')
  assert.ok(
    worn &&
      (await p.innerText('article:first-child strong')).includes(
        worn + ' 착용',
      ),
  )
  assert.ok((await p.innerText('#gearDock')).includes(worn))
  assert.match(await p.innerText('article:first-child .power b'), /1억 534만/)
  await p.waitForSelector('article:first-child .portrait canvas')
  // 앞 장 한 장과 뒤쪽 카드들이 동시에 보이며, 아이템 창에서는 휠을 격리한다.
  assert.ok((await p.locator('article:visible').count()) >= 3)
  await p.click('#gearDock [data-slot="무기"]')
  assert.match(await p.innerText('#stats'), /에디셔널 잠재옵션/)
  assert.match(await p.innerText('#stats'), /공격력 \+828/)
  await p.mouse.wheel(0, 300)
  await p.waitForTimeout(120)
  assert.match(await p.innerText('#hint'), /1 \/ 7/)
  await shot('gear')
  await p.keyboard.press('Escape')
  await p.mouse.move(200, 300)
  // 영상에서 문제가 나타났던 한 칸의 궤적을 100등분한다. 과거로 옮겨 가는
  // 카드가 도중에 투명해지거나 한 번에 화면 반대편으로 이동하면 실패한다.
  const trace = await p.evaluate(() => {
    const copy = document.createElement('article')

    const sample = (step) => {
      // 실제 재생 위치를 변경하지 않고 지정된 궤적에서만 좌표를 얻는다.
      scene.placeCard(copy, 0, 0, step / 100, 7)
      return [
        new DOMMatrix(copy.style.transform).m41,
        Number(copy.style.opacity),
      ]
    }
    const forward = Array.from({ length: 101 }, (_, i) => sample(i))
    const backward = Array.from({ length: 101 }, (_, i) => sample(100 - i))

    return { forward, backward }
  })
  assert.deepEqual(trace.forward, trace.backward.reverse())
  assert.ok(
    trace.forward.every(
      ([x, opacity], i) =>
        opacity > 0.8 && (!i || Math.abs(x - trace.forward[i - 1][0]) < 60),
    ),
  )
  console.log('PASS  양방향 카드 궤적 연속성')
  await p.mouse.wheel(0, 200)
  await p.waitForTimeout(800)
  assert.match(await p.innerText('#hint'), /2 \/ 7/)
  // 다음 날은 새 보스 착용 기록이 있으므로 원본 값과 차이를 함께 보여 준다.
  assert.equal(
    await p.innerText('article:nth-child(2) .power b'),
    '1억 535만 5,200',
  )
  assert.match(
    await p.innerText('article:nth-child(2) .compare'),
    /넥슨 원본 · 장비 2번/,
  )
  await shot('scene')
  // 장비 옵션은 유지하고 성장 스탯 패널과 보정 입력란은 제거한다.
  assert.equal(await p.locator('.metricStrip,#metrics,.calibration').count(), 0)
  assert.match(await p.innerText('article:nth-child(2) strong'), /이전 대비/)
  console.log('PASS  프리셋과 전투력 표기')
  console.log('PASS  7일 일기와 휠 이동')
  await p.mouse.wheel(0, -200)
  await p.waitForFunction(() =>
    document.querySelector('#hint').textContent.startsWith('1 / 7'),
  )
  // 변경 없는 날은 강조 없이 한 장, 마지막 무기 강화는 두 장으로 표시한다.
  assert.equal(await p.locator('#gearDock .dailyChange').count(), 0)
  await p.click('#today')
  assert.match(await p.innerText('#hint'), /7 \/ 7/)
  await p.click('#openSpec')
  await p.waitForFunction(() =>
    document
      .querySelector('.conversionPanel:not(.peerPanel)')
      ?.textContent.includes('43,210'),
  )
  assert.match(await p.innerText('.peerPanel'), /코어 지수 105/)
  assert.match(await p.innerText('article:nth-child(7) .compare'), /45,678/)
  assert.match(await p.innerText('#specBody'), /10,006/)
  assert.match(await p.innerText('#specBody'), /-0.1%p/)
  // 외부 참고 점수는 별도 영역에만 나타나야 한다. 날짜가 다르면 이전 값도 제거한다.
  const reference = await p.evaluate(() => {
    const r = current.records.at(-1)
    return {
      name: current.name,
      world: r.world,
      job: r.job,
      date: r.bossDate || r.date,
      power: r.power,
      converted: 12345,
    }
  })
  const upload = async (x) =>
    p.locator('#spec input').setInputFiles({
      name: 'sample.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(x)),
    })
  await p.click('#spec summary')
  await upload(reference)
  await p.waitForSelector('.specRef .specGrid')
  assert.match(await p.innerText('.specRef'), /12,345/)
  await upload({ ...reference, date: '2000-01-01' })
  await p.waitForSelector('.specRef .specGrid', { state: 'detached' })
  await p.click('#spec [data-key=growth]')
  await p.waitForSelector('#specBody .specGroups')
  assert.match(await p.innerText('#specBody'), /테스트 심볼/)
  await p.click('#spec [data-key=gear]')
  await p.locator('#spec .specItem').first().click()
  await p.click('#details .dismiss')
  await p.click('#spec .specHead button')
  await p.click('#gearDock .dailyChange[data-slot="무기"]')
  assert.equal(await p.locator('#stats .gearColumn').count(), 2)
  assert.match(
    await p.innerText('#stats .gearColumn:first-child'),
    /이전 기록[\s\S]*공격력 [+]828/,
  )
  assert.match(
    await p.innerText('#stats .gearColumn:last-child'),
    /현재 기록[\s\S]*공격력 [+]843/,
  )
  await p.keyboard.press('Escape')
  // 상단 검색은 캐릭터별 설정을 분리하고 새 캐릭터의 첫 카드로 돌아간다.
  await p.fill('nav input', '새캐릭터')
  await p.press('nav input', 'Enter')
  await p.waitForSelector('article:first-child h2:text("새캐릭터")')
  assert.equal(await p.locator('#preset').count(), 0)
  console.log('PASS  일별 장비 비교와 상단 검색')
  // 결산 카드의 막대 수와 모바일 복귀 경로를 함께 검사한다.
  await p.click('[data-mode=year]')
  await p.waitForFunction(() => !loading && dest === 0 && last === 13)
  await p.click('#timeline button:last-child')
  await p.waitForFunction(
    () => document.querySelector('article:last-child').style.opacity === '1',
  )
  await shot('end')
  // 양쪽의 같은 부위를 한 번에 열어 강화 차이까지 확인한다.
  assert.equal(await p.locator('#gearDock .gearPanel').count(), 2)
  await p.click('#gearDock .gearPanel:first-child .changed[data-slot="무기"]')
  assert.equal(await p.locator('#stats .gearColumn').count(), 2)
  assert.match(
    await p.innerText('#stats .gearColumn:first-child'),
    /공격력 [+]828/,
  )
  assert.match(
    await p.innerText('#stats .gearColumn:last-child'),
    /공격력 [+]843/,
  )
  await shot('comparison')
  assert.equal(await p.locator('#stats .stars').count(), 2)
  assert.equal(await p.locator('#stats .summary .itemIcon').count(), 2)
  assert.equal(await p.locator('.diffRow').count(), 0)
  console.log('PASS  보스 착용일과 결산 원본 장비 비교')
  await p.keyboard.press('Escape')
  assert.equal(await p.locator('.chart i').count(), 13)
  assert.match(await p.innerText('#hint'), /처음부터/)
  console.log('PASS  1년 결산과 차트')
  await p.setViewportSize({ width: 390, height: 844 })
  assert.ok(
    await p.evaluate(() => {
      const box = document.querySelector('#filter').getBoundingClientRect()
      return box.left >= 0 && box.right <= innerWidth
    }),
  )
  // 모바일 결산의 스펙 탭이 가로로 잘리지 않는지 확인한다.
  await p.click('#openSpec')
  assert.ok(
    await p.locator('#spec').evaluate((el) => el.scrollWidth <= el.clientWidth),
  )
  await p.click('#spec .specHead button')
  // 목록에 변화 없는 반지들도 추가한다. 필터 적용으로 창이 작아져도 닫히면 안 된다.
  await p.evaluate(() => {
    for (const slot of [
      '반지1',
      '반지2',
      '반지3',
      '반지4',
      '모자',
      '망토',
      '장갑',
      '신발',
    ]) {
      const idx =
        current.catalogue.push({ item_name: slot, item_equipment_slot: slot }) -
        1
      for (const row of current.records)
        for (const set of row.sets) set.push(idx)
    }
    render(current, last)
  })
  await p.click('#openGear')
  assert.equal(await p.locator('#inventory .gearPanel').count(), 2)
  assert.equal(await p.locator('.pairRow:visible').count(), 9)
  await shot('mobile-compare')
  await p.click('.pairHeader button')
  assert.equal(await p.locator('.pairRow:visible').count(), 1)
  await p.click('.pairRow[data-slot="무기"]')
  assert.match(await p.innerText('.mobileSummary'), /828[\s\S]*843/)
  await p.click('.dateSwitch button:first-child')
  assert.match(await p.innerText('#stats'), /공격력 [+]828/)
  await shot('mobile-options')
  await p.click('.dateSwitch button:last-child')
  assert.match(await p.innerText('#stats'), /공격력 [+]843/)
  await p.click('#details .dismiss')
  await p.click('#inventory .dismiss')
  await shot('mobile')
  // 작은 화면에서는 목록과 상세가 겹쳐 열리고, 닫을 때 목록으로 돌아온다.
  await p.click('#prev')
  await p.click('#openGear')
  await p.click('#inventory [data-slot="무기"]')
  await p.click('#details .dismiss')
  assert.ok(await p.isVisible('#inventory'))
  await p.click('#inventory .dismiss')
  await shot('phone')
  // 실제 브라우저 터치 이벤트로 위·아래 이동과 장비 상세 스크롤 격리를 확인한다.
  const touch = await p.context().newCDPSession(p)
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true })
  async function swipePhone(from, to) {
    for (let i = 0; i <= 6; i++)
      await touch.send('Input.dispatchTouchEvent', {
        type: i ? 'touchMove' : 'touchStart',
        touchPoints: [{ x: 195, y: from + ((to - from) * i) / 6 }],
      })
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    })
  }
  await swipePhone(520, 340)
  await p.waitForFunction(() => dest === last)
  await swipePhone(340, 520)
  await p.waitForFunction(() => dest === last - 1)
  await p.click('#openGear')
  await p.click('#inventory [data-slot="무기"]')
  await swipePhone(540, 300)
  assert.ok(
    await p.evaluate(
      () => dest === last - 1 && document.querySelector('#details').open,
    ),
  )
  await p.click('#details .dismiss')
  await p.click('#inventory .dismiss')
  for (const [width, height] of [
    [320, 568],
    [375, 667],
    [430, 932],
    [390, 844],
  ]) {
    await p.setViewportSize({ width, height })
    assert.ok(
      await p.evaluate(() => {
        const rect = (s) => document.querySelector(s).getBoundingClientRect()
        return (
          rect('header').bottom <= rect('#tabs').top + 3 &&
          rect('#filter').left >= 0 &&
          rect('#filter').right <= innerWidth &&
          rect('#filter').bottom <= rect('#stage').top + 3
        )
      }),
      '모바일 조작부 간격 ' + width,
    )
  }
  console.log('PASS  입체 카드, 장비 옵션 및 모바일 목록')
  // 신규 캐릭터 결산에서 같은 장비를 두 번 비교하거나 가짜 변화량을 그리지 않는다.
  await p.evaluate(() => {
    const row = current.records.at(-1)
    render(
      { ...current, records: [row], shortHistory: true, createdDate: row.date },
      1,
    )
  })
  await p.waitForSelector('#inventory .gearPanel', { state: 'attached' })
  assert.equal(await p.locator('#inventory .gearPanel').count(), 1)
  assert.match(await p.textContent('article:last-child'), /첫 기록/)
  assert.equal(await p.locator('.chart').count(), 0)
  // 보스 기록의 반복 표시와 기록이 전혀 없는 경우 모두 가짜 증감·장비를 만들지 않는다.
  await p.evaluate(() => {
    const row = current.records[0]
    render({ ...current, records: [row, { ...row, date: '2099-01-01' }] }, 1)
  })
  assert.equal(await p.locator('.chart i').count(), 1)
  assert.doesNotMatch(
    await p.textContent('article:nth-child(2) strong'),
    /이전 대비/,
  )
  await p.evaluate(() => {
    const row = {
      ...current.records[0],
      bossDate: null,
      power: null,
      preset: null,
      sets: [[]],
      accessories: [],
    }
    render({ ...current, records: [row] }, 0)
  })
  assert.equal(await p.textContent('article:first-child .power b'), '—')
  assert.match(await p.textContent('#inventory'), /보스 장비가 없어요/)
  assert.equal(await p.locator('#inventory .slot').count(), 0)
  // 미착용 계산 카드는 원본이나 착용일로 오인하지 않도록 카드·장비·결산에 구분 표시한다.
  await p.evaluate(() => {
    const row = {
      ...current.records[0],
      power: 100000000,
      calculated: true,
      preset: 3,
      sets: [[0]],
    }
    render({ ...current, records: [row] }, 0)
  })
  assert.match(await p.textContent('article:first-child .power b'), /≈ 1억/)
  assert.match(await p.textContent('article:first-child strong'), /3번 · 추정/)
  assert.match(await p.textContent('#inventory'), /미착용 추정/)
  assert.match(await p.textContent('article:last-child'), /추정 1일 포함/)
  await p.click('#home')
  await p.fill('input', '')
  await shot('start')
  assert.ok(await p.isVisible('form'))
  assert.deepEqual(errors, [])
  console.log('PASS  모바일 화면과 홈 복귀')
} finally {
  await browser.close()
}
