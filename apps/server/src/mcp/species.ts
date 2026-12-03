/**
 * Native UGC species templates.
 *
 * The agent picks a species via `place_graphic_or_hook(styleId)` WITHOUT
 * writing HTML: this module generates the self-contained transparent
 * HTML+CSS the preview DOM layer and the export headless-Chrome rasterizer
 * both render. Same string in, same pixels out — no renderer changes needed.
 *
 * Design coordinate: 360 CSS px wide (HTML_DESIGN_WIDTH in export-ffmpeg).
 * Inline styles only (the preview sanitizer strips scripts/handlers).
 */

export const SPECIES_STYLE_IDS = [
  'comment_reply',
  'iphone_note',
  'hand_arrow',
  'marker_highlight',
  'editorial_badge',
] as const;

export type SpeciesStyleId = (typeof SPECIES_STYLE_IDS)[number];

export function isSpeciesStyleId(v: unknown): v is SpeciesStyleId {
  return typeof v === 'string' && (SPECIES_STYLE_IDS as readonly string[]).includes(v);
}

function esc(t: string): string {
  return t
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const FONT_SYSTEM =
  "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', Roboto, sans-serif";
const FONT_ROUNDED = "ui-rounded, 'SF Pro Rounded', -apple-system, sans-serif";

/** Hand-drawn curved arrow (SVG, marker-red), pointing down-right. */
function handArrowSvg(color: string): string {
  const c = esc(color);
  return (
    `<svg width="150" height="150" viewBox="0 0 150 150" fill="none" ` +
    `xmlns="http://www.w3.org/2000/svg" style="display:block;overflow:visible">` +
    `<path d="M28 22 C 60 50, 96 66, 118 108" stroke="${c}" stroke-width="8" ` +
    `stroke-linecap="round" />` +
    `<path d="M96 100 L120 112 L104 132" stroke="${c}" stroke-width="8" ` +
    `stroke-linecap="round" stroke-linejoin="round" fill="none" />` +
    `</svg>`
  );
}

export function buildSpeciesHtml(
  styleId: SpeciesStyleId,
  text: string,
  color?: string,
): string {
  const t = esc(text.trim());
  switch (styleId) {
    case 'comment_reply':
      return (
        `<div style="max-width:300px;background:#ffffff;border-radius:18px;` +
        `padding:12px 14px;box-shadow:0 4px 16px rgba(0,0,0,0.18);` +
        `font-family:${FONT_SYSTEM}">` +
        `<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">` +
        `<div style="width:26px;height:26px;border-radius:50%;background:#e5e5ea;` +
        `flex:none"></div>` +
        `<div style="font-size:12px;font-weight:600;color:#8e8e93">Responder al comentario</div>` +
        `</div>` +
        `<div style="font-size:17px;line-height:1.35;color:#111111">${t}</div>` +
        `</div>`
      );
    case 'iphone_note':
      return (
        `<div style="max-width:280px;background:#FFF9C4;border-radius:4px;` +
        `padding:14px 14px 16px;transform:rotate(-2deg);` +
        `box-shadow:0 4px 14px rgba(0,0,0,0.22);font-family:${FONT_SYSTEM};` +
        `position:relative">` +
        `<div style="position:absolute;top:-9px;left:50%;width:72px;height:18px;` +
        `margin-left:-36px;background:rgba(210,200,160,0.55);transform:rotate(1.5deg)"></div>` +
        `<div style="font-size:17px;line-height:1.4;color:#1c1c1e">${t}</div>` +
        `</div>`
      );
    case 'hand_arrow':
      return (
        `<div style="width:150px;transform:rotate(-6deg)">` +
        `${handArrowSvg(color ?? '#FF2D55')}` +
        (t
          ? `<div style="font-family:${FONT_ROUNDED};font-weight:800;font-size:22px;` +
            `color:${esc(color ?? '#FF2D55')};text-align:center;margin-top:2px">${t}</div>`
          : '') +
        `</div>`
      );
    case 'marker_highlight':
      return (
        `<div style="font-family:${FONT_SYSTEM};font-weight:900;font-size:34px;` +
        `line-height:1.25;color:#111111;text-align:center">` +
        `<span style="background:linear-gradient(180deg,rgba(255,228,92,0) 12%,` +
        `rgba(255,228,92,0.95) 12%,rgba(255,228,92,0.95) 88%,rgba(255,228,92,0) 88%);` +
        `padding:0 8px;box-decoration-break:clone;-webkit-box-decoration-break:clone">${t}</span>` +
        `</div>`
      );
    case 'editorial_badge':
      return (
        `<div style="display:inline-block;background:#0b0b0e;color:#ffffff;` +
        `font-family:${FONT_SYSTEM};font-weight:800;font-size:20px;` +
        `letter-spacing:3px;text-transform:uppercase;padding:10px 18px;` +
        `border-radius:999px;border:2px solid #ffffff;` +
        `box-shadow:0 0 0 2px #0b0b0e">${t}</div>`
      );
  }
}
