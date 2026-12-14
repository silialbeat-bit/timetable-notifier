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

async function sendCards(env,chat,rows,caption) {
  const form=new FormData();
  form.set("chat_id",chat);
  const items=rows.map(({image,file_id},i)=>{
    if (!file_id) form.set("p"+i,new Blob([new Uint8Array(image)],{type:"image/png"}),"card.png");
    return {type:"photo",media:file_id||"attach://p"+i};
  });
  const single=rows.length===1;
  if (single) {
    form.set("caption",caption);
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

async function deliver(env,chat,force=false) {
  const db=env.DB;
  const sub=await db.prepare("SELECT seen FROM subscriber WHERE chat=?").bind(chat).first();
  if(!force && !sub) return;
  const seen=JSON.parse(sub?.seen||"{}");
  const {results}=await db.prepare("SELECT day,version,file_id,CASE WHEN file_id IS NULL THEN image END AS image FROM cards WHERE day>=? ORDER BY day LIMIT 21").bind(today()).all();
  const rows=results.filter(r=>force||seen[r.day]!==r.version);
  if(!rows.length && force) await telegram(env,"sendMessage",{chat_id:chat,text:sub?"На ближайшие дни расписания пока нет. Пришлю его после публикации.":"На ближайшие дни расписания пока нет."});
  for(let i=0;i<rows.length;i+=10){
    const batch=rows.slice(i,i+10);
    await sendCards(env,chat,batch,(force?"Расписание":"Новое расписание")+" • Группа "+env.GROUP);
    for(const row of batch) seen[row.day]=row.version;
    if(sub) await db.prepare("UPDATE subscriber SET seen=? WHERE chat=?")
      .bind(JSON.stringify(Object.fromEntries(Object.entries(seen).filter(([d])=>d>=today()))),chat).run();
  }
  if(sub) await db.prepare("UPDATE subscriber SET due=2147483647 WHERE chat=? AND NOT EXISTS (SELECT 1 FROM cards WHERE day>=? AND version IS NOT json_extract(subscriber.seen, '$.\"'||day||'\"'))").bind(chat,today()).run();
}

async function handle(env,update) {
  const cb=update.callback_query;
  const message=cb?.message||update.message;
  if(message?.chat?.type!=="private" || (cb&&cb.from.id!==message.chat.id)) return;
  const chat=String(message.chat.id);
  const action=cb?.data||message.text?.split(/\s/)[0];
  if(cb) await telegram(env,"answerCallbackQuery",{callback_query_id:cb.id}).catch(()=>{});
  if(!["/start","/menu","/schedule","/stop","on","off","show"].includes(action)) return;
  const db=env.DB;
  const old=await db.prepare("SELECT 1 FROM subscriber WHERE chat=?").bind(chat).first();
  let active=!!old, show=false;
  let text="📅 Расписание группы "+env.GROUP+"\n\n"+(active?"Уведомления включены.":"Подпишись, чтобы получить актуальное расписание и узнавать об изменениях.");
  if(action==="on"){
    await db.prepare("INSERT OR IGNORE INTO subscriber(chat,due) VALUES(?,?)").bind(chat,now()+90).run();
    text=active?"Уведомления уже включены.":"🔔 Подписка оформлена. Буду присылать изменения группы "+env.GROUP+".";
    show=!active;
    active=true;
  } else if(action==="off"||action==="/stop"){
    await db.prepare("DELETE FROM subscriber WHERE chat=?").bind(chat).run();
    active=false;
    text="Уведомления отключены. Можно подписаться снова.";
  } else if(action==="show"||action==="/schedule"){
    await deliver(env,chat,true);
    return;
  }
  const body={chat_id:chat,text,reply_markup:menu(active)};
  if(cb) await telegram(env,"editMessageText",{...body,message_id:message.message_id}).catch(()=>telegram(env,"sendMessage",body));
  else await telegram(env,"sendMessage",body);
  if(show) await deliver(env,chat,true);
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
  if(Object.keys(versions).length>21)return answer(400);
  for(const [day,version] of Object.entries(versions)){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!/^[a-f0-9]{64}$/.test(version))return answer(400);
    if(day<today())continue;
    const photo=form.get(day);
    if(!photo||photo.size>1500000)return answer(400);
    updates.push(env.DB.prepare("INSERT INTO cards(day,version,image) VALUES(?,?,?) ON CONFLICT(day) DO UPDATE SET version=excluded.version,image=excluded.image,file_id=NULL WHERE cards.version!=excluded.version")
      .bind(day,version,await photo.arrayBuffer()));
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
