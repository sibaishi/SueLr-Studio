export function fuzzyMatch(text: string, query: string) {
  const normalizedQuery = query.trim().toLowerCase();
  return !normalizedQuery || text.toLowerCase().includes(normalizedQuery);
}
