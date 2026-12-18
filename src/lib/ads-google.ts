// Google Ads REST v26. O servidor valida cada lote antes de enviá-lo sem falhas parciais.
import "server-only";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { ApiError } from "./errors";

type Fields = Record<string, unknown>;
type CampaignInput = {
  customerId: string;
  product: string;
  country: string;
  url: string;
  videoId: string;
  logoUrl: string;
  title: string;
  description: string;
  orderId: string;
  business: string;
  dailyBudget: number;
};
const object = (v: unknown): v is Fields => !!v && typeof v === "object" && !Array.isArray(v);
const numberId = (v: unknown): v is string => typeof v === "string" && /^[1-9]\d{0,18}$/.test(v);
const invalid = () => new ApiError(502, "O Google Ads não confirmou os dados. Confira a conta antes de continuar.");
const reviewGoals = () =>
  new ApiError(409, "Revise no Google Ads as ações de site Compra (primária) e Visualização de página (secundária).");
const amount = 30_000_000;

function customerNumber(value: string) {
  return typeof value === "string" && /^(?:\d{10}|\d{3}-\d{3}-\d{4})$/.test(value) ? value.replaceAll("-", "") : "";
}
function config() {
  const developer = process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
  const client = process.env.GOOGLE_ADS_CLIENT_ID;
  const secret = process.env.GOOGLE_ADS_CLIENT_SECRET;
  const refresh = process.env.GOOGLE_ADS_REFRESH_TOKEN;
  const login = process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID;
  const accounts = (process.env.GOOGLE_ADS_CUSTOMER_IDS ?? "").split(",").map((v) => customerNumber(v.trim()));
  if (
    !developer ||
    !client ||
    !secret ||
    !refresh ||
    [developer, client, secret, refresh].some((s) => !/^[\x21-\x7e]{1,8192}$/.test(s)) ||
    accounts.includes("") ||
    (login && !customerNumber(login))
  )
    return null;
  return { developer, client, secret, refresh, accounts, manager: login ? customerNumber(login) : "" };
}

export function googleConfigured(): boolean {
  return !!config();
}

async function post(url: string, headers: Record<string, string>, body: string, message: string) {
  try {
    const result = await fetch(url, {
      method: "POST",
      headers,
      body,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    if (!result.ok) {
      await result.body?.cancel();
      if ([401, 403].includes(result.status))
        throw new ApiError(403, "Confira o acesso à conta e as permissões do Google Ads.");
      if (result.status === 429)
        throw new ApiError(429, "Limite do Google Ads atingido. Aguarde antes de tentar novamente.");
      throw new ApiError(502, message);
    }
    const reader = result.body?.getReader();
    if (!reader) throw invalid();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 1024 * 1024) {
        await reader.cancel();
        throw invalid();
      }
      chunks.push(value);
    }
    const data: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!object(data) || data.error || data.partialFailureError) throw invalid();
    return data;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(502, message);
  }
}

