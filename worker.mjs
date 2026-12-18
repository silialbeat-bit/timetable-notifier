const answer = (status=200) => new Response(null,{status});
const now = () => Math.floor(Date.now()/1000);
const today = () => new Date(Date.now()+18000000).toISOString().slice(0,10);
const menu = active => ({inline_keyboard:[
  [{text:active?"🔕 Отписаться":"🔔 Подписаться на уведомления", callback_data:active?"off":"on"}],
  [{text:"📅 Показать расписание",callback_data:"show"}]
]});

async function telegram(env,method,data) {
  const request = data instanceof FormData ? {body:data} :
    {headers:{"Content-Type":"application/json"},body:JSON.stringify(data)};
  const res=await fetch("https://api.telegram.org/bot"+env.BOT_TOKEN+"/"+method,{method:"POST",...request});
  const result=await res.json();
  if (!result.ok) throw Object.assign(new Error("Telegram "+result.error_code),{code:result.error_code});
  return result.result;
}

async function sendCards(env,chat,rows,caption,backWeek=null) {
  const form=new FormData();
  form.set("chat_id",chat);
  const items=rows.map(({image,file_id},i)=>{
    if (!file_id) form.set("p"+i,new Blob([new Uint8Array(image)],{type:"image/png"}),"card.png");
    return {type:"photo",media:file_id||"attach://p"+i};
  });
  const single=rows.length===1;
  if (single) {
    form.set("caption",caption);
    if(backWeek) form.set("reply_markup",JSON.stringify({
      inline_keyboard:[[button("‹ Назад","week:"+backWeek)]]
    }));
    if (rows[0].file_id) form.set("photo",rows[0].file_id);
    else {form.set("photo",form.get("p0"));form.delete("p0");}
  } else {
    items[0].caption=caption;
    form.set("media",JSON.stringify(items));
  }
  const result=await telegram(env,single?"sendPhoto":"sendMediaGroup",form);
  const messages=single?[result]:result;
  const writes=[];
  for(const [i,row] of rows.entries()) {
    if(!row.file_id) writes.push(env.DB.prepare("UPDATE cards SET file_id=? WHERE day=? AND version=?")
      .bind(messages[i].photo.at(-1).file_id,row.day,row.version));
  }
  if(writes.length) await env.DB.batch(writes);
}

const weekdayNames = ["Понедельник","Вторник","Среда","Четверг","Пятница","Суббота","Воскресенье"];
const localClock = () => new Date(Date.now()+5*3600000).toISOString().slice(11,16);
const addDays = (day,n) => new Date(Date.parse(day+"T00:00:00Z")+n*86400000).toISOString().slice(0,10);
const monday = day => addDays(day,-((new Date(day).getUTCDay()+6)%7));
const shortDate = day => day.slice(8)+"."+day.slice(5,7);
const range = start => shortDate(start)+" – "+shortDate(addDays(start,6));
const button = (text,callback_data) => ({text,callback_data});
const backHome = button("🏠 Главное меню","menu");
const available = "(day > ? OR (day = ? AND end_time > ?))";
const fields = "day,version,file_id,CASE WHEN file_id IS NULL THEN image END AS image";

