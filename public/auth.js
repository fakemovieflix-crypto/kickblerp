const form = document.querySelector('#account-form');
const error = document.querySelector('#auth-error');
const status = document.querySelector('#auth-status');
const resend = document.querySelector('#resend');
const timerKey = 'kb-otp-resend:' + location.pathname;

async function submit(endpoint, body) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || 'The request could not be completed.'), result);
  return result;
}

function countdown(seconds) {
  if (!resend) return;
  if (seconds) sessionStorage.setItem(timerKey, String(Date.now() + seconds * 1000));
  const end = Number(sessionStorage.getItem(timerKey)) || 0;
  function tick() {
    const remaining = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    resend.disabled = remaining > 0;
    resend.textContent = remaining > 0 ? `Resend in ${remaining}s` : 'Resend code';
    if (remaining > 0) setTimeout(tick, 1000);
  }
  tick();
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('button[type=submit]');
  if (button.disabled) return;
  const original = button.textContent;
  button.disabled = true;
  button.textContent = 'Please wait…';
  error.textContent = '';
  try {
    const body = Object.fromEntries(new FormData(form));
    if (body.confirmPassword !== undefined && body.password !== body.confirmPassword) throw new Error('The passwords do not match.');
    const result = await submit(form.dataset.endpoint, body);
    if (result.resendAfter) sessionStorage.setItem('kb-otp-resend:' + result.next, String(Date.now() + result.resendAfter * 1000));
    location.assign(result.next);
  } catch (err) {
    error.textContent = err.name === 'TimeoutError' ? 'The request timed out. Please try again.' : err.message;
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
});

if (resend) {
  countdown();
  resend.addEventListener('click', async () => {
    resend.disabled = true;
    error.textContent = '';
    try {
      const result = await submit(resend.dataset.endpoint, {});
      status.textContent = result.message;
      countdown(result.resendAfter);
    } catch (err) {
      error.textContent = err.message;
      countdown(err.retryAfter);
    }
  });
}

for (const button of document.querySelectorAll('[data-toggle]')) {
  button.addEventListener('click', () => {
    const input = document.getElementById(button.dataset.toggle);
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    button.textContent = show ? 'Hide' : 'Show';
    button.setAttribute('aria-pressed', String(show));
  });
}

const strength = document.getElementById('password-strength');
if (strength) {
  const input = document.getElementById('password');
  input.setAttribute('aria-describedby', strength.id);
  input.addEventListener('input', () => {
    const count = [...input.value].length;
    strength.textContent = count < 12 ? `Use at least 12 characters (${count} entered).` :
      count < 18 ? 'Minimum length met. A longer passphrase is stronger.' : 'Good length. Use a password unique to KickBlerp.';
  });
}
