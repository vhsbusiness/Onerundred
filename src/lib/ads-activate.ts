// Executado somente no script de ativação, depois de conferir conta, moeda,
// autorização da campanha, conversões e destino do PageView.
export const activationScript = String.raw`
  function one(query) {
    const results = rows(query + " LIMIT 2");
    if (results.length !== 1) throw Error();
    return results[0];
  }

  function verified() {
    const byId = " WHERE campaign.id = " + plan.campaignId;
    const record = one("SELECT campaign.resource_name, campaign.status, campaign.name, " +
      "campaign.advertising_channel_type, campaign.bidding_strategy_type, campaign_budget.amount_micros, " +
      "campaign_budget.explicitly_shared FROM campaign" + byId);
    const camp = record.campaign;
    if (!camp || camp.resourceName !== base + "/campaigns/" + plan.campaignId || camp.name !== plan.name ||
        camp.advertisingChannelType !== "DEMAND_GEN" || camp.biddingStrategyType !== "MAXIMIZE_CONVERSIONS" ||
        String(record.campaignBudget.amountMicros) !== "30000000" || record.campaignBudget.explicitlyShared !== false ||
        !["ENABLED","PAUSED"].includes(camp.status)) throw Error();

    const channels = ["youtube_in_feed","youtube_in_stream","youtube_shorts","discover","display","gmail","maps"]
      .map(k => "ad_group.demand_gen_ad_group_settings.channel_controls.selected_channels." + k).join(", ");
    const group = one("SELECT ad_group.resource_name, ad_group.id, ad_group.status, ad_group.campaign, ad_group.name, " +
      channels + " FROM ad_group" + byId + " AND ad_group.status != 'REMOVED'").adGroup;
    if (!group || group.campaign !== camp.resourceName || group.name !== plan.name ||
        !validId(String(group.id)) || group.resourceName !== base + "/adGroups/" + group.id ||
        group.status !== camp.status) throw Error();
    const selected = group.demandGenAdGroupSettings.channelControls.selectedChannels;
    if (!selected.youtubeInFeed || !selected.youtubeInStream || !selected.youtubeShorts ||
        selected.gmail || selected.maps || selected.discover || selected.display) throw Error();

    const byGroup = " WHERE ad_group.id = " + group.id;
    const region = one("SELECT geo_target_constant.resource_name, geo_target_constant.country_code " +
      "FROM geo_target_constant WHERE geo_target_constant.country_code = '" + plan.country +
      "' AND geo_target_constant.target_type = 'Country' AND geo_target_constant.status = 'ENABLED'").geoTargetConstant;
    const location = one("SELECT ad_group_criterion.negative, ad_group_criterion.status, " +
      "ad_group_criterion.location.geo_target_constant FROM ad_group_criterion" + byGroup +
      " AND ad_group_criterion.type = 'LOCATION' AND ad_group_criterion.status != 'REMOVED'").adGroupCriterion;
    if (region.countryCode !== plan.country || !region.resourceName || location.negative !== false ||
        location.status !== "ENABLED" || location.location.geoTargetConstant !== region.resourceName) throw Error();

    const creativeFields = ["videos","business_name","headlines","descriptions","long_headlines"]
      .map(k => "ad_group_ad.ad.demand_gen_video_responsive_ad." + k).join(", ");
    const item = one("SELECT ad_group_ad.resource_name, ad_group_ad.ad_group, ad_group_ad.status, " +
      "ad_group_ad.ad.name, ad_group_ad.ad.final_urls, " + creativeFields + " FROM ad_group_ad" + byGroup +
      " AND ad_group_ad.status != 'REMOVED'").adGroupAd;
    const adPrefix = base + "/adGroupAds/" + group.id + "~";
    if (item.adGroup !== group.resourceName || !item.resourceName.startsWith(adPrefix) ||
        !validId(item.resourceName.slice(adPrefix.length)) || item.status !== camp.status ||
        item.ad.name !== plan.marker + "video" || item.ad.finalUrls.length !== 1 ||
        item.ad.finalUrls[0] !== plan.url) throw Error();
    const ad = item.ad.demandGenVideoResponsiveAd;
    if (ad.businessName.text !== plan.creative.businessName.text) throw Error();
    const textSet = a => JSON.stringify(a.map(x => x.text).sort());
    for (const key of ["headlines","longHeadlines","descriptions"])
      if (textSet(ad[key]) !== textSet(plan.creative[key])) throw Error();
    const videoRef = ad.videos.length === 1 && ad.videos[0].asset;
    if (!videoRef || !videoRef.startsWith(base + "/assets/") ||
        !validId(videoRef.slice((base + "/assets/").length))) throw Error();
    const video = one("SELECT asset.resource_name, asset.youtube_video_asset.youtube_video_id FROM asset " +
      "WHERE asset.resource_name = '" + videoRef + "'").asset;
    if (video.resourceName !== videoRef || video.youtubeVideoAsset.youtubeVideoId !== plan.videoId) throw Error();
    return {camp,group,item};
  }

  const current = verified();
  if (current.camp.status === "PAUSED") {
    const enable = resource => ({update:{resourceName:resource.resourceName,status:"ENABLED"},updateMask:"status"});
    commit([
      {adGroupAdOperation:enable(current.item)},
      {adGroupOperation:enable(current.group)},
      {campaignOperation:enable(current.camp)}
    ]);
    if (verified().camp.status !== "ENABLED") throw Error();
  }
  receipt({orderId:plan.orderId,customerId:plan.customerId,action:"activate",campaignId:plan.campaignId,status:"ENABLED"});
`;
