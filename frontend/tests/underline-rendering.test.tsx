import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { registerHooks } from "node:module";
registerHooks({ load(url, context, nextLoad) {
  return url.endsWith(".css") ? { format: "module", source: "", shortCircuit: true } : nextLoad(url, context);
} });
const { default: MathText } = await import("../src/components/MathText");
const { default: HighlightableText, splitAnnotatedText } = await import("../src/components/HighlightableText");

test("source underline encloses currency tokens without exposing markers", () => {
  const html = renderToStaticMarkup(createElement(MathText, { text: "Before. <u>A $7.99 item costs $7 rather than $8.</u> After." }));
  assert.match(html, /text-decoration:underline/);
  assert.doesNotMatch(html, /&lt;\/?u&gt;/);
  assert.match(html, /\$7\.99/);
});

test("source underline encloses inline math and escapes unrelated HTML", () => {
  const html = renderToStaticMarkup(createElement(MathText, { text: "<u>The value is $x+1$.</u> <img src=x onerror=bad>" }));
  assert.match(html, /text-decoration:underline/);
  assert.match(html, /class="katex"/);
  assert.doesNotMatch(html, /&lt;\/?u&gt;/);
  assert.match(html, /&lt;img/);
  assert.doesNotMatch(html, /<img/);
});

test("student highlights preserve source underlines and original string offsets", () => {
  const text = "Before <u>marked words</u> after.";
  const annotation = { id: "a", target: "passage", quote: "words", start: text.indexOf("words"), end: text.indexOf("words") + 5, color: "yellow" as const, underline: false };
  const segments = splitAnnotatedText(text, [annotation], [], "passage");
  assert.equal(segments.map(segment => segment.text).join(""), "Before marked words after.");
  assert.equal(segments.find(segment => segment.text === "words")?.sourceUnderline, true);
  const html = renderToStaticMarkup(createElement(HighlightableText, { text, annotations: [annotation], target: "passage" }));
  assert.match(html, /text-annotation-yellow/);
  assert.match(html, /<mark[^>]*style="text-decoration:underline"/);
  assert.doesNotMatch(html, /&lt;\/?u&gt;/);
});
