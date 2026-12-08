"""Bengali questions against English guideline documents.

The guidelines are in English and retrieval matches words, so a Bengali
question finds nothing as typed. The question is translated to English for
retrieval only; the answer is still written in Bengali. The live model does
the translation; when it is unavailable a glossary of flood and road terms
keeps retrieval working.
"""
from __future__ import annotations

import logging
import re
import unicodedata

logger = logging.getLogger(__name__)

_BENGALI = re.compile(r"[ঀ-৿]")
_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")
_TOKEN = re.compile(r"[ঀ-৿]+|[0-9]+(?:\.[0-9]+)?|[A-Za-z]+")

# Stems: a word matches the longest stem it starts with, so suffixed forms
# such as রাস্তায় or সেতুর still match রাস্তা and সেতু.
GLOSSARY = {
    "বন্যা": "flood", "প্লাবিত": "flooded inundated", "জলাবদ্ধ": "waterlogging",
    "পানি": "water", "জল": "water", "ডুবে": "submerged", "নিমজ্জিত": "submerged",
    "রাস্তা": "road", "সড়ক": "road", "মহাসড়ক": "highway", "পথ": "road",
    "সেতু": "bridge", "ব্রিজ": "bridge", "কালভার্ট": "culvert", "বাঁধ": "embankment",
    "ভাঙন": "erosion", "ভূমিধস": "landslide", "ধস": "collapse", "ফাটল": "crack",
    "ঘূর্ণিঝড়": "cyclone", "ঝড়": "storm", "বৃষ্টিপাত": "rainfall", "বৃষ্টি": "rain",
    "নদী": "river", "ভূমিকম্প": "earthquake", "জোয়ার": "tide surge",
    "যানবাহন": "vehicles", "গাড়ি": "vehicle", "ট্রাক": "truck", "বাস": "bus",
    "ভারী": "heavy", "হালকা": "light", "চলাচল": "traffic movement", "ট্রাফিক": "traffic",
    "বন্ধ": "close closure suspend", "খোলা": "open reopen", "বিকল্প": "detour alternative",
    "ডাইভারশন": "detour", "চিহ্ন": "sign", "সাইন": "sign", "ব্যারিকেড": "barricade",
    "পুলিশ": "police", "সতর্কতা": "warning alert", "সতর্ক": "alert", "বিপদসীমা": "danger level",
    "বিপদ": "danger", "গভীরতা": "depth", "উচ্চতা": "height level", "স্তর": "level",
    "মিটার": "m metre", "সেন্টিমিটার": "cm", "পরিদর্শন": "inspection", "মেরামত": "repair",
    "রক্ষণাবেক্ষণ": "maintenance", "জরুরি": "emergency", "উদ্ধার": "rescue",
    "আশ্রয়কেন্দ্র": "shelter", "আশ্রয়": "shelter", "পাম্প": "pump", "ক্ষতিগ্রস্ত": "damaged",
    "ক্ষতি": "damage", "ঝুঁকি": "risk", "দল": "team", "প্রকৌশলী": "engineer", "কর্মী": "crew workers",
    "অনুমোদন": "approval", "নিরাপত্তা": "safety", "নিরাপদ": "safe", "পর্যবেক্ষণ": "monitoring",
    "পূর্বাভাস": "forecast", "ঘণ্টা": "hours", "দিন": "days",
}
_STEMS = sorted(GLOSSARY, key=len, reverse=True)


def contains_bengali(text: str) -> bool:
    return bool(_BENGALI.search(text or ""))


def glossary_translate(text: str) -> str:
    """English keywords for the terms the glossary knows; numbers are kept."""
    words = []
    for token in _TOKEN.findall(unicodedata.normalize("NFC", text).translate(_DIGITS)):
        if not _BENGALI.search(token):
            words.append(token)
            continue
        stem = next((s for s in _STEMS if token.startswith(s)), None)
        if stem:
            words.append(GLOSSARY[stem])
    return " ".join(words)


async def translate_to_english(text: str) -> str:
    """English text to retrieve with: the live model's translation, else glossary terms."""
    from app.core.llm import llm_client

    try:
        translated = await llm_client.generate(
            f"Translate this Bengali question into English:\n\n{text}",
            system_instruction=(
                "You translate Bengali to English for a road and flood operations "
                "team. Reply with the English translation only, nothing else."
            ),
            temperature=0.0,
            max_tokens=512,
        )
        translated = (translated or "").strip().strip('"')
        if translated and not contains_bengali(translated):
            return translated
    except Exception as exc:  # the glossary keeps retrieval working
        logger.info("Bengali translation by the model failed (%s); using the glossary.", exc)
    return glossary_translate(text)
