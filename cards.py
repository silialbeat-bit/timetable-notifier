import io
import os
import re
from functools import lru_cache
from PIL import Image, ImageDraw, ImageFont

NORMAL = {1:"08:10 09:40", 2:"09:50 11:20", 3:"12:00 13:30", 4:"13:40 15:10",
          5:"15:20 16:50", 6:"17:00 18:30"}
MONDAY = {**NORMAL, 0:"08:00 08:30", 1:"08:35 09:55", 2:"10:00 11:20"}
INK, MUTED, RED, LINE = "#19232D", "#536478", "#C8412D", "#DDE3E8"

@lru_cache(None)
def font(size,bold=False):
    if os.name == "nt":
        return ImageFont.truetype("arialbd.ttf" if bold else "arial.ttf",size)
    for family in ("LiberationSans","DejaVuSans"):
        try:
            return ImageFont.truetype(family+("-Bold" if bold else "-Regular")+".ttf" if bold or family=="LiberationSans" else "DejaVuSans.ttf",size)
        except OSError:
            pass
    raise OSError("Cyrillic font unavailable")

def wrap(text,face,width):
    lines=[]
    for word in text.split():
        if lines and face.getlength(lines[-1]+" "+word)<=width:
            lines[-1]+=" "+word
        else:
            while face.getlength(word)>width:
                k=len(word)-1
                while face.getlength(word[:k])>width:
                    k-=1
                lines.append(word[:k])
                word=word[k:]
            lines.append(word)
    return lines

def timing(weekday,number):
    return (MONDAY if weekday==0 else NORMAL)[number].split()

def render(date,group,lessons,*,lecturer=False):
    weekday=date.weekday()
    name="Понедельник Вторник Среда Четверг Пятница Суббота Воскресенье".split()[weekday]
    plan=[]
    previous=None
    for num,subject,teacher,room in lessons:
        begin,end=timing(weekday,num)
        if previous==2 and num==3:
            plan.append((74,None))
        previous=num
        note=re.search(r"дифференцированный зач[её]т",subject,re.I)
        title=subject[:note.start()].strip() if note and note.start() else subject
        title=re.sub(r"^Мдк ([\d.]+) (.)",lambda m:"МДК "+m[1]+" "+m[2].upper(),title.capitalize())
        title=title.replace("российской федерации","Российской Федерации")
        main=wrap(title,font(42,True),535)
        if note:
            main+=wrap(note.group().capitalize(),font(35),535)
        names=wrap(re.sub(r"(?<=\.)\s+(?=[А-ЯЁ]\.)","",teacher.title()),font(35),314)
        room=("Каб. "+room if room.isdigit() else room.capitalize())
        places=wrap(room,font(36,True),314)
        height=max(190,72+len(main)*50,74+len(names)*44+len(places)*46)
        plan.append((height,(num,begin,end,main,names,places,note)))
    image=Image.new("RGB",(1200,300+sum(h for h,_ in plan)+(0 if plan else 195)),"white")
    draw=ImageDraw.Draw(image)
    def label(x,y,t,size,bold=False,color=INK):
        draw.text((x,y),t,font=font(size,bold),fill=color,anchor="lt")
    draw.rounded_rectangle((47,42,158,158),18,fill="#FFF1ED")
    draw.rounded_rectangle((47,42,158,78),12,fill=RED)
    draw.rectangle((47,65,158,78),fill=RED)
    for x in (74,130):
        draw.rounded_rectangle((x,30,x+9,57),5,fill=INK)
    draw.text((103,118),str(date.day),font=font(54,True),anchor="mm",fill=RED)
    label(190,48,name,62,True)
    label(192,124,date.strftime("%d.%m.%Y"),36,False,MUTED)
    group_label=group if lecturer else "Группа "+group
    size=43
    while font(size,True).getlength(group_label)>500 and size>22:
        size-=1
    draw.text((1152,100),group_label,font=font(size,True),fill=RED,anchor="rm")
    draw.rectangle((0,199,1199,277),fill="#F3F6F8")
    for x,t in [(48,"Время"),(260,"Занятие"),(843,"Кабинет и группа" if lecturer else "Информация")]:
        label(x,224,t,34,True,MUTED)
    y=278
    if not plan:
        label(50,y+62,"Занятий нет",44,True)
    for height,row in plan:
        if row is None:
            draw.rectangle((0,y,1199,y+height),fill="#FFF3EE")
            label(48,y+21,"11:20 – 12:00",32,True,RED)
            label(324,y+21,"Перерыв 40 минут",32,False,RED)
        else:
            num,start,end,main,names,places,note=row
            label(48,y+35,start,46,True)
            label(48,y+90,end,39,False,MUTED)
            label(49,y+144,f"{num} пара",29,True,RED)
            for k,line in enumerate(main):
                small=bool(note and k>=len(main)-len(wrap(note.group().capitalize(),font(35),535)))
                label(260,y+36+k*50,line,35 if small else 42,not small,RED if small else INK)
            for k,line in enumerate(places):
                label(843,y+38+k*46,line,36,True)
            for k,line in enumerate(names):
                label(843,y+47+len(places)*46+k*44,line,35,False,MUTED)
        y+=height
        draw.line((46,y,1154,y),LINE,2)
    buf=io.BytesIO()
    image.save(buf,"PNG")
    return buf.getvalue()
