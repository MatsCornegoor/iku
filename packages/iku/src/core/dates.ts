/** Dates as text, the way documents hold them. */

/** `Date.parse` reads 31 February as 3 March. */
function isDate(v: string): boolean {
  const [, year, month, day] = /^(\d{4})-(\d{2})-(\d{2})/.exec(v) ?? []
  return !Number.isNaN(Date.parse(v)) && !(Number(day) > new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate())
}

/** For a field of type `date`. */
export const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && isDate(v)
/** For a field of type `datetime`. */
export const isMoment = (v: string) => v.includes('T') && isDate(v)
