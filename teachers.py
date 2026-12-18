import hashlib
from concurrent.futures import ThreadPoolExecutor
import re
from collections import defaultdict
from datetime import datetime, timedelta

from cards import render, timing
from schedule import clean, fetch, parse_date


def collect(rows, dates, today, days):
    for i, header in enumerate(rows[:4]):
        if len(header)>1 and clean(header[1]).upper() == "ПАРА":
            break
    else:
        return False
    groups = {}
    for j in range(2, len(header)-2):
        match = re.fullmatch(r"(\d{3})\s*группа", clean(header[j]), re.I)
        if match and "преподав" in clean(header[j+1]).lower().replace(" ", ""):
            groups[j] = match[1]
    if not groups:
        return False
    period = " – ".join(d.strftime("%d.%m.%Y") for d in dates)
    day = None
    for row in rows[i+1:]:
        label = clean(row[0])
        if label:
            day = None
            if not re.search(r"\d", label):
                continue
            numeric = re.search(r"\d{2}\.\d{2}\.\d{4}", label)
            try:
                day = datetime.strptime(numeric[0], "%d.%m.%Y").date() if numeric else parse_date(label, period)
            except ValueError:
                # Single-day forms sometimes retain truncated headings from the previous week.
                if len(dates)==1 and not any(clean(row[j+1]) for j in groups):
                    continue
                raise
            if day < today or day.weekday()>=5 or not min(dates)<=day<=max(dates):
                day = None
        if not day:
            continue
        for j, group in groups.items():
            subject, name, room = map(clean, row[j:j+3])
            if not subject or not name:
                continue
            match = re.fullmatch(r"([А-ЯЁ-]+)\s*([А-ЯЁ])\.?\s*([А-ЯЁ])\.?", name.upper())
            if not match:
                continue
            teacher = f"{match[1].title()} {match[2]}.{match[3]}."
            for number in clean(row[1]).split():
                if number.isdigit() and (1 <= int(number) <= 6 or number=="0" and day.weekday()==0):
                    days[day][teacher].add((int(number), subject, "Группа "+group, room or "Не указан"))
    return True


def sync(files, today, cache, history, manual, publish):
    import pymupdf
    horizon = today + timedelta(days=13-today.weekday())
    links = [link for link, dates in files.items()
             if max(dates)>=today and min(dates)<=horizon]
    if not links:
        return
    missing = [link for link in links if link not in cache]
    with ThreadPoolExecutor(max_workers=3) as pool:
        cache.update(zip(missing, pool.map(fetch, missing)))
    sources = {link: cache[link] for link in links}
    digest = hashlib.sha256()
    for link, data in sorted(sources.items()):
        digest.update(link.encode())
        digest.update(data)
    version = digest.hexdigest()
    if not manual and history.get("staff")==version:
        return
    days = defaultdict(lambda: defaultdict(set))
    for link, data in sources.items():
        with pymupdf.open(stream=data, filetype="pdf") as doc:
            found = False
            for page in doc:
                for table in page.find_tables().tables:
                    if table.col_count>=5:
                        found |= collect(table.extract(), files[link], today, days)
            if not found:
                raise ValueError("Missing teacher timetable")
    for day, teachers in sorted(days.items()):
        cards, staff = {}, {}
        for name, lessons in sorted(teachers.items()):
            key = hashlib.sha256(name.encode()).hexdigest()[:16]
            cards[key] = render(day, name, sorted(lessons), lecturer=True)
            end = max(timing(day.weekday(), row[0])[1] for row in lessons)
            staff[key] = [name, end, hashlib.sha256(cards[key]).hexdigest()]
        publish(cards, {}, {}, {"day":day.isoformat(), "teachers":staff})
        print("Teacher cards:", day, len(cards))
    history["staff"] = version
