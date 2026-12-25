import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { saveNdr } from "../src/ingestion.ts";
import { pool } from "../src/db/pool.ts";
import { ConversationService } from "../src/agent/service.ts";
import { processReminders } from "../src/agent/reminders.ts";
import { allowedDate, istDate } from "../src/agent/extract.ts";

export function registerDatabaseCases(cases) {
  process.env.ENABLE_LLM="false";
  for (const id of [190,205,216,220,262,265,266,267,273,276,311,314,197,198,39,40,167,277,162,163,164,169,242,243,244,245,272,52,54,89,126,128,139,151,181,191,192,199,200,215,217,219,268,269,270,288]) {
    cases.set(id, async()=>{
      const key=randomUUID(), ids=[], writes=new Map();
      const tms={
        pincode:async()=>({valid:true,serviceable:true}),
        writeVerified:async(awb,kind,payload,key)=>{
          if(id===190||id===265)throw Error("Synthetic provider unavailable");
          writes.set(key,{awb,kind,payload});
          if([139,216,311].includes(id) && !retried){retried=true;throw Error("simulated lost response");}
          return {};
        },shipment:async()=>({timeline:[],...(id===276?{awb:"different-fixture"}:{}),status:({39:"delivered",40:"rto",167:"out_for_delivery",277:"rto_confirmed"})[id]??"ndr"})
      };
      let retried=false;
      const service=new ConversationService(pool);
      const start=async(reason="CUSTOMER_NOT_REACHABLE")=>{
        const ndr=randomUUID();ids.push(ndr);
        const result=await service.startFromNdr({ndr_id:ndr,awb:ndr,brand:"edge-fixture",reason_code:reason,
          courier_remark:"",attempt_no:1,attempted_at:new Date().toISOString(),payment_mode:"COD",
          cod_amount:100,customer:{phone:"0000000000",preferred_language:id===89?"ta":"en"},
          address:{city:"Pune",pincode:"411001"}},key,tms,"eval");
        return result.conversation_id;
      };
      try {
        const cid=await start([151,164,167,169].includes(id)?"ADDRESS_ISSUE":id===181?"COD_NOT_READY":undefined);
        const send=text=>service.receive(cid,text,"eval");
        const due=()=>pool.query("UPDATE conversations SET reminder_due_at=now() WHERE id=$1",[cid]);
        const tick=()=>processReminders(pool,cid);
        const messages=async()=> (await pool.query("SELECT role,text FROM messages WHERE conversation_id=$1 ORDER BY id",[cid])).rows;
        const timeline=async()=> (await pool.query("SELECT kind FROM timeline_events WHERE ndr_id=$1 ORDER BY id",[ids[0]])).rows.map(r=>r.kind);
        let ok=false;
        if([266,267,262].includes(id)){
          const a=await service.startFromNdr({ndr_id:ids[0],awb:ids[0],brand:"edge-fixture",reason_code:"ADDRESS_ISSUE",courier_remark:"",attempt_no:1,attempted_at:new Date().toISOString(),payment_mode:"COD",cod_amount:100,customer:{phone:"0000000000"},address:{city:"Pune",pincode:"411001"}},key,tms,"eval");
          const date=[0,1,2,3].map(n=>istDate(new Date(),n)).find(d=>allowedDate(d,new Date()));
          await send(date+" morning");
          await service.receive(a.conversation_id,id===262?date+" evening":"House 14, Green Street, near Bank, pincode 411001","eval");
          if(id===266)await Promise.all([send("yes"),service.receive(a.conversation_id,"yes","eval")]);
          else{await service.receive(a.conversation_id,"yes","eval");await send("yes");}
          ok=id===262?writes.size===1&&(await timeline()).includes("write_conflict"):writes.size===2&&new Set([...writes.values()].map(x=>x.kind)).size===2;
        }else if(id===205){
          await due();await tick();
          await pool.query("UPDATE conversations SET reminder_due_at=now()-interval '48 hours' WHERE id=$1",[cid]);
          await tick();
          ok=(await timeline()).includes("no_reply_escalated");
        }else if(id===197||id===198){
          await pool.query("INSERT INTO shipment_observations(ndr_id,status,delivered) VALUES ($1,$2,$3)",[ids[0],id===197?"delivered":"rto",id===197]);
          await due();await tick();
          ok=(await messages()).length===1 && !(await timeline()).includes("reminder_sent");
        }else if([162,163,242,243,244,245].includes(id)){
          const marker=({162:"House 742 Canary Road 0000000000",163:"case@example.invalid",242:"0000000000",243:"Canary Testname",244:"House 742 Canary Road",245:ids[0]})[id];
          await send("My parcel details: "+marker);
          const logs=await pool.query("SELECT kind,details FROM timeline_events WHERE ndr_id=$1",[ids[0]]);
          ok=logs.rowCount>0&&!JSON.stringify(logs.rows).includes(marker);
        }else if([272,273,314].includes(id)){
          const {app}=createApp(pool,null);
          try{
            await send("hello");
            await pool.query("UPDATE timeline_events SET created_at=now()-interval '1 day' WHERE ndr_id=$1 AND kind='agent_message'",[ids[0]]);
            const response=await app.inject({method:"GET",url:"/api/ndrs/"+ids[0]+"/timeline"});
            const data=response.json().data;
            ok=Array.isArray(data)&&data.length>=3&&data.every((row,i)=>!i||Number(row.id)>Number(data[i-1].id));
          }finally{await app.close();}
        }else if([89,191,192,199,200].includes(id)){
          await due();await Promise.all([tick(),tick()]);
          if(id===192){await due();await tick();}
          await tick();
          const rows=await messages(),events=await timeline();
          ok=rows.length===2&&events.filter(k=>k==="reminder_sent").length===1;
          if(id===89)ok&&=/[\u0B80-\u0BFF]/u.test(rows[1].text);
          if(id===192)ok&&=events.includes("no_reply_escalated");
        }else if([215,216,217,219,220].includes(id)){
          await send("Stop pls");
          if(id===216){await pool.query("UPDATE action_intents SET next_attempt_at=now() WHERE ndr_id=$1",[ids[0]]);await service.recoverWrites();}
          const next=id===219?await start():cid;
          const reply=await service.receive(next,id===220?"This is a different phone, reschedule tomorrow morning":"tomorrow morning","eval");
          ok=reply.messages.length===0&&writes.size===1&&[...writes.values()][0].kind==="opt-out";
        }else{
          const date=[0,1,2,3].map(n=>istDate(new Date(),n)).find(d=>allowedDate(d,new Date()));
          await send(id===164?"घर 14, मुख्य सड़क, पहचान: बैंक, पिनकोड 411001":[151,167,169].includes(id)?"House 14, Green Street, near Station, pincode 411001":[181,190].includes(id)?"Can I pay online?":date+" morning");
          const results=await Promise.all(Array.from({length:[52,128].includes(id)?2:1},()=>send("yes")));
          if([139,311].includes(id)){await pool.query("UPDATE action_intents SET next_attempt_at=now() WHERE ndr_id=$1",[ids[0]]);await service.recoverWrites();}
          if(id===126)await tick();
          const events=await timeline(),rows=await messages(),[written]=writes.values();
          ok=writes.size===1&&events.filter(k=>k==="write_confirmed").length===1;
          if(id===190)ok=writes.size===0&&events.includes("write_uncertain")&&results[0].messages.length===1;
          if(id===265){
            for(let retry=0;retry<4;retry++){
              await pool.query("UPDATE action_intents SET next_attempt_at=now() WHERE ndr_id=$1",[ids[0]]);
              await service.recoverWrites();
            }
            ok=(await timeline()).includes("write_review_required")&&writes.size===0;
          }
          if([39,40,167,276,277].includes(id))ok=writes.size===0&&events.includes("write_failed");
          if(id===151)ok&&=written.kind==="address"&&written.payload.pincode==="411001"&&written.payload.landmark==="Station";
          if(id===164)ok&&=written.kind==="address"&&written.payload.line1.includes("मुख्य सड़क");
          if(id===169)ok&&=written.kind==="address"&&events.includes("write_requested");
          if(id===181)ok&&=written.kind==="payment-mode"&&written.payload.mode==="prepaid";
          if(id===54)ok&&=results[0].messages.length===1;
          if(id===268)ok&&=events.filter(k=>k==="customer_message").length===rows.filter(r=>r.role==="customer").length;
          if(id===269)ok&&=events.filter(k=>["agent_message","customer_contacted"].includes(k)).length===rows.filter(r=>r.role==="agent").length;
          if(id===288)ok&&=rows.map(r=>r.role).join(",")==="agent,customer,agent,customer,agent";
        }
        return [ok,"Local PostgreSQL + simulated TMS; unique committed writes="+writes.size];
      }finally{
        await pool.query("DELETE FROM order_support_handoffs WHERE ndr_id=ANY($1)",[ids]);
        await pool.query("DELETE FROM shipment_observations WHERE ndr_id=ANY($1)",[ids]);
        await pool.query("DELETE FROM opt_outs WHERE contact_ref IN (SELECT contact_ref FROM conversations WHERE ndr_id=ANY($1))",[ids]);
        await pool.query("DELETE FROM write_attempts WHERE action_id IN (SELECT id FROM action_intents WHERE ndr_id=ANY($1))",[ids]);
        await pool.query("DELETE FROM action_intents WHERE ndr_id=ANY($1)",[ids]);
        await pool.query("DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE ndr_id=ANY($1))",[ids]);
        await pool.query("DELETE FROM conversations WHERE ndr_id=ANY($1)",[ids]);
        await pool.query("DELETE FROM timeline_events WHERE ndr_id=ANY($1)",[ids]);
        await pool.query("DELETE FROM ndr_events WHERE ndr_id=ANY($1)",[ids]);
      }
    });
  }
  for (const id of [47,60,281,282,283,284,286,287,292,293,295,302,315]){
    cases.set(id,async()=>{
      const brand=randomUUID(), eventIds=[];
      const tms={};
      const service=new ConversationService(pool,tms);
      const {app}=createApp(pool,tms,{evalEnabled:false,tmsBase:"https://example.invalid",opsPassword:"synthetic"});
      const headers={authorization:"Basic "+Buffer.from("ops:synthetic").toString("base64")};
      const get=async(query)=> (await app.inject({method:"GET",url:"/api/ops/shipments?brand="+brand+query,headers})).json();
      try{
        const ids=[];
        for(const [reason,lang] of [["ADDRESS_ISSUE","ta"],["CUSTOMER_REFUSED","en"]]){
          const ndr=randomUUID();eventIds.push(ndr);
          const row={...{ndr_id:ndr,awb:ndr,brand,reason_code:reason,courier_remark:"",attempt_no:1,attempted_at:new Date().toISOString(),payment_mode:"COD",cod_amount:100},
            customer:{preferred_language:lang},address:{city:"Pune",pincode:"411001"}};
          await saveNdr(pool,row);
          const opened=await Promise.all([service.startFromNdr(row,brand,tms,"poll"),service.startFromNdr(row,brand,tms,"poll")]);
          if(opened[0].conversation_id!==opened[1].conversation_id)return [false,"Two poll conversations for one event"];
          ids.push(opened[0].conversation_id);
        }
        const toggle=enabled=>app.inject({method:"POST",url:"/api/ops/conversations/"+ids[0]+"/takeover",headers,payload:{enabled}});
        const checks={
          47:async()=>(await get("")).total===2,
          60:async()=>ids[0]!==ids[1]&&ids.every(x=>/^[0-9a-f]{8}-[0-9a-f]{4}-4/.test(x)),
          281:async()=>(await get("")).total===2,
          282:async()=>{const r=await get("&reason=ADDRESS_ISSUE");return r.total===1&&r.data[0].id===ids[0];},
          283:async()=>{const r=await get("&language=en");return r.total===1&&r.data[0].id===ids[1];},
          284:async()=>{await toggle(true);const r=await get("&state=human");return r.total===1&&r.data[0].id===ids[0];},
          286:async()=>{const r=await get("&q=missing");return !r.total&&!r.data.length;},
          287:async()=>{const a=await get("&limit=1"),b=await get("&limit=1&offset=1");return a.total===2&&b.total===2&&a.data[0].id!==b.data[0].id;},
          292:async()=>{await toggle(true);await toggle(false);return (await service.receive(ids[0],"hello")).messages.length===1;},
          293:async()=>{await Promise.all([toggle(true),toggle(true)]);return (await get("&state=human")).total===1;},
          295:async()=>{const r=await pool.query("SELECT count(*)::int AS n FROM timeline_events WHERE ndr_id=ANY($1) AND kind='customer_contacted'",[eventIds]);return r.rows[0].n===2;},
          302:async()=>{const r=await app.inject({method:"GET",url:"/api/ops/shipments"});return r.statusCode===401&&!r.body.includes(brand);},
          315:async()=>{const fresh=new ConversationService(pool,tms);return (await fresh.receive(ids[0],"hello")).messages.length===1;}
        };
        const ok=await checks[id]();
        return [ok,"Two isolated PostgreSQL shipments; authenticated local ops routes"];
      }finally{
        await app.close();
        await pool.query("DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE ndr_id=ANY($1))",[eventIds]);
        await pool.query("DELETE FROM conversations WHERE ndr_id=ANY($1)",[eventIds]);
        await pool.query("DELETE FROM timeline_events WHERE ndr_id=ANY($1)",[eventIds]);
        await pool.query("DELETE FROM ndr_events WHERE ndr_id=ANY($1)",[eventIds]);
      }
    });
  }
  for(const id of [296,297,298,299,300]){
    cases.set(id,async()=>{
      const db=await pool.connect();
      const {app}=createApp(db,null);
      try{
        await db.query("BEGIN");
        for(const table of ["conversations","ndr_events","messages","action_intents","shipment_observations"]){
          await db.query("CREATE TEMP TABLE "+table+" (LIKE public."+table+" INCLUDING DEFAULTS INCLUDING IDENTITY) ON COMMIT DROP");
        }
        if(id!==298){
          const count=id===300?2000:3;
          await db.query(`INSERT INTO ndr_events(ndr_id,awb,brand,reason_code,attempt_no,attempted_at,payment_mode,cod_amount,city,pincode,source)
            SELECT n::text,n::text,'fixture','ADDRESS_ISSUE',1,now()-interval '1 hour','COD',1,'Pune','411001','poll' FROM generate_series(1,$1::int) n`,[count]);
          await db.query(`INSERT INTO conversations(ndr_id,origin,contact_ref,state,language,context,resolved_at)
            SELECT ndr_id,'poll',ndr_id,CASE WHEN ndr_id='1' THEN 'resolved' ELSE 'collecting' END,'en','{}',
            CASE WHEN ndr_id='1' THEN now() ELSE NULL END FROM ndr_events`);
          if(id!==300){
            await db.query(`INSERT INTO action_intents(id,ndr_id,conversation_id,kind,payload,idempotency_key,status)
              SELECT gen_random_uuid(),ndr_id,id,'reattempt','{}',ndr_id,'confirmed' FROM conversations WHERE ndr_id IN ('1','2')`);
            await db.query("INSERT INTO shipment_observations(ndr_id,status,delivered) VALUES ('1','delivered',true)");
          }
        }
        if(id===300){
          const start=performance.now();
          const res=await app.inject({method:"GET",url:"/api/ops/shipments?limit=25"});
          const elapsed=Math.round(performance.now()-start);
          return [res.statusCode===200&&res.json().total===2000&&res.json().data.length===25&&elapsed<2000,"2,000 PostgreSQL rows; first page API latency "+elapsed+" ms (local budget 2 s)"];
        }
        const get=async()=>(await app.inject({method:"GET",url:"/api/ops/metrics"})).json();
        const m=await get();
        let ok=id===298?m.total===0&&m.rescue_percent===null:id===297?Number(m.median_seconds)===3600:m.rescued===1&&m.rescue_requested===2&&m.rescue_percent===50;
        if(id===299){
          await db.query("UPDATE shipment_observations SET checked_at=now() WHERE delivered");
          ok&&=JSON.stringify(m)===JSON.stringify(await get());
        }
        return [ok,"Isolated PostgreSQL metrics fixture: "+JSON.stringify(m)];
      }finally{await db.query("ROLLBACK");db.release();await app.close();}
    });
  }
  return ()=>pool.end();
}
