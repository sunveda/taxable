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

export function utf8Size(text: string) {
  let size = 0;
  for (const character of text) {
    const cp = character.codePointAt(0)!;
    size += cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4;
  }
  return size;
}
