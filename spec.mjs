import { jobComparison } from './job-baselines.mjs'
import { estimate, coreFeatures } from './conversion.mjs'
// 카드에 보관할 능력치와, 사용자가 상세 탭을 열었을 때만 가져올 넥슨 자료를 분리한다.
import { randomUUID, createHash } from 'node:crypto'
import { readPower } from './power.mjs'
import { paths } from './boss-support.mjs'
import { ServiceError } from './service-error.mjs'

// final_stat의 %는 퍼센트 단위 그대로다. 누락값은 0과 구분한다.
// 장비·펫·심볼·세트의 기여분을 최종 능력치에 다시 더하지 않는다.
export function measuredStats(response) {
  const out = {}
  for (const { stat_name: name, stat_value: value } of response?.final_stat ??
    []) {
    const text = String(value ?? '')
      .replaceAll(',', '')
      .trim()
    if (name && name !== '전투력' && text && Number.isFinite(+text))
      out[name] = +text
  }
  return Object.keys(out).length ? out : undefined
}

// 보스 기록과 나중에 조회한 실제 장비가 같은지 검사한다. 순서만 바뀐 목록은 동일하다.
const signature = (items) =>
  createHash('sha256')
    .update(JSON.stringify((items ?? []).map((i) => JSON.stringify(i)).sort()))
    .digest('hex')
const list = (xs, fn) => (xs ?? []).map(fn).filter(Boolean)
const line = (...parts) =>
  parts.filter((x) => x != null && x !== '').join(' · ')

// 화면용으로 이름·수치만 추린다. 계정 내 다른 캐릭터, 펫 닉네임, OCID는 제외한다.
async function detail(api, record, tab) {
  const { ocid, date, live, fetchedAt, power, gear, support, measured, world } =
    record
  const params = live ? { ocid } : { ocid, date }
  const result = { date, groups: [], missing: 0 }
  let blocked = false
  async function read(path, query = params) {
    try {
      const data = blocked
        ? await api.cached?.(path, query)
        : await api(path, query, query.date ? undefined : fetchedAt)
      if (!data) result.missing++
      return data ?? {}
    } catch (e) {
      if (e.reason === 'limit') blocked = true
      result.missing++
      return {}
    }
  }
  function group(title, rows) {
    const values = rows.filter(Boolean)
    if (values.length) result.groups.push({ title, values })
  }
  // 현재 카드로 이동했을 때만 코어를 조회한다. 성장 탭과 같은 날짜별 캐시를 사용한다.
  if (tab === 'conversion') {
    if (!record.model && !record.baseline)
      throw new ServiceError('missing', '직업별 보정 자료가 없어요.')
    const raw = await read('character/hexamatrix')
    const cores = coreFeatures(raw)
    // 환산 학습값과 동직업 중앙값을 다른 키로 제공해 보정 표본 수와 혼동하지 않도록 한다.
    const output = estimate(record.model, record.model?.job, power, cores) ?? {}
    if (record.baseline)
      output.peer = jobComparison(record.baseline, power, cores)
    return output
  }
  if (tab === 'growth') {
    const [symbols, cores, hex] = await Promise.all(
      ['symbol-equipment', 'hexamatrix', 'hexamatrix-stat'].map((p) =>
        read('character/' + p),
      ),
    )
    group(
      '장착 심볼',
      list(symbols.symbol, (s) =>
        line(
          s.symbol_name,
          'Lv. ' + s.symbol_level,
          s.symbol_force != null ? '포스 ' + s.symbol_force : null,
        ),
      ),
    )
    for (const suffix of ['', '_2', '_3', '_4']) {
      group(
        'HEXA 스탯 ' + (suffix.slice(1) || 1),
        list(hex['character_hexa_stat_core' + suffix], (s) =>
          line(
            s.main_stat_name + ' ' + s.main_stat_level,
            s.sub_stat_name_1 + ' ' + s.sub_stat_level_1,
            s.sub_stat_name_2 + ' ' + s.sub_stat_level_2,
          ),
        ),
      )
    }
    group(
      'HEXA 코어',
      list(cores.character_hexa_core_equipment, (s) =>
        line(
          s.hexa_core_name,
          'Lv. ' + s.hexa_core_level,
          s.hexa_core_event_level ? '이벤트 +' + s.hexa_core_event_level : null,
        ),
      ),
    )
  } else if (tab === 'account') {
    // 오늘의 랭킹이 아직 없더라도 어제 순위를 오늘 것으로 대체하지 않는다.
    const [u, c, r] = await Promise.all([
      read('user/union'),
      read('user/union-champion'),
      read('ranking/overall', { ocid, date }),
    ])
    group('유니온', [
      line(u.union_grade, u.union_level),
      u.union_artifact_level != null
        ? '아티팩트 Lv. ' + u.union_artifact_level
        : null,
    ])
    const rank = r.ranking?.[0]
    if (rank) {
      const job = [rank.class_name, rank.sub_class_name]
        .filter(Boolean)
        .join('-')
      const [w, j] = await Promise.all([
        read('ranking/overall', { ocid, date, world_name: world }),
        job
          ? read('ranking/overall', { ocid, date, class: job, world_type: 0 })
          : {},
      ])
      group(
        '넥슨 랭킹',
        list(
          [
            ['종합', rank],
            [world, w.ranking?.[0]],
            [job, j.ranking?.[0]],
          ],
          ([label, v]) =>
            v?.ranking
              ? label + ' ' + v.ranking.toLocaleString('ko-KR') + '위'
              : null,
        ),
      )
    }
    group(
      '유니온 챔피언',
      list(c.champion_badge_total_info, (v) => v.stat),
    )
  } else {
    // 실시간 조회 도중 사냥으로 전환하거나 일일 최고값이 다른 경우 실착 부가 정보를 숨긴다.
    if (measured) {
      const [s, e] = await Promise.all([
        read('character/stat'),
        read('character/item-equipment'),
      ])
      if (readPower(s) !== power || signature(e.item_equipment) !== gear) {
        result.notice =
          '조회된 실착이 보스 기록과 일치하지 않아 세팅 정보를 표시하지 않았어요.'
        return result
      }
    } else if (!support) {
      result.notice = '확인된 보스 세팅이 없어요.'
      return result
    }
    if (tab === 'buff') {
      // 추정 카드에는 계산기가 고른 번호의 옵션만 공개한다.
      const [u, l, h, a] = await Promise.all(paths.map((path) => read(path)))
      const chosen = (key, actual, preset) =>
        measured ? actual : support[key] ? preset : undefined
      const label = (key, title) =>
        measured ? title : title + ' · ' + support[key] + '번'
      group(
        label('ability', '어빌리티'),
        list(
          chosen('ability', a, a['ability_preset_' + support?.ability])
            ?.ability_info,
          (v) => v.ability_value,
        ),
      )
      group(
        label('link', '링크 스킬'),
        list(
          chosen(
            'link',
            l.character_link_skill,
            l['character_link_skill_preset_' + support?.link],
          ),
          (v) => line(v.skill_name, v.skill_effect),
        ),
      )
      group(
        label('hyper', '하이퍼 스탯'),
        list(
          h[
            'hyper_stat_preset_' + (measured ? h.use_preset_no : support.hyper)
          ],
          (v) => v.stat_increase,
        ),
      )
      const preset = u.union_state_stat_preset?.find(
        (p) => Number(p.preset_no) === Number(support?.union),
      )
      group(
        label('union', '유니온 배치'),
        chosen(
          'union',
          u.union_state_stat?.length
            ? u.union_state_stat
            : u.union_occupied_stat,
          preset?.union_state_stat ??
            u['union_raider_preset_' + support?.union]?.union_occupied_stat,
        ) ?? [],
      )
    } else if (measured) {
      const [sets, pet, cash, art] = await Promise.all(
        [
          'character/set-effect',
          'character/pet-equipment',
          'character/cashitem-equipment',
          'user/union-artifact',
        ].map((p) => read(p)),
      )
      for (const s of sets.set_effect ?? [])
        if (s.set_effect_info?.length)
          group(
            line(s.set_name, s.total_set_count + '세트'),
            list(s.set_effect_info, (v) =>
              line(v.set_count + '세트', v.set_option),
            ),
          )
      group(
        '아티팩트',
        list(art.union_artifact_effect, (v) => v.name),
      )
      group(
        '펫과 장비',
        list([1, 2, 3], (i) =>
          line(
            pet['pet_' + i + '_name'],
            pet['pet_' + i + '_equipment']?.item_name,
          ),
        ),
      )
      // 기본 코디를 먼저 배치한 뒤 선택한 프리셋이 덮어쓴 부위만 교체한다.
      const wear = new Map()
      for (const item of [
        ...(cash.cash_item_equipment_base ?? []),
        ...(cash['cash_item_equipment_preset_' + cash.preset_no] ?? []),
      ])
        wear.set(item.cash_item_equipment_slot, item)
      group(
        '캐시 장비',
        list([...wear.values()], (v) =>
          line(
            v.cash_item_name,
            ...list(
              v.cash_item_option,
              (o) => o.option_type + ' ' + o.option_value,
            ),
          ),
        ),
      )
    } else
      result.notice = '세트와 펫, 캐시 장비는 실착 기록에서만 확인할 수 있어요.'
  }
  return result
}

