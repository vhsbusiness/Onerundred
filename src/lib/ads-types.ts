export const ADS_ENDPOINT = "/api/agentes/google-ads";
export const dailyBudget = 30;
export const adsSteps = {
  brief: "Ordem e textos",
  account: "Conta Google Ads",
  page: "Página, logo e roteiro",
  dns: "CNAME na GoDaddy",
  publish: "Domínio e publicação",
  video: "Vídeo de 10 segundos no YouTube",
  goals: "Compra e visualização de página",
  billing: "Pagamento e tags conferidos por você",
  campaign: "Campanha pausada no Google Ads",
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
export type AdsOrder = {
  id: string;
  profileNo?: string;
  product: string;
  country: string;
  business: string;
  customerId: string;
  domain: string;
  channelId: string;
  modelId: string;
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
  campaign?: { id: string; url: string };
  mapIssue?: boolean;
  uploadPending?: boolean;
  poll?: "publish" | "video";
  polls?: number;
};
export type AdsConfig = {
  google: boolean;
  youtube: boolean;
  godaddy: boolean;
  easefy: boolean;
  cloud: boolean;
  models: { id: string; name: string }[];
  branches: { id: string; name: string }[];
};
export type AdsView = { order: AdsOrder; status: string; message: string; version: string };
export const adsCard = (id: string) => id.startsWith("ads-");
export const nextStep = (order: AdsOrder) => (Object.keys(adsSteps) as AdsStep[]).find((k) => !order.complete.includes(k));
