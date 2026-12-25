// 카드 전용 표시 계층. 서버에서 받은 보스 착용일과 카드 날짜를 구분해 표시한다.
const renderCards = (() => {
  // 만 단위로 나누고 빈 단위는 건너뛴다. 0과 데이터 없음은 다르게 표시한다.
  function fmt(n) {
    if (!Number.isFinite(n)) return '—'
    if (!n) return '0'
    const parts = []
    let v = Math.abs(n)
    for (const unit of ['', '만', '억', '조']) {
      if (v % 10000) parts.unshift((v % 10000).toLocaleString('ko-KR') + unit)
      v = Math.floor(v / 10000)
    }
    return (n < 0 ? '−' : '') + parts.join(' ')
  }

  const signed = (n) => (n > 0 ? '+' : '') + fmt(n)

  // 서버가 알려준 불투명 영역을 캔버스에 맞춰 보여준다. 원본의 투명 여백 때문에
  // 캐릭터가 작아지는 문제가 없다. 다른 날짜의 외형으로 조용히 교체하지 않는다.
  async function displayAvatar(box, url) {
    const image = new Image()
    try {
      let bounds
      if (url?.startsWith('/portrait/')) {
        const result = await fetch(url).then((r) => r.json())
        if (!result) throw Error()
        image.src = result.src
        bounds = result.bounds
      } else if (url) image.src = url
      else throw Error()
      await image.decode()
      const view = document.createElement('canvas')
      const area = bounds || [0, 0, image.naturalWidth, image.naturalHeight]
      view.width = area[2]
      view.height = area[3]
      view
        .getContext('2d')
        .drawImage(image, ...area, 0, 0, view.width, view.height)
      box.replaceChildren(view)
    } catch {
      box.textContent = '해당 날짜의 코디를 불러오지 못했어요'
    }
  }

  // 기록과 결산은 같은 계산 결과를 사용해야 마지막 변화량과 날짜별 수치가 일치한다.

  return function renderCards({ data, rows, stage, timeline, onSelect }) {
    const last = rows.length
    const first = rows[0],
      end = rows.at(-1)
    // 여러 카드에서 같은 착용일을 재사용해도 결산은 해당 원본을 한 번만 센다.
    // 계산값은 카드 날짜 기준이다. 실측 기록 수와 구분하고 차트에도 출처를 남긴다.
    const dayOf = (r) => (r.calculated ? r.date : r.bossDate)
    const valid = [
      ...new Map(
        rows
          .filter((r) => dayOf(r) && Number.isFinite(r.power))
          .map((r) => [dayOf(r), r]),
      ).values(),
    ]
    const computed = valid.filter((r) => r.calculated).length
    const total =
      valid.length > 1
        ? signed(valid.at(-1).power - valid[0].power)
        : '비교 기록 부족'
    stage.replaceChildren()
    timeline.replaceChildren()
    const powers = valid.map((r) => r.power)
    const min = Math.min(...powers),
      range = Math.max(...powers) - min || 1
    const bars = valid
      .map(
        (r) =>
          '<i title="' +
          dayOf(r) +
          (r.calculated ? ' 추정' : ' 착용') +
          ' · ' +
          fmt(r.power) +
          '" style="height:' +
          (r.power == null ? 0 : 12 + (88 * (r.power - min)) / range) +
          '%"></i>',
      )
      .join('')
    for (let i = 0; i <= last; i++) {
      const card = document.createElement('article'),
        dot = document.createElement('button')
      const r = rows[i] || end,
        prev = rows[i - 1],
        final = i === last
      // 조회 완료 시각은 넥슨의 게임 내 갱신 시각이나 이전 보스 장비의 착용 시각과 다르다.
      const checked =
        r.live && data.fetchedAt
          ? ' · ' +
            new Date(data.fetchedAt + 9 * 3600000).toISOString().slice(11, 16) +
            ' 조회 (KST)'
          : ''
      const label = final
        ? data.partial
          ? '일부 기록 결산'
          : '성장 결산'
        : (r.live ? '오늘 · ' : '') + r.date.replaceAll('-', ' . ') + checked
      // 날짜가 같으면 새로운 실측이 없으므로 '이전 대비 0'도 생략한다.
      const diff =
        prev && dayOf(r) && dayOf(prev) && dayOf(r) !== dayOf(prev)
          ? signed(r.power - prev.power)
          : ''
      const info = r.calculated
        ? '보스 프리셋 ' + r.preset + '번 · 추정'
        : r.bossDate
          ? (r.currentBoss
              ? '현재 보스'
              : r.bossDate === r.date
                ? '당일 보스 최고'
                : '최근 보스') +
            ' · ' +
            r.bossDate +
            ' 착용'
          : '보스 착용 기록 없음'
      const caption =
        info +
        (diff ? ' <span class="powerDelta">이전 대비 ' + diff + '</span>' : '')
      const comparison =
        '<span class="winner">' +
        (r.calculated
          ? r.referenceDate
            ? r.referenceDate + ' 보스 착용 기반 계산'
            : '장비 옵션 기반 계산 · 실제와 다를 수 있어요'
          : r.bossDate
            ? '넥슨 원본' + (r.preset ? ' · 장비 ' + r.preset + '번' : '')
            : '보스 세팅으로 조회하면 기록이 남아요') +
        '</span>'
      if (!final) {
        card.dataset.bossDate = r.bossDate || ''
        card.dataset.calculated = String(!!r.calculated)
      }
      card.innerHTML =
        '<small>' +
        label +
        '</small>' +
        (final
          ? '<h2></h2><p>' +
            first.date +
            '  ~  ' +
            end.date +
            '</p><b>Lv. ' +
            first.level +
            ' → ' +
            end.level +
            '</b><div class="chart">' +
            bars +
            '</div><strong>' +
            (computed ? '예상 전투력 변화 ' : '전투력 변화 ') +
            total +
            '</strong><small>' +
            '보스 실측 ' +
            (valid.length - computed) +
            '일' +
            (computed ? ' · 추정 ' + computed + '일 포함' : '') +
            '</small>'
          : '<div class="portrait">코디 불러오는 중</div><h2></h2><p></p><div class="xp"><b>Lv. ' +
            r.level +
            '</b><span>EXP ' +
            (r.exp == null ? '—' : Number(r.exp).toFixed(2) + '%') +
            '</span><meter min="0" max="100" value="' +
            Number(r.exp) +
            '"></meter></div><div class="power"><span>' +
            (r.calculated ? '예상 보스 전투력' : '보스 전투력') +
            '</span><b>' +
            (r.calculated ? '≈ ' : '') +
            fmt(r.power) +
            '</b></div><strong>' +
            caption +
            '</strong><div class="compare">' +
            comparison +
            '</div>')
      card.querySelector('h2').textContent =
        data.name + (final ? '의 성장 기록' : '')
      // 하루치만 있으면 같은 날끼리 빼거나 장비를 두 번 표시하지 않는다.
      if (final && rows.length === 1) {
        card.querySelector('p').textContent = first.date + ' · 첫 기록'
        card.querySelector('b').textContent = 'Lv. ' + first.level
        card.querySelector('.chart').remove()
        card.querySelector('strong').textContent =
          '기록이 이틀 이상 쌓이면 변화를 비교해요.'
      }
      // 보스 원본과 계산값이 모두 없으면 빈 그래프나 변화량 대신 이유를 안내한다.
      if (final && !valid.length) {
        card.querySelector('.chart')?.remove()
        card.querySelector('strong').textContent =
          '아직 보스 착용 기록이 없어요.'
      }
      if (!final) {
        displayAvatar(card.querySelector('.portrait'), r.avatar)
        card.querySelector('p').textContent =
          (r.world || data.world) + '  ·  ' + (r.job || data.job)
      }
      dot.ariaLabel = label
      dot.onclick = () => onSelect(i)
      card.onclick = () => onSelect(i)
      timeline.append(dot)
      stage.append(card)
    }
  }
})()
