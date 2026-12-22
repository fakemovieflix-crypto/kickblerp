document.getElementById('delegateLogin').onsubmit=async event=>{
  event.preventDefault();
  const form=event.currentTarget,button=form.querySelector('button'),status=document.getElementById('loginStatus'),input=document.getElementById('accessCode');
  button.disabled=true;status.textContent='Signing in…';
  try{
    const response=await fetch('/api/delegate/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:input.value.trim()})});
    const data=await response.json();
    if(!response.ok)throw Error(data.error||'Unable to sign in.');
    input.value='';location.replace('/mod/studio');
  }catch(e){status.textContent=e.message;button.disabled=false;}
};
