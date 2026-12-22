import { Parser } from "htmlparser2";

export interface ParsedPage {
  title: string;
  heading: string;
  canonical?: string;
  noindex: boolean;
  base?: string;
  links: string[];
}

const MAX_TEXT = 300;
const MAX_LINKS = 5000;

export function parseHtml(html: string): ParsedPage {
  const page: ParsedPage = { title: "", heading: "", noindex: false, links: [] };
  let field: "title" | "heading" | undefined;
  let inSvg = 0;

  const parser = new Parser({
    onopentag(name, attributes) {
      if (name === "svg") inSvg++;
      else if (name === "title" && !inSvg && !page.title) field = "title";
      else if (name === "h1" && !page.heading) field = "heading";
      else if (name === "base") page.base ??= attributes.href;
      else if (name === "a" && attributes.href && page.links.length < MAX_LINKS) page.links.push(attributes.href);
      else if (name === "link" && attributes.rel?.toLowerCase().split(/\s+/).includes("canonical")) {
        page.canonical ??= attributes.href;
      } else if (name === "meta" && ["robots", "googlebot"].includes(attributes.name?.toLowerCase())) {
        if (isNoindex(attributes.content)) page.noindex = true;
      }
    },
    ontext(text) {
      if (field && page[field].length < MAX_TEXT) page[field] += text;
    },
    onclosetag(name) {
      if (name === "svg") inSvg--;
      if (name === "title" || name === "h1") field = undefined;
    },
  });
  parser.end(html);

  page.title = clean(page.title);
  page.heading = clean(page.heading);
  return page;
}

export function isNoindex(value = ""): boolean {
  return /\b(noindex|none)\b/i.test(value);
}

function clean(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
}

/** Read the `<loc>` values of a sitemap or a sitemap index. */
export function parseSitemap(xml: string): { isIndex: boolean; locations: string[] } {
  const locations: string[] = [];
  let isIndex = false;
  let current: string | undefined;
  const parser = new Parser(
    {
      onopentag(name) {
        if (name === "sitemapindex") isIndex = true;
        // The exact name leaves out <image:loc> and <video:content_loc>.
        if (name === "loc") current = "";
      },
      ontext(text) {
        if (current !== undefined) current += text;
      },
      onclosetag(name) {
        if (name !== "loc" || current === undefined) return;
        if (current.trim()) locations.push(current.trim());
        current = undefined;
      },
    },
    { xmlMode: true }
  );
  parser.end(xml);
  return { isIndex, locations };
}
