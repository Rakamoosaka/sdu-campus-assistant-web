"""Check model-written answers, and render fixed answers from server records when one fails."""
import re

# Model prose is shown only when it reads like a campus answer. Code, markup or leaked internals
# mean the model drifted, so the server falls back to its own wording built from tool records.
_REJECT = re.compile(
    # Code shapes only: everyday words such as "class", "let" or "import" must still pass.
    r"```|<\s*/?\s*(?:script|iframe|img|a|style)\b|\b(?:def|class)\s+\w+\s*[(:]|"
    r"(?m:^\s*(?:import|from)\s+[\w.]+(?:\s+import\b|\s*$))|\b(?:function|const|var|let)\s+\w+\s*[=(]|"
    r"\w+\([^)]*\)\s*[;{]|\bprint\s*\(|console\.log|"
    r"\b(?:search_campus|get_location|get_my_\w+|get_next_class|plan_route|get_campus_updates|get_app_guide|"
    r"present_answer|assess_campus_request|location_ids?|tool_calls?|system prompt)\b",
    re.I,
)


def model_answer(text: object) -> str | None:
    """Return the model's answer tidied for plain-text display, or None if it must not be shown."""
    if not isinstance(text, str):
        return None
    text = text.replace("\r\n", "\n").strip()
    if not text or len(text) > 1800 or _REJECT.search(text):
        return None
    # The chat shows plain text: drop Markdown emphasis and heading marks the model may still add.
    text = re.sub(r"\*\*(.+?)\*\*|__(.+?)__", lambda m: m.group(1) or m.group(2), text)
    text = re.sub(r"(?m)^[ \t]{0,3}#{1,6}[ \t]+", "", text)
    text = re.sub(r"(?m)^[ \t]*[*][ \t]+", "• ", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip() or None


def render(intent: str, places: list[dict], clarification: bool,
           routes: list[dict], results: list[tuple[str, dict]]) -> str:
    if clarification:
        return "I found several campus places. Which one do you mean?"
    if routes:
        route = routes[-1]
        return route["message"] + (
            "\nChoose Open route on map to view the route and floor transfers."
            if route.get("segments") else ""
        )
    data = dict(results)
    personal_tool = {
        "profile": "get_my_profile", "next_class": "get_next_class",
        "saved_places": "get_my_saved_places", "preferences": "get_my_preferences",
        "schedule": "get_my_schedule", "reports": "get_my_reports",
        "updates": "get_campus_updates",
    }.get(intent)
    personal = data.get(personal_tool, {})
    if personal.get("status") == "login_required":
        return "Log in to see your stored profile and personal campus information."
    if intent == "profile" and personal:
        return (f"Your name is {personal['full_name']}. Your account role is {personal['role']}, "
                f"and your faculty is {personal['faculty']}.")
    if intent == "preferences" and personal:
        preference = "avoid stairs" if personal["avoid_stairs"] else "allow stairs"
        return f"Your saved route preference is to {preference}. Step-free approaches remain unverified."
    if intent == "next_class" and personal:
        if personal.get("status") == "empty":
            return "Your timetable is empty. Upload it on the Timetable page."
        return (f"Your next class: {personal['course']}, {personal['room']}, "
                f"{personal['starts_at']} Asia/Almaty.")
    if intent == "schedule" and personal:
        lessons = personal["lessons"]
        if not lessons:
            return "Your timetable is empty. Upload it on the Timetable page."
        return "Your weekly timetable (Asia/Almaty):\n" + "\n".join(
            f"{item['weekday']} {item['starts']}–{item['ends']} · {item['course']} · {item['room']}" for item in lessons
        )
    if intent == "saved_places" and personal:
        return ("Your saved places:\n" + "\n".join(
            f"{item['name']} · {item['block']} · {item['floor']}" for item in personal["locations"]
        )) if personal["locations"] else "You have no saved campus places yet."
    if intent == "reports" and personal:
        return ("Your latest submitted campus reports:\n" + "\n".join(
            f"{item['created_at']} · {item['status']} · {item['message']}"
            for item in personal["reports"]
        )) if personal["reports"] else "You have no submitted campus reports."
    if intent == "updates" and personal:
        return ("Current campus announcements:\n\n" + "\n\n".join(
            item['title'] + (f" · {item['event_starts']}" if item.get('event_starts') else '') + f"\n{item['body']}" for item in personal["updates"]
        )) if personal["updates"] else "There are no campus announcements right now."
    if places:
        text = "\n\n".join(
            f"{place['name']} · {place['block']} · {place['floor']}.\n"
            f"Opening hours: {place['opening_hours']}. Contact: {place['contact']}."
            for place in places
        )
        if intent == "route":
            text += "\nWhere are you starting from?"
        return text
    return ("I could not find confirmed campus information for that request. "
            "Try a room code or a service such as the library, printing, or medical point.")
