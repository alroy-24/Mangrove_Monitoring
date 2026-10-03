"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";

/**
 * English / Marathi / Hindi for the parts field staff use: navigation, the Live page, alert
 * details and the printable alert report (Telegram messages are translated in the backend).
 * Analysis pages stay in English. Marathi uses कांदळवन, the Maharashtra Mangrove Cell's word.
 * Translations were written for this project: have a native speaker review them.
 */
export type Lang = "en" | "mr" | "hi";
export const LANGS: { key: Lang; label: string }[] = [
  { key: "en", label: "EN" }, { key: "mr", label: "मराठी" }, { key: "hi", label: "हिंदी" },
];

type Dict = Record<string, string>;

const EN: Dict = {
  "zone.low": "low", "zone.medium": "medium", "zone.high": "high",
  "alert.chip_caption": "{km} km squares at 10 m, alert outlined in yellow. Optical: Sentinel-2 true colour, clouds masked (checkerboard). Radar: Sentinel-1 VH ({orbit} orbit), bright = vegetation, dark = bare ground or water.",
  "hint.veg_low": "Little vegetation before detection (median NDVI {ndvi} over {n} clear views): the area may have been cleared before this year, or the 2020 mangrove map is off here.",
  "hint.veg_ok": "Healthy vegetation before detection (median NDVI {ndvi} over {n} clear views).",
  "hint.water_like": "Radar backscatter fell to {low} dB, typical of open water: flooding or waterlogging can look like clearing during the monsoon.",
  "hint.recovered": "Radar signal has recovered (latest {latest} dB vs {base} dB before): a temporary change such as flooding is more likely than clearing.",
  "hint.still_low": "Radar signal still low on the latest passes ({latest} dB vs {base} dB before): consistent with clearing or lasting inundation. Worth a field check.",
  "hint.cloudy_after": "The optical view after detection is mostly cloud ({clear}% clear); rely on radar until the monsoon clears.",

  "brand": "Mangrove Monitor",
  "badge": "India · 6 mangrove belts",
  "nav.dashboard": "Dashboard", "nav.live": "Live", "nav.map": "Map", "nav.changes": "Changes", "nav.risk": "Risk",
  "nav.restore": "Restore", "nav.analytics": "Analytics", "nav.predict": "Predict", "nav.model": "Model",

  "live.kicker": "Near-Real-Time Tracking",
  "live.title": "Live Mangrove Loss Alerts",
  "live.desc": "Each Sentinel-2 (optical) and Sentinel-1 (radar) pass is compared with a rolling baseline. A drop becomes a pending alert, and is confirmed when a later pass sees it again.",
  "live.badge_real": "Earth Engine · real Sentinel-1/2 data",
  "live.badge_sim": "Simulation mode · synthetic satellite passes",
  "live.connected": "Live", "live.connecting": "Connecting…", "live.reconnecting": "Reconnecting…",
  "live.start": "Start", "live.resume": "Resume", "live.pause": "Pause", "live.reset": "Reset",
  "live.source_sim": "Simulated data", "live.source_real": "Real data (Earth Engine)",
  "live.latest_pass": "Latest pass", "live.sim_date": "Simulated date", "live.passes": "passes",
  "live.next_optical": "Next optical", "live.next_radar": "Next radar",
  "live.baseline_ready": "baseline ready", "live.baseline_building": "building baseline…",
  "live.feed": "Alert feed", "live.feed_sub": "Newest first · {n} expired alerts hidden",
  "live.no_alerts": "No alerts yet. Press Start to begin processing satellite passes.",
  "live.verify": "Verify loss", "live.false_alarm": "False alarm",
  "live.zones": "Watch zones",
  "live.zones_desc": "Get a Telegram message when a loss is confirmed inside a zone.",
  "live.zone_draw": "Draw zone on map", "live.zone_cancel": "Cancel drawing",
  "live.zone_hint": "Click one corner of the zone on the map, then the opposite corner.",
  "live.zone_name": "Name this watch zone", "live.zone_none": "No watch zones yet.",
  "live.zone_link_me": "Link my Telegram", "live.zone_relink": "Re-link my Telegram", "live.zone_link_group": "Link a group",
  "live.zone_test": "Send test", "live.zone_delete": "Delete", "live.zone_linked": "Telegram",
  "live.zone_unlinked": "Not linked to Telegram yet", "live.zone_messages": "Messages in",
  "live.pass_log": "Satellite passes", "live.region": "Monitored region",
  "live.regions": "Monitored regions", "live.all_regions": "All regions",
  "rstate.preparing": "Setting up", "rstate.waiting": "Waiting", "rstate.error": "Error",
  "rstate.backfill": "Building baseline", "rstate.up_to_date": "Up to date",

  "status.pending": "Pending", "status.confirmed": "Confirmed", "status.verified": "Verified",
  "status.false_alarm": "False alarm", "status.expired": "Expired",

  "alert.alert": "Alert", "alert.report": "Report", "alert.first_seen": "First seen", "alert.confirmed": "confirmed",
  "alert.confidence": "confidence", "alert.drop": "drop",
  "alert.note": "Field note (optional): who checked, what was seen",
  "alert.reviewed": "Reviewed",
  "alert.crz": "Inside mangrove mapped by Global Mangrove Watch (2020): CRZ-IA, where destroying mangrove is prohibited under the CRZ Notification 2019. If the loss is confirmed on the ground, report it to the State Mangrove Cell or the Coastal Zone Management Authority with this alert's report.",
  "alert.model_risk": "Risk model (forecast from the 2020 map)",
  "alert.per_year": "a year",
  "alert.imagery": "Check satellite imagery",
  "alert.imagery_loading": "Fetching Sentinel-1/2 imagery from Earth Engine (about 20 s the first time)…",
  "alert.hints_note": "Automatic hints from the signal history, not a verdict: the field review decides.",
  "alert.optical_before": "Optical, before", "alert.optical_after": "Optical, after",
  "alert.radar_before": "Radar, before", "alert.radar_after": "Radar, after",
  "alert.no_image": "No usable image in this window", "alert.clear": "clear",
  "alert.ndvi": "Optical greenness (NDVI)", "alert.vh": "Radar backscatter (VH, dB)", "alert.detected": "detected",

  "report.kicker": "Mangrove Monitor · alert report",
  "report.title": "Possible mangrove loss, alert #{id}",
  "report.generated": "Generated", "report.back": "Live alerts", "report.print": "Print / save as PDF",
  "report.evidence": "Satellite evidence",
  "report.status": "Status", "report.location": "Location", "report.footprint": "Footprint", "report.area": "Area",
  "report.first": "First detected", "report.confirmed": "Confirmed", "report.not_yet": "not yet",
  "report.signal": "Signal drop / confidence", "report.data": "Data", "report.review": "Field review",
  "report.not_reviewed": "not reviewed", "report.real": "Real Sentinel-1/2 passes (Google Earth Engine)",
  "report.simulated": "SIMULATED data (demo)", "report.by": "by",
  "report.footer": "Detected automatically by comparing each Sentinel pass with a rolling per-pixel baseline; an alert is confirmed when a later pass shows the same pixels still low. Satellite detection cannot tell the cause of a change: a field visit is needed before any action.",
};

