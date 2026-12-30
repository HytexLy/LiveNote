export const CODE: string
export function startAccountServer(options?: { confirm?: boolean }): Promise<{
  url: string
  users: Map<string, { password: string }>
  log: string[]
  close: () => void
}>
