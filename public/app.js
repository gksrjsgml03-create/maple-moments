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
async function start(period, requestedName = name) {
  const id = ++request
  loading = true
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
    render(data)
    notice(
      data.partial
        ? '넥슨 호출 한도에 도달해 ' +
            data.requestedCount +
            '개 중 ' +
            data.records.length +
            '개 기록만 표시해요.'
        : data.latestMissing
          ? '오늘 기록을 받지 못해 과거 기록만 표시해요.'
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
    if (id === request) loading = false
  }
}
function home() {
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
      : dest + 1 + ' / ' + last + '　스크롤로 다음 기록'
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
  lock = 0,
  y = 0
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
addEventListener('touchstart', (e) => (y = e.touches[0].clientY), {
  passive: true,
})
addEventListener('touchend', (e) => {
  const dy = y - e.changedTouches[0].clientY
  if (Math.abs(dy) > 40) go(dest + Math.sign(dy))
})
addEventListener('keydown', (e) => {
  if (e.target === searchInput || e.isComposing) return
  if (!active || modalOpen() || e.target === preset) return
  if (e.key === 'Escape') home()
  if (['ArrowDown', 'ArrowRight', 'PageDown'].includes(e.key)) go(dest + 1)
  if (['ArrowUp', 'ArrowLeft', 'PageUp'].includes(e.key)) go(dest - 1)
})
