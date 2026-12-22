/**
 * The default export of a module the JBrowse host re-exports. The host hands a
 * UMD bundle a default-only module bare and any other module as a namespace,
 * so a default import can be either, and can change when upstream adds a name.
 */
export default function hostDefault<T>(imported: T): T {
  const mod = imported as { default?: T } | null
  return typeof mod === 'object' && mod !== null && 'default' in mod
    ? (mod.default as T)
    : imported
}
