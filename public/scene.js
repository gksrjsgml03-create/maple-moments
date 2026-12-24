// 카드의 실제 위치와 배경 입자 수명은 이 모듈에서 관리한다.
// 외부에서는 원하는 카드 번호와 즉시 이동할지 여부만 전달한다.
function createScene(stage, canvas) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  let position = 0,
    dragging = false,
    dest = 0,
    arrived = -Infinity
  const ctx = canvas.getContext('2d')
  let w,
    h,
    then = 0
  function resize() {
    w = canvas.width = innerWidth
    h = canvas.height = innerHeight
  }
  resize()
  addEventListener('resize', resize)
  const leaf = new Image()
  leaf.src = 'leaf.svg'
  const particles = Array.from({ length: 380 }, () => [
    Math.random(),
    Math.random(),
    Math.random(),
  ])
  // 화면 중심을 카메라로 생각한다. 다음 카드들은 왼쪽 아래에서 대기하고,
  // 지나간 카드는 확대되며 위로 향한 뒤 왼쪽 위의 과거 기록까지 한 궤적으로 이동한다.
  // CSS 원근 거리 900px에 맞춰 x, y 좌표를 보정하면 화면 크기와 관계없이
  // 의도한 지점에 카드가 떠 있고, z값은 카드의 크기와 왜곡을 결정한다.
  function placeCard(card, i, t, position, last) {
    const d = i - position,
      a = Math.abs(d)
    const narrow = w <= 1030 || h <= 560
    const side = narrow ? w * 0.43 : w * 0.285
    const drift = reduced ? 0 : Math.sin(t * 1.12 + i * 2.7) * 7
    let x = 0,
      y = 0,
      z = 0,
      tilt = 0,
      opacity = 1
    card.setAttribute('aria-hidden', i !== dest)
    card.style.visibility = a >= 4 ? 'hidden' : 'visible'
    if (a >= 4) return
    // 좌상단과 좌하단에 각각 과거/미래를 배치한다. 서로 겹치는 지점에서
    // z-index만 뒤바뀌는 현상을 막기 위해 두 줄의 높이를 분리한다.
    const past = d < 0
    const k = Math.min(1, a)
    const depth = Math.max(0, a - 1)
    const arc = past ? Math.sin(Math.PI * k) ** 2 : 0
    const reach = 1 + 0.46 * (1 - Math.exp(-depth * 1.6))
    x = (narrow && past ? 1 : -1) * side * k * reach
    y =
      (past ? -1 : 1) * h * (0.187 * k + 0.09 * (1 - Math.exp(-depth * 2))) +
      drift * k
    z = -(narrow ? 660 : 480) * k - depth * 460
    tilt = (past ? 1 : -1) * (k * 8 + depth * 3)
    opacity = (1 - 0.12 * k - 0.2 * depth) * Math.min(1, 4 - a)
    // 한 장이 카메라를 스칠 때만 깊이를 앞으로 당긴다. 양 끝에서 보정량은 0이다.
    // 방향을 바꿔도 같은 위치에서 그대로 되짚으므로 카드가 사라졌다 다시 뜨지 않는다.
    z += arc * 410
    // 중앙으로 들어오는 다음 장과 앞뒤 순서가 바뀔 무렵 서로 떨어져 있도록
    // 지나가는 카드를 바깥으로 살짝 더 보낸다. 끝점에서는 보정이 사라진다.
    x += (narrow ? 1 : -1) * side * arc * k * 0.9
    y -= arc * h * 0.29
    tilt -= arc * 8
    if (!past && position < 1)
      y -= h * 0.41 * Math.min(1, depth) * (1 - position)
    // 결산에서 첫날 장비가 차지할 자리를 직전 카드가 서서히 비워 준다.
    if (i !== last)
      opacity *= Math.min(1, Math.max(0, (last - position) * 1.45))
    const scale = 1 - z / 900
    const yaw = Math.min(1, a) * (d < 0 ? -24 : 24)
    card.style.transform =
      'translate3d(' +
      x * scale +
      'px,' +
      y * scale +
      'px,' +
      z +
      'px) rotateY(' +
      yaw +
      'deg) rotateZ(' +
      tilt +
      'deg)'
    card.style.opacity = opacity
    // 이동 중 앞 카드는 다음 카드와 겹치는 구간을 지나고 나서 뒤로 보낸다.
    card.style.zIndex = 200 + Math.round((z + (past ? 150 * k : 0)) / 12)
    card.style.pointerEvents =
      a > 0.85 && opacity > 0.25 && dest !== last ? 'auto' : 'none'
  }
  function frame(now) {
    const last = stage.children.length - 1
    const active = last >= 0
    requestAnimationFrame(frame)
    const dt = Math.min(50, now - then)
    then = now
    const t = reduced ? 0 : now * 0.001
    ctx.clearRect(0, 0, w, h)
    if (active) {
      // 프레임이 밀려도 한 번에 카드 궤적을 크게 건너뛰지 않도록 이동 폭을 제한한다.
      const gap = dest - position
      const step = gap * (1 - Math.exp(-dt / 148))
      // 진행 막대로 여러 장을 건너뛰는 경우에만 먼 구간을 빠르게 통과한다.
      const limit = (Math.max(1, Math.abs(gap) ** 2) * dt) / 440
      // 드래그 중에는 자동 정렬을 멈춰 손끝에서 카드가 떨리지 않게 한다.
      if (!dragging)
        position += reduced ? gap : Math.min(limit, Math.max(-limit, step))
      if (Math.abs(dest - position) < 0.001) position = dest
      ;[...stage.children].forEach((card, i) =>
        placeCard(card, i, t, position, last),
      )
    }
    // 스크롤 속도가 빠를 때 별이 바깥으로 길게 뻗는다. 정지 시에는 잔잔하게 회전한다.
    const speed = reduced ? 0 : Math.min(1, Math.abs(position - dest) * 2)
    const cx = w / 2,
      cy = h * 0.51
    const radius = Math.min(w * 0.46, h * 0.455)
    const gold = active && dest === last
    const hue = gold ? 37 : 216 + Math.sin(position * 0.92) * 32
    ctx.save()
    ctx.translate(cx, cy)
    ctx.globalCompositeOperation = 'lighter'
    if (active) {
      // 카드 뒤에서 빛이 고리 모양으로 퍼지게 한다. 결산은 더 느린 금빛 파동이다.
      const progress = (now - arrived) / (gold ? 1450 : 750)
      if (progress < 1) {
        ctx.save()
        const edge = radius * (0.35 + 1.6 * (1 - (1 - progress) ** 3))
        const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, edge)
        const color = gold ? '255,178,58' : '113,183,255'
        glow.addColorStop(0, 'transparent')
        glow.addColorStop(0.72, 'rgba(' + color + ',.18)')
        glow.addColorStop(0.92, 'rgba(' + color + ',.62)')
        glow.addColorStop(1, 'transparent')
        ctx.globalAlpha = (1 - progress) ** 1.5
        ctx.fillStyle = glow
        ctx.fillRect(-edge, -edge, edge * 2, edge * 2)
        ctx.restore()
      }
      // 날짜가 바뀌면 천구의 눈금과 별 궤도가 서로 다른 속도로 회전한다.
      for (let ring = 0; ring < 3; ring++) {
        ctx.save()
        ctx.rotate(
          t * (ring % 2 ? -0.04 : 0.06) + position * (ring % 2 ? -0.5 : 0.7),
        )
        const r = radius * (1 + ring * 0.13 + speed * 0.18)
        ctx.strokeStyle = ring === 1 ? '#ffce7c66' : '#91caff45'
        ctx.lineWidth = 1
        ctx.setLineDash(ring === 1 ? [1, 6] : [])
        ctx.beginPath()
        ctx.arc(0, 0, r, 0, Math.PI * 2)
        ctx.stroke()
        ctx.setLineDash([])
        for (let j = 0; j < 72; j++) {
          ctx.rotate(Math.PI / 36)
          ctx.fillStyle = j % 6 ? '#a9cbff55' : '#ffde93cc'
          ctx.fillRect(r - 3, 0, j % 6 ? 5 : 13, 1)
          if (j % 12 === 0) {
            ctx.shadowColor = '#ffba4b'
            ctx.shadowBlur = 14
            ctx.fillRect(r - 2, -3, 6, 6)
            ctx.shadowBlur = 0
          }
        }
        ctx.restore()
      }
    }
    particles.forEach(([u, v, r], i) => {
      const angle = u * Math.PI * 2 + t * 0.035 + position * 0.13
      const depth = (v + t * 0.038 + position * 0.23) % 1
      const distance = depth * Math.hypot(w, h) * 0.62
      const x = Math.cos(angle) * distance,
        y = Math.sin(angle) * distance
      ctx.globalAlpha = (0.4 + 0.6 * r) * Math.sin(depth * Math.PI)
      if (i % 23 === 0 && leaf.naturalWidth) {
        ctx.save()
        ctx.translate(x, y)
        ctx.rotate(i + t * 0.4)
        const size = 9 + 22 * r
        ctx.drawImage(leaf, -size / 2, -size / 2, size, size)
        ctx.restore()
      } else {
        ctx.fillStyle = i % 4 ? 'hsl(' + hue + ' 90% 77%)' : '#ffbc61'
        ctx.fillRect(x, y, 1 + 2 * r, 1 + 2 * r)
        if (speed > 0.025) {
          ctx.strokeStyle = ctx.fillStyle
          ctx.lineWidth = 0.35 + r
          ctx.beginPath()
          ctx.moveTo(x, y)
          ctx.lineTo(x * (1 + speed * 0.4), y * (1 + speed * 0.4))
          ctx.stroke()
        } else if (i % 11 === 0) {
          ctx.fillRect(x - 4, y + 1, 11, 1)
          ctx.fillRect(x + 1, y - 4, 1, 11)
        }
      }
    })
    ctx.restore()
  }
  requestAnimationFrame(frame)
  return {
    placeCard,
    // 카드를 한 장 단위로 미리 움직이고 손을 놓을 때만 선택 날짜를 확정한다.
    drag(target) {
      if (reduced) return
      dragging = true
      position = target
    },
    release() {
      dragging = false
    },
    move(target, immediate = false) {
      dragging = false
      if (immediate) {
        position = target
        arrived = -Infinity
      } else if (target !== dest && !reduced) arrived = performance.now()
      dest = target
    },
  }
}
