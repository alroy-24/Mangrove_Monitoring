"""
Telegram message text for watch zones in English, Marathi and Hindi (a zone's
`language`). Marathi uses कांदळवन, the word Maharashtra's Mangrove Cell uses.
Translations were written for this project; have a native speaker review them
before relying on them in the field.
"""

import html

LANGUAGES = ("en", "mr", "hi")

_T = {
    "en": {
        "simulated": "🧪 <b>[SIMULATED DATA]</b>",
        "confirmed": "🌿 <b>Mangrove loss confirmed</b> in <b>{zone}</b>",
        "summary": "Alert #{id} · ~{area} ha · {conf}% confidence",
        "first": "First detected {date} ({sensor})",
        "confirmed_on": "Confirmed {date} ({sensor})",
        "risk": "📈 Forecast risk here: {risk}%/yr ({zone})",
        "crz": ("⚖️ Inside mapped mangrove (GMW 2020): CRZ-IA, where destruction is prohibited (CRZ Notification 2019). "
                "If confirmed, report to the State Mangrove Cell / Coastal Zone Management Authority."),
        "action": "Please verify in the field and mark it on the Live page.",
        "linked": "✅ Linked to watch zone <b>{zone}</b>.\nYou'll get a message whenever mangrove loss is confirmed inside it.",
        "test": "🔔 Test message for watch zone <b>{zone}</b>. Notifications are working.",
        "zones": {"low": "low", "medium": "medium", "high": "high"},
    },
    "mr": {
        "simulated": "🧪 <b>[कृत्रिम माहिती]</b>",
        "confirmed": "🌿 <b>कांदळवन हानी निश्चित</b>: <b>{zone}</b>",
        "summary": "सूचना #{id} · सुमारे {area} हेक्टर · {conf}% विश्वास",
        "first": "प्रथम आढळले {date} ({sensor})",
        "confirmed_on": "निश्चित {date} ({sensor})",
        "risk": "📈 येथील अंदाजित धोका: {risk}% प्रति वर्ष ({zone})",
        "crz": ("⚖️ नकाशित कांदळवनात (GMW 2020): सीआरझेड-IA क्षेत्र, जेथे कांदळवन नष्ट करण्यास मनाई आहे "
                "(सीआरझेड अधिसूचना 2019). हानी निश्चित झाल्यास राज्य कांदळवन कक्ष / किनारी क्षेत्र व्यवस्थापन "
                "प्राधिकरणाकडे तक्रार करा."),
        "action": "कृपया प्रत्यक्ष पाहणी करा आणि लाइव्ह पानावर नोंद करा.",
        "linked": "✅ निरीक्षण क्षेत्र <b>{zone}</b> शी जोडले.\nया क्षेत्रात कांदळवन हानी निश्चित झाल्यावर तुम्हाला संदेश मिळेल.",
        "test": "🔔 निरीक्षण क्षेत्र <b>{zone}</b> साठी चाचणी संदेश. सूचना व्यवस्थित काम करत आहेत.",
        "zones": {"low": "कमी", "medium": "मध्यम", "high": "जास्त"},
    },
    "hi": {
        "simulated": "🧪 <b>[कृत्रिम डेटा]</b>",
        "confirmed": "🌿 <b>मैंग्रोव क्षति की पुष्टि</b>: <b>{zone}</b>",
        "summary": "चेतावनी #{id} · लगभग {area} हेक्टेयर · {conf}% विश्वास",
        "first": "पहली बार दिखी {date} ({sensor})",
        "confirmed_on": "पुष्टि {date} ({sensor})",
        "risk": "📈 यहाँ अनुमानित जोखिम: {risk}% प्रति वर्ष ({zone})",
        "crz": ("⚖️ मानचित्रित मैंग्रोव के अंदर (GMW 2020): सीआरज़ेड-IA क्षेत्र, जहाँ मैंग्रोव नष्ट करना प्रतिबंधित है "
                "(सीआरज़ेड अधिसूचना 2019). पुष्टि होने पर राज्य मैंग्रोव प्रकोष्ठ / तटीय क्षेत्र प्रबंधन प्राधिकरण को "
                "सूचित करें।"),
        "action": "कृपया ज़मीनी जाँच करें और लाइव पेज पर दर्ज करें।",
        "linked": "✅ निगरानी क्षेत्र <b>{zone}</b> से जुड़ गए।\nइस क्षेत्र में मैंग्रोव क्षति की पुष्टि होने पर आपको संदेश मिलेगा।",
        "test": "🔔 निगरानी क्षेत्र <b>{zone}</b> के लिए परीक्षण संदेश। सूचनाएँ ठीक काम कर रही हैं।",
        "zones": {"low": "कम", "medium": "मध्यम", "high": "अधिक"},
    },
}


def _t(lang: str) -> dict:
    return _T.get(lang or "en", _T["en"])


def alert_message(zone: dict, a: dict) -> str:
    t = _t(zone.get("language"))
    maps = f"https://www.google.com/maps?q={a['lat']},{a['lng']}"
    area = f"{a['area_ha']:.2f}" if a["area_ha"] < 10 else f"{a['area_ha']:,.0f}"
    lines = []
    if a["source"] == "simulation":
        lines.append(t["simulated"])
    lines += [
        t["confirmed"].format(zone=html.escape(zone["name"])), "",
        t["summary"].format(id=a["id"], area=area, conf=round(a["confidence"] * 100)),
        t["first"].format(date=a["first_detected"], sensor=a["detected_by"]),
        t["confirmed_on"].format(date=a["confirmed_at"], sensor=a["confirmed_by"]),
        f"📍 <a href=\"{maps}\">{a['lat']:.4f}°N, {a['lng']:.4f}°E</a>" + _place(a.get("region")),
    ]
    risk = a.get("model_risk")
    if risk and risk.get("mangrove_px"):
        lines.append(t["risk"].format(risk=f"{risk['mean_risk'] * 100:.1f}", zone=t["zones"][risk["zone"]]))
    if a.get("in_mapped_mangrove"):
        lines.append(t["crz"])
    lines += ["", t["action"]]
    return "\n".join(lines)


def _place(slug) -> str:
    """ · <region name> for real-data alerts (tracked regions are named in English everywhere)."""
    try:
        import regions
        return f" · {html.escape(regions.tile(slug)['name'])}" if slug else ""
    except KeyError:
        return ""


def linked_message(zone: dict) -> str:
    return _t(zone.get("language"))["linked"].format(zone=html.escape(zone["name"]))


def test_message(zone: dict) -> str:
    return _t(zone.get("language"))["test"].format(zone=html.escape(zone["name"]))
