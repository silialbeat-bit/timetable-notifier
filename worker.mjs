import menuImage from "./menu-image.mjs";
const answer = (status=200) => new Response(null,{status});
const now = () => Math.floor(Date.now()/1000);
const today = () => new Date(Date.now()+18000000).toISOString().slice(0,10);
const menu = active => ({inline_keyboard:[
  [{text:active?"🔕 Отписаться":"🔔 Подписаться на уведомления", callback_data:active?"off":"on"}],
  [{text:"📅 Показать расписание",callback_data:"show"}],
  [{text:"👩‍🏫 Расписание преподавателей",callback_data:"staff:0"}]
]});

async function telegram(env,method,data) {
  const request = data instanceof FormData ? {body:data} :
    {headers:{"Content-Type":"application/json"},body:JSON.stringify(data)};
  const res=await fetch("https://api.telegram.org/bot"+env.BOT_TOKEN+"/"+method,{method:"POST",...request});
  const result=await res.json();
  if (!result.ok && method.startsWith("editMessage") && result.description?.includes("message is not modified")) return null;
  if (!result.ok) throw Object.assign(new Error("Telegram "+result.error_code),{code:result.error_code});
  return result.result;
}

const weekdayNames = ["Понедельник","Вторник","Среда","Четверг","Пятница"];
const localClock = () => new Date(Date.now()+5*3600000).toISOString().slice(11,16);
const addDays = (day,n) => new Date(Date.parse(day+"T00:00:00Z")+n*86400000).toISOString().slice(0,10);
const weekday = day => (new Date(day).getUTCDay()+6)%7;
const schoolDay = day => weekday(day)<weekdayNames.length;
const monday = day => addDays(day,-weekday(day));
const friday = start => addDays(start,4);
const shortDate = day => day.slice(8)+"."+day.slice(5,7);
const range = start => shortDate(start)+" – "+shortDate(friday(start));
const button = (text,callback_data) => ({text,callback_data});
const backHome = button("🏠 Главное меню","menu");
const available = "strftime('%w',day) BETWEEN '1' AND '5' AND (day > ? OR (day = ? AND end_time > ?))";
const fields = "day,version,file_id,CASE WHEN file_id IS NULL THEN image END AS image";

async function replacePhoto(env,chat,cb,row,caption,keyboard){
  const media={type:"photo",media:row?.file_id||"attach://card",caption};
  const form=new FormData();
  form.set("chat_id",chat);
  form.set("message_id",String(cb.message.message_id));
  form.set("media",JSON.stringify(media));
  form.set("reply_markup",JSON.stringify(keyboard));
  if(!row?.file_id){
    const bytes=row?new Uint8Array(row.image):Uint8Array.from(atob(menuImage),c=>c.charCodeAt(0));
    form.set("card",new Blob([bytes],{type:"image/png"}),"card.png");
  }
  const msg=await telegram(env,"editMessageMedia",form);
  if(row && !row.file_id && msg?.photo?.length){
    const target=row.teacher?"teacher_cards":"cards";
    await env.DB.prepare("UPDATE "+target+" SET file_id=? WHERE day=? AND version=?"+(row.teacher?" AND teacher=?":""))
      .bind(msg.photo.at(-1).file_id,row.day,row.version,...(row.teacher?[row.teacher]:[])).run();
  }
}

async function displayMenu(env,chat,cb,text,reply_markup){
  const body={chat_id:chat,text,reply_markup};
  if(!cb) return telegram(env,"sendMessage",body);
  if(cb.message.photo) return replacePhoto(env,chat,cb,null,text,reply_markup);
  return telegram(env,"editMessageText",{...body,message_id:cb.message.message_id});
}

const staffAction=/^(?:staff:\d{1,3}|t[0-9a-f]{16}:(?:show|(?:week|day|all|page):\d{4}-\d{2}-\d{2}))$/;

