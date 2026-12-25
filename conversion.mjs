// 직업별 380 기준 실험 모델. 환산주스탯의 비공개 공식을 복원한 값이 아니다.
// 첫 표본을 기준점으로 고정하고 나머지 표본은 기준점과의 로그 비율을 학습한다.
// 전투력에는 이미 공마·스탯·보공 등이 들어 있으므로 같은 옵션을 다시 합산하지 않는다.
const positive = (n) => Number.isSafeInteger(n) && n > 0
const kinds = ['스킬 코어', '마스터리 코어', '강화 코어', '공용 코어']

// API 레벨을 30레벨 단위로 정규화한다. 이벤트 보너스는 영구 강화와 분리해 제외한다.
// 스킬 이름별 변수를 두어 같은 총 레벨이라도 어떤 코어를 올렸는지 반영한다.
export function coreFeatures(response) {
  const cores = response?.character_hexa_core_equipment
  if (!Array.isArray(cores) || !cores.length) return null
  const features = {}
  for (const {
    hexa_core_type: type,
    hexa_core_name: name,
    hexa_core_level: level,
  } of cores) {
    if (
      !kinds.includes(type) ||
      !name ||
      !Number.isInteger(level) ||
      level < 0 ||
      level > 30
    )
      return null
    const key = type + '/' + name
    if (Object.hasOwn(features, key)) return null
    features[key] = level / 30
  }
  return features
}

// 추가 표본이 없을 때의 가정은 전투력 8배에 템환산 2배, 코어 한 개 30레벨당
// 로그 헥사 비율 0.02 / 0.015 / 0.01 / 0.005 증가다. 게임의 실제 배율이 아니다.
// 사냥용 솔 야누스는 기본 기여 0으로 두며 다른 코어도 자료가 쌓이면 개별 조정한다.
function initial(key) {
  // 팔라딘 소표본에서 제곱근보다 세제곱근을 초기값으로 쓸 때 교차 검증 오차가 작았다.
  if (key === 'power') return 1 / 3
  if (key === '공용 코어/솔 야누스') return 0
  return [0.02, 0.015, 0.01, 0.005][kinds.indexOf(key.split('/')[0])]
}
function difference(input, base, key) {
  return key === 'power'
    ? Math.log(input.power / base.power)
    : (input.cores[key] ?? 0) - (base.cores[key] ?? 0)
}
// 릿지 회귀를 좌표별로 갱신한다. 비슷한 코어가 함께 올라가도 소수 표본에 맞춰
// 계수가 폭주하지 않도록 초기값에서 멀어지는 정도에 벌점을 주고 음수를 금지한다.
function fit(samples, keys, target) {
  const base = samples[0]
  const weights = Object.fromEntries(keys.map((k) => [k, initial(k)]))
  const rows = samples.slice(1).map((s) => ({
    x: keys.map((k) => difference(s, base, k)),
    residual:
      Math.log(target(s) / target(base)) -
      keys.reduce((v, k) => v + weights[k] * difference(s, base, k), 0),
  }))
  for (let pass = 0; pass < 80; pass++) {
    let change = 0
    keys.forEach((k, i) => {
      let top = initial(k) - weights[k],
        bottom = 1
      for (const row of rows) {
        top += row.x[i] * row.residual
        bottom += row.x[i] ** 2
      }
      const step = Math.max(-weights[k], top / bottom)
      weights[k] += step
      for (const row of rows) row.residual -= step * row.x[i]
      change = Math.max(change, Math.abs(step))
    })
    if (change < 1e-9) break
  }
  return weights
}
export function train(samples) {
  if (!samples.length) throw new Error('보정 자료가 없어요.')
  const base = samples[0]
  for (const s of samples)
    if (
      !s.job ||
      s.job !== base.job ||
      !positive(s.power) ||
      !positive(s.converted) ||
      !positive(s.hexaConverted) ||
      !s.cores ||
      !Object.keys(s.cores).length
    )
      throw new Error('직업과 원본 자료를 확인하세요.')
  const keys = [...new Set(samples.flatMap((s) => Object.keys(s.cores)))]
  // 캐릭터명과 계정 식별자는 학습 결과에 넣지 않는다.
  const { job, power, converted, hexaConverted, cores } = base
  return {
    job,
    power,
    converted,
    hexaConverted,
    cores,
    count: samples.length,
    range: [
      Math.min(...samples.map((s) => s.power)),
      Math.max(...samples.map((s) => s.power)),
    ],
    slope: fit(samples, ['power'], (s) => s.converted).power,
    weights: fit(samples, keys, (s) => s.hexaConverted / s.converted),
  }
}

// 템환산은 보스 전투력에만 의존한다. 헥사환산은 기준 비율에 각 코어의 변화량을 곱한다.
// 특정 캐릭터 여부로 분기하지 않는다. 코어 응답 전체가 없으면 헥사환산만 비워 둔다.
export function estimate(model, job, power, cores) {
  if (!model || job !== model.job || !positive(power)) return null
  const scale = (power / model.power) ** model.slope
  const result = {
    converted: Math.round(model.converted * scale),
    hexaConverted: null,
    count: model.count,
    ...(model.validation ? { validation: model.validation } : {}),
    outside: power < model.range[0] || power > model.range[1],
  }
  if (!cores || !Object.keys(cores).length) return result
  const keys = new Set([...Object.keys(cores), ...Object.keys(model.cores)])
  let growth = 0
  for (const k of keys)
    growth +=
      ((cores[k] ?? 0) - (model.cores[k] ?? 0)) *
      (model.weights[k] ?? initial(k))
  result.hexaConverted = Math.round(
    model.hexaConverted * scale * Math.exp(growth),
  )
  return result
}

// 사용자에게 사용 권한이 있는 별도 평가 자료만 받는다. 입력값과 정답이 같은 행에서
// 동시에 보정과 평가가 이루어지지 않도록 날짜가 달라도 같은 OCID는 거부한다.
// 한 캐릭터가 여러 날짜를 제출해도 다른 캐릭터보다 더 큰 가중치를 받지 않는다.
export function evaluateHoldout(model, training, tests) {
  if (!tests.length) return null
  const seen = new Set(training.map((s) => s.ocid))
  const people = new Map()
  for (const row of tests) {
    if (!row.ocid || seen.has(row.ocid))
      throw Error('훈련과 평가에 같은 캐릭터를 사용할 수 없어요.')
    const result = estimate(model, row.job, row.power, row.cores)
    if (
      !result?.hexaConverted ||
      !positive(row.converted) ||
      !positive(row.hexaConverted)
    )
      throw Error('평가 기준값과 코어가 필요합니다.')
    const value = people.get(row.ocid) ?? { item: 0, hexa: 0, n: 0 }
    value.item +=
      (100 * Math.abs(result.converted - row.converted)) / row.converted
    value.hexa +=
      (100 * Math.abs(result.hexaConverted - row.hexaConverted)) /
      row.hexaConverted
    value.n++
    people.set(row.ocid, value)
  }
  const mean = (key) =>
    [...people.values()].reduce((sum, x) => sum + x[key] / x.n, 0) / people.size
  const item = mean('item'),
    hexa = mean('hexa')
  return { people: people.size, item, hexa, belowOne: item < 1 && hexa < 1 }
}
