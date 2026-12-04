/**
 * The form used for exact duplicate prevention (BACKEND_ARCHITECTURE §5): trimmed, internal
 * whitespace collapsed, case-folded. "  Mono  Red " and "mono red" are the same archetype.
 */
export function normalizeArchetypeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase()
}