async function teachers(env,chat,cb,action){
  const {results}=await env.DB.prepare("SELECT DISTINCT teacher,name FROM teacher_cards WHERE "+available+" AND day<=? ORDER BY name")
    .bind(today(),today(),localClock(),friday(addDays(monday(today()),7))).all();
  const [,id,choice]=/^t([0-9a-f]{16}):(.+)$/.exec(action)||[];
  const idx=results.findIndex(r=>r.teacher===id);
  const size=10;
  if(idx>=0)return picker(env,chat,cb,choice,results[idx],Math.floor(idx/size));
  const page=Math.min(Number(action.split(":")[1])||0,Math.max(0,Math.ceil(results.length/size)-1));
  const rows=results.slice(page*size,(page+1)*size).map(r=>[button(r.name,"t"+r.teacher+":show")]);
  const nav=[];
  if(page>0)nav.push(button("‹ Назад","staff:"+(page-1)));
  if((page+1)*size<results.length)nav.push(button("Далее ›","staff:"+(page+1)));
  if(nav.length)rows.push(nav);
  rows.push([backHome]);
  const hint=results.length?"Выбери преподавателя. Показаны преподаватели с предстоящими занятиями.":"Расписание ещё не опубликовано";
  return displayMenu(env,chat,cb,"👩‍🏫 Расписание преподавателей\n\n"+hint,{inline_keyboard:rows});
}

async function picker(env,chat,cb,action,staff=null,page=0) {
  const titlePrefix=staff?staff.name+"\n":"";
  const table=staff?"teacher_cards":"cards";
  const filter=staff?" AND teacher=?":"";
  const params=staff?[staff.teacher]:[];
  const scope=rows=>rows.map(row=>row.map(b=>staff && b.callback_data!=="menu" && !b.callback_data.startsWith("staff:")
    ?button(b.text,"t"+staff.teacher+":"+b.callback_data):b));
  const start=monday(today()), next=addDays(start,7);
  const display=(text,inline_keyboard)=>displayMenu(env,chat,cb,titlePrefix+text,{inline_keyboard:scope(inline_keyboard)});
  const [,kind,day]=/^(week|all|day|page):(\d{4}-\d{2}-\d{2})$/.exec(action)||[];
  const valid=(kind==="day" || kind==="page") ? day>=start && day<addDays(next,7) && schoolDay(day)
                           : day===start || day===next;
  if(!valid){
    return display((staff?"":"📅 Группа "+env.GROUP+"\n")+"Выбери неделю.",[
      [button("Текущая неделя · "+range(start),"week:"+start)],
      [button("Следующая неделя · "+range(next),"week:"+next)],
      staff?[button("‹ Преподаватели","staff:"+page),backHome]:[backHome]
    ]);
  }
  const first=monday(day);
  const last=friday(first);
  const {results}=await env.DB.prepare("SELECT day,end_time FROM "+table+" WHERE day BETWEEN ? AND ?"+filter+" ORDER BY day")
    .bind(first,last,...params).all();
  const open=results.filter(r=>r.day>today() || (r.day===today() && r.end_time>localClock()));
  if(kind!=="week" && open.length){
    const index=kind==="all"?0:open.findIndex(r=>r.day===day);
    if(index>=0){
      const selected=open[index].day;
      const row=await env.DB.prepare("SELECT "+fields+" FROM "+table+" WHERE day=? AND "+available+filter)
        .bind(selected,today(),today(),localClock(),...params).first();
      if(row){
        const keyboard=[];
        const weekly=kind!=="day";
        if(weekly && open.length>1){
          const arrows=[];
          if(index>0) arrows.push(button("‹ "+shortDate(open[index-1].day),"page:"+open[index-1].day));
          if(index+1<open.length) arrows.push(button(shortDate(open[index+1].day)+" ›","page:"+open[index+1].day));
          keyboard.push(arrows);
        }
        keyboard.push([button("‹ Назад","week:"+first)]);
        const label=weekdayNames[weekday(selected)]+" · "+shortDate(selected);
        const counter=weekly?"  •  "+(index+1)+" из "+open.length:"";
        return replacePhoto(env,chat,cb,{...row,teacher:staff?.teacher},titlePrefix+label+counter,{inline_keyboard:scope(keyboard)});
      }
    }
  }
  const title=(first===start?"Текущая неделя":"Следующая неделя")+" · "+range(first);
  const rows=open.map(r=>{
    const i=weekday(r.day);
    return [button(weekdayNames[i]+" · "+shortDate(r.day)+(r.day===today()?" · сегодня":""),"day:"+r.day)];
  });
  let note="Выбери день или посмотри все доступные дни.";
  if(rows.length) rows.push([button("📅 Вся неделя","all:"+first)]);
  else if(last<today()) note="Учебная неделя закончилась.";
  else note=results.length ? "На эту неделю больше нет доступных занятий." : "Расписание ещё не опубликовано";
  if(kind==="day" || kind==="page")note="Карточка за "+shortDate(day)+" уже недоступна.\n"+note;
  rows.push([button("‹ Выбрать неделю","show"),backHome]);
  return display(title+"\n\n"+note,rows);
}

