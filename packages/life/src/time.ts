export function nowAtEight() {
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 19).replace('T', ' ')
}

export function timestamp(value: string) {
  if (!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value)) throw Error('时间格式错误')
  const iso = value.replace(' ', 'T') + '.000Z'
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== iso) throw Error('无效日期或时间')
  return value
}

export function normalizeDue(value: string | null) {
  if (!value) return null
  if (!/^\d{4}-\d\d-\d\d( \d\d:\d\d)?$/.test(value)) throw Error('截止时间格式错误')
  timestamp(value.length === 10 ? value + ' 00:00:00' : value + ':00')
  return value.replace(/ 00:00$/, '')
}

export function nextMonthStart(month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw Error('无效月份')
  const year = Number(month.slice(0, 4))
  const m = Number(month.slice(5, 7))
  return m === 12
    ? `${String(year + 1).padStart(4, '0')}-01-01 00:00:00`
    : `${month.slice(0, 4)}-${String(m + 1).padStart(2, '0')}-01 00:00:00`
}

export function deadline(due: string | null, now = new Date()) {
  if (!due) return null
  const [date, time] = due.split(' ')
  const [year, month, day] = date.split('-').map(Number)
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  const days = (Date.UTC(year, month - 1, day) - today) / 86400000
  const label = `${month}月${day}日`
  if (time) {
    const remaining = new Date(date + 'T' + time).getTime() - now.getTime()
    if (remaining <= 0) return { level: 'expired', text: '过期' }
    if (!days) return { level: 'urgent', text: time }
    return { level: remaining <= 72 * 3600000 ? 'soon' : 'later', text: label + ' ' + time }
  }
  if (days < 0) return { level: 'expired', text: '过期' }
  if (days < 2) return { level: 'urgent', text: days ? '明天' : '今天' }
  if (days <= 3) return { level: 'soon', text: days + '天内' }
  return { level: 'later', text: label }
}
