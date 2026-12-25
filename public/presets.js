// 자동은 같은 날짜에 관측한 보스 최고, 일일 최고는 모든 세팅 중 최고다.
// 각 기록의 전투력과 장비는 반드시 같은 관측에서 가져온다.
const presets = (() => {
  function choose(row, mode) {
    const peak =
      mode === 'auto' ? row.bossPeak : mode === 'peak' ? row.peak : null
    if (peak)
      return {
        ...row,
        ...peak,
        selected: peak.preset,
        actual: true,
        role: mode === 'auto' ? 'boss' : peak.role || 'unknown',
        source: mode === 'auto' ? 'boss' : 'all',
        sets: [peak.items],
        priorBoss: null,
      }
    // 미착용 프리셋은 장비만 열람할 수 있다. 결측값을 0으로 바꾸면 결산이 왜곡된다.
    const selected = Number(mode) || row.preset
    const actual = !Number(mode) || selected === row.preset
    return {
      ...row,
      selected,
      actual,
      power: actual ? row.power : null,
      role: actual ? row.role : row.roles?.[selected - 1],
      fallback: mode === 'auto',
      priorBoss: mode === 'auto' ? row.priorBoss : null,
    }
  }
  function select(data, mode) {
    return { rows: data.records.map((row) => choose(row, mode)) }
  }
  return { select }
})()
if (typeof module !== 'undefined') module.exports = presets