const MR: Dict = {
  "zone.low": "कमी", "zone.medium": "मध्यम", "zone.high": "जास्त",
  "alert.chip_caption": "{km} किमी चौरस, 10 मी. विभेदन; सूचना पिवळ्या चौकटीत. प्रकाशीय: सेंटिनेल-2 नैसर्गिक रंग, ढग झाकलेले (चौकटी नमुना). रडार: सेंटिनेल-1 VH ({orbit} कक्षा), उजळ = वनस्पती, गडद = उघडी जमीन किंवा पाणी.",
  "hint.veg_low": "सूचनेपूर्वी वनस्पती फारशी नव्हती (मध्य NDVI {ndvi}, {n} स्वच्छ प्रतिमा): हा भाग या वर्षापूर्वीच साफ झाला असावा, किंवा 2020 चा कांदळवन नकाशा येथे चुकीचा असावा.",
  "hint.veg_ok": "सूचनेपूर्वी वनस्पती निरोगी होती (मध्य NDVI {ndvi}, {n} स्वच्छ प्रतिमा).",
  "hint.water_like": "रडार प्रतिबिंब {low} dB पर्यंत घसरले, जे उघड्या पाण्यासारखे आहे: पावसाळ्यात पूर किंवा पाणी साचल्याने हानी झाल्यासारखे दिसू शकते.",
  "hint.recovered": "रडार संकेत पूर्ववत झाला आहे (सध्या {latest} dB, आधी {base} dB): हानीपेक्षा पुरासारखा तात्पुरता बदल होण्याची शक्यता जास्त.",
  "hint.still_low": "नवीन फेऱ्यांमध्येही रडार संकेत कमीच आहे (सध्या {latest} dB, आधी {base} dB): तोड किंवा दीर्घकाळ पाणी साचण्याशी सुसंगत. प्रत्यक्ष पाहणी करावी.",
  "hint.cloudy_after": "सूचनेनंतरची प्रकाशीय प्रतिमा बहुतांश ढगाळ आहे ({clear}% स्वच्छ); पावसाळा संपेपर्यंत रडारवर अवलंबून राहा.",

  "brand": "कांदळवन निरीक्षक",
  "badge": "भारत · ६ कांदळवन पट्टे",
  "nav.dashboard": "डॅशबोर्ड", "nav.live": "थेट", "nav.map": "नकाशा", "nav.changes": "बदल", "nav.risk": "धोका",
  "nav.restore": "पुनर्स्थापना", "nav.analytics": "विश्लेषण", "nav.predict": "अंदाज", "nav.model": "मॉडेल",

  "live.kicker": "जवळजवळ थेट निरीक्षण",
  "live.title": "कांदळवन हानीच्या थेट सूचना",
  "live.desc": "प्रत्येक सेंटिनेल-2 (प्रकाशीय) आणि सेंटिनेल-1 (रडार) उपग्रह फेरीची तुलना आधीच्या निरीक्षणांच्या आधाररेषेशी केली जाते. घट दिसल्यास प्रलंबित सूचना तयार होते आणि नंतरच्या फेरीत पुन्हा दिसल्यास ती निश्चित होते.",
  "live.badge_real": "अर्थ इंजिन · प्रत्यक्ष सेंटिनेल-1/2 माहिती",
  "live.badge_sim": "सिम्युलेशन · कृत्रिम उपग्रह माहिती",
  "live.connected": "थेट", "live.connecting": "जोडत आहे…", "live.reconnecting": "पुन्हा जोडत आहे…",
  "live.start": "सुरू करा", "live.resume": "पुन्हा सुरू करा", "live.pause": "थांबवा", "live.reset": "रीसेट",
  "live.source_sim": "कृत्रिम माहिती", "live.source_real": "प्रत्यक्ष माहिती (अर्थ इंजिन)",
  "live.latest_pass": "शेवटची फेरी", "live.sim_date": "कृत्रिम दिनांक", "live.passes": "फेऱ्या",
  "live.next_optical": "पुढील प्रकाशीय", "live.next_radar": "पुढील रडार",
  "live.baseline_ready": "आधाररेषा तयार", "live.baseline_building": "आधाररेषा तयार होत आहे…",
  "live.feed": "सूचना यादी", "live.feed_sub": "नवीन आधी · {n} कालबाह्य सूचना लपवल्या",
  "live.no_alerts": "अद्याप सूचना नाहीत. उपग्रह माहितीची प्रक्रिया सुरू करण्यासाठी \"सुरू करा\" दाबा.",
  "live.verify": "हानी पडताळली", "live.false_alarm": "खोटी सूचना",
  "live.zones": "निरीक्षण क्षेत्रे",
  "live.zones_desc": "क्षेत्रात हानी निश्चित झाल्यावर टेलिग्राम संदेश मिळवा.",
  "live.zone_draw": "नकाशावर क्षेत्र काढा", "live.zone_cancel": "रेखाटन रद्द करा",
  "live.zone_hint": "नकाशावर क्षेत्राच्या एका कोपऱ्यावर क्लिक करा, मग विरुद्ध कोपऱ्यावर.",
  "live.zone_name": "या निरीक्षण क्षेत्राचे नाव", "live.zone_none": "अद्याप निरीक्षण क्षेत्रे नाहीत.",
  "live.zone_link_me": "माझे टेलिग्राम जोडा", "live.zone_relink": "टेलिग्राम पुन्हा जोडा", "live.zone_link_group": "गट जोडा",
  "live.zone_test": "चाचणी संदेश", "live.zone_delete": "हटवा", "live.zone_linked": "टेलिग्राम",
  "live.zone_unlinked": "अद्याप टेलिग्रामशी जोडलेले नाही", "live.zone_messages": "संदेशांची भाषा",
  "live.pass_log": "उपग्रह फेऱ्या", "live.region": "निरीक्षण क्षेत्र",
  "live.regions": "निरीक्षण क्षेत्रे", "live.all_regions": "सर्व क्षेत्रे",
  "rstate.preparing": "तयारी सुरू", "rstate.waiting": "प्रतीक्षेत", "rstate.error": "त्रुटी",
  "rstate.backfill": "आधाररेषा तयार होत आहे", "rstate.up_to_date": "अद्ययावत",

  "status.pending": "प्रलंबित", "status.confirmed": "निश्चित", "status.verified": "पडताळलेले",
  "status.false_alarm": "खोटी सूचना", "status.expired": "कालबाह्य",

  "alert.alert": "सूचना", "alert.report": "अहवाल", "alert.first_seen": "प्रथम आढळले", "alert.confirmed": "निश्चित",
  "alert.confidence": "विश्वास", "alert.drop": "घट",
  "alert.note": "क्षेत्र नोंद (ऐच्छिक): कोणी तपासले, काय दिसले",
  "alert.reviewed": "पडताळणी",
  "alert.crz": "ग्लोबल मॅंग्रोव्ह वॉचने नकाशित केलेल्या कांदळवनात (2020): सीआरझेड-IA क्षेत्र, जेथे सीआरझेड अधिसूचना 2019 नुसार कांदळवन नष्ट करण्यास मनाई आहे. प्रत्यक्ष पाहणीत हानी निश्चित झाल्यास, या सूचनेच्या अहवालासह राज्य कांदळवन कक्ष किंवा किनारी क्षेत्र व्यवस्थापन प्राधिकरणाकडे तक्रार करा.",
  "alert.model_risk": "धोका मॉडेल (2020 च्या नकाशावरून अंदाज)",
  "alert.per_year": "प्रति वर्ष",
  "alert.imagery": "उपग्रह प्रतिमा पाहा",
  "alert.imagery_loading": "अर्थ इंजिनमधून सेंटिनेल-1/2 प्रतिमा आणत आहे (पहिल्यांदा सुमारे 20 सेकंद)…",
  "alert.hints_note": "संकेत-इतिहासावरून स्वयंचलित सूचना; अंतिम निर्णय प्रत्यक्ष पाहणीचा.",
  "alert.optical_before": "प्रकाशीय, आधी", "alert.optical_after": "प्रकाशीय, नंतर",
  "alert.radar_before": "रडार, आधी", "alert.radar_after": "रडार, नंतर",
  "alert.no_image": "या कालावधीत वापरण्याजोगी प्रतिमा नाही", "alert.clear": "स्वच्छ",
  "alert.ndvi": "प्रकाशीय हिरवेपणा (NDVI)", "alert.vh": "रडार प्रतिबिंब (VH, dB)", "alert.detected": "आढळले",

  "report.kicker": "कांदळवन निरीक्षक · सूचना अहवाल",
  "report.title": "संभाव्य कांदळवन हानी, सूचना #{id}",
  "report.generated": "तयार केले", "report.back": "थेट सूचना", "report.print": "छापा / PDF म्हणून जतन करा",
  "report.evidence": "उपग्रह पुरावा",
  "report.status": "स्थिती", "report.location": "स्थान", "report.footprint": "क्षेत्रफळाची सीमा", "report.area": "क्षेत्रफळ",
  "report.first": "प्रथम आढळले", "report.confirmed": "निश्चित", "report.not_yet": "अद्याप नाही",
  "report.signal": "संकेतातील घट / विश्वास", "report.data": "माहिती", "report.review": "प्रत्यक्ष पाहणी",
  "report.not_reviewed": "पाहणी झालेली नाही", "report.real": "प्रत्यक्ष सेंटिनेल-1/2 फेऱ्या (गुगल अर्थ इंजिन)",
  "report.simulated": "कृत्रिम माहिती (प्रात्यक्षिक)", "report.by": "द्वारे",
  "report.footer": "प्रत्येक सेंटिनेल फेरीची प्रत्येक पिक्सेलच्या आधाररेषेशी तुलना करून हे आपोआप आढळले; नंतरच्या फेरीत तेच पिक्सेल पुन्हा कमी दिसल्यास सूचना निश्चित होते. उपग्रहावरून बदलाचे कारण कळत नाही: कोणतीही कारवाई करण्यापूर्वी प्रत्यक्ष पाहणी आवश्यक आहे.",
};

