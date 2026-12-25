// 브라우저 회귀 테스트 전용. 웹 서버의 공개 파일 목록에는 포함하지 않는다.
const symbols = [
  '💍',
  '🎭',
  '',
  '👑',
  '🧣',
  '💍',
  '👓',
  '⚔️',
  '👕',
  '🧤',
  '💍',
  '💎',
  '🎗️',
  '👖',
  '👢',
  '💍',
  '📿',
  '🛡️',
  '🪶',
  '🔱',
  '🧭',
  '💠',
  '',
  '🤖',
  '❤️',
  '🌟',
  '🏅',
  '',
  '🎖️',
  '💍',
]
function example(slot, index, row) {
  const weapon = slot === '무기',
    bonus = Number(row.selected) * 5
  return {
    item_name: weapon ? '별빛의 양손검' : '별빛의 ' + slot,
    item_equipment_slot: slot,
    item_equipment_part: slot,
    symbol: symbols[index],
    starforce: weapon ? 22 : 17,
    scroll_upgrade: weapon ? 8 : 3,
    potential_option_grade: weapon || index % 3 ? '레전드리' : '유니크',
    item_total_option: {
      str: 85 + bonus,
      attack_power: weapon ? 828 : 18,
      boss_damage: weapon ? 40 : 0,
    },
    item_base_option: {
      str: 40,
      attack_power: weapon ? 340 : 8,
      boss_damage: weapon ? 30 : 0,
    },
    item_add_option: {
      str: bonus,
      attack_power: weapon ? 253 : 0,
      boss_damage: weapon ? 10 : 0,
    },
    item_etc_option: { str: 15, attack_power: weapon ? 72 : 2 },
    item_starforce_option: { str: 30, attack_power: weapon ? 163 : 8 },
    potential_option_1: weapon ? '보스 몬스터 데미지 +40%' : 'STR +12%',
    potential_option_2: weapon ? '공격력 +12%' : 'STR +9%',
    potential_option_3: weapon ? '보스 몬스터 데미지 +30%' : '올스탯 +6%',
    additional_potential_option_grade: '에픽',
    additional_potential_option_1: weapon ? '공격력 +6%' : 'STR +4%',
    soul_name: weapon ? '별빛 소울 적용' : '',
    soul_option: weapon ? '공격력 +3%' : '',
  }
}

export function sample(mode) {
  const annual = mode === 'year'
  const records = Array.from({ length: annual ? 13 : 7 }, (_, i) => {
    const date = new Date(Date.now() + 9 * 3600000)
    if (annual) {
      date.setUTCDate(Math.min(28, date.getUTCDate()))
      date.setUTCMonth(date.getUTCMonth() + i - 12)
    } else date.setUTCDate(date.getUTCDate() + i - 6)
    const xp = annual ? 265.24 + 1.56 * i : 283.32 + i * 0.106
    return {
      preset: i % 3 === 1 ? 2 : 1,
      live: i === (annual ? 12 : 6),
      date: date.toISOString().slice(0, 10),
      level: Math.floor(xp),
      exp: ((xp % 1) * 100).toFixed(2),
      power: annual
        ? 18200000 + Math.round(i ** 1.4 * 2820000)
        : 105340000 + [0, 15200, 412000, 412000, 380000, 3740000, 4290500][i],
    }
  })
  const catalogue = []
  for (const [i, row] of records.entries()) {
    row.avatar = 'leaf.svg'
    row.sets = [0, 1, 2, 3].map((id) => {
      const item = example('무기', 7, { selected: id || row.preset })
      if (i === records.length - 1) {
        item.starforce = 23
        item.potential_option_1 = '보스 몬스터 데미지 +35%'
        item.item_total_option.attack_power += 15
        item.item_starforce_option.attack_power += 15
      }
      return [catalogue.push(item) - 1]
    })
  }
  // 카드와 분리하여 여는 과거 보스 원본을 가상 장비로 재현한다.
  records[0].priorBoss = {
    date: new Date(Date.parse(records[0].date) - 86400000)
      .toISOString()
      .slice(0, 10),
    power: 99999999,
    preset: 1,
    items: records[0].sets[1],
  }
  return {
    catalogue,
    name: '별빛모험가',
    world: '루나',
    job: '히어로',

    records,
  }
}
