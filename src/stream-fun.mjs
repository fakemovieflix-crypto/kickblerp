// Manual Stream Director only. No activity tracking or automatic chat interactions.
export const funEffects={siren:8000,cinematic:20000,'fake-lag':6000};
export function createStreamFun(hub,now=Date.now){
 const nextEffect=new Map(),cap=64;
 function activate(id,effect){
  if(effect==='stop')return {sent:hub.fun(id,{type:'stop'}),effect};
  if(!Object.hasOwn(funEffects,effect))throw Object.assign(Error('Choose a valid effect.'),{status:400});
  if(!hub.getFunClientCount(id))return {sent:0,effect};
  const t=now(),key=String(id);
  for(const [k,expires] of nextEffect)if(expires<=t)nextEffect.delete(k);
  if(nextEffect.has(key))throw Object.assign(Error('Wait two seconds before playing another effect.'),{status:429});
  if(nextEffect.size>=cap)nextEffect.delete(nextEffect.keys().next().value);
  nextEffect.set(key,t+2000);
  return {sent:hub.fun(id,{type:effect,duration:funEffects[effect]}),effect};
 }
 return {activate};
}
