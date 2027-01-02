const outline = 'M14.00 8.00C18.56 7.06 25.16 7.20 32.00 7.20C38.84 7.20 45.44 7.06 50.00 8.00C54.56 8.94 54.86 9.91 56.00 12.16C57.14 14.41 56.80 17.59 56.00 19.84C55.20 22.09 51.52 22.37 51.80 24.00C52.08 25.63 56.42 26.03 57.50 28.42C58.58 30.81 58.49 34.19 57.50 36.58C56.51 38.97 52.49 39.37 52.30 41.00C52.11 42.63 55.70 42.91 56.50 45.16C57.30 47.41 57.64 50.59 56.50 52.84C55.36 55.09 55.16 56.10 50.50 57.00C45.84 57.90 39.03 57.60 32.00 57.60C24.97 57.60 18.16 57.90 13.50 57.00C8.84 56.10 8.64 55.09 7.50 52.84C6.36 50.59 6.70 47.41 7.50 45.16C8.30 42.91 11.89 42.63 11.70 41.00C11.51 39.37 7.49 38.97 6.50 36.58C5.51 34.19 5.42 30.81 6.50 28.42C7.58 26.03 11.91 25.63 12.20 24.00C12.48 22.37 8.80 22.09 8.00 19.84C7.20 17.59 6.86 14.41 8.00 12.16C9.14 9.91 9.44 8.94 14.00 8.00Z'

/** The logo, as in `src/app/icon.svg`. It blinks now and then, or sleeps. */
export const Mark = ({ className = 'size-7', asleep }: { className?: string; asleep?: boolean }) => (
  <svg viewBox="3 4 58 58" aria-hidden className={`shrink-0 ${className}`}>
    <path className="fill-current" d={outline} />
    {asleep
      ? <path className="eyes-closed" d="M20 33.5q4.3 3.6 8.6-.6M35 31.2q4.3 3.6 8.6-.6" />
      : <path className="eyes" d="M23.81 29.5l1.51 8.63M38.68 26.87l1.52 8.63" />}
  </svg>
)

/** The logo with its name, for where there is a lot of room. The bottom is cut off: it stands just below the edge. */
export const Wordmark = ({ className }: { className?: string }) => (
  <svg viewBox="5.5 7 152.75 41" aria-hidden className={className}>
    <path className="fill-current" d={outline} />
    <path className="eyes stroke-5" d="M25.03 30.43l1.13 6.4M37.84 28.17l1.13 6.4" />
    <path className="fill-none stroke-current stroke-[8.5] [stroke-linecap:round] [stroke-linejoin:round]" d="M80 32v20.5M99 14v38.5M117 32l-17.5 12.5M106 40l12.5 12.5M134 32v10.5c0 7 4 10.5 10 10.5s10-3.5 10-10.5V32v20.5" />
    <circle className="fill-current" cx="80" cy="18" r="5.3" />
  </svg>
)

/** Only the eyes of the logo. */
export const Eyes = () => (
  <svg viewBox="20 23 24 19" aria-hidden><path className="eyes stroke-spark" d="M23.81 29.5l1.51 8.63M38.68 26.87l1.52 8.63" /></svg>
)
