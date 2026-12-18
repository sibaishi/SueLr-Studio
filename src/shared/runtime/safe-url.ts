const SAFE_DATA_PREFIXES = ['data:image/', 'data:audio/', 'data:video/', 'data:application/pdf'];

/**
 * Validates that a link/download href uses a safe scheme before rendering into `<a href>` or `<iframe>`.
 * Allows relative paths (`/...`, `./...`), `http:`, `https:`, `blob:`, and non-executable media `data:` URLs.
 */
export function toSafeHref(rawUrl: string | null | undefined): string | undefined {
  const value = String(rawUrl || '').trim();
  if (!value) return undefined;

  if (value.startsWith('/') && !value.startsWith('//')) {
    return value;
  }
  if (value.startsWith('./')) {
    return value;
  }

  const lower = value.toLowerCase();
  if (lower.startsWith('data:')) {
    return SAFE_DATA_PREFIXES.some((prefix) => lower.startsWith(prefix)) && !lower.startsWith('data:image/svg')
      ? value
      : undefined;
  }

  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'blob:') {
      return value;
    }
  } catch {
    return undefined;
  }

  return undefined;
}
