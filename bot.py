import hashlib
import json
import os
from datetime import datetime, timezone, timedelta
from pathlib import Path
from telegram_api import Telegram
from schedule import links, fetch, extract, GROUP

STATE = Path(__file__).with_name("history.json")

def save(state):
    tmp = STATE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state["history"], indent=2, sort_keys=True), encoding="utf-8")
    tmp.replace(STATE)

def check(bot, state):
    sent = 0
    history = state.setdefault("history", {})
    for link, period in links(datetime.now(timezone(timedelta(hours=5))).date()):
        data = fetch(link)
        if not data.startswith(b"%PDF-"):
            raise ValueError("Получен не PDF")
        raw = hashlib.sha256(data).hexdigest()
        key = hashlib.sha256((period or link).encode()).hexdigest()
        old = history.get(key, {})
        if old.get("raw") == raw and os.getenv("GITHUB_EVENT_NAME") == "workflow_dispatch":
            preview, checksum = extract(data)
            if not preview.startswith(b"\x89PNG") or checksum != old.get("digest"):
                raise ValueError("Photo verification failed")
            print("Photo verified")
        if old.get("raw") == raw:
            continue
        try:
            photo, digest = extract(data)
        except Exception:
            if old.get("failed") != raw:
                bot.call("sendMessage", chat_id=state["chat"], text=f"Не получилось выделить группу {GROUP}. Проверю ещё раз позже.")
                history[key] = dict(old,failed=raw)
                save(state)
            continue
        if digest != old.get("digest"):
            title = "Изменения" if old.get("digest") else "Расписание"
            bot.photo(state["chat"], f"{title} • Группа {GROUP}\n{period}", "schedule.png", photo)
            sent += 1
        updated = {**history, key: {"raw": raw, "digest": digest}}
        save(dict(state, history=updated))
        history = state["history"] = updated
    return f"Отправлено: {sent}" if sent else "Без изменений"


if __name__ == "__main__":
    state = {"chat":os.environ["CHAT_ID"],"history":json.loads(STATE.read_text())}
    try:
        api = Telegram(os.environ["BOT_TOKEN"])
        if os.getenv("GITHUB_EVENT_NAME") == "workflow_dispatch":
            assert api.call("getChat",chat_id=state["chat"])["type"]=="private"
        print(check(api, state))
    except Exception as exc:
        print("Check failed", type(exc).__name__, getattr(exc,"code",""))
        raise SystemExit(1)
