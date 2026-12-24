// 검색과 이동을 조율한다. 전투력 선택 결과 rows 하나를 카드와 장비창이 공유한다.
const $ = (s) => document.querySelector(s)
const stage = $('#stage'),
  timeline = $('#timeline'),
  statusBox = $('#status'),
  dialog = $('dialog')

const scene = createScene(stage, $('body > canvas'))
bindSound($('#sound'), $('#wave'))
let rows = []
let mode = 'week',
  name = '',
  active = false,
  loading = false,
  request = 0,
  timer,
  dest = 0,
  last = 0

let current
const preset = $('#preset')
// 브라우저 시계가 서버와 달라도 응답 시점 기준 남은 초를 표시한다.
// 타이머는 버튼만 갱신한다. 시간이 끝나도 사용자가 누르기 전에는 조회하지 않는다.
const refresh = $('#refresh')
let availableAt = 0,
  refreshTimer
function updateRefresh() {
  clearTimeout(refreshTimer)
  const left = Math.max(0, Math.ceil((availableAt - Date.now()) / 1000))
  refresh.disabled = loading || left > 0
  const mmss = [Math.floor(left / 60), left % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
  refresh.textContent = loading
    ? '↻ 조회 중'
    : left
      ? '↻ ' + mmss
      : '↻ 새로고침'
  refresh.title =
    (current?.fetchedAt
      ? '넥슨 조회 ' +
        new Date(current.fetchedAt).toLocaleTimeString('ko-KR', {
          timeZone: 'Asia/Seoul',
        }) +
        ' · '
      : '') + (left ? mmss + ' 후 갱신 가능' : '오늘 전투력과 장비 다시 조회')
  if (active && left)
    refreshTimer = setTimeout(
      updateRefresh,
      Math.min(1000, availableAt - Date.now()),
    )
}
refresh.onclick = () => {
  if (!refresh.disabled && active) start(mode, name, true)
}
document.addEventListener('visibilitychange', () => {
  if (active && !document.hidden) updateRefresh()
})

// 날짜를 그대로 유지하고 선택한 장비로 한 번만 다시 그린다.
preset.onchange = () => render(current, dest)
function notice(msg, delay = 5000) {
  clearTimeout(timer)
  statusBox.hidden = !msg
  statusBox.textContent = msg
  if (delay) timer = setTimeout(() => (statusBox.hidden = true), delay)
}
let pendingSearch
// 늦게 도착한 예전 검색이 새 화면을 덮지 않도록 요청 번호를 확인한다.
async function start(period, requestedName = name, refreshToday = false) {
  const id = ++request
  loading = true
  updateRefresh()
  notice('성장 기록과 장비 프리셋을 조회하고 있어요…', 0)
  try {
    if (location.protocol === 'file:')
      throw Error('실제 조회는 API 키 설정 후 로컬 서버에서 이용해 주세요.')
    pendingSearch = new AbortController()
    let preview = ''
    const data = await fetchHistory(
      requestedName,
      period,
      (event) => {
        if (id !== request) return
        if (event.waiting)
          return notice('검색 대기 중 · 대기 순서 ' + event.waiting + '번째', 0)
        // 미리보기에서도 사냥 장비를 배제한다. 과거 실측값을 찾으면 근거 날짜를 갱신한다.
        const r = event.preview
        if (r)
          preview =
            r.name +
            '  Lv. ' +
            r.level +
            ' · ' +
            r.date +
            (r.power != null
              ? (r.source === 'boss'
                  ? '\n보스 착용 최고 · '
                  : r.fallback
                    ? '\n실제 착용 · '
                    : '\n보스 ' + r.selected + '번 · ') +
                (r.reference
                  ? r.reference.date.slice(5) + ' 착용 기반 추정'
                  : r.estimated
                    ? '장비 추정'
                    : '넥슨 원본') +
                '\n' +
                r.power.toLocaleString('ko-KR')
              : '\n보스 세팅 확인 불가') +
            '\n'
        notice(
          preview +
            '기록 불러오는 중  ' +
            event.completed +
            ' / ' +
            event.total,
          0,
        )
        const progress = document.createElement('progress')
        progress.max = event.total
        progress.value = event.completed
        statusBox.append(progress)
      },
      pendingSearch.signal,
    )
    if (id !== request) return
    if (data?.error) throw Error(data.error)
    // 성공한 검색만 화면의 기준으로 삼는다. 실패하면 기존 캐릭터와 기간을 유지한다.
    if (!active || name !== requestedName) preset.value = 'auto'
    name = requestedName
    mode = period
    availableAt =
      Date.now() + Math.max(0, (data.refreshAt ?? 0) - (data.serverNow ?? 0))
    // 갱신 후 오늘로 이동하되 사용자가 선택한 최고 기록·실제 착용 구분은 유지한다.
    render(data, refreshToday ? data.records.length - 1 : 0)
    notice(
      data.partial
        ? '넥슨 호출 한도에 도달해 ' +
            data.requestedCount +
            '개 중 ' +
            data.records.length +
            '개 기록만 표시해요.'
        : data.latestMissing
          ? '오늘 기록을 받지 못해 과거 기록만 표시해요.'
          : refreshToday
            ? !data.fetchedAt
              ? '오늘 전투력이나 장비가 누락됐어요. 잠시 후 다시 시도해 주세요.'
              : preset.value === '0'
                ? '오늘 실제 착용 기록을 확인했어요.'
                : '오늘 기록을 확인했어요. 최신 장비는 ‘실제 착용’에서 확인하세요.'
            : data.shortHistory
              ? '캐릭터 생성일 ' +
                data.createdDate +
                '부터 ' +
                data.records.length +
                '개 기록을 표시해요.'
              : '',
    )
  } catch (e) {
    if (id === request) notice(e.message)
  } finally {
    if (id === request) {
      loading = false
      updateRefresh()
    }
  }
}
function home() {
  clearTimeout(refreshTimer)
  availableAt = 0
  pendingSearch?.abort()
  request++
  active = loading = false
  dest = 0
  scene.move(0, true)
  current = null
  rows = []
  timeline.replaceChildren()
  notice('')
  $('section').hidden = true
  $('main').append(searchForm)
  searchInput.placeholder = '캐릭터 닉네임을 입력하세요'
  $('main').hidden = false
  document.body.classList.remove('play')
  stage.replaceChildren()
}
$('#home').onclick = home
$('#help').onclick = () => dialog.showModal()
$('#close').onclick = () => dialog.close()
dialog.onclick = (e) => {
  if (e.target === dialog && e.clientX < dialog.offsetLeft) dialog.close()
}
// 홈과 기록 화면에서 같은 검색창을 옮겨 쓰면 입력 제한과 제출 처리가 일치한다.
const searchForm = $('main form')
const searchInput = searchForm.querySelector('input')
searchForm.onsubmit = (e) => {
  e.preventDefault()
  if (loading) return
  const nickname = searchInput.value.trim()
  if (!nickname) return notice('닉네임을 입력해 주세요.')
  searchInput.blur()
  start(active ? mode : 'week', nickname)
}
document.querySelectorAll('[data-mode]').forEach(
  (b) =>
    (b.onclick = () => {
      if (!loading && b.dataset.mode !== mode) start(b.dataset.mode)
    }),
)

function render(data, index = 0) {
  current = data
  const selection = presets.select(data, preset.value)
  rows = selection.rows
  last = rows.length
  preset.options[0].textContent =
    rows.at(-1)?.source === 'boss'
      ? '자동 · 보스 최고'
      : rows.at(-1)?.fallback
        ? '자동 · 실제 착용'
        : rows.some((row) => row.tracked)
          ? '보스 · 세팅 추적'
          : selection.fixedId
            ? '보스 자동 · ' + selection.fixedId + '번'
            : '자동 · 실제 착용'
  document
    .querySelectorAll('[data-mode]')
    .forEach((b) => b.classList.toggle('active', b.dataset.mode === mode))

  renderCards({ data, rows, stage, timeline, onSelect: go })
  // 처음부터 보는 흐름을 유지하면서 마지막 일자 카드로 바로 이동할 수 있다.
  $('#today').disabled = !rows.at(-1)?.live
  if (!active) $('#sound').before(searchForm)
  searchInput.placeholder = '닉네임 검색'
  if (loading) searchInput.value = ''
  active = true
  document.body.classList.add('play')
  $('main').hidden = true
  $('section').hidden = false
  go(index, true)
}

// 상세창의 스크롤이나 Esc가 뒤쪽 날짜까지 바꾸지 않도록 모든 대화상자를 확인한다.
const modalOpen = () => !!document.querySelector('dialog[open]')
function go(n, immediate = false) {
  // 검색 도중 도움말을 열어도 새 결과의 첫 장비창과 진행 위치는 초기화한다.
  if (!active || (!immediate && modalOpen())) return
  const previous = dest
  dest = Math.max(0, Math.min(n, last))

  // 첫날·결산에서 바깥으로 더 스크롤해도 장비가 다시 나타나는 효과를 반복하지 않는다.
  if (previous === dest && !immediate) return
  scene.move(dest, immediate)
  gearUI.update({
    row: rows[dest],
    catalogue: current.catalogue,
    first: rows[0],
    last: rows.at(-1),
    previous: dest > 0 && dest < last ? rows[dest - 1] : null,
  })
  ;[...timeline.children].forEach((b, i) =>
    b.classList.toggle('seen', i <= dest),
  )
  $('#hint').textContent =
    dest === last
      ? '처음부터 다시 보기'
      : dest +
        1 +
        ' / ' +
        last +
        (matchMedia('(pointer: coarse)').matches
          ? '　위로 밀어 다음 기록'
          : '　스크롤로 다음 기록')
  $('#next').textContent = dest === last ? '↻' : '↓'
  if (current.partial)
    $('#hint').textContent =
      '일부 기록 · ' + (dest === last ? '결산' : dest + 1 + ' / ' + last)
  else if (current.shortHistory)
    $('#hint').textContent =
      '생성일 이후 · ' + (dest === last ? '결산' : dest + 1 + ' / ' + last)
  $('#prev').disabled = !dest
}
$('#next').onclick = () => go(dest === last ? 0 : dest + 1)
$('#today').onclick = () => go(last - 1, true)
$('#prev').onclick = () => go(dest - 1)
// 터치패드의 짧은 연속 신호를 한 장 이동으로 묶는다.
let wheel = 0,
  lock = 0
addEventListener(
  'wheel',
  (e) => {
    if (
      e.target === preset ||
      !active ||
      modalOpen() ||
      e.ctrlKey ||
      performance.now() < lock
    )
      return
    wheel += e.deltaY * (e.deltaMode ? 35 : 1)
    if (Math.abs(wheel) > 32) {
      go(dest + Math.sign(wheel))
      wheel = 0
      lock = performance.now() + 320
    }
  },
  { passive: true },
)
// 카드 영역에서 시작한 한 손가락 세로 동작만 추적한다. 입력창·장비창의
// 스크롤과 두 손가락 확대는 카드 전환과 분리한다.
let swipe = null
function cancelSwipe() {
  swipe = null
  scene.release()
}
stage.addEventListener(
  'touchstart',
  (e) => {
    if (e.touches.length !== 1 || loading || modalOpen()) return cancelSwipe()
    const { clientX: x, clientY: y } = e.touches[0]
    swipe = { x, y, at: e.timeStamp, origin: dest, vertical: false }
  },
  { passive: true },
)
stage.addEventListener(
  'touchmove',
  (e) => {
    if (!swipe) return
    if (
      e.touches.length !== 1 ||
      modalOpen() ||
      loading ||
      dest !== swipe.origin
    )
      return cancelSwipe()
    const dy = swipe.y - e.touches[0].clientY,
      dx = swipe.x - e.touches[0].clientX
    if (!swipe.vertical) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 9) return
      if (Math.abs(dx) > Math.abs(dy)) return cancelSwipe()
      swipe.vertical = true
    }
    // 화면 높이의 36%를 밀면 한 장이 이동한다. 첫 장과 마지막 장에서 더 넘어가지 않는다.
    const step = Math.max(
      -1,
      Math.min(1, dy / Math.max(160, innerHeight * 0.36)),
    )
    scene.drag(Math.max(0, Math.min(last, dest + step)))
  },
  { passive: true },
)
stage.addEventListener(
  'touchend',
  (e) => {
    const start = swipe
    cancelSwipe()
    if (
      !start ||
      e.touches.length ||
      start.origin !== dest ||
      loading ||
      modalOpen()
    )
      return
    const dy = start.y - e.changedTouches[0].clientY
    const dx = start.x - e.changedTouches[0].clientX
    if (Math.abs(dx) > Math.abs(dy)) return
    // 짧은 튕김과 천천히 끌기를 구분하고, 작은 흔들림은 원래 카드로 되돌린다.
    const distance = Math.abs(dy)
    if (
      distance >= Math.min(68, innerHeight * 0.08) ||
      (distance >= 24 && distance / Math.max(1, e.timeStamp - start.at) > 0.45)
    ) {
      if (e.cancelable) e.preventDefault()
      go(dest + Math.sign(dy))
    }
  },
  { passive: false },
)
stage.addEventListener('touchcancel', cancelSwipe)
addEventListener('resize', cancelSwipe)
addEventListener('keydown', (e) => {
  if (e.target === searchInput || e.isComposing) return
  if (!active || modalOpen() || e.target === preset) return
  if (e.key === 'Escape') home()
  if (['ArrowDown', 'ArrowRight', 'PageDown'].includes(e.key)) go(dest + 1)
  if (['ArrowUp', 'ArrowLeft', 'PageUp'].includes(e.key)) go(dest - 1)
})
