import crypto from 'node:crypto';

export function createClips(db, secret, send, confirm) {
  const receipts = new Map();
  const recent = new Map(), pending = new Map(), codes = new Map(), waiting = new Map(), last = new Map(), seen = new Map();
  const binding = s => JSON.stringify([s.id, s.user_id, String(s.kick_user_id)]);
  const mac = value => crypto.createHmac('sha256', secret).update(value).digest('base64url');
  const key = id => 'clipAgent:' + id;
  const end = (id, event='idle') => waiting.get(id)?.finish(event);

  const allowed = async (uid,slot) => Boolean(uid) && ['01','02'].includes(slot) && await db.clipSlot(uid)===slot;
  async function manage(req, res, user, body) {
    if (!user) return send(res,403,{error:'Sign in first'});
    const s = await db.getStreamerByIdForUser(String(body.id || ''), user.id);
    if (!s?.kick_user_id || !s.user_id || String(s.user_id)!==String(user.id)) return send(res,403,{error:'Connect your own Kick channel first'});
    if(body.action!=='disconnect' && !(await allowed(user.id,body.slot))) return send(res,403,{error:'Agent not assigned to this account'});
    const id = String(s.id);
    for(const [k,v] of codes) if(v.id===id || v.expires<Date.now()) codes.delete(k);
    if(body.action==='disconnect'){
      await db.setSetting(key(id),'');
      recent.delete(id); pending.delete(id); end(id,'revoked');
      return send(res,200,{message:'Disconnected'});
    }
    if(!['01','02'].includes(body.slot)) return send(res,400,{error:'Invalid PC'});
    if(!s.chat_commands_enabled || !s.access_token || s.kick_reconnect) return send(res,400,{error:'Reconnect Kick and enable Chat Commands first'});
    const code=crypto.randomBytes(18).toString('base64url');
    codes.set(code,{id,slot:body.slot,owner:user.id,channel:s.username,binding:binding(s),expires:Date.now()+300000});
    return send(res,200,{code,channel:s.username});
  }

  async function agent(req,res,action,slot,serveUpdate) {
    const deny=()=>send(res,403,{error:'Pair again'});
    const auth=/^Bearer ([A-Za-z0-9_.-]{20,1024})$/.exec(req.headers.authorization||'')?.[1];
    if(!auth) return deny();
    if(action==='pair'){
      const p=codes.get(auth);
      if(!p || p.slot!==slot || p.expires<Date.now()) return deny();
      codes.delete(auth);
      const s=await db.getStreamerByIdForUser(p.id,p.owner);
      if(!s || binding(s)!==p.binding || !(await allowed(p.owner,slot))) return deny();
      const part=Buffer.from(JSON.stringify([p.id,slot,p.binding,crypto.randomUUID()])).toString('base64url');
      const token=part+'.'+mac(part);
      await db.setSetting(key(p.id),mac(token));
      recent.delete(p.id); pending.delete(p.id); end(p.id,'revoked');
      return send(res,200,{token,channel:p.channel});
    }
    const [part,sig,...rest]=auth.split('.');
    if(rest.length || !sig || mac(part)!==sig) return deny();
    const [id,pc,owner]=JSON.parse(Buffer.from(part,'base64url').toString());
    if(pc!==slot || !(await allowed(JSON.parse(owner)[1],slot)) || await db.getSetting(key(id))!==mac(auth)) return deny();
    if(action==='update') return serveUpdate ? serveUpdate(res) : deny();
    if(action==='saved'){
      const job=req.headers['x-clip-job'];
      const item=receipts.get(job);
      if(!item || item.owner!==owner || item.token!==mac(auth) || item.until<=Date.now())
        return send(res,409,{error:'Unknown or expired clip'});
      receipts.delete(job);
      const s=await db.getStreamerByIdForUser(id,JSON.parse(owner)[1]);
      if(!s || binding(s)!==owner || !s.chat_commands_enabled || s.kick_reconnect || !s.access_token) return deny();
      try {
        await confirm(s,item.viewer,item.reply);
        return send(res,200,{chat:'sent'});
      } catch(error) {
        const reason=Number.isInteger(error.status)?String(error.status):'unconfirmed';
        console.warn('Clip saved but Kick bot delivery failed',reason);
        return send(res,200,{chat:reason});
      }
    }
    if(waiting.has(id)) return send(res,409,{error:'Already listening'});
    function deliver(clip) {
      const job=crypto.randomUUID();
      receipts.set(job,{owner,token:mac(auth),viewer:clip.viewer,reply:clip.reply,until:Date.now()+300000});
      setTimeout(()=>receipts.delete(job),300000).unref();
      return send(res,200,{event:'clip',job,title:clip.title});
    }
    const queued=pending.get(id);
    pending.delete(id);
    if(queued && queued.owner===owner && queued.until>Date.now()) return deliver(queued.clip);
    const finish=event=>{
      if(waiting.get(id)?.finish!==finish) return;
      waiting.delete(id);
      if(event==='idle') recent.set(id,{owner,until:Date.now()+3000});
      clearTimeout(timer);
      if(!res.destroyed) {
        if(typeof event==='object') deliver(event);
        else send(res,200,{event});
      }
    };
    const timer=setTimeout(()=>finish('idle'),23000);
    waiting.set(id,{owner,finish});
    res.once('close',()=>finish('idle'));
  }

  function trigger(s, msgId, timestamp, title='', viewer='', reply='') {
    const id=String(s.id), now=Date.now();
    const client=waiting.get(id);
    const prev=recent.get(id);
    if(!client && !(prev?.until>now)) return false;
    if((client||prev).owner!==binding(s)) return false;
    if(!msgId || !(Math.abs(now-Date.parse(timestamp))<30000)) return false;
    if(now-(last.get(id)||0)<60000 || seen.has(msgId)) return false;
    for(const [k,v] of seen) if(v<now) seen.delete(k);
    seen.set(msgId,now+60000);
    last.set(id,now);
    const clip={title:[...title.trim()].slice(0,64).join(''),viewer,reply};
    if(client) end(id,clip);
    else pending.set(id,{owner:prev.owner,until:now+3000,clip});
    return true;
  }
  return {manage,agent,trigger,allowed};
}
