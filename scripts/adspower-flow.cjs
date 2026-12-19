/* eslint-disable @typescript-eslint/no-require-imports -- Módulos instalados no Mac. */
const { ensureGoals } = require("./adspower-goals.cjs");
const { createCampaign, activateCampaign } = require("./adspower-campaign.cjs");
/* eslint-enable @typescript-eslint/no-require-imports */

const fail = code => { throw Object.assign(new Error(code), { code }); };
const validId = value => typeof value === "string" && /^[1-9]\d{0,18}$/.test(value);
const samePage = (proof, goals) => proof.pageViewConversionId === goals.pageViewConversionId &&
  proof.pageViewLabel === goals.pageViewLabel;

async function runButtons(ui, start, post, actions = { ensureGoals, createCampaign, activateCampaign }) {
  const { plan, orderId, customerId, stage } = start;
  if (plan.dailyBudget !== 30) fail("BUDGET");
  if (!["both", "campaign", "activate"].includes(stage) || typeof plan.autoActivate !== "boolean") fail("ACCOUNT");
  await post("buttonsProgress", { step: "GOALS" });
  const goals = await actions.ensureGoals(ui, plan);
  if (!validId(goals.purchase) || !validId(goals.pageView) || goals.purchase === goals.pageView ||
      (plan.purchase && plan.purchase !== goals.purchase) || (plan.pageView && plan.pageView !== goals.pageView))
    fail("GOALS");
  if (!validId(goals.pageViewConversionId) || !/^[A-Za-z0-9_-]{1,60}$/.test(goals.pageViewLabel || "")) fail("PAGEVIEW_TAG");

  async function activate(campaignId) {
    await ui.check();
    const result = await actions.activateCampaign(ui, { ...plan, campaignId });
    if (result.campaignId !== campaignId || result.status !== "ENABLED") fail("ACTIVATE");
    return post("finish", { purchase: goals.purchase, pageView: goals.pageView, campaignId, status: "ENABLED" });
  }
  if (stage === "activate") {
    if (!validId(plan.campaignId) || !samePage(plan, goals)) fail("ACTIVATE");
    await post("buttonsProgress", { step: "ACTIVATE" });
    return activate(plan.campaignId);
  }
  // A campanha pode ficar ativa ao clicar em Publicar. A ordem precisa ter
  // autorizado a veiculação e o servidor precisa confirmar a tag antes disso.
  const gate = await post("buttonsGoals", goals);
  if (!gate.installed || gate.autoActivate !== plan.autoActivate) fail("EASEFY");
  await post("buttonsProgress", { step: "CAMPAIGN" });
  await ui.check();
  const created = await actions.createCampaign(ui, { ...plan, purchase: goals.purchase, pageView: goals.pageView });
  const { campaignId, status } = created;
  if (!validId(campaignId) || (status !== "PAUSED" && !(status === "ENABLED" && plan.autoActivate))) fail("PUBLISH");
  const { activation } = await post("finish", { ...goals, campaignId, status });
  if (!activation) return;
  if (!plan.autoActivate || status !== "PAUSED" || activation.orderId !== orderId ||
      activation.customerId !== customerId || activation.campaignId !== campaignId ||
      activation.dailyBudget !== 30 || !samePage(activation, goals)) fail("ACTIVATE");
  return activate(campaignId);
}

module.exports = { runButtons };
