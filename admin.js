// 운영 사이트는 서버 세션 쿠키, PC 전용 페이지는 실행할 때 발급한 임시 키를 사용한다.
const online = location.pathname.startsWith('/admin')
let expireTimer
// 비밀번호·세션을 브라우저 저장소에 기록하지 않는다. 서버에는 같은 출처에서만 POST한다.
function send(action, values) {
  return fetch('/admin/' + action, {
    method: 'POST',
    headers: { 'X-Moments-Admin': '1' },
    body: new URLSearchParams(values),
    redirect: 'error',
  })
}
const el = (id) => document.getElementById(id)
let token = '',
  offset = 0,
  filter = '',
  key = '',
  seq = 0
const number = (n) => (n == null ? '—' : Number(n).toLocaleString('ko-KR'))
const size = (n) =>
  n >= 1048576
    ? (n / 1048576).toFixed(1) + ' MiB'
    : Math.ceil(n / 1024) + ' KiB'
const stamp = (ms) =>
  new Date(Number(ms) + 32400000).toISOString().slice(5, 19).replace('T', ' ')
const labels = {
  input: '잘못된 입력',
  missing: '기록 없음',
  limit: '한도 초과',
  upstream: '넥슨 응답',
  config: '서버 설정',
  busy: '대기열 초과',
  db: '저장 실패',
  internal: '기타 오류',
}
// 닉네임과 월드명은 모두 텍스트로만 삽입한다.
function add(root, tag, text) {
  const node = document.createElement(tag)
  root.append(node)
  if (text != null) node.textContent = text
  return node
}
function line(id, values) {
  const tr = add(el(id), 'tr')
  // 작은 화면의 카드 제목과 넓은 화면의 표 제목은 같은 텍스트를 쓴다.
  const headings = el(id).closest('table').querySelectorAll('th')
  values.forEach((v, i) => {
    add(tr, 'td', v).dataset.label = headings[i]?.textContent || ''
  })
  return tr
}
function metric(label, value, note) {
  const box = add(el('stats'), 'div', label)
  box.className = 'stat'
  add(box, 'b', value)
  add(box, 'p', note)
}
function render(data) {
  el('login').hidden = true
  el('logout').hidden = el('dashboard').hidden = false
  el('source').textContent = data.production ? '운영 · Neon' : '개발 · 로컬'
  el('date').textContent =
    data.date + ' · ' + stamp(data.generated).slice(6) + ' KST'
  // 넥슨 조회 시각이 없는 과거 자료를 검색 직후의 실시간 수치로 오해하지 않도록 한다.
  el('summary').textContent =
    '유효 캐시 ' +
    number(data.cached) +
    '건 · ' +
    (data.recent.length
      ? '닉네임 검색으로 내역을 좁힐 수 있어요.'
      : '건별 기록이 아직 없습니다.')
  el('recent').replaceChildren()
  for (const r of data.recent)
    line('recent', [
      stamp(r.seen),
      r.nickname,
      r.fetched ? stamp(r.fetched) : r.day + ' 기록',
      r.level
        ? 'Lv. ' + r.level + ' / ' + (r.exp == null ? '—' : r.exp + '%')
        : '—',
      number(r.actual) +
        ' · ' +
        ({ boss: '보스', hunt: '사냥' }[r.role] || '미확인'),
      number(r.shown),
      r.calculated ? '추정' : r.source_day || '—',
    ])
  for (const id of ['people', 'history', 'counts', 'stats'])
    el(id).replaceChildren()
  const days = {}
  for (const row of data.counts)
    (days[row.day] ??= {})[row.event] = Number(row.hits)
  const now = days[data.date] || {}
  const errors = (d) =>
    Object.entries(d).filter(([k]) => k !== 'search' && k !== 'api')
  metric('오늘 검색', number(now.search || 0) + '회', '한국 시간 자정부터')
  metric(
    '넥슨 API',
    number(now.api || 0) + '회',
    data.limit
      ? '설정 한도 기준 잔여 약 ' +
          number(Math.max(0, data.limit - (now.api || 0))) +
          '회'
      : '일일 한도 미설정',
  )
  metric(
    '검색 오류',
    number(errors(now).reduce((n, [, v]) => n + v, 0)) + '건',
    '오늘 발생한 오류 합계',
  )
  metric(
    data.engine + ' 전체',
    size(data.bytes),
    '장비 ' +
      number(data.power.records) +
      '건 · ' +
      size(Number(data.power.bytes)),
  )
  key = data.key || ''
  for (const p of data.people) {
    const tr = line('people', [
      '',
      stamp(p.seen),
      number(p.searches),
      number(p.actual),
      p.estimate == null ? '—' : number(p.estimate) + ' (' + p.preset + '번)',
    ])
    const button = add(tr.firstChild, 'button', p.nickname)
    button.onclick = () => {
      key = p.character_key
      load()
    }
    if (key === p.character_key) tr.className = 'selected'
  }
  const active = data.people.find((p) => key === p.character_key)
  // 최근 검색일의 보스 실측 유무와 미착용 추정을 구별해 표시한다.
  const observed = data.records.some(
    (r) => r.day === active?.latest_day && r.boss != null,
  )
  const status = observed
    ? '보스 착용 확인'
    : active?.estimate != null
      ? '보스 추정'
      : '보스 판별 불가'
  el('title').textContent = active
    ? active.nickname + ' · 전투력 기록'
    : '검색 결과 없음'
  el('sub').textContent = active
    ? [active.world, active.job, '최근 기록 ' + active.latest_day, status]
        .filter(Boolean)
        .join(' · ')
    : '검색 후 닉네임이 표시됩니다.'
  // 인증된 관리 보고서에만 있는 값이다. 이전 버전에서 저장한 기록은 다음 검색 때 채워진다.
  const calculator = el('calculator')
  const results = JSON.parse(active?.calculator || 'null')
  calculator.textContent = results ? '' : '최근 계산 기록 없음'
  results?.forEach((entry, i) => {
    const p = document.createElement('p')
    const role = { boss: '보스', hunt: '사냥' }[entry.role] || '판별 불가'
    p.textContent = [
      i + 1 + '번',
      role,
      entry.actual ? '넥슨 원본' : '미착용 추정',
      entry.power == null ? '—' : number(entry.power),
      entry.date && entry.date + ' 착용 기반',
      // 장비와 네 지원 프리셋의 번호는 독립적이다. 미확인 항목은 대시로 표시한다.
      entry.support &&
        ['union', 'link', 'hyper', 'ability']
          .map(
            (k, i) =>
              ['유니온', '링크', '하이퍼', '어빌'][i] +
              ' ' +
              (entry.support[k] ?? '—'),
          )
          .join(' / '),
    ]
      .filter(Boolean)
      .join(' · ')
    calculator.append(p)
  })
  for (const r of data.records)
    line('history', [r.day, number(r.peak), number(r.boss)])
  el('page').textContent =
    number(data.total) + '명 · ' + (1 + offset / 25) + '페이지'
  el('prev').disabled = !offset
  el('next').disabled = offset + 25 >= data.total
  for (let i = 0; i < 7; i++) {
    const day = new Date(Date.parse(data.date) - 86400000 * i)
      .toISOString()
      .slice(0, 10)
    const d = days[day] || {}
    line('counts', [
      day,
      number(d.search || 0),
      number(d.api || 0),
      errors(d)
        .map(([k, v]) => (labels[k] || '기타') + ' ' + v + '건')
        .join(' · ') || '—',
    ])
  }
}
// 빠르게 여러 캐릭터를 눌러도 마지막으로 선택한 결과만 반영한다.
async function load() {
  const id = ++seq
  el('message').textContent = '보고서 조회 중…'
  try {
    const res = online
      ? await send('report', { name: filter, offset, key })
      : await fetch('/report', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token },
          body: new URLSearchParams({ name: filter, offset, key }),
        })
    if (id !== seq) return
    if (res.status === 401) {
      if (el('login').hidden) return location.reload()
      token = ''
      if (online) {
        el('message').textContent = ''
        return
      }
      el('message').textContent =
        '현재 실행 중인 관리자 터미널에서 접속 키를 확인하세요.'
      return
    }
    if (res.status === 400) {
      el('message').textContent = '닉네임은 한글·영문·숫자만 입력하세요.'
      return
    }
    if (!res.ok) throw Error()
    const data = await res.json()
    if (id === seq) {
      if (online) {
        // 30분이 지나면 조회 중이던 개인정보도 화면에서 지운다.
        clearTimeout(expireTimer)
        expireTimer = setTimeout(() => location.reload(), data.remaining)
      }
      render(data)
      el('message').textContent = ''
    }
  } catch {
    el('message').textContent = '관리자 서버와 DB 연결을 확인하세요.'
  }
}
el('login').onsubmit = async (e) => {
  e.preventDefault()
  const password = el('password').value.trim()
  el('password').value = ''
  if (!online) {
    token = password
    return load()
  }
  const button = el('login').querySelector('button')
  button.disabled = true
  ++seq
  el('message').textContent = '로그인 중…'
  try {
    const res = await send('login', { password })
    if (!res.ok) {
      el('message').textContent =
        res.status === 429
          ? '로그인 시도가 많아요. 5분 뒤 다시 시도하세요.'
          : '관리자 비밀번호를 확인하세요.'
      return
    }
    await load()
  } catch {
    el('message').textContent = '서버에 연결할 수 없습니다.'
  } finally {
    button.disabled = false
  }
}
el('logout').onclick = async () => {
  if (!online) return location.reload()
  // 통신이 끊겨도 기록부터 가린다. 서버에서 로그아웃을 확인할 때까지 재시도할 수 있다.
  ++seq
  el('dashboard').hidden = true
  try {
    const res = await send('logout', {})
    if (!res.ok) throw Error()
    location.reload()
  } catch {
    el('message').textContent =
      '서버 로그아웃을 완료하지 못했어요. 연결 후 다시 누르세요.'
  }
}
if (online) load()
el('search').onsubmit = (e) => {
  e.preventDefault()
  filter = el('filter').value.trim()
  offset = 0
  key = ''
  load()
}
el('next').onclick = () => {
  offset += 25
  load()
}
el('prev').onclick = () => {
  offset -= 25
  load()
}
el('refresh').onclick = load
// 뒤로가기로 복원된 화면은 세션을 다시 확인한다.
window.onpageshow = (e) => {
  if (e.persisted) location.reload()
}