async function connect(customerId: string) {
  const cfg = config();
  if (!cfg) throw new ApiError(503, "Configure o Google Ads e as contas autorizadas no servidor.");
  const id = customerNumber(customerId);
  if (!id || !cfg.accounts.includes(id)) throw new ApiError(403, "Conta do Google Ads não autorizada nesta integração.");
  const oauth = await post(
    "https://oauth2.googleapis.com/token",
    { "Content-Type": "application/x-www-form-urlencoded" },
    new URLSearchParams({
      grant_type: "refresh_token",
      client_id: cfg.client,
      client_secret: cfg.secret,
      refresh_token: cfg.refresh,
    }).toString(),
    "Confira as credenciais OAuth do Google Ads.",
  );
  if (typeof oauth.access_token !== "string" || !/^[\x21-\x7e]{1,8192}$/.test(oauth.access_token)) throw invalid();
  const base = "customers/" + id;
  const endpoint = "https://googleads.googleapis.com/v26/" + base + "/";
  const headers = {
    "Content-Type": "application/json",
    Authorization: "Bearer " + oauth.access_token,
    "developer-token": cfg.developer,
    ...(cfg.manager && { "login-customer-id": cfg.manager }),
  };
  async function search(query: string): Promise<Fields[]> {
    const data = await post(
      endpoint + "googleAds:search",
      headers,
      JSON.stringify({ query }),
      "Não foi possível consultar o Google Ads.",
    );
    const rows = data.results ?? (data.fieldMask ? [] : null);
    if (data.nextPageToken || !Array.isArray(rows) || !rows.every(object)) throw invalid();
    return rows;
  }
  async function mutate(service: "googleAds" | "conversionActions", operations: object[]) {
    const url = endpoint + service + ":mutate";
    const request = { partialFailure: false, [service === "googleAds" ? "mutateOperations" : "operations"]: operations };
    await post(
      url,
      headers,
      JSON.stringify({ ...request, validateOnly: true }),
      "O Google Ads recusou a validação. Confira permissões, dados e políticas da conta.",
    );
    // Sem repetição automática. Na retomada procuramos novamente pelos nomes e pela ordem.
    return post(
      url,
      headers,
      JSON.stringify({ ...request, validateOnly: false }),
      "Não foi possível confirmar a gravação. Verifique o Google Ads antes de tentar novamente.",
    );
  }
  const rows = await search(
    "SELECT customer.id, customer.currency_code, customer.descriptive_name, customer.status, " +
      "customer.manager, customer.conversion_tracking_setting.google_ads_conversion_customer FROM customer LIMIT 1",
  );
  const account = rows[0]?.customer;
  if (
    !object(account) ||
    account.id !== id ||
    account.manager !== false ||
    account.status !== "ENABLED" ||
    account.currencyCode !== "BRL"
  )
    throw new ApiError(409, "Selecione uma conta de anunciante habilitada no Google Ads com moeda BRL.");
  const name =
    typeof account.descriptiveName === "string" && account.descriptiveName.trim()
      ? account.descriptiveName.slice(0, 255)
      : id;
  return { search, mutate, base, name, currency: account.currencyCode, tracking: account.conversionTrackingSetting };
}
type Client = Awaited<ReturnType<typeof connect>>;

// Complementa a trava persistente da ordem e impede que duas ordens tentem criar
// as mesmas ações da conta ao mesmo tempo neste processo.
const pending = new Set<string>();
async function exclusive<T>(key: string, run: () => Promise<T>): Promise<T> {
  if (pending.has(key)) throw new ApiError(409, "O Google Ads já está processando essa solicitação. Aguarde a conclusão.");
  pending.add(key);
  try {
    return await run();
  } finally {
    pending.delete(key);
  }
}

export async function checkGoogleAccount(customerId: string): Promise<{ currency: string; name: string }> {
  const { currency, name } = await connect(customerId);
  return { currency, name };
}

const targets = [
  { category: "PURCHASE", name: "Onerundred - Compra", primaryForGoal: true, countingType: "MANY_PER_CLICK" },
  {
    category: "PAGE_VIEW",
    name: "Onerundred - Visualização de página",
    primaryForGoal: false,
    countingType: "ONE_PER_CLICK",
  },
];
async function existingActions(client: Client) {
  if (!object(client.tracking) || client.tracking.googleAdsConversionCustomer !== client.base)
    throw new ApiError(
      409,
      "Confira no Google Ads a conta responsável pelas conversões. Metas de uma conta gerente precisam de revisão.",
    );
  const rows = await client.search(
    "SELECT conversion_action.resource_name, conversion_action.owner_customer, conversion_action.type, " +
      "conversion_action.origin, conversion_action.category, conversion_action.primary_for_goal, conversion_action.status " +
      "FROM conversion_action WHERE conversion_action.category IN ('PURCHASE','PAGE_VIEW') AND conversion_action.status = 'ENABLED' LIMIT 101",
  );
  if (rows.length > 100) throw reviewGoals();
  const found = new Map<string, string>();
  for (const { conversionAction: action } of rows) {
    if (!object(action)) throw invalid();
    const target = targets.find((t) => t.category === action.category);
    if (!target || action.status !== "ENABLED" || typeof action.origin !== "string") throw invalid();
    if (action.origin !== "WEBSITE") continue;
    const resource = action.resourceName;
    if (
      action.ownerCustomer !== client.base ||
      action.type !== "WEBPAGE" ||
      action.primaryForGoal !== target.primaryForGoal ||
      found.has(target.category) ||
      typeof resource !== "string" ||
      !resource.startsWith(client.base + "/conversionActions/") ||
      !numberId(resource.split("/")[3]) ||
      resource.split("/").length !== 4
    )
      throw reviewGoals();
    found.set(target.category, resource);
  }
  return found;
}

