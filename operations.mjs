// 관리용 집계. 검색 IP, 원문 오류, 토큰은 보관하지 않는다.
// 닉네임은 OCID 해시에 연결하여 닉네임 변경에도 기존 전투력과 이어진다.
import { createHash } from 'node:crypto'
export const identity = (ocid) =>
  createHash('sha256').update(ocid).digest('hex')
export const today = () =>
  new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10)
export const lifetime = 29 * 86400000

// 호출 수는 재시도를 포함한 우리 서버의 횟수이며 다른 프로그램의 사용량은 알 수 없다.
export async function operations(execute, query, postgres) {
  await execute(`CREATE TABLE IF NOT EXISTS moments_people(
 character_key TEXT PRIMARY KEY, nickname TEXT NOT NULL, world TEXT, job TEXT,
 seen BIGINT NOT NULL, searches BIGINT NOT NULL DEFAULT 0,
 latest_day TEXT, actual BIGINT, estimate BIGINT, preset INTEGER)`)
  await execute(
    'CREATE INDEX IF NOT EXISTS moments_seen ON moments_people(seen)',
  )
  await execute(`CREATE TABLE IF NOT EXISTS moments_counts(
 day TEXT NOT NULL, event TEXT NOT NULL, hits BIGINT NOT NULL, PRIMARY KEY(day,event))`)
  // 기존 테이블은 초기화하지 않는다. 만료 기준은 게임 기록의 날짜가 아닌 수집 시각이다.
  // 기존 캐릭터를 지우지 않고 최근 검색의 관리자 전용 계산표 열만 추가한다.
  const columns = await query(
    postgres
      ? "SELECT column_name AS name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='moments_people'"
      : 'PRAGMA table_info(moments_people)',
  )
  if (!columns.some((c) => c.name === 'calculator'))
    await execute(
      'ALTER TABLE moments_people ADD COLUMN ' +
        (postgres ? 'IF NOT EXISTS ' : '') +
        'calculator TEXT',
    )
  const fields = await query(
    postgres
      ? "SELECT column_name AS name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='moments_daily_power'"
      : 'PRAGMA table_info(moments_daily_power)',
  )
  if (!fields.some((f) => f.name === 'expires')) {
    await execute(
      'ALTER TABLE moments_daily_power ADD COLUMN ' +
        (postgres ? 'IF NOT EXISTS ' : '') +
        'expires BIGINT',
    )
  }
  await execute(
    'UPDATE moments_daily_power SET expires=$1 WHERE expires IS NULL',
    [Date.now() + lifetime],
  )
  await execute(
    'CREATE INDEX IF NOT EXISTS moments_power_expiry ON moments_daily_power(expires)',
  )
  let nextCleanup = 0
  // 시작 또는 DB 사용 시 시간당 한 번만 정리한다. 외부 네트워크 호출은 없다.
  async function clean() {
    const now = Date.now()
    if (now < nextCleanup) return
    nextCleanup = now + 3600000
    await execute('DELETE FROM moments_daily_power WHERE expires<=$1', [now])
    await execute('DELETE FROM moments_people WHERE seen<=$1', [now - lifetime])
    await execute('DELETE FROM moments_api_cache WHERE expires<=$1', [now])
  }
  await clean()
  return {
    clean,
    // 이벤트 이름은 서버가 선택한 짧은 분류이며 사용자 입력을 받지 않는다.
    async count(event) {
      try {
        await execute(
          `INSERT INTO moments_counts(day,event,hits) VALUES($1,$2,1)
   ON CONFLICT(day,event) DO UPDATE SET hits=moments_counts.hits+1`,
          [today(), event],
        )
      } catch {
        console.warn('관리 집계 저장 실패')
      }
    },
    async remember(ocid, name, world, job, row, estimate, calculator) {
      await clean()
      await execute(
        `INSERT INTO moments_people(character_key,nickname,world,job,seen,searches,latest_day,actual,estimate,preset,calculator)
    VALUES($1,$2,$3,$4,$5,1,$6,$7,$8,$9,$10)
    ON CONFLICT(character_key) DO UPDATE SET nickname=excluded.nickname,world=excluded.world,
    job=excluded.job,seen=excluded.seen,searches=moments_people.searches+1,latest_day=excluded.latest_day,
    actual=excluded.actual,estimate=excluded.estimate,preset=excluded.preset,calculator=excluded.calculator`,
        [
          identity(ocid),
          name,
          world ?? null,
          job ?? null,
          Date.now(),
          row.date,
          row.power,
          estimate?.power ?? null,
          estimate?.selected ?? null,
          JSON.stringify(calculator ?? null),
        ],
      )
    },
    // 관리자 인증이 끝난 뒤만 호출한다. 압축 장비, 원본 식별자와 DB 접속 정보는 전송하지 않는다.
    // 일괄 수집의 잔여 예산 검사에는 사람·장비 목록이 필요 없다. 오늘 실제 호출 수만 읽는다.
    async apiCount() {
      const row = await execute(
        "SELECT hits FROM moments_counts WHERE day=$1 AND event='api'",
        [today()],
      )
      return Number(row?.hits ?? 0)
    },
    async report(filter, offset, selected) {
      await clean()
      const cutoff = Date.now() - lifetime
      const where = ' WHERE seen>$1 AND nickname LIKE $2'
      const params = [cutoff, '%' + filter + '%']
      const db = await execute(
        postgres
          ? 'SELECT pg_database_size(current_database()) AS bytes'
          : 'SELECT page_count*page_size AS bytes FROM pragma_page_count(),pragma_page_size()',
      )
      const power = await execute(
        'SELECT count(*) AS records,coalesce(sum(length(gear)),0) AS bytes FROM moments_daily_power WHERE expires>$1',
        [Date.now()],
      )
      const total = await execute(
        'SELECT count(*) AS n FROM moments_people' + where,
        params,
      )
      const people = await query(
        'SELECT * FROM moments_people' +
          where +
          ' ORDER BY seen DESC,character_key LIMIT 25 OFFSET $3',
        [...params, offset],
      )
      const key =
        people.find((p) => p.character_key === selected)?.character_key ??
        people[0]?.character_key
      const records = key
        ? await query(
            `SELECT day,max(CASE WHEN kind='all' THEN power END) AS peak,
   max(CASE WHEN kind='boss' THEN power END) AS boss FROM moments_daily_power WHERE character_key=$1 AND expires>$2 GROUP BY day ORDER BY day DESC LIMIT 400`,
            [key, Date.now()],
          )
        : []
      const counts = await query(
        'SELECT * FROM moments_counts WHERE day>=$1 ORDER BY day DESC',
        [
          new Date(Date.now() + 9 * 3600000 - 6 * 86400000)
            .toISOString()
            .slice(0, 10),
        ],
      )
      return {
        date: today(),
        engine: postgres ? 'PostgreSQL' : 'SQLite',
        bytes: Number(db.bytes),
        power,
        total: Number(total.n),
        people,
        key,
        records,
        counts,
      }
    },
  }
}
