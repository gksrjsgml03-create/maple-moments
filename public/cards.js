// 카드 전용 표시 계층. 프리셋 선택과 화면 이동은 호출자가 담당한다.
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
    const valid = rows.filter((r) => Number.isFinite(r.power))
    const total =
      rows.length > 1 && first.power != null && end.power != null
        ? signed(end.power - first.power)
        : '비교 기록 부족'

    stage.replaceChildren()
    timeline.replaceChildren()
    const powers = rows.map((r) => r.power).filter(Number.isFinite)
    const min = Math.min(...powers),
      range = Math.max(...powers) - min || 1
    const bars = rows
      .map(
        (r) =>
          '<i title="' +
          r.date +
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
      const label = final
        ? data.partial
          ? '일부 기록 결산'
          : '성장 결산'
        : (r.live ? '오늘 · ' : '') + r.date.replaceAll('-', ' . ')
      const diff =
        r.power != null && prev?.power != null
          ? signed(r.power - prev.power)
          : ''
      // 용도는 장비로 추론한 분류이고 수치는 항상 넥슨 원본이다.
      const roleName = (role) =>
        ({ boss: '보스', hunt: '사냥' })[role] || '판별 불가'
      const info =
        r.source === 'boss'
          ? '보스 착용 최고'
          : (r.source === 'all' ? '일일 최고' : '실제 착용') +
            ' · ' +
            roleName(r.role)
      const caption = !r.actual
        ? '미착용 · 전투력 미제공'
        : info +
          (r.selected ? ' ' + r.selected + '번' : '') +
          (r.power == null ? ' · 기록 없음' : ' · 넥슨 원본') +
          (diff
            ? ' <span class="powerDelta">이전 대비 ' + diff + '</span>'
            : '')
      // 최고 기록의 다른 프리셋은 같은 시점의 목록이 아니므로 나란히 표시하지 않는다.
      const comparison = r.source
        ? '<span class="winner">당시 착용 장비</span>'
        : [1, 2, 3]
            .map(
              (n) =>
                '<span class="' +
                (r.selected === n ? 'winner' : '') +
                '">' +
                n +
                '번 ' +
                (r.sets[n]?.length || (n === r.preset && r.sets[0]?.length)
                  ? roleName(r.roles?.[n - 1])
                  : '—') +
                '</span>',
            )
            .join('')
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
            '</div><strong>전투력 변화 ' +
            total +
            '</strong><small>' +
            (rows.some((x) => x.fallback) ? '실제 착용 대체 포함 · ' : '') +
            '전투력 기록 ' +
            valid.length +
            '회 / ' +
            last +
            '회</small>'
          : '<div class="portrait">코디 불러오는 중</div><h2></h2><p></p><div class="xp"><b>Lv. ' +
            r.level +
            '</b><span>EXP ' +
            (r.exp == null ? '—' : Number(r.exp).toFixed(2) + '%') +
            '</span><meter min="0" max="100" value="' +
            Number(r.exp) +
            '"></meter></div><div class="power"><span>' +
            '전투력' +
            '</span><b>' +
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