// 검색 응답마다 수명이 제한된 조회 번호를 발급한다. 임의 날짜·경로로 외부 API 호출을 만들 수 없다.
export function createSpecs(
  api,
  clock = Date.now,
  models = new Map(),
  baselines = new Map(),
) {
  const records = new Map()
  return {
    register(ocid, card, items, fetchedAt) {
      const id = randomUUID(),
        date = card.attributeDate || card.bossDate || card.date
      if (records.size >= 4096) records.delete(records.keys().next().value)
      const model = models.get(card.job)
      // 템환산은 추가 요청 없이 즉시 계산한다. 기준 자료·보스 전투력이 없는 카드는 공란이다.
      if (model && card.power > 0)
        card.conversion = estimate(model, card.job, card.power, null)
      const baseline = baselines.get(card.job)
      if (baseline && card.power > 0)
        card.peer = jobComparison(baseline, card.power, null)
      records.set(id, {
        baseline,
        model,
        ocid,
        date,
        world: card.world,
        measured: !!card.bossDate,
        gear: signature(items),
        power: card.power,
        support: card.support,
        live: card.live && date === card.date,
        fetchedAt,
        expires: clock() + 1800000,
      })
      return id
    },
    async get(id, tab) {
      const record = records.get(id)
      if (!record || record.expires <= clock())
        throw new ServiceError(
          'missing',
          '상세 조회 시간이 지났어요. 다시 검색해 주세요.',
        )
      if (!['growth', 'account', 'buff', 'sets', 'conversion'].includes(tab))
        throw new ServiceError('input', '상세 항목을 확인해 주세요.')
      if (record.live && clock() - record.fetchedAt >= 300000)
        throw new ServiceError(
          'missing',
          '오늘 기록을 새로고침한 뒤 다시 열어 주세요.',
        )
      return detail(api, record, tab)
    },
  }
}