const HI: Dict = {
  "zone.low": "कम", "zone.medium": "मध्यम", "zone.high": "अधिक",
  "alert.chip_caption": "{km} किमी वर्ग, 10 मी. विभेदन; चेतावनी पीले घेरे में। ऑप्टिकल: सेंटिनल-2 प्राकृतिक रंग, बादल छिपाए गए (चेकरबोर्ड)। रडार: सेंटिनल-1 VH ({orbit} कक्षा), चमकीला = वनस्पति, गहरा = खुली ज़मीन या पानी।",
  "hint.veg_low": "चेतावनी से पहले वनस्पति बहुत कम थी (माध्य NDVI {ndvi}, {n} साफ़ चित्र): यह क्षेत्र इस वर्ष से पहले ही साफ़ हो चुका होगा, या यहाँ 2020 का मैंग्रोव नक्शा गलत है।",
  "hint.veg_ok": "चेतावनी से पहले वनस्पति स्वस्थ थी (माध्य NDVI {ndvi}, {n} साफ़ चित्र)।",
  "hint.water_like": "रडार बैकस्कैटर {low} dB तक गिरा, जो खुले पानी जैसा है: मानसून में बाढ़ या जलभराव कटाई जैसा दिख सकता है।",
  "hint.recovered": "रडार संकेत सामान्य हो गया है (अभी {latest} dB, पहले {base} dB): कटाई की बजाय बाढ़ जैसे अस्थायी बदलाव की संभावना अधिक है।",
  "hint.still_low": "नवीनतम पासों में भी रडार संकेत कम है (अभी {latest} dB, पहले {base} dB): कटाई या लंबे जलभराव से मेल खाता है। ज़मीनी जाँच करें।",
  "hint.cloudy_after": "चेतावनी के बाद का ऑप्टिकल चित्र ज़्यादातर बादलों से ढका है ({clear}% साफ़); मानसून खत्म होने तक रडार पर भरोसा करें।",

  "brand": "मैंग्रोव मॉनिटर",
  "badge": "भारत · 6 मैंग्रोव क्षेत्र",
  "nav.dashboard": "डैशबोर्ड", "nav.live": "लाइव", "nav.map": "नक्शा", "nav.changes": "बदलाव", "nav.risk": "जोखिम",
  "nav.restore": "पुनर्स्थापन", "nav.analytics": "विश्लेषण", "nav.predict": "पूर्वानुमान", "nav.model": "मॉडल",

  "live.kicker": "लगभग वास्तविक-समय निगरानी",
  "live.title": "मैंग्रोव क्षति की लाइव चेतावनियाँ",
  "live.desc": "हर सेंटिनल-2 (ऑप्टिकल) और सेंटिनल-1 (रडार) पास की तुलना पिछले अवलोकनों की आधार-रेखा से की जाती है। गिरावट दिखने पर लंबित चेतावनी बनती है, और बाद के पास में फिर दिखने पर उसकी पुष्टि होती है।",
  "live.badge_real": "अर्थ इंजन · वास्तविक सेंटिनल-1/2 डेटा",
  "live.badge_sim": "सिमुलेशन मोड · कृत्रिम उपग्रह डेटा",
  "live.connected": "लाइव", "live.connecting": "जुड़ रहा है…", "live.reconnecting": "फिर से जुड़ रहा है…",
  "live.start": "शुरू करें", "live.resume": "फिर शुरू करें", "live.pause": "रोकें", "live.reset": "रीसेट",
  "live.source_sim": "कृत्रिम डेटा", "live.source_real": "वास्तविक डेटा (अर्थ इंजन)",
  "live.latest_pass": "नवीनतम पास", "live.sim_date": "कृत्रिम तिथि", "live.passes": "पास",
  "live.next_optical": "अगला ऑप्टिकल", "live.next_radar": "अगला रडार",
  "live.baseline_ready": "आधार-रेखा तैयार", "live.baseline_building": "आधार-रेखा बन रही है…",
  "live.feed": "चेतावनी सूची", "live.feed_sub": "नवीनतम पहले · {n} समाप्त चेतावनियाँ छिपी हैं",
  "live.no_alerts": "अभी कोई चेतावनी नहीं। उपग्रह पास प्रोसेस करने के लिए \"शुरू करें\" दबाएँ।",
  "live.verify": "क्षति सत्यापित", "live.false_alarm": "गलत चेतावनी",
  "live.zones": "निगरानी क्षेत्र",
  "live.zones_desc": "किसी क्षेत्र में क्षति की पुष्टि होने पर टेलीग्राम संदेश पाएँ।",
  "live.zone_draw": "नक्शे पर क्षेत्र बनाएँ", "live.zone_cancel": "ड्रॉइंग रद्द करें",
  "live.zone_hint": "नक्शे पर क्षेत्र के एक कोने पर क्लिक करें, फिर सामने वाले कोने पर।",
  "live.zone_name": "इस निगरानी क्षेत्र का नाम", "live.zone_none": "अभी कोई निगरानी क्षेत्र नहीं।",
  "live.zone_link_me": "मेरा टेलीग्राम जोड़ें", "live.zone_relink": "टेलीग्राम फिर से जोड़ें", "live.zone_link_group": "समूह जोड़ें",
  "live.zone_test": "परीक्षण संदेश", "live.zone_delete": "हटाएँ", "live.zone_linked": "टेलीग्राम",
  "live.zone_unlinked": "अभी टेलीग्राम से नहीं जुड़ा", "live.zone_messages": "संदेशों की भाषा",
  "live.pass_log": "उपग्रह पास", "live.region": "निगरानी क्षेत्र",
  "live.regions": "निगरानी क्षेत्र", "live.all_regions": "सभी क्षेत्र",
  "rstate.preparing": "तैयारी जारी", "rstate.waiting": "प्रतीक्षा में", "rstate.error": "त्रुटि",
  "rstate.backfill": "आधार-रेखा बन रही है", "rstate.up_to_date": "अद्यतन",

  "status.pending": "लंबित", "status.confirmed": "पुष्ट", "status.verified": "सत्यापित",
  "status.false_alarm": "गलत चेतावनी", "status.expired": "समाप्त",

  "alert.alert": "चेतावनी", "alert.report": "रिपोर्ट", "alert.first_seen": "पहली बार दिखी", "alert.confirmed": "पुष्टि",
  "alert.confidence": "विश्वास", "alert.drop": "गिरावट",
  "alert.note": "क्षेत्र टिप्पणी (वैकल्पिक): किसने जाँचा, क्या देखा",
  "alert.reviewed": "जाँच",
  "alert.crz": "ग्लोबल मैंग्रोव वॉच द्वारा मानचित्रित मैंग्रोव के अंदर (2020): सीआरज़ेड-IA क्षेत्र, जहाँ सीआरज़ेड अधिसूचना 2019 के तहत मैंग्रोव नष्ट करना प्रतिबंधित है। ज़मीनी जाँच में क्षति की पुष्टि होने पर इस चेतावनी की रिपोर्ट के साथ राज्य मैंग्रोव प्रकोष्ठ या तटीय क्षेत्र प्रबंधन प्राधिकरण को सूचित करें।",
  "alert.model_risk": "जोखिम मॉडल (2020 के नक्शे से पूर्वानुमान)",
  "alert.per_year": "प्रति वर्ष",
  "alert.imagery": "उपग्रह चित्र देखें",
  "alert.imagery_loading": "अर्थ इंजन से सेंटिनल-1/2 चित्र ला रहे हैं (पहली बार लगभग 20 सेकंड)…",
  "alert.hints_note": "संकेत-इतिहास से स्वचालित संकेत, निर्णय नहीं: अंतिम फ़ैसला ज़मीनी जाँच का है।",
  "alert.optical_before": "ऑप्टिकल, पहले", "alert.optical_after": "ऑप्टिकल, बाद में",
  "alert.radar_before": "रडार, पहले", "alert.radar_after": "रडार, बाद में",
  "alert.no_image": "इस अवधि में उपयोगी चित्र नहीं", "alert.clear": "साफ़",
  "alert.ndvi": "ऑप्टिकल हरियाली (NDVI)", "alert.vh": "रडार बैकस्कैटर (VH, dB)", "alert.detected": "पता चला",

  "report.kicker": "मैंग्रोव मॉनिटर · चेतावनी रिपोर्ट",
  "report.title": "संभावित मैंग्रोव क्षति, चेतावनी #{id}",
  "report.generated": "तैयार", "report.back": "लाइव चेतावनियाँ", "report.print": "प्रिंट / PDF में सहेजें",
  "report.evidence": "उपग्रह साक्ष्य",
  "report.status": "स्थिति", "report.location": "स्थान", "report.footprint": "क्षेत्र की सीमा", "report.area": "क्षेत्रफल",
  "report.first": "पहली बार पता चला", "report.confirmed": "पुष्टि", "report.not_yet": "अभी नहीं",
  "report.signal": "संकेत में गिरावट / विश्वास", "report.data": "डेटा", "report.review": "ज़मीनी जाँच",
  "report.not_reviewed": "जाँच नहीं हुई", "report.real": "वास्तविक सेंटिनल-1/2 पास (गूगल अर्थ इंजन)",
  "report.simulated": "कृत्रिम डेटा (डेमो)", "report.by": "द्वारा",
  "report.footer": "हर सेंटिनल पास की प्रति-पिक्सेल आधार-रेखा से तुलना करके यह स्वचालित रूप से पता चला; बाद के पास में वही पिक्सेल फिर कम दिखने पर चेतावनी की पुष्टि होती है। उपग्रह से बदलाव का कारण पता नहीं चलता: कोई भी कार्रवाई करने से पहले ज़मीनी जाँच ज़रूरी है।",
};

