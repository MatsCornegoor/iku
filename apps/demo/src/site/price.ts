/** The currency of the shop. */
const format = new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR', trailingZeroDisplay: 'stripIfInteger' })

export const price = (amount: unknown) => format.format(Number(amount) || 0)
