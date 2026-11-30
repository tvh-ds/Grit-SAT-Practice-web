import * as mupdf from "mupdf";

/** Recover drawn PDF underlines using glyph positions, not text semantics.
 * Image-only pages have no glyphs and are left for source-image review.
 */
export function pdfUnderlineText(bytes: Uint8Array, pageNumbers?: number[]): Map<number, string> {
  const doc = mupdf.Document.openDocument(bytes, "application/pdf");
  const result = new Map<number, string>();
  try {
    for (const number of pageNumbers ?? Array.from({ length: doc.countPages() }, (_, i) => i + 1)) {
      const page = doc.loadPage(number - 1);
      const structured = page.toStructuredText("");
      const rules: Array<{ x0: number; x1: number; y: number }> = [];
      const fillBoundsStroke = new mupdf.StrokeState({ lineCap: "Butt", lineJoin: "Miter", lineWidth: 0, miterLimit: 10 });
      const device = new mupdf.Device({
        strokePath(path, stroke, matrix, _space, _color, alpha) {
          if (alpha < 0.5 || stroke.getLineWidth() * Math.hypot(matrix[0], matrix[1]) > 2) return;
          let previous: number[] | null = null;
          const point = (x: number, y: number) => [matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]];
          path.walk({
            moveTo(x, y) { previous = point(x, y); },
            lineTo(x, y) {
              const next = point(x, y);
              if (previous && Math.abs(previous[1]! - next[1]!) < 0.5 && Math.abs(previous[0]! - next[0]!) > 3) {
                rules.push({ x0: Math.min(previous[0]!, next[0]!), x1: Math.max(previous[0]!, next[0]!), y: next[1]! });
              }
              previous = next;
            },
            curveTo() { previous = null; },
            closePath() { previous = null; },
          });
        },
        fillPath(path, _evenOdd, matrix, _space, _color, alpha) {
          if (alpha < 0.5) return;
          const bounds = path.getBounds(fillBoundsStroke, matrix);
          if (bounds[2] - bounds[0] > 3 && bounds[3] - bounds[1] <= 3) rules.push({ x0: bounds[0], x1: bounds[2], y: (bounds[1] + bounds[3]) / 2 });
        },
      });
      try {
        page.run(device, mupdf.Matrix.identity);
        device.close();
        let text = ""; let active = false;
        structured.walk({
          onChar(char, origin, _font, size, quad) {
            const xs = [quad[0], quad[2], quad[4], quad[6]];
            const center = (Math.min(...xs) + Math.max(...xs)) / 2;
            // MuPDF's size can be in untransformed font units. Quads are in
            // page coordinates, matching path coordinates even in scaled PDFs.
            const height = Math.hypot(quad[4] - quad[0], quad[5] - quad[1]);
            const underlined = rules.some(rule => rule.y - origin[1] >= -0.2 && rule.y - origin[1] <= Math.max(size, height) * 0.3 && center >= rule.x0 - 0.5 && center <= rule.x1 + 0.5);
            if (underlined !== active) { text += underlined ? "<u>" : "</u>"; active = underlined; }
            text += char;
          },
          endLine() { if (active) text += "</u>"; active = false; text += "\n"; },
        });
        if (active) text += "</u>";
        // A continuous underline wrapping to the next line is one portion.
        result.set(number, text.replace(/<\/u>\n<u>/g, "\n"));
      } finally { device.destroy(); fillBoundsStroke.destroy(); structured.destroy(); page.destroy(); }
    }
  } finally { doc.destroy(); }
  return result;
}
