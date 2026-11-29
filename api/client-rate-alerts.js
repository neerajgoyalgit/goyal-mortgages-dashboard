import { createClient } from '@supabase/supabase-js';
export default async function handler(req,res){
 res.setHeader('Cache-Control','private, no-store');
 const send=(status,body)=>res.status(status).json(body);
 if(req.method!=='POST')return send(405,{error:'POST required'});
 const url=process.env.SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY,pub=process.env.SUPABASE_PUBLISHABLE_KEY||process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
 if(!url||!key||!pub)return send(503,{error:'Server configuration incomplete'});
 const token=/^Bearer\s+(\S+)$/i.exec(req.headers.authorization||'')?.[1];
 if(!token)return send(401,{error:'Sign-in required'});
 const options={auth:{persistSession:false,autoRefreshToken:false}};
 try{
 const {data:{user},error:authError}=await createClient(url,pub,options).auth.getUser(token);
 if(authError||!user?.email_confirmed_at)return send(401,{error:'Verified sign-in required'});
 const db=createClient(url,key,options);
 const {data:admin,error:ae}=await db.from('dashboard_admins').select('user_id').eq('user_id',user.id).maybeSingle();
 if(ae)throw ae;if(!admin)return send(403,{error:'Administrator required'});
 if(req.body?.action==='list'){
 const clientId=req.body?.client_id;
 if(typeof clientId!=='string'||!/^[0-9a-f-]{36}$/i.test(clientId))return send(400,{error:'Invalid client ID'});
 const {data,error}=await db.from('client_rate_alert_queue').select('id,observation_id,status,rate_percent,product_fee_gbp,created_at,sent_at').eq('broker_client_id',clientId).order('created_at',{ascending:false}).limit(100);
 if(error)throw error;
 return send(200,{alerts:data});
 }
 const id=req.body?.observation_id;
 if(typeof id!=='string'||!/^[0-9a-f-]{36}$/i.test(id))return send(400,{error:'Invalid observation ID'});
 const {data:o,error:oe}=await db.from('client_rate_observations').select('*').eq('id',id).single();
 if(oe)throw oe;
 const {data:c,error:ce}=await db.from('broker_clients').select('id,lender,booked_rate_percent,monitoring_enabled,application_status').eq('id',o.broker_client_id).single();
 if(ce)throw ce;
 if(!c.monitoring_enabled||!['submitted','offered','exchange'].includes(c.application_status)||o.review_status==='dismissed'||Number(o.rate_percent)>=Number(c.booked_rate_percent))return send(200,{status:'not_eligible'});
 let {data:q,error:qe}=await db.from('client_rate_alert_queue').insert({observation_id:o.id,broker_client_id:c.id,lender_key:o.lender.trim().toLowerCase(),product_key:o.product_code.trim().toLowerCase(),rate_percent:o.rate_percent,product_fee_gbp:o.product_fee_gbp,booked_rate_percent:c.booked_rate_percent}).select('id,status').single();
 if(qe?.code==='23505'){
 if(req.body?.retry!==true)return send(200,{status:'duplicate'});
 const lookup=await db.from('client_rate_alert_queue').select('id,status').eq('broker_client_id',c.id).eq('lender_key',o.lender.trim().toLowerCase()).eq('product_key',o.product_code.trim().toLowerCase()).eq('rate_percent',o.rate_percent).eq('booked_rate_percent',c.booked_rate_percent).filter('product_fee_gbp',o.product_fee_gbp==null?'is':'eq',o.product_fee_gbp).single();
 if(lookup.error)throw lookup.error;
 q=lookup.data;qe=null;
 if(!['pending','failed'].includes(q.status))return send(200,{status:'duplicate'});
 }
 if(qe)throw qe;
 // Explicit opt-in; no customer details or contact information in email.
 if(process.env.ENABLE_CLIENT_RATE_ALERTS!=='true')return send(200,{status:'queued'});
 const apiKey=process.env.RESEND_API_KEY,to=process.env.RATE_ALERT_TO_EMAIL,from=process.env.RATE_ALERT_FROM_EMAIL;
 if(!apiKey||!to||!from)return send(200,{status:'queued',warning:'Email configuration incomplete'});
 const {data:current,error:checkError}=await db.from('broker_clients').select('monitoring_enabled,application_status').eq('id',c.id).single();
 if(checkError)throw checkError;
 if(!current.monitoring_enabled||!['submitted','offered','exchange'].includes(current.application_status)){await db.from('client_rate_alert_queue').update({status:'dismissed'}).eq('id',q.id);return send(200,{status:'not_eligible'});}
 const {data:claim,error:claimError}=await db.from('client_rate_alert_queue').update({status:'sending'}).eq('id',q.id).eq('status',q.status).select('id').maybeSingle();
 if(claimError)throw claimError;if(!claim)return send(200,{status:'duplicate'});
 const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json','Idempotency-Key':'client-rate-alert/'+q.id},body:JSON.stringify({from,to:[to],subject:'Mortgage rate opportunity — adviser review required',text:'A lower rate was recorded for a monitored application. Booked rate: '+c.booked_rate_percent+'%. Observed rate: '+o.rate_percent+'%. Observed product fee: '+(o.product_fee_gbp==null?'Unknown':'GBP '+o.product_fee_gbp)+'. Sign in to your private adviser dashboard to verify product suitability and fees. This is not a confirmed switching recommendation.'})});
 const {error:updateError}=await db.from('client_rate_alert_queue').update(response.ok?{status:'sent',sent_at:new Date().toISOString()}:{status:([400,401,403,422,429].includes(response.status)?'failed':'sending')}).eq('id',q.id);
 if(updateError)throw updateError;
 return send(200,{status:response.ok?'sent':([400,401,403,422,429].includes(response.status)?'failed':'delivery_uncertain')});
 }catch(e){console.error('Rate alert error',e?.code||e?.name);return send(500,{error:'Unable to process rate alert'});}
}
