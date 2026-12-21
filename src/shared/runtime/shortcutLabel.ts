export function formatPrimaryShortcut(key = '', shift = false, platform = globalThis.navigator?.platform ?? '') {
  if (/^Mac/i.test(platform)) return `⌘${shift ? '⇧' : ''}${key}`;
  return key ? `Ctrl+${shift ? 'Shift+' : ''}${key}` : 'Ctrl';
}