export async function ensureGoogleGoals(customerId: string): Promise<{ purchase: string; pageView: string }> {
  return exclusive("goals/" + customerNumber(customerId), () => ensureActions(customerId));
}

async function ensureActions(customerId: string) {
  const client = await connect(customerId);
  let found = await existingActions(client);
  const missing = targets.filter((t) => !found.has(t.category));
  if (missing.length) {
    // Ao criar uma categoria, o Google pode adicioná-la automaticamente às metas padrão.
    // Nunca fazer essa mudança em conta com campanhas em veiculação.
    const live = await client.search("SELECT campaign.id FROM campaign WHERE campaign.status = 'ENABLED' LIMIT 1");
    if (live.length) throw reviewGoals();
    await client.mutate(
      "conversionActions",
      missing.map((target) => ({
        create: { ...target, status: "ENABLED", type: "WEBPAGE" },
      })),
    );
    found = await existingActions(client);
  }
  const purchase = found.get("PURCHASE"),
    pageView = found.get("PAGE_VIEW");
  if (!purchase || !pageView) throw reviewGoals();
  return { purchase, pageView };
}

const invalidLogo = () =>
  new ApiError(400, "Use um logo PNG quadrado de 128 a 4.096 pixels e até 5 MB ou o ID de um logo desta conta.");
async function readLogo(raw: string, account: string) {
  // O valor é um PNG em memória ou o ID de um recurso Google. Nunca baixar URLs recebidas.
  if (typeof raw !== "string") throw invalidLogo();
  const prefix = "data:image/png;base64,";
  if (!raw.startsWith(prefix)) {
    const id = raw.startsWith(account + "/assets/") ? raw.slice((account + "/assets/").length) : raw;
    if (!numberId(id)) throw invalidLogo();
    return { id };
  }
  if (raw.length > 7_000_000) throw invalidLogo();
  const data = raw.slice(prefix.length);
  const bytes = Buffer.from(data, "base64");
  if (
    bytes.length > 5_000_000 ||
    bytes.toString("base64") !== data ||
    bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a"
  )
    throw invalidLogo();
  try {
    const image = sharp(bytes, { failOn: "warning", limitInputPixels: 4096 ** 2, ignoreIcc: true });
    const meta = await image.metadata();
    if (meta.format !== "png" || meta.width !== meta.height || meta.width < 128 || (meta.pages ?? 1) !== 1)
      throw invalidLogo();
    await image.resize(16, 16).raw().timeout({ seconds: 3 }).toBuffer();
  } catch {
    throw invalidLogo();
  }
  return { data };
}

async function checkLogo(client: Client, id: string) {
  const rows = await client.search(
    "SELECT asset.resource_name, asset.type, asset.image_asset.mime_type, " +
      "asset.image_asset.full_size.width_pixels, asset.image_asset.full_size.height_pixels FROM asset WHERE asset.id = " +
      id +
      " LIMIT 1",
  );
  const asset = rows[0]?.asset;
  if (
    !object(asset) ||
    asset.resourceName !== client.base + "/assets/" + id ||
    asset.type !== "IMAGE" ||
    !object(asset.imageAsset) ||
    typeof asset.imageAsset.mimeType !== "string" ||
    !["IMAGE_PNG", "IMAGE_JPEG", "IMAGE_GIF"].includes(asset.imageAsset.mimeType)
  )
    throw invalidLogo();
  const full = asset.imageAsset.fullSize;
  if (
    !object(full) ||
    !numberId(full.widthPixels) ||
    full.widthPixels !== full.heightPixels ||
    Number(full.widthPixels) < 128
  )
    throw invalidLogo();
}

