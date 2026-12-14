import os
GROUP = os.environ['SCHEDULE_GROUP']
import re
from datetime import datetime
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit, unquote
from urllib.request import Request, urlopen


URL = "https://www.fa.ru/surgut/3/33/"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

def fetch(url):
    with urlopen(Request(url, headers={"User-Agent": UA}), timeout=40) as response:
        return response.read()

class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.files = {}
        self.href = ""

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            self.href = dict(attrs).get("href") or ""
            self.label = ""

    def handle_data(self, data):
        if self.href:
            self.label += data

    def handle_endtag(self, tag):
        if tag != "a" or not self.href:
            return
        link = urljoin(URL, self.href)
        self.href = ""
        parts = urlsplit(link)
        if parts.hostname not in ("www.fa.ru", "fa.ru") or parts.scheme != "https":
            return
        name = unquote(parts.path.split("/")[-1])
        if not name.lower().endswith(".pdf") or not re.search(rf"(?<!\d){re.escape(GROUP)}(?!\d)", self.label+" "+name):
            return
        dates = []
        for s in re.findall(r"\d{1,2}\.\d{1,2}\.20\d\d", name):
            try:
                dates.append(datetime.strptime(s, "%d.%m.%Y").date())
            except ValueError:
                pass
        self.files[link] = dates

def links(today):
    page = Links()
    page.feed(fetch(URL).decode("utf-8"))
    if not page.files:
        raise RuntimeError("На сайте нет PDF для группы")
    for link, dates in page.files.items():
        if not dates or max(dates) >= today:
            yield link, " – ".join(d.strftime("%d.%m.%Y") for d in dates)

def clean(value):
    return " ".join((value or "").split())


def extract(data,period):
    import pymupdf
    with pymupdf.open(stream=data, filetype="pdf") as doc:
        if len(doc) != 1:
            raise ValueError("Unexpected page count")
        page=doc[0]
        tables=page.find_tables()
        for table in tables.tables:
            rows=table.extract()
            for i,header in enumerate(rows[:4]):
                fields=[clean(x).lower().replace(" ","") for x in header]
                if len(fields)<5 or fields[1]!="пара" or GROUP+"группа" not in fields:
                    continue
                j=fields.index(GROUP+"группа")
                if j<2 or j+2>=len(fields) or "кабин" not in fields[j+2] or "преподав" not in fields[j+1]:
                    continue
                days={}
                for row in rows[i+1:]:
                    label,num,subject,teacher,room=[clean(row[k]) for k in (0,1,j,j+1,j+2)]
                    if label:
                        date=parse_date(label,period)
                        days.setdefault(date,[])
                    if subject or teacher or room:
                        if not days or not subject or not num.isdigit():
                            raise ValueError("Invalid lesson")
                        days[date].append((int(num),subject,teacher,room))
                if days:
                    return days
    raise ValueError("No matching table")


def parse_date(label,period):
    months="января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split()
    weekdays="понедельник вторник среда четверг пятница суббота воскресенье".split()
    match=re.search(r"([а-яё]+)\s*(\d{1,2})\s*([а-яё]+)",label.lower())
    if not match:
        raise ValueError("Unknown date")
    day,month=int(match[2]),months.index(match[3])+1
    dates=[datetime.strptime(d,"%d.%m.%Y").date() for d in re.findall(r"\d{2}\.\d{2}\.\d{4}",period)]
    for year in sorted({d.year for d in dates}):
        candidate=datetime(year,month,day).date()
        if candidate.weekday()==weekdays.index(match[1]) and (len(dates)<2 or min(dates)<=candidate<=max(dates)):
            return candidate
    raise ValueError("Weekday or period mismatch")
