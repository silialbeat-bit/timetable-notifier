import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import worker from "./worker.mjs";
const db=new DatabaseSync(":memory:");
db.exec(readFileSync("schema.sql","utf8"));
const DB={prepare(sql){
  const stmt=db.prepare(sql);let params=[];
  return {bind(...p){params=p.map(x=>x instanceof ArrayBuffer?new Uint8Array(x):x);return this},
    first(){return stmt.get(...params)},all(){return {results:stmt.all(...params)}},
    run(){return {meta:stmt.run(...params)}}}
},batch(stmts){return stmts.map(x=>x.run())}};
const env={DB,GROUP:"test",BOT_TOKEN:"demo",WEBHOOK_KEY:"hook",PUBLISH_KEY:"push"};
const jobs=[],ctx={waitUntil(task){jobs.push(task)}},calls=[];
global.fetch=async (url,{body})=>{
  const method=url.split("/").pop();
  calls.push(method);
  const photo={photo:[{file_id:"abc"}]};
  const result=method==="sendMediaGroup"?JSON.parse(body.get("media")).map(()=>photo):photo;
  return Response.json({ok:true,result});
};
let id=0;
async function click(command,chat=123){
  const message={chat:{type:"private",id:chat},message_id:1,text:command};
  const u={update_id:++id,...(command.startsWith("/")?{message}:{callback_query:{message,data:command,id:"test",from:{id:chat}}})};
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
await click("on");
assert.equal(calls.at(-1),"sendMediaGroup");
await click("on");
await click("on",456);
assert.equal(calls.filter(x=>x==="sendMediaGroup").length,2);
await push("b");
assert.equal(calls.filter(x=>x==="sendPhoto").length,2);
await click("off");
await push("d");
assert.equal(calls.filter(x=>x==="sendPhoto").length,3);
await push("d");
assert.equal(calls.filter(x=>x==="sendPhoto").length,3);
await click("/stop",456);
assert.equal(db.prepare("SELECT count(*) n FROM subscriber").get().n,0);
console.log("PASS");
