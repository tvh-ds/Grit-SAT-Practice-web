export type Dictionary = "learners" | "collegiate";

type Lookup =
  | { status: "quota" | "missing" | "unavailable" }
  | { status: "found"; dictionary: Dictionary; entries: { partOfSpeech: string; definitions: string[] }[] };

export async function lookupWord(
  dictionary: Dictionary,
  key: string,
  word: string,
  request = fetch,
): Promise<Lookup> {
  const url = new URL(`https://www.dictionaryapi.com/api/v3/references/${dictionary}/json/${encodeURIComponent(word)}`);
  url.searchParams.set("key", key);

  try {
    const response = await request(url, { signal: AbortSignal.timeout(3000), redirect: "error" });
    if (response.status === 429) return { status: "quota" };

    const body = await response.text();
    // The provider may return a text error instead of its normal entry array.
    if (body.length < 500 && /(?:quota|(?:daily|query|request|usage) limit).*(?:exceed|reach)|(?:exceed|reach).*(?:quota|limit)/i.test(body)) {
      return { status: "quota" };
    }
    if (response.status === 404) return { status: "missing" };
    if (!response.ok) return { status: "unavailable" };
    const data: unknown = JSON.parse(body);
    if (!Array.isArray(data)) return { status: "unavailable" };

    let remaining = 4;
    const entries: Extract<Lookup, { status: "found" }>["entries"] = [];
    for (const entry of data) {
      if (!entry || !Array.isArray(entry.shortdef) || entry.meta?.offensive) continue;
      const definitions = entry.shortdef
        .filter((definition: unknown): definition is string => typeof definition === "string" && Boolean(definition.trim()))
        .slice(0, Math.min(remaining, 3));
      if (!definitions.length) continue;
      entries.push({ partOfSpeech: typeof entry.fl === "string" ? entry.fl : "", definitions });
      remaining -= definitions.length;
      if (!remaining) break;
    }
    return entries.length ? { status: "found", dictionary, entries } : { status: "missing" };
  } catch {
    return { status: "unavailable" };
  }
}

export async function defineWord(
  keys: Record<Dictionary, string>,
  word: string,
  reserve: (exhausted?: Dictionary) => Promise<Dictionary | null>,
  request = fetch,
): Promise<Lookup> {
  const dictionary = await reserve();
  if (!dictionary) return { status: "quota" };
  const result = await lookupWord(dictionary, keys[dictionary], word, request);
  if (result.status !== "quota") return result;

  const fallback = await reserve(dictionary);
  if (!fallback) return result;
  const backup = await lookupWord(fallback, keys[fallback], word, request);
  if (backup.status === "quota") await reserve(fallback);
  return backup;
}