const DICTS: Record<Lang, Dict> = { en: EN, mr: MR, hi: HI };
const KEY = "mangrove.lang";

type Ctx = { lang: Lang; setLang: (l: Lang) => void };
const LangContext = createContext<Ctx>({ lang: "en", setLang: () => {} });

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>("en");
  useEffect(() => {
    // ?lang=mr in a shared link wins (and is remembered); otherwise the saved choice
    const fromUrl = new URLSearchParams(window.location.search).get("lang") as Lang | null;
    if (fromUrl && fromUrl in DICTS) {
      setLangState(fromUrl);
      try { window.localStorage.setItem(KEY, fromUrl); } catch { /* storage blocked */ }
      return;
    }
    try {
      const saved = window.localStorage.getItem(KEY) as Lang | null;
      if (saved && saved in DICTS) setLangState(saved);
    } catch { /* storage blocked */ }
  }, []);
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try { window.localStorage.setItem(KEY, l); } catch { /* storage blocked */ }
  }, []);
  return <LangContext.Provider value={{ lang, setLang }}>{children}</LangContext.Provider>;
}

export function useLang() {
  return useContext(LangContext);
}

export const hasKey = (key: string) => key in EN;

/** t("key", { n: 3 }) → the current language's text with {n} filled in (English as fallback). */
export function useT() {
  const { lang } = useContext(LangContext);
  return useCallback((key: string, vars?: Record<string, string | number>) => {
    let s = DICTS[lang][key] ?? EN[key] ?? key;
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, String(v));
    return s;
  }, [lang]);
}
