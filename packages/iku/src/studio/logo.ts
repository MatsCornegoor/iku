import { mascotFrame } from './mascot-frame.js'

/** Iku for the browser tab: standing still, with larger eyes, and black or white to suit the browser. */
export const tabIconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="3 4 58 58"><style>path{fill:#141414}@media(prefers-color-scheme:dark){path{fill:#fff}}</style><path fill-rule="evenodd" d="${mascotFrame(0, 1.35).d}"/></svg>`
export const tabIcon = `data:image/svg+xml,${encodeURIComponent(tabIconSvg)}`