async function deliver(env,chat) {
  const db=env.DB;
  const sub=await db.prepare("SELECT seen FROM subscriber WHERE chat=?").bind(chat).first();
  if(!sub) return;
  const seen=JSON.parse(sub.seen);
  const {results}=await db.prepare("SELECT day,version FROM cards WHERE "+available+" ORDER BY day LIMIT 21")
    .bind(today(),today(),localClock()).all();
  const weeks=new Map();
  for(const row of results){
    if(seen[row.day]===row.version) continue;
    const week=monday(row.day);
    if(!weeks.has(week)) weeks.set(week,[]);
    weeks.get(week).push(row);
  }
  for(const [week,changed] of weeks){
    const current=monday(today()), next=addDays(current,7);
    const when=week===next?" на следующую неделю":week===current?" на текущую неделю":"";
    const existed=Object.keys(seen).some(day=>monday(day)===week);
    const heading=existed?"Изменилось расписание":"Появилось расписание";
    const days=changed.map(r=>shortDate(r.day)).join(", ");
    const label=existed?"Изменения":"Опубликовано";
    const text="📅 "+heading+when+"\n\nГруппа "+env.GROUP+" · "+range(week)+"\n"+label+" на "+days;
    const action=week===current||week===next?"all:"+week:"show";
    await telegram(env,"sendMessage",{chat_id:chat,text,reply_markup:{
      inline_keyboard:[[button("📅 Открыть расписание",action)]]
    }});
    for(const row of changed) seen[row.day]=row.version;
    await db.prepare("UPDATE subscriber SET seen=? WHERE chat=?")
      .bind(JSON.stringify(Object.fromEntries(Object.entries(seen).filter(([d])=>d>=today()))),chat).run();
  }
  await db.prepare("UPDATE subscriber SET due=2147483647 WHERE chat=? AND NOT EXISTS (SELECT 1 FROM cards WHERE "+available+" AND version IS NOT json_extract(subscriber.seen, '$.\"'||day||'\"'))").bind(chat,today(),today(),localClock()).run();
}

async function handle(env,update) {
  const cb=update.callback_query;
  const message=cb?.message||update.message;
  if(message?.chat?.type!=="private" || (cb&&cb.from.id!==message.chat.id)) return;
  const chat=String(message.chat.id);
  let action;
  if(cb){
    await telegram(env,"answerCallbackQuery",{callback_query_id:cb.id}).catch(()=>{});
    if(staffAction.test(cb.data))return teachers(env,chat,cb,cb.data);
    if(!["on","off","show","menu"].includes(cb.data) && !/^(week|all|day|page):\d{4}-\d{2}-\d{2}$/.test(cb.data)) return;
    action=cb.data;
  } else {
    const command=message.text?.split(/\s/)[0];
    if(command==="/start" || command==="/menu") action="menu";
    else if(command==="/schedule") action="show";
    else return;
  }
  const db=env.DB;
  if(action==="show" || action.includes(":"))return picker(env,chat,cb,action);
  const old=await db.prepare("SELECT 1 FROM subscriber WHERE chat=?").bind(chat).first();
  let active=!!old;
  let text="📅 Расписание группы "+env.GROUP+"\n\n"+(active?"Ты уже подписан на уведомления.":"Расписание можно посмотреть без подписки. Чтобы получать обновления, нажми «Подписаться на уведомления».");
  if(action==="on"){
    // Snapshot the published versions atomically so a later update cannot be lost.
    const inserted=await db.prepare(
      "INSERT OR IGNORE INTO subscriber(chat,seen,due) "+
      "SELECT ?,json_group_object(day,version),2147483647 FROM cards WHERE day>=?"
    ).bind(chat,today()).run();
    text=inserted.meta.changes
      ? "🔔 Подписка оформлена. Пришлю новое расписание группы "+env.GROUP+" и изменения, когда они появятся."
      : "Уведомления уже включены.";
    active=true;
  } else if(action==="off"){
    await db.prepare("DELETE FROM subscriber WHERE chat=?").bind(chat).run();
    active=false;
    text="Уведомления отключены. Можно подписаться снова.";
  }
  return displayMenu(env,chat,cb,text,menu(active));
}

async function dispatch(env){
  const db=env.DB;
  const {results}=await db.prepare("SELECT chat FROM subscriber WHERE due<=? ORDER BY due LIMIT 5").bind(now()).all();
  for(const {chat} of results){
    const claim=await db.prepare("UPDATE subscriber SET due=? WHERE chat=? AND due<=?").bind(now()+120,chat,now()).run();
    if(!claim.meta.changes)continue;
    try{await deliver(env,chat);}
    catch(e){if(e.code===403) await db.prepare("DELETE FROM subscriber WHERE chat=?").bind(chat).run();}
  }
}