function checkedText(value: string, max: number) {
  return typeof value === "string" && !!value.trim() && value.length <= max && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value);
}
function validate(data: CampaignInput) {
  if (
    !data ||
    !customerNumber(data.customerId) ||
    data.dailyBudget !== 30 ||
    typeof data.country !== "string" ||
    !/^[A-Z]{2}$/.test(data.country) ||
    !checkedText(data.product, 500) ||
    !checkedText(data.business, 25) ||
    !checkedText(data.title, 40) ||
    !checkedText(data.description, 90) ||
    typeof data.orderId !== "string" ||
    !/^[\w-]{1,128}$/.test(data.orderId) ||
    typeof data.videoId !== "string" ||
    !/^[\w-]{11}$/.test(data.videoId)
  )
    throw new ApiError(400, "Confira a conta, o país, o orçamento de R$ 30, o vídeo e os textos da campanha.");
  if (
    !checkedText(data.url, 2048) ||
    !/^https:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,63}(?:\/[^\s\\]*)?$/i.test(data.url) ||
    !URL.canParse(data.url) ||
    /\.(?:localhost|internal|local)$/i.test(new URL(data.url).hostname)
  )
    throw new ApiError(400, "Informe a página HTTPS publicada para o anúncio.");
}

async function locationFor(client: Client, country: string) {
  const currencies = await client.search(
    "SELECT currency_constant.code, currency_constant.demand_gen_info.minimum_budget_per_day_micros " +
      "FROM currency_constant WHERE currency_constant.code = 'BRL'",
  );
  const currency = currencies[0]?.currencyConstant;
  if (
    !object(currency) ||
    currency.code !== "BRL" ||
    !object(currency.demandGenInfo) ||
    !numberId(currency.demandGenInfo.minimumBudgetPerDayMicros)
  )
    throw invalid();
  if (Number(currency.demandGenInfo.minimumBudgetPerDayMicros) > amount)
    throw new ApiError(409, "O mínimo do Google Ads ultrapassa R$ 30 diários. O orçamento foi preservado.");
  const rows = await client.search(
    "SELECT geo_target_constant.resource_name, geo_target_constant.country_code, geo_target_constant.status, " +
      "geo_target_constant.target_type FROM geo_target_constant WHERE geo_target_constant.country_code = '" +
      country +
      "' AND geo_target_constant.target_type = 'Country' AND geo_target_constant.status = 'ENABLED' LIMIT 2",
  );
  const geo = rows[0]?.geoTargetConstant;
  if (
    rows.length !== 1 ||
    !object(geo) ||
    geo.countryCode !== country ||
    geo.status !== "ENABLED" ||
    geo.targetType !== "Country" ||
    typeof geo.resourceName !== "string" ||
    !/^geoTargetConstants\/[1-9]\d{0,18}$/.test(geo.resourceName)
  )
    throw new ApiError(400, "O país não está disponível para segmentação no Google Ads.");
  return geo.resourceName;
}

const digest = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 20);
function campaignLink(id: string) {
  return { id, url: "https://ads.google.com/aw/campaigns?campaignId=" + id };
}

export async function createPausedCampaign(data: CampaignInput): Promise<{ id: string; url: string }> {
  validate(data);
  return exclusive(customerNumber(data.customerId) + "/" + data.orderId, () => createPaused({ ...data }));
}

