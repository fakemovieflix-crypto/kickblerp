// Only an app-owned, explicitly marked reward is managed. Never claim points.
export const NOTICE_TITLE='REWARDS ARE CURRENTLY PAUSED';
export const NOTICE_DESCRIPTION='KickBlerp notice only. Rewards are temporarily unavailable. Please wait for the streamer to resume them. Do not redeem.';
const pending='pending';
export function isClaimNotice(streamer,reward){
  const id=String(reward?.id||'');
  return (!!id&&id===streamer?.claim_notice_id&&id!==pending)||
    (reward?.title===NOTICE_TITLE&&reward?.description===NOTICE_DESCRIPTION);
}
const rows=(s,list,local=[])=>{
  const linked=new Set(local.map(r=>String(r.kick_reward_id||'')));
  return list.filter(r=>isClaimNotice(s,r)&&!linked.has(String(r.id)));
};
const safe=r=>r?.is_enabled===true&&r.is_paused===true;
const hidden=r=>r?.is_enabled===false;
export function noticeStatus(s,list,local){
  const notices=rows(s,list,local);
  return notices.length===1&&safe(notices[0])&&notices[0].title===NOTICE_TITLE&&notices[0].description===NOTICE_DESCRIPTION;
}
export async function hideClaimNotice(s,api,list,local){
  for(const r of rows(s,list,local)){
    if(!hidden(r))await api.update(String(r.id),{is_enabled:false,is_paused:true});
  }
  if(rows(s,list,local).some(r=>!hidden(r))){
    const check=await api.list();
    if(!check.length||rows(s,check,local).some(r=>!hidden(r)))throw Error('Kick did not confirm the pause notice is hidden.');
  }
}
async function store(db,s,id){
  await db.saveClaimNotice(s.id,id);
  s.claim_notice_id=id;
}
export async function showClaimNotice(db,s,api,list,local){
  let notices=rows(s,list,local);
  if(list.some(r=>!isClaimNotice(s,r)&&r.is_enabled!==false&&r.is_paused!==true)){
    await hideClaimNotice(s,api,list,local);
    return 'Pause notice skipped: other rewards are still claimable on Kick.';
  }
  if(notices.length>1){
    await hideClaimNotice(s,api,list,local);
    return 'Pause notice skipped: multiple notice rewards found. Check Kick reward settings.';
  }
  let r=notices[0];
  if(!r){
    if(s.claim_notice_id===pending)return 'Notice creation was not confirmed previously. Check the Kick reward list before retrying.';
    // Persist intent before POST; never repeat an ambiguous creation request.
    await store(db,s,pending);
    try{
      const created=await api.createNotice({title:NOTICE_TITLE,description:NOTICE_DESCRIPTION,cost:1,background_color:'#D73545',is_enabled:false,is_user_input_required:false,should_redemptions_skip_request_queue:false});
      if(created?.id)await store(db,s,String(created.id));
    }catch(error){
      if([400,401,403,404,409,422,429].includes(error.status))await store(db,s,'');
      throw error;
    }
    list=await api.list();notices=rows(s,list,local);
    if(notices.length!==1)return 'Kick did not confirm one hidden pause notice. Check the reward list.';
    r=notices[0];
  }
  const id=String(r.id);
  if(s.claim_notice_id!==id)await store(db,s,id);
  if(safe(r)&&r.title===NOTICE_TITLE&&r.description===NOTICE_DESCRIPTION)return;
  // Never expose first: verify disabled and redemption-paused in a separate read.
  try{
    await api.update(id,{is_enabled:false,is_paused:true,title:NOTICE_TITLE,description:NOTICE_DESCRIPTION});
    const staged=(await api.list()).find(x=>String(x.id)===id);
    if(!hidden(staged)||staged.is_paused!==true)throw Error('Kick did not confirm the disabled notice is paused.');
    await api.update(id,{is_enabled:true,is_paused:true});
    const check=(await api.list()).find(x=>String(x.id)===id);
    if(!safe(check)||check.title!==NOTICE_TITLE||check.description!==NOTICE_DESCRIPTION)throw Error('Kick did not confirm a non-redeemable visible notice.');
  }catch(error){
    if(error.status!==429){
      try{await api.update(id,{is_enabled:false,is_paused:true})}catch{}
    }
    throw error;
  }
}
