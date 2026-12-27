import type { Scene, VideoScript } from './script';

export const WIDTH = 1280;
export const HEIGHT = 720;

const SANS = "Inter, 'Helvetica Neue', Helvetica, Arial, 'DejaVu Sans', sans-serif";
const MONO = "Menlo, 'SF Mono', Consolas, 'DejaVu Sans Mono', monospace";
const COLORS = {
  bg: '#0f172a',
  panel: '#111c33',
  text: '#e2e8f0',
  muted: '#94a3b8',
  accent: '#38bdf8',
  highlight: '#1e3a5f',
  lineNo: '#64748b',
};

export function escapeXml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!,
  );
}

/** Greedy word wrap by an average character width (no font metrics needed). */
export function wrap(text: string, maxChars: number, maxLines: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.replace(/\s+/g, ' ').trim().split(' ')) {
    if (!word) continue;
    const next = line ? `${line} ${word}` : word;
    if (next.length <= maxChars) line = next;
    else {
      if (line) lines.push(line);
      line = word.length > maxChars ? `${word.slice(0, maxChars - 1)}…` : word;
    }
    if (lines.length === maxLines) break;
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (lines.length === maxLines && text.length > lines.join(' ').length + 1)
    lines[maxLines - 1] = `${lines[maxLines - 1]!.replace(/.{0,2}$/, '')}…`;
  return lines;
}

const textLines = (
  lines: string[],
  x: number,
  y: number,
  size: number,
  lh: number,
  attrs: string,
) =>
  lines
    .map(
      (l, i) =>
        `<text x="${x}" y="${y + i * lh}" font-size="${size}" ${attrs}>${escapeXml(l)}</text>`,
    )
    .join('');

function frame(inner: string, index: number, count: number, footer: string): string {
  const progress = ((index + 1) / count) * (WIDTH - 160);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">`,
    `<rect width="${WIDTH}" height="${HEIGHT}" fill="${COLORS.bg}"/>`,
    inner,
    `<rect x="80" y="${HEIGHT - 44}" width="${WIDTH - 160}" height="4" rx="2" fill="#1e293b"/>`,
    `<rect x="80" y="${HEIGHT - 44}" width="${progress.toFixed(1)}" height="4" rx="2" fill="${COLORS.accent}"/>`,
    `<text x="80" y="${HEIGHT - 58}" font-size="16" font-family="${SANS}" fill="${COLORS.muted}">${escapeXml(footer)}</text>`,
    '</svg>',
  ].join('');
}

const MAX_CODE_LINES = 15;
const MAX_CODE_CHARS = 78;

function codePanel(scene: Scene): string {
  const code = scene.code!;
  let lines = code.content.replace(/\t/g, '  ').split('\n');
  let first = code.startLine;
  // Keep the highlighted lines in view when the excerpt is long.
  if (lines.length > MAX_CODE_LINES) {
    const focus = code.highlight ? code.highlight[0] - code.startLine : 0;
    const from = Math.max(0, Math.min(focus - 2, lines.length - MAX_CODE_LINES));
    lines = lines.slice(from, from + MAX_CODE_LINES);
    first += from;
  }
  const top = 214;
  const lh = 28;
  const rows = lines
    .map((raw, i) => {
      const n = first + i;
      const hl = code.highlight && n >= code.highlight[0] && n <= code.highlight[1];
      const text = raw.length > MAX_CODE_CHARS ? `${raw.slice(0, MAX_CODE_CHARS - 1)}…` : raw;
      const y = top + i * lh;
      return [
        hl
          ? `<rect x="80" y="${y - 21}" width="${WIDTH - 160}" height="${lh}" fill="${COLORS.highlight}"/>`
          : '',
        `<text x="96" y="${y}" font-size="20" font-family="${MONO}" fill="${COLORS.lineNo}" text-anchor="start">${String(n).padStart(4, ' ')}</text>`,
        `<text x="160" y="${y}" font-size="20" font-family="${MONO}" fill="${hl ? '#f8fafc' : COLORS.text}" xml:space="preserve">${escapeXml(text)}</text>`,
      ].join('');
    })
    .join('');
  const label = `${code.path}:${code.startLine}–${code.endLine}`;
  return [
    `<rect x="80" y="${top - 62}" width="${WIDTH - 160}" height="${lines.length * lh + 58}" rx="12" fill="${COLORS.panel}"/>`,
    `<text x="96" y="${top - 34}" font-size="16" font-family="${MONO}" fill="${COLORS.accent}">${escapeXml(label)}</text>`,
    rows,
  ].join('');
}

/** One 1280×720 SVG per scene. Pure: the same script always gives the same images. */
export function sceneSvg(script: VideoScript, index: number): string {
  const scene = script.scenes[index]!;
  const count = script.scenes.length;
  const footer = `${script.title}  ·  ${index + 1}/${count}`;
  const heading = (y: number, size = 40) =>
    textLines(
      wrap(scene.heading, Math.floor(1100 / (size * 0.55)), 2),
      80,
      y,
      size,
      size * 1.2,
      `font-family="${SANS}" font-weight="700" fill="${COLORS.text}"`,
    );
  if (scene.kind === 'title') {
    const title = wrap(script.title, 30, 3);
    return frame(
      [
        `<text x="80" y="200" font-size="22" font-family="${SANS}" fill="${COLORS.accent}" letter-spacing="2">${escapeXml(script.subtitle.toUpperCase())}</text>`,
        textLines(
          title,
          80,
          290,
          64,
          76,
          `font-family="${SANS}" font-weight="800" fill="${COLORS.text}"`,
        ),
        textLines(
          wrap(scene.heading, 60, 2),
          80,
          300 + title.length * 76,
          28,
          38,
          `font-family="${SANS}" fill="${COLORS.muted}"`,
        ),
      ].join(''),
      index,
      count,
      footer,
    );
  }
  if (scene.kind === 'code' && scene.code)
    return frame([heading(110, 34), codePanel(scene)].join(''), index, count, footer);
  const bullets = scene.bullets.length ? scene.bullets : wrap(scene.narration, 200, 3);
  let y = 270;
  const items = bullets
    .map((b) => {
      const lines = wrap(b, 52, 2);
      const out = [
        `<circle cx="96" cy="${y - 12}" r="7" fill="${COLORS.accent}"/>`,
        textLines(lines, 124, y, 32, 42, `font-family="${SANS}" fill="${COLORS.text}"`),
      ].join('');
      y += lines.length * 42 + 30;
      return out;
    })
    .join('');
  return frame(
    [heading(150, scene.kind === 'summary' ? 48 : 44), items].join(''),
    index,
    count,
    footer,
  );
}
