import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import worker from "./worker.mjs";
Date.now=()=>Date.parse("2029-12-31T12:00:00Z");
const db=new DatabaseSync(":memory:");
db.exec(readFileSync("schema.sql","utf8"));
const DB={prepare(sql){
  const stmt=db.prepare(sql);let params=[];
  return {bind(...p){params=p.map(x=>x instanceof ArrayBuffer?new Uint8Array(x):x);return this},
    first(){return stmt.get(...params)},all(){return {results:stmt.all(...params)}},
    run(){return {meta:stmt.run(...params)}}}
},batch(stmts){return stmts.map(x=>x.run())}};
const env={DB,GROUP:"test",BOT_TOKEN:"demo",WEBHOOK_KEY:"hook",PUBLISH_KEY:"push"};
const edits=[];
const jobs=[],ctx={waitUntil(task){jobs.push(task)}},calls=[],menus=[],texts=[];
global.fetch=async (url,{body})=>{
  const method=url.split("/").pop();
  calls.push(method);
  if(method==="editMessageMedia"){
    assert.equal(body.get("message_id"),"1");
    const keyboard=JSON.parse(body.get("reply_markup")).inline_keyboard;
    const media=JSON.parse(body.get("media"));
    if(media.media==="attach://card")assert.ok(body.get("card").size);
    edits.push(media);
    menus.push(keyboard.flat().map(b=>b.callback_data));
    texts.push(media.caption);
  }
  if(["sendMessage","editMessageText"].includes(method)) {
    texts.push(JSON.parse(body).text);
    const buttons=JSON.parse(body).reply_markup?.inline_keyboard;
    if(buttons)menus.push(buttons.flat().map(b=>b.callback_data));
  }
  const photo={photo:[{file_id:"abc"}]};
  const result=method==="sendMediaGroup"?JSON.parse(body.get("media")).map(()=>photo):photo;
  return Response.json({ok:true,result});
};
let id=0;
async function click(command,chat=123,textOnly=false,fromPhoto=false){
  const message={chat:{type:"private",id:chat},message_id:1,text:command};
  if(fromPhoto) message.photo=[{file_id:"abc"}];
  const u={update_id:++id,...(textOnly||command.startsWith("/")?{message}:{callback_query:{message,data:command,id:"test",from:{id:chat}}})};
  const r=await worker.fetch(new Request("https://test/telegram",{method:"POST",body:JSON.stringify(u),headers:{"X-Telegram-Bot-Api-Secret-Token":"hook"}}),env,ctx);
  assert.equal(r.status,200);
}
async function push(v){
  const form=new FormData();
  form.set("versions",JSON.stringify({"2030-01-01":v.repeat(64),"2030-01-02":"c".repeat(64)}));
  for (const k of ["2030-01-01","2030-01-02"])form.set(k,new Blob([new Uint8Array([0,1,2])]),"test.png");
  const r=await worker.fetch(new Request("https://test/publish",{method:"POST",body:form,headers:{Authorization:"Bearer push"}}),env,ctx);
  assert.equal(r.status,200);
  await Promise.all(jobs);
}
await push("a");
await click("/start");
assert.deepEqual(calls,["sendMessage"]);
assert.deepEqual(menus.at(-1),["on","show"]);
await click("on",123,true);
await click("/start anything");
assert.deepEqual(menus.at(-1),["on","show"]);
assert.equal(db.prepare("SELECT count(*) n FROM subscriber").get().n,0);
await click("on");
assert.equal(calls.at(-1),"editMessageText");
await click("on");
await click("/stop");
await click("off",123,true);
await click("/start");
assert.deepEqual(menus.at(-1),["off","show"]);
await click("on",456);
const count=method=>calls.filter(x=>x===method).length;
const notices=()=>texts.filter(t=>/^📅 (Появилось|Изменилось)/.test(t));
await worker.scheduled({},env,ctx);
await push("a");
assert.equal(notices().length,0);
await push("b");
assert.equal(notices().length,2);
assert.match(notices()[0],/Изменилось расписание на текущую неделю/);
await click("off");
await push("d");
await push("d");
assert.equal(notices().length,3);
await click("/start");
assert.deepEqual(menus.at(-1),["on","show"]);
const startCount=count("sendMessage");
await click("show");
assert.deepEqual(menus.at(-1),["week:2029-12-31","week:2030-01-07","menu"]);
await click("week:2029-12-31");
const days=["day:2030-01-01","day:2030-01-02","all:2029-12-31","show","menu"];
assert.deepEqual(menus.at(-1),days);
const photoClick=action=>click(action,123,false,true);
await click("all:2029-12-31");
assert.equal(calls.at(-1),"editMessageMedia");
assert.match(edits.at(-1).caption,/1 из 2/);
assert.deepEqual(menus.at(-1),["page:2030-01-02","week:2029-12-31"]);
await photoClick(menus.at(-1)[0]);
assert.match(edits.at(-1).caption,/2 из 2/);
assert.equal(menus.at(-1)[0],"page:2030-01-01");
await photoClick(menus.at(-1)[0]);
assert.match(edits.at(-1).caption,/1 из 2/);
await photoClick("week:2029-12-31");
assert.deepEqual(menus.at(-1),days);
await photoClick("day:2030-01-02");
assert.deepEqual(menus.at(-1),["week:2029-12-31"]);
await photoClick("week:2029-12-31");
await photoClick("show");
await photoClick("menu");
assert.deepEqual(menus.at(-1),["on","show"]);
assert.equal(count("sendMessage"),startCount);
await click("week:2030-01-07");
assert.ok(texts.at(-1).endsWith("Расписание ещё не опубликовано"));
db.exec("UPDATE cards SET end_time='11:20'");
Date.now=()=>Date.parse("2030-01-01T06:19:59Z");
await click("day:2030-01-01");
assert.equal(calls.at(-1),"editMessageMedia");
Date.now=()=>Date.parse("2030-01-01T06:20:00Z");
await photoClick("day:2030-01-01");
assert.deepEqual(menus.at(-1),days.slice(1));
await push("a");
assert.equal(notices().length,3);
await click("all:2029-12-31");
assert.match(edits.at(-1).caption,/1 из 1/);
await click("/stop",456);
assert.equal(db.prepare("SELECT count(*) n FROM subscriber").get().n,1);
await click("off",456);
db.exec("DELETE FROM cards");
Date.now=()=>Date.parse("2029-12-28T12:00:00Z");
await click("on");
assert.equal(notices().length,3);
await push("e");
assert.equal(notices().length,4);
assert.match(notices().at(-1),/Появилось расписание на следующую неделю/);
assert.match(notices().at(-1),/31\.12 – 04\.01/);
assert.equal(menus.at(-1)[0],"all:2029-12-31");
await click(menus.at(-1)[0]);
assert.equal(calls.at(-1),"editMessageMedia");
await push("e");
assert.equal(notices().length,4);
for(const day of ["2030-01-05","2030-01-06"]){
  db.prepare("INSERT INTO cards(day,version,image) VALUES(?,?,?)").run(day,"weekend",new Uint8Array([0]));
  await click("day:"+day);
  assert.equal(menus.at(-1)[0],"week:2029-12-24");
}
await click("week:2029-12-31");
assert.deepEqual(menus.at(-1),days);
await push("e");
assert.equal(notices().length,4);
Date.now=()=>Date.parse("2030-01-05T05:00:00Z");
await click("week:2029-12-31");
assert.match(texts.at(-1),/Учебная неделя закончилась/);
assert.equal(menus.at(-1)[0],"week:2030-01-07");
Date.now=()=>Date.parse("2030-01-06T18:59:59Z");
await click("/schedule");
assert.equal(menus.at(-1)[0],"week:2029-12-31");
Date.now=()=>Date.parse("2030-01-06T19:00:00Z");
await photoClick("week:2029-12-31");
assert.equal(menus.at(-1)[0],"week:2030-01-07");
assert.equal(count("sendPhoto")+count("sendMediaGroup"),0);
console.log("PASS");
