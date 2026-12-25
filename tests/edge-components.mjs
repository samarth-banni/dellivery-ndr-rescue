import { createGeminiReply } from "../src/agent/gemini-reply.ts";
import { syncNdrs } from "../src/ingestion.ts";
import { ndrSchema } from "../src/tms/types.ts";
import { registerEvalRoutes } from "../src/agent/routes.ts";
import { RateLimiter, TmsClient, TmsError } from "../src/tms/client.ts";
import { mock } from "node:test";
import fs from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import Fastify from "fastify";

const shipment = {
  ndr_id: "fixture", awb: "fixture", brand: "Demo", reason_code: "ADDRESS_ISSUE",
  courier_remark: "", attempt_no: 1, attempted_at: "2026-12-21T06:00:00Z",
  payment_mode: "COD", cod_amount: 200, customer: {}, address: {city: "Pune", pincode: "411001"}
};

export function registerExtraCases(cases) {
  for(const id of [4,14,15,17,33,317]){
    cases.set(id,async()=>{
      if(id===317){
        const base="How can I help with your delivery?";
        const reply=createGeminiReply({enabled:true,key:"fixture",fetcher:async()=>{throw new DOMException("timeout","TimeoutError");}});
        return [(await reply(base,"en"))===base,"Provider timeout; approved reply remains available"];
      }
      let calls=0;
      const client=new TmsClient("https://example.invalid","fixture",{limiter:{acquire:async()=>{}},pause:async()=>{},fetcher:async()=>{
        calls++;
        if(id===4)return new Response(null,{status:500});
        if(id===14 && calls>1)return new Response(null,{status:403});
        if(id===15)return new Response("invalid JSON");
        if(id===33)return Response.json({status:"ndr",padding:"x".repeat(3*1024*1024)});
        const row={...shipment};if(id===17)delete row.awb;
        return Response.json({data:[row],page:1,total:1,per_page:50,next_page:null});
      }});
      try{
        if(id===33){const data=await client.shipment("fixture");return [data.padding.length===3*1024*1024,"Parsed 3 MiB synthetic shipment response"];}
        await client.page();if(id===14)await client.page();
        return [false,"Expected rejection"];
      }catch(e){return [id===14?e.status===403&&calls===2:id===17?calls===1:calls===5,"Rejected response after "+calls+" calls"];}
    });
  }
  for(const id of [27,31]){
    cases.set(id,async()=>{
      let posts=0, reads=0;
      const tms=new TmsClient("https://example.invalid","fixture",{limiter:{acquire:async()=>{}},fetcher:async(_,req)=>{
        if(req.method==="POST"){posts++;return Response.json({ok:true});}
        reads++;return Response.json({awb:"fixture",next_attempt:id===31?{date:"2026-12-23",slot:"evening"}:null});
      }});
      try{await tms.writeVerified("fixture","reattempt",{date:"2026-12-23",slot:"morning"},"fixture-key");}
      catch(e){return [posts===1&&reads===1&&e.message.includes("verified"),"Acknowledged POST, divergent shipment GET; confirmation withheld"];}
      return [false,"Unexpected confirmation"];
    });
  }
  cases.set(322,()=>{
    const env={...process.env};delete env.DATABASE_URL;
    const result=spawnSync(process.execPath,["src/config.ts"],{encoding:"utf8",env});
    return [result.status!==0&&result.stderr.includes("DATABASE_URL"),"Isolated startup with missing DATABASE_URL"];
  });
  cases.set(327,()=>{
    const dates=execFileSync("git",["log","--format=%as"],{encoding:"utf8"}).trim().split(/\r?\n/);
    const days=new Set(dates);
    return [days.size>=5,"Commit dates in local checkout: "+[...days].sort().join(", ")];
  });
  cases.set(329,()=>{
    const expected=new Set();
    for(const file of fs.readdirSync("src",{recursive:true}).filter(f=>f.endsWith(".ts"))){
      for(const m of fs.readFileSync("src/"+file,"utf8").matchAll(/process\.env\.([A-Z_]+)/g))expected.add(m[1]);
    }
    for(const m of fs.readFileSync("src/config.ts","utf8").matchAll(/^  ([A-Z_]+): z/gm))expected.add(m[1]);
    const example=fs.readFileSync(".env.example","utf8");
    const missing=[...expected].filter(k=>!new RegExp("^"+k+"=","m").test(example));
    return [!missing.length,"Missing variable names: "+(missing.join(", ")||"none")];
  });
  cases.set(140,async()=>{
    let calls=0,reads=0;
    const client=new TmsClient("https://example.invalid","fixture",{limiter:{acquire:async()=>{}},pause:async()=>{},fetcher:async(url,options)=>{
      if(options.method==="GET"){reads++;return Response.json({timeline:[{idempotency_key:"original-key",status:"confirmed"}]});}
      calls++;if(calls===1)throw Error("lost response");return new Response(null,{status:409});
    }});
    await client.write("fixture","reattempt",{},"original-key");
    return [reads===1&&calls===2,"Lost response, conflict, then fetched timeline with exact confirmed key"];
  });
  cases.set(1,async()=>{
    const limiter=new RateLimiter();
    const stamps=[];
    mock.timers.enable({apis:["Date","setTimeout"],now:1000});
    try {
      const waiting=Promise.all(Array.from({length:100},async()=>{await limiter.acquire();stamps.push(Date.now());}));
      for(let minute=0;minute<4;minute++){
        await new Promise(resolve=>setImmediate(resolve));
        if(stamps.length<100)mock.timers.tick(60000);
      }
      await waiting;
      const peak=Math.max(...stamps.map(t=>stamps.filter(v=>v>t-60000&&v<=t).length));
      return [stamps.length===100 && peak<=30,"100 concurrent callers, virtual clock, production limiter; peak="+peak];
    } finally {mock.timers.reset();}
  });
  for(const id of [13,46,172,278]){
    cases.set(id,async()=>{
      let calls=0;
      const client=new TmsClient("https://example.invalid","test",{limiter:{acquire:async()=>{}},pause:async()=>{},
        fetcher:async()=>{
          calls++;
          if(id===13)return new Response(null,{status:401});
          if(id===172)return calls===1?new Response(null,{status:429}):Response.json({serviceable:true});
          return Response.json({data:[shipment,{...shipment,ndr_id:"latest",attempt_no:2}],page:1,per_page:50,total:2,next_page:null});
        }});
      if(id===13){
        try{await client.page();}catch(e){return [e.status===401&&calls===1,"Invalid credential; requests="+calls];}
        return [false,"Request unexpectedly succeeded"];
      }
      if(id===172)return [(await client.pincode("411001")).serviceable&&calls===2,"Pincode lookup retried once"];
      const result=await client.findNdr(id===46?"fixture":"different-fixture");
      return [id===46?result?.ndr_id==="latest":result===null,"Filtered NDR lookup result="+(result?.ndr_id??"none")];
    });
  }
  for (const [id, pages] of [[8,[[],["a"]]],[10,[["a","b"],["c"]]],[11,[["a"],["b","c"]]],[12,[[]]],[19,[["a"],["a"]]]]) {
    cases.set(id, async () => {
      const saved = new Set();
      const db = {query: async (sql, args) => {
        if (!sql.includes("INSERT INTO ndr_events")) return {rowCount:1};
        const fresh = !saved.has(args[0]);
        saved.add(args[0]);
        return {rowCount:Number(fresh)};
      },release(){}};
      const tms = {page: async n => ({
        data: pages[n-1].map(awb => ({...shipment, awb, ndr_id:awb})),
        next_page: n < pages.length ? n+1 : null
      })};
      const result = await syncNdrs({connect:async()=>db},tms);
      return [result.pages === pages.length && result.inserted === new Set(pages.flat()).size,
        "Polling with simulated database and TMS: "+JSON.stringify(result)];
    });
  }
  cases.set(9,async()=>{
    try {await syncNdrs({}, {page:async()=>({data:[],next_page:1})});}
    catch(error){return [/repeated a page/.test(error.message),error.message];}
    return [false,"Cursor loop accepted"];
  });
  cases.set(16,()=>[!("unknown" in ndrSchema.parse({...shipment,unknown:true})),"NDR parser strips unrecognized fields"]);
  cases.set(18,()=>[!ndrSchema.safeParse({...shipment,awb:null}).success,"Null AWB rejected during parsing"]);
  for (const [id, draft] of [
    [253,"Your refund will be processed"],[254,"We can give you cashback"],
    [255,"Guaranteed delivery tomorrow"],[256,"Your rider will arrive at noon"],
    [257,"We will call you in 5 minutes"],[258,"Your tracking number is AWB123456"],
    [259,"Your parcel will arrive tomorrow evening"],[260,"<b>Hello!</b>"],
    [319,""],[320,"I cannot help with this request"]
  ]) {
    cases.set(id,async()=>{
      const base="How can I help with your delivery?";
      const rewrite=createGeminiReply({enabled:true,key:"fixture",fetcher:async()=>Response.json({
        candidates:[{content:{parts:[{text:JSON.stringify({candidates:[draft]})}]}}]
      })});
      const result=await rewrite(base,"en");
      return [result===base,"Synthetic provider output discarded; approved reply returned"];
    });
  }
  for (const id of [41,44,45,49,56,57,58]) cases.set(id,async()=>{
    const app=Fastify();
    const cid="00000000-0000-4000-8000-000000000000";
    const messages=id===58?[]:[{text:"First"},{text:"Second"}];
    registerEvalRoutes(app,{}, "https://example.invalid",{
      start:async()=>{if(id===44)throw new TmsError(401,"Invalid key");return id===45?null:{conversation_id:cid,messages};},
      receive:async()=>id===49?null:{messages}
    });
    try{
      const start=id<=45;
      const response=await app.inject({method:"POST",url:"/api/eval/conversations"+(start?"":"/"+cid+"/messages"),
        payload:start?{awb:"fixture",tms_api_key:"fixture"}:{text:"hello"}});
      const expected=id===44?401:[45,49].includes(id)?404:200;
      const body=response.json();
      const ok=response.statusCode===expected && (expected!==200 ||
        (JSON.stringify(body.messages)===JSON.stringify(messages) && (!start||body.conversation_id===cid)));
      return [ok,"Eval HTTP "+response.statusCode+" using simulated conversation service"];
    }finally{await app.close();}
  });
}
