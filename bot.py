import hashlib
import json
import os
import secrets
import time
from urllib.error import URLError
from datetime import datetime, timezone, timedelta
from pathlib import Path
from urllib.request import Request, urlopen

from teachers import sync
from cards import render, timing
from schedule import links, fetch, extract, GROUP, Links, URL

STATE = Path(__file__).with_name("history.json")


def publish(photos, versions, ends, staff=None):
    boundary = secrets.token_hex(18)
    body = bytearray()

    def part(name, content, suffix=""):
        body.extend(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"{suffix}\r\n\r\n'.encode())
        body.extend(content)
        body.extend(b"\r\n")

    part("versions", json.dumps(versions).encode())
    part("ends", json.dumps(ends).encode())
    if staff is not None:
        part("staff", json.dumps(staff).encode())
    for day, image in photos.items():
        part(day, image, '; filename="card.png"\r\nContent-Type: image/png')
    body.extend(f"--{boundary}--\r\n".encode())
    req = Request(os.environ["PUBLISH_URL"], bytes(body), {
        "Content-Type": "multipart/form-data; boundary=" + boundary,
        "User-Agent": "TimetableNotifier/1.0",
        "Authorization": "Bearer " + os.environ["PUBLISH_KEY"],
    })
    with urlopen(req, timeout=60) as response:
        if response.status != 200:
            raise RuntimeError("Publication failed")


def check():
    history = json.loads(STATE.read_text(encoding="utf-8"))
    today = datetime.now(timezone(timedelta(hours=5))).date()
    manual = os.getenv("GITHUB_EVENT_NAME") == "workflow_dispatch"
    page=Links()
    page.feed(fetch(URL).decode("utf-8"))
    cache={}
    for link, period in links(today,page):
        data = cache[link] = fetch(link)
        if not data.startswith(b"%PDF-"):
            raise ValueError("Invalid PDF")
        raw = hashlib.sha256(data).hexdigest()
        key = hashlib.sha256((period or link).encode()).hexdigest()
        if not manual and history.get(key, {}).get("published") == raw:
            continue
        photos, versions, ends = {}, {}, {}
        for date, lessons in sorted(extract(data, period).items()):
            if date < today:
                continue
            day = date.isoformat()
            ends[day] = max((timing(date.weekday(), row[0])[1] for row in lessons), default="00:00")
            photos[day] = render(date, GROUP, lessons)
            versions[day] = hashlib.sha256(repr(lessons).encode()).hexdigest()
        if photos:
            for pause in (5, 15, 30, 0):
                try:
                    publish(photos, versions, ends)
                    break
                except (URLError, TimeoutError) as error:
                    print("Sync unavailable", type(getattr(error,"reason",error)).__name__,getattr(error,"code",""))
                    if not pause:
                        raise
                    time.sleep(pause)
            print("Cards synced:", len(photos))
            history[key] = {"published":raw}
            STATE.write_text(json.dumps(history, indent=2, sort_keys=True), encoding="utf-8")

    sync(page.all_groups, today, cache, history, manual, publish)
    STATE.write_text(json.dumps(history, indent=2, sort_keys=True), encoding="utf-8")


if __name__ == "__main__":
    try:
        check()
    except Exception as exc:
        print("Check failed", type(exc).__name__, getattr(exc, "code", ""))
        raise SystemExit(1)
