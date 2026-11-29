/** SOURCE OF TRUTH: Social posting messages — WHAT: the plain words saved on a post target or account (`error_code` → text) in English and Hindi / WHY: the worker stores the English line; the admin (built later) shows either language from the same code */

/** Codes the app writes in `social_post_target.error_code` and account status messages. */
export type SocialMessageCode =
  | 'sold_out'
  | 'product_gone'
  | 'no_image'
  | 'daily_limit_moved'
  | 'rate_limit_moved'
  | 'not_ready_moved'
  | 'token_invalid'
  | 'permission'
  | 'aspect_ratio'
  | 'image_fetch'
  | 'meta_refused'
  | 'meta_unreachable'
  | 'account_removed'
  | 'gave_up'
  | 'ig_personal'
  | 'ig_not_linked'
  | 'no_pages'
  | 'not_configured'
  | 'network_not_ready'
  | 'needs_video'
  | 'video_later'
  | 'reposted_recently'
  | 'daily_cap'
  | 'awaiting_caption'
  | 'awaiting_approval'
  | 'automation_exists'
  | 'automation_missing'

export const socialMessages: Record<SocialMessageCode, string> = {
  sold_out: 'Sold out, not posted',
  product_gone: 'The product was archived or deleted, not posted',
  no_image: 'The product has no picture, not posted',
  daily_limit_moved: 'Moved: Instagram allows 100 posts a day',
  rate_limit_moved: 'Moved 10 minutes later: Meta asked us to slow down',
  not_ready_moved: 'Instagram is still preparing the picture; trying again in a minute',
  token_invalid: 'Facebook access ended. Connect the account again.',
  permission: 'Meta did not allow this post. Connect the account again and allow posting.',
  aspect_ratio: 'Instagram refused the picture shape',
  image_fetch: 'Instagram could not download the picture',
  meta_refused: 'Meta refused the post',
  meta_unreachable: 'Could not reach Meta. We will try again.',
  account_removed: 'The account was disconnected, not posted',
  gave_up: 'Could not post after several tries',
  ig_personal: 'Your Instagram is a personal account. Switch it to a business or creator account.',
  ig_not_linked: 'This Facebook Page has no Instagram account linked to it.',
  no_pages: 'No Facebook Page was shared. Connect again and pick your Page.',
  not_configured: 'Social posting is not set up on this platform yet.',
  network_not_ready: 'Posting to this network is not connected yet, not posted',
  needs_video: 'YouTube needs a video, not posted',
  video_later: 'Posting videos here is coming soon, not posted',
  reposted_recently: 'Posted recently, skipped so followers do not see it twice',
  daily_cap: 'Today’s automatic posts are done; this one was skipped',
  awaiting_caption: 'Writing the caption',
  awaiting_approval: 'Waiting for your approval',
  automation_exists: 'There is already an automation of this kind. Edit that one instead.',
  automation_missing: 'This automation was removed.',
}

/** Hindi, same keys (docs/i18n-glossary.md: plain Hindi, brand and product names in English). */
export const socialMessagesHi: Record<SocialMessageCode, string> = {
  sold_out: 'स्टॉक खत्म, पोस्ट नहीं किया',
  product_gone: 'प्रोडक्ट आर्काइव या डिलीट हो गया, पोस्ट नहीं किया',
  no_image: 'प्रोडक्ट की कोई फ़ोटो नहीं है, पोस्ट नहीं किया',
  daily_limit_moved: 'आगे बढ़ाया: Instagram दिन में 100 पोस्ट ही करने देता है',
  rate_limit_moved: '10 मिनट आगे बढ़ाया: Meta ने धीमा चलने को कहा',
  not_ready_moved: 'Instagram अभी फ़ोटो तैयार कर रहा है; एक मिनट में फिर कोशिश करेंगे',
  token_invalid: 'Facebook की पहुँच खत्म हो गई। अकाउंट फिर से जोड़ें।',
  permission: 'Meta ने यह पोस्ट करने नहीं दी। अकाउंट फिर से जोड़ें और पोस्ट करने की अनुमति दें।',
  aspect_ratio: 'Instagram ने फ़ोटो का आकार नहीं माना',
  image_fetch: 'Instagram फ़ोटो डाउनलोड नहीं कर पाया',
  meta_refused: 'Meta ने पोस्ट नहीं मानी',
  meta_unreachable: 'Meta से जुड़ नहीं पाए। हम फिर कोशिश करेंगे।',
  account_removed: 'अकाउंट हटा दिया गया, पोस्ट नहीं किया',
  gave_up: 'कई बार कोशिश के बाद भी पोस्ट नहीं हो पाई',
  ig_personal: 'आपका Instagram पर्सनल अकाउंट है। इसे बिज़नेस या क्रिएटर अकाउंट में बदलें।',
  ig_not_linked: 'इस Facebook Page से कोई Instagram अकाउंट जुड़ा नहीं है।',
  no_pages: 'कोई Facebook Page शेयर नहीं हुआ। फिर से जोड़ें और अपना Page चुनें।',
  not_configured: 'इस प्लेटफ़ॉर्म पर Social posting अभी सेट नहीं है।',
  network_not_ready: 'इस नेटवर्क पर पोस्ट करना अभी जुड़ा नहीं है, पोस्ट नहीं किया',
  needs_video: 'YouTube के लिए वीडियो चाहिए, पोस्ट नहीं किया',
  video_later: 'यहाँ वीडियो पोस्ट करना जल्द आ रहा है, पोस्ट नहीं किया',
  reposted_recently: 'हाल ही में पोस्ट हुआ था, दोबारा नहीं किया ताकि फ़ॉलोअर्स को दो बार न दिखे',
  daily_cap: 'आज की अपने-आप होने वाली पोस्ट पूरी हो गईं; यह छोड़ दी गई',
  awaiting_caption: 'कैप्शन लिखा जा रहा है',
  awaiting_approval: 'आपकी मंज़ूरी का इंतज़ार',
  automation_exists: 'इस तरह का ऑटोमेशन पहले से है। उसी को बदलें।',
  automation_missing: 'यह ऑटोमेशन हटा दिया गया।',
}

export function socialMessage(code: SocialMessageCode, language: 'en' | 'hi' = 'en'): string {
  return (language === 'hi' ? socialMessagesHi : socialMessages)[code]
}