async function createPaused(data: CampaignInput) {
  const logo = await readLogo(data.logoUrl, "customers/" + customerNumber(data.customerId));
  const client = await connect(data.customerId);
  const { country, product, title, description, business, videoId, url } = data;
  // O marcador não contém texto do usuário. Uma edição da mesma ordem exige conciliação.
  const marker = "Onerundred-" + digest(data.orderId) + "-";
  const signature = digest(
    JSON.stringify([country, product, title, description, business, videoId, url, data.logoUrl, amount]),
  );
  const name = marker + signature + " " + country + " " + Array.from(product).slice(0, 40).join("").trim();
  const matches = await client.search(
    "SELECT campaign.id, campaign.status, campaign.name, campaign.advertising_channel_type " +
      "FROM campaign WHERE campaign.name LIKE '" +
      marker +
      "%' AND campaign.status IN ('PAUSED','ENABLED','REMOVED') LIMIT 2",
  );
  if (matches.length) {
    const found = matches[0].campaign;
    if (
      matches.length !== 1 ||
      !object(found) ||
      found.name !== name ||
      found.status !== "PAUSED" ||
      found.advertisingChannelType !== "DEMAND_GEN" ||
      !numberId(found.id)
    )
      throw new ApiError(409, "Já existe uma campanha dessa ordem. Confira o Google Ads antes de continuar.");
    return campaignLink(found.id);
  }

  if ((await existingActions(client)).size !== targets.length) throw reviewGoals();
  const location = await locationFor(client, country);
  if (logo.id) await checkLogo(client, logo.id);
  const budget = client.base + "/campaignBudgets/-1";
  const campaign = client.base + "/campaigns/-2";
  const group = client.base + "/adGroups/-3";
  const video = client.base + "/assets/-4";
  const logoAsset = client.base + "/assets/" + (logo.id ?? "-5");
  // IDs temporários e lote atômico. Sem operação de ativação, edição ou upload de vídeo.
  const operations = [
    {
      campaignBudgetOperation: {
        create: {
          resourceName: budget,
          amountMicros: String(amount),
          deliveryMethod: "STANDARD",
          explicitlyShared: false,
        },
      },
    },
    {
      campaignOperation: {
        create: {
          resourceName: campaign,
          name,
          status: "PAUSED",
          advertisingChannelType: "DEMAND_GEN",
          campaignBudget: budget,
          maximizeConversions: {},
          demandGenCampaignSettings: { upgradedTargeting: true },
          containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING",
        },
      },
    },
    {
      adGroupOperation: {
        create: {
          resourceName: group,
          name,
          campaign,
          status: "PAUSED",
          demandGenAdGroupSettings: {
            channelControls: {
              selectedChannels: {
                youtubeInFeed: true,
                youtubeInStream: true,
                youtubeShorts: true,
                gmail: false,
                display: false,
                discover: false,
                maps: false,
              },
            },
          },
        },
      },
    },
    { adGroupCriterionOperation: { create: { adGroup: group, location: { geoTargetConstant: location } } } },
    { assetOperation: { create: { resourceName: video, youtubeVideoAsset: { youtubeVideoId: videoId } } } },
    ...(logo.data
      ? [{ assetOperation: { create: { resourceName: logoAsset, name: marker + "logo", imageAsset: { data: logo.data } } } }]
      : []),
    {
      adGroupAdOperation: {
        create: {
          adGroup: group,
          status: "PAUSED",
          ad: {
            name: marker + "video",
            finalUrls: [url],
            demandGenVideoResponsiveAd: {
              businessName: { text: business },
              headlines: [{ text: title }],
              longHeadlines: [{ text: title }],
              descriptions: [{ text: description }],
              videos: [{ asset: video }],
              logoImages: [{ asset: logoAsset }],
            },
          },
        },
      },
    },
  ];
  const { mutateOperationResponses: responses } = await client.mutate("googleAds", operations);
  if (!Array.isArray(responses) || responses.length !== operations.length) throw invalid();
  const resource = responses[1]?.campaignResult?.resourceName;
  const prefix = client.base + "/campaigns/";
  if (typeof resource !== "string" || !resource.startsWith(prefix) || !numberId(resource.slice(prefix.length)))
    throw invalid();
  return campaignLink(resource.slice(prefix.length));
}
