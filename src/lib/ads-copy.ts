import "server-only";
import { createHash } from "node:crypto";
import { domainToUnicode } from "node:url";
import { parse } from "tldts";
import type { AdsCampaignCopy } from "./ads-types";
import { ApiError } from "./errors";
import { homeCopy } from "./ads-copy-home";
import { practiceCopy } from "./ads-copy-practice";
import { observationCopy } from "./ads-copy-observation";

// A ordem de cada conjunto é 5 títulos, 5 títulos longos e 5 descrições.
// O catálogo fica só no servidor. O cartão recebe apenas o conjunto da página.
const catalog = new Map(Object.entries({ ...homeCopy, ...practiceCopy, ...observationCopy }));
type Source = { domain: string; title: string; description: string; modelId?: string };

export function businessFromDomain(domain: string) {
  const label = parse(domain).domainWithoutSuffix;
  if (!label) throw new ApiError(400, "Confira o domínio da página.");
  const name = domainToUnicode(label).replace(/(^|-)(\p{L})/gu, (part) => part.toUpperCase());
  return Array.from(name).slice(0, 25).join("").replace(/-+$/, "");
}

export function campaignCopy({ domain, title, description, modelId }: Source): AdsCampaignCopy {
  const business = businessFromDomain(domain);
  const lines = catalog.get(modelId ?? "") ?? [];
  const seen = new Set<string>();
  function select(limit: number, candidates: string[]) {
    const group: string[] = [];
    for (const candidate of candidates) {
      const text = candidate.trim().replace(/\s+/gu, " ");
      const key = text.normalize("NFKC").toLowerCase();
      if (!text || text.length > limit || /[<>…\p{Cc}]|\.{3}/u.test(text) || seen.has(key)) continue;
      seen.add(key);
      group.push(text);
      if (group.length === 5) return group;
    }
    throw new ApiError(400, "Confira os textos do anúncio da página.");
  }

  // Se o Easefy adicionar um modelo, a ordem continua com o título e a abertura
  // da própria página. Nunca reutilizar textos de outro tema nem cortar frases.
  const topic = title.includes("…") || title.includes("...") ? business : title.trim();
  const headlines = select(40, [
    title, ...lines.slice(0, 5),
    "Explore " + business, "A closer look", "Watch the short film", "From " + business,
    "Read the full story", "Behind the details", "Take a second look",
  ]);
  const longHeadlines = select(90, [
    ...lines.slice(5, 10),
    topic + " | Explore the details in the full guide",
    "Watch the short introduction to “" + topic + "”",
    "Read “" + topic + "” at " + business,
    "Start with the video and follow the story on " + business,
    "A closer look at the ideas behind “" + topic + "”",
    "Visit " + business + " for the full story behind this short film",
    "Choose a detail in the video and explore it in the guide",
  ]);
  const descriptions = select(90, [
    description, ...lines.slice(10, 15),
    "See the video, then read “" + topic + "” in full.",
    "Explore the details of the scene with " + business + ".",
    "Read the short guide and pick one idea to try for yourself.",
    "Take a moment to see what stands out in “" + topic + "”.",
    "Discover the story behind this clip on " + business + ".",
    "Watch the introduction at your own pace and return to the page for more.",
    "Open the page to explore the topic in more detail.",
  ]);
  return { business, headlines, longHeadlines, descriptions };
}

const digest = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 20);

// Os dois meios de criação usam os mesmos textos, destino, país e identidade.
// Uma mudança de conteúdo nunca deve criar uma segunda campanha da mesma ordem.
export function videoCampaign(
  data: Omit<Source, "domain"> & {
    orderId: string; product: string; country: string; videoId: string; url: string; logoUrl: string;
  },
) {
  // O país da ordem continua como digitado. A consulta de local usa ISO 3166-1.
  const country = data.country === "UK" ? "GB" : data.country;
  const copy = campaignCopy({ ...data, domain: new URL(data.url).hostname });
  const asset = (text: string) => ({ text });
  const creative = {
    businessName: asset(copy.business),
    headlines: copy.headlines.map(asset),
    longHeadlines: copy.longHeadlines.map(asset),
    descriptions: copy.descriptions.map(asset),
  };
  const marker = "Onerundred-" + digest(data.orderId) + "-";
  const signature = digest(
    JSON.stringify([country, data.product, creative, data.videoId, data.url, data.logoUrl, 30_000_000]),
  );
  const name = marker + signature + " " + country + " " + Array.from(data.product).slice(0, 40).join("").trim();
  return { country, name, marker, creative };
}
