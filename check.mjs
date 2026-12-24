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
    if (url.pathname === '/api') {
      const result = {
        ...sample(url.searchParams.get('period')),
        fetchedAt: Date.now(),
        serverNow: Date.now(),
        refreshAt: Date.now() + 300000,
        name: url.searchParams.get('name'),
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
  assert.equal(await p.inputValue('#preset'), 'auto')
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
  // 과거의 고점과 관계없이 최신 장비에서 고른 번호를 모든 날짜에 적용한다.
  const ids = await p.evaluate(() => {
    const data = {
      catalogue: [
        { potential_option_1: '아이템 드롭률 +20%' },
        { potential_option_1: 'STR +12%' },
      ],
      records: [
        { preset: 1, sets: [[0], [0], [1], []], powers: [1000, 100, null] },
        { preset: 1, sets: [[0], [0], [1], []], powers: [200, 200, null] },
      ],
    }
    const same = presets.fixedPreset(data)
    data.records[1].powers = [200, null, null]
    const missing = presets.fixedPreset(data)
    data.records[1].powers = [201, 200, null]
    return [same, missing, presets.fixedPreset(data)]
  })
  // 사냥 잠재가 20%p 많은 1번은 전투력 추정이 살짝 높더라도 배제한다.
  assert.deepEqual(ids, [2, 2, 2])
  // 같은 이름의 반지라도 잠재가 다른 두 장비가 서로 다른 번호로 옮겨간 사례다.
  // 수동 번호는 항상 유지하며 자동 모드만 보스 세팅을 따라간다.
  const moved = await p.evaluate(() => {
    const catalogue = ['STR +12%', '아이템 드롭률 +20%'].map(
      (potential_option_1) => ({
        item_equipment_slot: '반지1',
        item_name: '반지',
        potential_option_1,
      }),
    )
    const data = {
      catalogue,
      records: [
        {
          preset: 1,
          power: 700,
          sets: [[1], [1], [0], []],
          powers: [700, 900, null],
        },
        {
          preset: 1,
          power: 950,
          sets: [[0], [0], [1], []],
          powers: [950, 710, null],
        },
      ],
    }
    return ['auto', '1', '0'].map((mode) =>
      presets.select(data, mode).rows.map((row) => row.power),
    )
  })
  assert.deepEqual(moved, [
    [900, 950],
    [700, 950],
    [700, 950],
  ])
  assert.ok(
    await p
      .locator('article:not(:last-child) strong')
      .evaluateAll((nodes) =>
        nodes.every((n) => n.textContent.includes('장비 1번')),
      ),
  )
  await p.selectOption('#preset', '0')
  assert.match(
    await p.innerText('article:nth-child(2) .power b'),
    /1억 535만 5,200/,
  )
  await p.selectOption('#preset', 'auto')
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
  // 둘째 날은 실제 착용한 2번보다 추정한 1번이 높아야 한다.
  assert.equal(
    await p.innerText('article:nth-child(2) .power b'),
    '1억 845만 5,200',
  )
  assert.match(await p.innerText('article:nth-child(2) strong'), /1번 · 추정/)
  await p.selectOption('#preset', '2')
  assert.equal(
    await p.innerText('article:nth-child(2) .power b'),
    '1억 535만 5,200',
  )
  await shot('scene')
  // 장비 옵션은 유지하고 성장 스탯 패널과 보정 입력란은 제거한다.
  assert.equal(await p.locator('.metricStrip,#metrics,.calibration').count(), 0)
  assert.match(await p.innerText('article:nth-child(2) strong'), /이전 대비/)
  await p.selectOption('#preset', 'auto')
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
  assert.equal(await p.inputValue('#preset'), 'auto')
  console.log('PASS  일별 장비 비교와 상단 검색')
  // 결산 카드의 막대 수와 모바일 복귀 경로를 함께 검사한다.
  await p.click('[data-mode=year]')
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
  console.log('PASS  프리셋 고정과 결산 원본 장비 비교')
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
  await p.click('#home')
  await p.fill('input', '')
  await shot('start')
  assert.ok(await p.isVisible('form'))
  assert.deepEqual(errors, [])
  console.log('PASS  모바일 화면과 홈 복귀')
} finally {
  await browser.close()
}
