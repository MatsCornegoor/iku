import type { createClient } from '@tursodatabase/api'

type Turso = Pick<ReturnType<typeof createClient>, 'databases' | 'groups'>
export interface Provisioned { url: string; authToken: string; created: boolean }

/** Creates the client's database (or reuses it) and mints a token that only works for that database. */
export async function provisionDatabase(turso: Turso, options: { name: string; group: string; location: string }): Promise<Provisioned> {
  const { name, group, location } = options
  if (!/^[a-z0-9][a-z0-9-]{0,57}$/.test(name)) throw new Error('Database names use lowercase letters, numbers and hyphens (58 characters at most)')

  const groups = await turso.groups.list()
  if (!groups.some((g) => g.name === group)) await turso.groups.create(group, location as never)

  const existing = (await turso.databases.list()).find((d) => d.name === name)
  const database = existing ?? (await turso.databases.create(name, { group }))
  const { jwt } = await turso.databases.createToken(name, { authorization: 'full-access' })
  return { url: `libsql://${database.hostname}`, authToken: jwt, created: !existing }
}