async function publishStaff(env,form){
  const {day,teachers}=JSON.parse(form.get("staff"));
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!schoolDay(day))return answer(400);
  if(day<today())return answer();
  const updates=[];
  const ids=Object.keys(teachers);
  if(!ids.length || ids.length>48)return answer(400);
  updates.push(env.DB.prepare("DELETE FROM teacher_cards WHERE day=? AND teacher NOT IN ("+ids.map(()=>"?").join(",")+")").bind(day,...ids));
  for(const [id,[name,end,version]] of Object.entries(teachers)){
    const photo=form.get(id);
    if(!/^[a-f0-9]{16}$/.test(id)||!name||name.length>80||!/^\d\d:\d\d$/.test(end)||
       !/^[a-f0-9]{64}$/.test(version)||!photo?.size||photo.size>1500000)return answer(400);
    updates.push(env.DB.prepare(
      "INSERT INTO teacher_cards(teacher,name,day,end_time,version,image) VALUES(?,?,?,?,?,?) "+
      "ON CONFLICT(teacher,day) DO UPDATE SET end_time=excluded.end_time,version=excluded.version,image=excluded.image,file_id=NULL "+
      "WHERE teacher_cards.version!=excluded.version OR teacher_cards.end_time!=excluded.end_time")
      .bind(id,name,day,end,version,await photo.arrayBuffer()));
  }
  await env.DB.batch(updates);
  return answer();
}

async function publish(env,request,ctx){
  const form=await request.formData();
  if(form.has("staff"))return publishStaff(env,form);
  const updates=[];
  const versions=JSON.parse(form.get("versions"));
  const ends=JSON.parse(form.get("ends")||"{}");
  if(Object.keys(versions).length>21)return answer(400);
  for(const [day,version] of Object.entries(versions)){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!/^[a-f0-9]{64}$/.test(version))return answer(400);
    if(day<today() || !schoolDay(day))continue;
    const photo=form.get(day);
    if(!photo||photo.size>1500000)return answer(400);
    const end=ends[day]??null;
    if(end!==null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(end))return answer(400);
    updates.push(env.DB.prepare(
      "INSERT INTO cards(day,version,image,end_time) VALUES(?,?,?,?) ON CONFLICT(day) DO UPDATE SET "+
      "version=excluded.version,image=excluded.image,file_id=NULL,end_time=COALESCE(excluded.end_time,cards.end_time) "+
      "WHERE cards.version!=excluded.version OR (excluded.end_time IS NOT NULL AND cards.end_time IS NOT excluded.end_time)")
      .bind(day,version,await photo.arrayBuffer(),end));
  }
  if(updates.length){
    updates.push(env.DB.prepare("UPDATE subscriber SET due=0 WHERE due=2147483647"));
    await env.DB.batch(updates);
    ctx.waitUntil(dispatch(env));
  }
  return answer();
}

export default {
  async fetch(request,env,ctx){
    if(request.method!=="POST")return answer(404);
    const path=new URL(request.url).pathname;
    if(path==="/telegram" && env.WEBHOOK_KEY && request.headers.get("X-Telegram-Bot-Api-Secret-Token")===env.WEBHOOK_KEY){
      const update=await request.json();
      const lock=await env.DB.prepare("INSERT OR IGNORE INTO events(id,ts) VALUES(?,?)").bind(update.update_id,now()).run();
      if(lock.meta.changes) {
        try{await handle(env,update);}
        catch(e){
          if(e.code!==403) {
            await env.DB.prepare("DELETE FROM events WHERE id=?").bind(update.update_id).run();
            return answer(503);
          }
        }
      }
      return answer();
    }
    if(path==="/publish" && env.PUBLISH_KEY && request.headers.get("Authorization")==="Bearer "+env.PUBLISH_KEY) return publish(env,request,ctx);
    return answer(403);
  },
  async scheduled(event,env,ctx){
    await env.DB.batch([env.DB.prepare("DELETE FROM cards WHERE day<?").bind(today()),
      env.DB.prepare("DELETE FROM teacher_cards WHERE day<?").bind(today()),
      env.DB.prepare("DELETE FROM events WHERE ts<?").bind(now()-86400)]);
    await dispatch(env);
  }
};
