export const ADS_ENDPOINT = "/api/agentes/google-ads";
export const dailyBudget = 30;
export const adsSteps = {
  brief: "Ordem e textos",
  account: "Conta Google Ads",
  page: "Página, logo e roteiro",
  dns: "CNAME na GoDaddy",
  publish: "Domínio e publicação",
  channel: "Criar canal do YouTube",
  video: "Vídeo de 10 segundos no YouTube",
  goals: "Compra e visualização de página",
  billing: "Pagamento e tags conferidos por você",
  campaign: "Criação da campanha de vídeo",
  activate: "Ativação no Google Ads",
} as const;
export type AdsStep = keyof typeof adsSteps;
export type AdsPage = {
  id: string;
  editor: string;
  prompt: string;
  zone: string;
  host: string;
  target: string;
  link?: string;
  pending?: "DNS" | "SSL";
};
export type AdsCampaignCopy = {
  business: string;
  headlines: string[];
  longHeadlines: string[];
  descriptions: string[];
};
export type AdsOrder = {
  campaignCopy?: AdsCampaignCopy;
  id: string;
  automatic?: boolean;
  autoActivate?: boolean;
  connectorRetries?: number;
  retryAt?: number;
  commercial?: boolean;
  executionRequested?: boolean;
  executionError?: boolean;
  pageViewInstalled?: boolean;
  activationFlow?: boolean;
  activationApproval?: { campaignId: string; confirmedAt: string; dailyBudget: number };
  mp4Ready?: boolean;
  videoFailure?: "rejected" | "uncertain";
  profileNo?: string;
  product: string;
  country: string;
  business: string;
  customerId: string;
  domain: string;
  domainId?: string;
  domainZone?: string;
  channelTask?: { boardId: string; cardId: string; boardName: string; listName: string };
  channelBlocked?: boolean;
  videoSource?: "manual";
  channelId: string;
  modelId: string;
  modelName?: string;
  branchId: string;
  rootId: string;
  title: string;
  description: string;
  videoTitle: string;
  complete: AdsStep[];
  account?: string;
  page?: AdsPage;
  videoId?: string;
  purchase?: string;
  pageView?: string;
  campaign?: { id: string; url: string; status?: "PAUSED" | "ENABLED" };
  mapIssue?: boolean;
  uploadPending?: boolean;
  poll?: "publish" | "video";
  polls?: number;
};
export type AdsConfig = {
  domains: AdsDomain[];
  google: boolean;
  youtube: boolean;
  godaddy: boolean;
  easefy: boolean;
  cloud: boolean;
  models: { id: string; name: string; uses: number }[];
  branches: { id: string; name: string }[];
};
export type AdsDomain = {
  id: string;
  zone: string;
  host: string;
  state: "available" | "reserved" | "used" | "blocked";
  orderId?: string;
};
export type AdsView = { order: AdsOrder; status: string; message: string; version: string };
export const adsCard = (id: string) => id.startsWith("ads-");
export function orderSteps(order: AdsOrder): AdsStep[] {
  const steps = (Object.keys(adsSteps) as AdsStep[]).filter(k =>
    (k !== "activate" || order.activationFlow) &&
    (k !== "billing" || !order.autoActivate) &&
    (k !== "channel" || (order.profileNo && (order.complete.includes("channel") || !order.complete.includes("video")))),
  );
  if (order.activationFlow && !order.autoActivate) {
    steps.splice(steps.indexOf("billing"), 1);
    steps.splice(steps.indexOf("activate"), 0, "billing");
  }
  return steps;
}
export const nextStep = (order: AdsOrder) => orderSteps(order).find((k) => !order.complete.includes(k));
