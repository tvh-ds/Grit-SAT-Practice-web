import { defineWord, type Dictionary } from "./merriamWebster.ts";

const keys = { learners: "test-learners", collegiate: "test-collegiate" };

function equal(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

Deno.test("returns Learners definitions and skips Collegiate for a miss or provider failure", async () => {
  for (const [response, expected] of [
    [Response.json([{ fl: "verb", shortdef: ["make less severe"] }]), "found"],
    [Response.json(["suggestion"]), "missing"],
    [new Response("Service unavailable", { status: 503 }), "unavailable"],
    [new Response("Invalid API key", { status: 403 }), "unavailable"],
  ] as const) {
    const calls: string[] = [];
    const result = await defineWord(keys, "mitigate", () => Promise.resolve("learners"), (url) => {
      calls.push(new URL(String(url)).pathname);
      return Promise.resolve(response);
    });
    equal(result.status, expected);
    equal(calls, ["/api/v3/references/learners/json/mitigate"]);
  }
});

Deno.test("switches to Collegiate after Merriam-Webster reports Learners exhaustion", async () => {
  const reservations: (Dictionary | undefined)[] = [];
  const requests: string[] = [];
  const result = await defineWord(keys, "well-known", (exhausted) => {
    reservations.push(exhausted);
    return Promise.resolve(exhausted ? "collegiate" : "learners");
  }, (input) => {
    const url = new URL(String(input));
    requests.push(url.searchParams.get("key") ?? "");
    return Promise.resolve(requests.length === 1
      ? new Response("Daily query limit exceeded", { status: 403 })
      : Response.json([{ fl: "adjective", shortdef: ["widely known"] }]));
  });
  equal(reservations, [undefined, "learners"]);
  equal(requests, [keys.learners, keys.collegiate]);
  equal(result, { status: "found", dictionary: "collegiate", entries: [{ partOfSpeech: "adjective", definitions: ["widely known"] }] });
});

Deno.test("honors the shared quota when Collegiate is already active or both are exhausted", async () => {
  const reservations: (Dictionary | undefined)[] = [];
  const result = await defineWord(keys, "mitigate", (exhausted) => {
    reservations.push(exhausted);
    return Promise.resolve(exhausted ? null : "collegiate");
  }, (input) => {
    equal(new URL(String(input)).pathname, "/api/v3/references/collegiate/json/mitigate");
    return Promise.resolve(new Response(null, { status: 429 }));
  });
  equal(result, { status: "quota" });
  equal(reservations, [undefined, "collegiate"]);
  equal(await defineWord(keys, "mitigate", () => Promise.resolve(null), () => {
    throw new Error("Quota exhaustion must not call the provider");
  }), { status: "quota" });
});
