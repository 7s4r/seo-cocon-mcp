import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

const readOnly = (title: string) => ({ title, readOnlyHint: true, openWorldHint: false });

/** Build a fresh server with the three tools, for any transport. */
export function createServer(): McpServer {
  const server = new McpServer({
    name: "seo-topic-clusters-product-led",
    version: "1.0.2",
  });

  // ---------------------------------------------------------------------------
  // Tool 1: map_seo_funnel
  // ---------------------------------------------------------------------------
  server.tool(
    "map_seo_funnel",
    "SEO funnel cartography",
    {
      domain: z.string().describe("Domain name"),
      pillarTopic: z.string().describe("Pillar topic"),
      valueProp: z.string().describe("Value proposition"),
      language: z.enum(["fr", "en", "fr+en"]).default("fr").describe("Output language"),
      geoScope: z.enum(["national", "local"]).default("national").describe("Geographic scope"),
      geoArea: z.string().optional().describe("Geographic area (when local)"),
      funnelStage: z.enum(["informational", "transactional", "urgent", "all"]).default("all").describe("Funnel stage filter"),
    },
    readOnly("Map SEO funnel"),
    async ({ domain, pillarTopic, valueProp, language, geoScope, geoArea, funnelStage }) => {
      const geoRule =
        geoScope === "national"
          ? "GEOGRAPHIC RULE (national): strictly exclude any geographic modifier (city, region, country, \"near\", \"close to\"). Keywords must be generic with no local anchoring."
          : `GEOGRAPHIC RULE (local): include geographic modifiers for the area "${geoArea ?? ""}" (city, region, "near ${geoArea ?? ""}", "in ${geoArea ?? ""}").`;

      const stages =
        funnelStage === "all"
          ? "Informational, Transactional & Preparation, Urgency / Blockage"
          : funnelStage === "informational"
            ? "Informational"
            : funnelStage === "transactional"
              ? "Transactional & Preparation"
              : "Urgency / Blockage";

      const text = `SEO funnel cartography

Domain: ${domain}
Pillar topic: ${pillarTopic}
Value proposition: ${valueProp}
Language: ${language}
Geographic scope: ${geoScope}${geoArea ? ` (${geoArea})` : ""}
Funnel stages to cover: ${stages}

${geoRule}

FUNNEL STAGES:
1. Informational — the user wants to understand (definitions, guides, checklists).
2. Transactional & Preparation — the user compares and prepares a decision (pricing, steps, comparisons).
3. Urgency / Blockage — the user is stuck and wants an immediate solution (problem, error, deadline).

THEMATIC AXES: produce 4 to 5 thematic axes consistent with the pillar topic.

PRODUCT INTEGRATION: product integration angle with at most 1 utility mention and zero promotional tone. The product is presented as a tool at hand, never as a miracle solution.

Produce the full cartography in ${language}.`;

      return { content: [{ type: "text", text }] };
    }
  );

  // ---------------------------------------------------------------------------
  // Tool 2: build_linking_matrix
  // ---------------------------------------------------------------------------
  server.tool(
    "build_linking_matrix",
    "Internal linking matrix Hub <-> satellites",
    {
      hubSlug: z.string().describe("Slug of the hub page"),
      articles: z
        .array(
          z.object({
            id: z.string(),
            slug: z.string(),
            cluster: z.string(),
            primaryKeyword: z.string(),
          })
        )
        .min(1)
        .describe("Satellite articles"),
      language: z.enum(["fr", "en"]).default("fr").describe("Output language"),
    },
    readOnly("Build internal linking matrix"),
    async ({ hubSlug, articles, language }) => {
      const forbidden =
        language === "fr"
          ? ["cliquez ici", "en savoir plus", "cet article", "lire la suite"]
          : ["click here", "read more", "learn more", "this article"];

      const lines: string[] = [];
      lines.push(`# Internal linking matrix — Hub <-> satellites`);
      lines.push("");
      lines.push(`Hub: \`${hubSlug}\``);
      lines.push("");
      lines.push("| Satellite | Cluster | Primary keyword | Anchor to Hub (varied) | Sibling articles (1-2) | Exact incoming anchor |");
      lines.push("|---|---|---|---|---|---|");
      for (const a of articles) {
        lines.push(
          `| ${a.id} (\`${a.slug}\`) | ${a.cluster} | ${a.primaryKeyword} | varied anchor to ${hubSlug} | 1 to 2 sibling articles | exact incoming anchor |`
        );
      }
      lines.push("");
      lines.push("## Rules");
      lines.push("");
      lines.push("- Anchors to the hub: varied (no repeated identical anchor).");
      lines.push("- Each satellite links to 1 to 2 sibling articles in the same cluster.");
      lines.push("- The incoming anchor to the satellite must be the exact anchor (primary keyword).");
      lines.push("");
      lines.push("## Forbidden anchors");
      lines.push("");
      for (const f of forbidden) {
        lines.push(`- "${f}"`);
      }

      return { content: [{ type: "text", text: lines.join("\n") }] };
    }
  );

  // ---------------------------------------------------------------------------
  // Tool 3: generate_jsonld_bundle
  // ---------------------------------------------------------------------------
  server.tool(
    "generate_jsonld_bundle",
    "Generate a JSON-LD bundle (Article, BreadcrumbList, FAQPage)",
    {
      baseUrl: z.string().url().describe("Base URL (https)"),
      slug: z.string().describe("Page slug"),
      headline: z.string().describe("Headline"),
      description: z.string().describe("Description"),
      inLanguage: z.enum(["fr", "en"]).default("fr").describe("Language"),
      publisherName: z.string().describe("Publisher name"),
      faqs: z
        .array(z.object({ question: z.string(), answer: z.string() }))
        .min(1)
        .max(10)
        .describe("FAQs"),
      breadcrumbLabels: z
        .array(z.object({ name: z.string(), path: z.string() }))
        .optional()
        .describe("Breadcrumb labels"),
    },
    readOnly("Generate JSON-LD bundle"),
    async ({ baseUrl, slug, headline, description, inLanguage, publisherName, faqs, breadcrumbLabels }) => {
      const today = new Date().toISOString().slice(0, 10);
      const url = `${baseUrl.replace(/\/$/, "")}/${slug.replace(/^\//, "")}`;

      const article = {
        "@context": "https://schema.org",
        "@type": "Article",
        headline,
        description,
        url,
        inLanguage,
        datePublished: today,
        dateModified: today,
        publisher: { "@type": "Organization", name: publisherName },
      };

      const crumbs =
        breadcrumbLabels && breadcrumbLabels.length > 0
          ? breadcrumbLabels
          : [
              { name: inLanguage === "fr" ? "Accueil" : "Home", path: "/" },
              { name: inLanguage === "fr" ? "Guides" : "Guides", path: "/guides" },
              { name: headline, path: `/${slug.replace(/^\//, "")}` },
            ];

      const breadcrumbList = {
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: crumbs.map((c, i) => ({
          "@type": "ListItem",
          position: i + 1,
          name: c.name,
          item: `${baseUrl.replace(/\/$/, "")}${c.path.startsWith("/") ? c.path : "/" + c.path}`,
        })),
      };

      const faqPage = {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: faqs.map((f) => ({
          "@type": "Question",
          name: f.question,
          acceptedAnswer: { "@type": "Answer", text: f.answer },
        })),
      };

      const bundle = [
        `<script type="application/ld+json">${JSON.stringify(article)}</script>`,
        `<script type="application/ld+json">${JSON.stringify(breadcrumbList)}</script>`,
        `<script type="application/ld+json">${JSON.stringify(faqPage)}</script>`,
      ].join("\n");

      return { content: [{ type: "text", text: bundle }] };
    }
  );

  return server;
}