async function picker(env,chat,cb,action) {
  const start=monday(today()), next=addDays(start,7);
  const display=async(text,inline_keyboard)=>{
    const data={chat_id:chat,text,reply_markup:{inline_keyboard}};
    if(cb && !cb.message.photo) {
      try {return await telegram(env,"editMessageText",{...data,message_id:cb.message.message_id});}
      catch(e){if(e.code!==400) throw e;}
    }
    return telegram(env,"sendMessage",data);
  };
  const [,kind,day]=/^(week|all|day):(\d{4}-\d{2}-\d{2})$/.exec(action)||[];
  const valid=kind==="day" ? day>=start && day<addDays(next,7) && !Number.isNaN(Date.parse(day))
                           : day===start || day===next;
  if(!valid){
    return display("📅 Группа "+env.GROUP+"\nВыбери неделю.",[
      [button("Текущая неделя · "+range(start),"week:"+start)],
      [button("Следующая неделя · "+range(next),"week:"+next)],
      [backHome]
    ]);
  }
  const first=kind==="day"?monday(day):day;
  const last=addDays(first,6);
  if(kind!=="week"){
    const {results}=await env.DB.prepare("SELECT "+fields+" FROM cards WHERE "+available+
      " AND day BETWEEN ? AND ? ORDER BY day").bind(today(),today(),localClock(),kind==="day"?day:first,kind==="day"?day:last).all();
    if(results.length){
      const title=kind==="day"?shortDate(day):range(first);
      return sendCards(env,chat,results,"Расписание • Группа "+env.GROUP+" • "+title,first);
    }
  }
  const {results}=await env.DB.prepare("SELECT day,end_time FROM cards WHERE day BETWEEN ? AND ? ORDER BY day")
    .bind(first,last).all();
  const open=results.filter(r=>r.day>today() || (r.day===today() && r.end_time>localClock()));
  const title=(first===start?"Текущая неделя":"Следующая неделя")+" · "+range(first);
  const rows=open.map(r=>{
    const i=(new Date(r.day).getUTCDay()+6)%7;
    return [button(weekdayNames[i]+" · "+shortDate(r.day)+(r.day===today()?" · сегодня":""),"day:"+r.day)];
  });
  let note="Выбери день или посмотри все доступные дни.";
  if(rows.length) rows.push([button("📅 Вся неделя","all:"+first)]);
  else note=results.length ? "На эту неделю больше нет доступных занятий." : "Расписание ещё не опубликовано";
  if(kind==="day")note="Карточка за "+shortDate(day)+" уже недоступна.\n"+note;
  rows.push([button("‹ Выбрать неделю","show"),backHome]);
  return display(title+"\n\n"+note,rows);
}

async function deliver(env,chat) {
  const db=env.DB;
  const sub=await db.prepare("SELECT seen FROM subscriber WHERE chat=?").bind(chat).first();
  if(!sub) return;
  const seen=JSON.parse(sub.seen);
  const {results}=await db.prepare("SELECT "+fields+" FROM cards WHERE "+available+" ORDER BY day LIMIT 21")
    .bind(today(),today(),localClock()).all();
  const rows=results.filter(r=>seen[r.day]!==r.version);
  for(let i=0;i<rows.length;i+=10){
    const batch=rows.slice(i,i+10);
    await sendCards(env,chat,batch,"Новое расписание"+" • Группа "+env.GROUP);
    for(const row of batch) seen[row.day]=row.version;
    if(sub) await db.prepare("UPDATE subscriber SET seen=? WHERE chat=?")
      .bind(JSON.stringify(Object.fromEntries(Object.entries(seen).filter(([d])=>d>=today()))),chat).run();
  }
  if(sub) await db.prepare("UPDATE subscriber SET due=2147483647 WHERE chat=? AND NOT EXISTS (SELECT 1 FROM cards WHERE "+available+" AND version IS NOT json_extract(subscriber.seen, '$.\"'||day||'\"'))").bind(chat,today(),today(),localClock()).run();
}

async function handle(env,update) {
  const cb=update.callback_query;
  const message=cb?.message||update.message;
  if(message?.chat?.type!=="private" || (cb&&cb.from.id!==message.chat.id)) return;
  const chat=String(message.chat.id);
  let action;
  if(cb){
    await telegram(env,"answerCallbackQuery",{callback_query_id:cb.id}).catch(()=>{});
    if(!["on","off","show","menu"].includes(cb.data) && !/^(week|all|day):\d{4}-\d{2}-\d{2}$/.test(cb.data)) return;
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
  const body={chat_id:chat,text,reply_markup:menu(active)};
  if(cb) await telegram(env,"editMessageText",{...body,message_id:message.message_id}).catch(()=>telegram(env,"sendMessage",body));
  else await telegram(env,"sendMessage",body);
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

async function publish(env,request,ctx){
  const form=await request.formData();
  const updates=[];
  const versions=JSON.parse(form.get("versions"));
  const ends=JSON.parse(form.get("ends")||"{}");
  if(Object.keys(versions).length>21)return answer(400);
  for(const [day,version] of Object.entries(versions)){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!/^[a-f0-9]{64}$/.test(version))return answer(400);
    if(day<today())continue;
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
      env.DB.prepare("DELETE FROM events WHERE ts<?").bind(now()-86400)]);
    await dispatch(env);
  }
};
