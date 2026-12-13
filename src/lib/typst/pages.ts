// src/lib/typst/pages.ts
// typst.ts renders every page into one tall SVG (`svg.typst-doc` with one `g.typst-page` per page,
// stacked vertically). The preview shows them as separate sheets: each sheet is a window of the
// same SVG, clipped to one page's box. Browser only (DOMParser, HTML mode).
//
// Sheets are sliced per page (one `g.typst-page` per output SVG, viewBox = that page's box, defs
// kept), not N copies of the whole document: a 3-page résumé used to mount the full SVG three
// times over — the same DOM thrice on a phone.

export interface SvgPageBox {
    /** Top of the page in SVG user units. */
    y: number;
    height: number;
    width: number;
}

export interface SvgLayout {
    width: number;
    height: number;
    pages: SvgPageBox[];
}

export interface SvgPages {
    layout: SvgLayout;
    /** One sliced SVG string per page; empty when groups could not be read (caller windows the full SVG). */
    sheets: string[];
}

function num(v: string | null | undefined): number | null {
    if (v === null || v === undefined) return null;
    const n = Number.parseFloat(v);
    return Number.isFinite(n) ? n : null;
}

function translateY(transform: string | null): number | null {
    if (!transform) return null;
    const m = /translate\(\s*([-\d.e]+)(?:[\s,]+([-\d.e]+))?\s*\)/.exec(transform);
    return m ? num(m[2] ?? "0") : null;
}

function parseRoot(svg: string): Element | null {
    // The HTML parser, not "image/svg+xml": typst.ts output is not always well-formed XML (the strict parser
    // returns a <parsererror> document), which made every multi-page résumé show as one tall sheet. The HTML
    // parser reads inline SVG leniently and keeps SVG attribute case (viewBox).
    try {
        return new DOMParser().parseFromString(svg, "text/html").querySelector("svg");
    } catch {
        return null;
    }
}

function layoutOf(root: Element, fallbackPages: number): { layout: SvgLayout; groups: Element[] } | null {
    const vb = (root.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
    const width = (vb.length === 4 && Number.isFinite(vb[2]) ? vb[2] : null) ?? num(root.getAttribute("data-width")) ?? num(root.getAttribute("width"));
    const height = (vb.length === 4 && Number.isFinite(vb[3]) ? vb[3] : null) ?? num(root.getAttribute("data-height")) ?? num(root.getAttribute("height"));
    if (!width || !height) return null;

    const groups = [...root.querySelectorAll("g.typst-page")];
    const pages: SvgPageBox[] = [];
    for (const g of groups) {
        const y = translateY(g.getAttribute("transform"));
        const h = num(g.getAttribute("data-page-height"));
        const w = num(g.getAttribute("data-page-width")) ?? width;
        if (y === null || !h) { pages.length = 0; break; }
        pages.push({ y, height: h, width: w });
    }
    if (pages.length === 0) {
        const n = Math.max(1, fallbackPages);
        for (let i = 0; i < n; i++) pages.push({ y: (height / n) * i, height: height / n, width });
        return { layout: { width, height, pages }, groups: [] };
    }
    return { layout: { width, height, pages }, groups };
}

const PARSE_CACHE_MAX = 8;
const parseCache = new Map<string, SvgPages>();

/** Page boxes of a typst.ts SVG; falls back to `fallbackPages` equal slices when the markup is unexpected. */
export function svgLayout(svg: string, fallbackPages: number): SvgLayout | null {
    return parseSvgPages(svg, fallbackPages)?.layout ?? null;
}

/** Layout plus one sliced SVG per page (results memoised by the source string, small LRU). */
export function parseSvgPages(svg: string, fallbackPages: number): SvgPages | null {
    const cached = parseCache.get(svg);
    if (cached) { parseCache.delete(svg); parseCache.set(svg, cached); return cached; }
    const root = parseRoot(svg);
    if (!root) return null;
    const parsed = layoutOf(root, fallbackPages);
    if (!parsed) return null;
    const sheets: string[] = [];
    if (parsed.groups.length > 0) {
        const serializer = new XMLSerializer();
        parsed.layout.pages.forEach((page, i) => {
            const clone = root.cloneNode(true) as Element;
            clone.querySelectorAll("g.typst-page").forEach((g, j) => { if (j !== i) g.remove(); });
            clone.setAttribute("viewBox", `0 ${page.y} ${page.width} ${page.height}`);
            sheets.push(serializer.serializeToString(clone));
        });
    }
    const out: SvgPages = { layout: parsed.layout, sheets };
    parseCache.set(svg, out);
    while (parseCache.size > PARSE_CACHE_MAX) parseCache.delete(parseCache.keys().next().value as string);
    return out;
}
