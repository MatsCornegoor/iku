/** What editors read when a type or field has no title: "metaText" becomes "Meta Text". On its own, because the website uses it in a preview. */
export const startCase = (name: string) =>
  name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
