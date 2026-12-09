// Google Maps 页面选择器集中在这里。Google 改版时只需要改这个文件。
// 类名 jftiEf / wiI7pd 是混淆名，最容易失效；优先用 aria-label 与文本锚点。

export const SEL = {
  reviewItem: "[data-review-id]",
  starImg: '[role="img"][aria-label*="star" i], [role="img"][aria-label*="étoile" i]',
  reviewText: ".wiI7pd",
  headerRating: '[role="img"][aria-label]',
};

export const TEXT = {
  consentReject: /^(Reject all|Tout refuser)$/i,
  reviewsTab: /(?:^| - )(Reviews|Avis)(?:$|\s|\()/i,
  sortButton: /^(Sort reviews|Trier les avis)$/i,
  sortNewest: /^(Newest|Most recent|(?:Avis )?(?:Les plus récents|Plus récents))$/i,
  dismiss: /^(Dismiss|Ignorer|Non merci)$/i,
  more: /^(More|Plus)$/i,
  ownerReply: /Response from the owner|Réponse du propriétaire/i,
  starsLabel: /^(\d)\s*(?:stars?|étoiles?),?\s*([\d\s  ,.]+)\s*(?:reviews?|avis)/i,
  ratingLabel: /^(\d(?:[.,]\d)?)\s*(?:stars?|étoiles?)\s*$/i,
};
