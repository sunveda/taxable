export function pageData(text: string, verifyNumber?: (literal: string) => boolean): unknown {
  const data: unknown = JSON.parse(text);
  // JSON.parse retains only the last occurrence. Check object keys in the
  // already-valid source too, including escape-equivalent spellings.
  const scopes: Set<string>[] = [];
  for (const token of text.matchAll(
    /"(?:[^"\\]|\\.)*"(\s*:)?|[{}]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g,
  )) {
    if (token[0] === '{') {
      if (scopes.length >= 8) return null;
      scopes.push(new Set());
    } else if (token[0] === '}') scopes.pop();
    else if (token[1]) {
      const key: string = JSON.parse(token[0].slice(0, -token[1].length));
      const keys = scopes.at(-1)!;
      if (keys.has(key)) return null;
      keys.add(key);
    } else if (verifyNumber && !token[0].startsWith('"') && !verifyNumber(token[0])) {
      return null;
    }
  }
  return data;
}
