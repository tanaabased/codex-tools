const namePattern = String.raw`[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*`;
const pairs = [
  ['${{', '}}'],
  ['{{', '}}'],
  ['${', '}'],
  ['@', '@'],
  ['<%=', '%>'],
  ['[%', '%]'],
  ['{', '}'],
  ['#{', '}'],
  ['%', '%'],
  ['[[', ']]'],
] as const;

export const placeholderStyles = pairs.map(([open, close]) => open + ' ' + close);
export const placeholderName = new RegExp('^(?:' + namePattern + ')$');

function escapePattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export const placeholderPattern = pairs
  .map(
    ([open, close]) =>
      escapePattern(open) + '[ \\t]*' + namePattern + '[ \\t]*' + escapePattern(close),
  )
  .join('|');

export function* placeholders(text: string) {
  const pattern = new RegExp(String.raw`\{%[\s\S]*?%\}|(` + placeholderPattern + ')', 'g');
  for (const match of text.matchAll(pattern)) {
    const token = match[1];
    if (token === undefined) continue;
    // longer openers must win over prefixes such as ${ and {.
    const index = pairs.findIndex(
      ([open, close]) => token.startsWith(open) && token.endsWith(close),
    );
    const [open, close] = pairs[index]!;
    yield {
      index: match.index,
      token,
      style: placeholderStyles[index]!,
      name: token.slice(open.length, -close.length).trim(),
    };
  }
}
