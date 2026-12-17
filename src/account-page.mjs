const views = {
  '/login': ['Sign in', 'Open your KickBlerp Studio.', '/api/auth/login'],
  '/register': ['Create your account', 'Verify your email to open your Studio.', '/api/auth/register'],
  '/verify-email': ['Verify your email', 'Enter the six-digit code sent to your email. The code expires after five minutes.', '/api/auth/email/verify'],
  '/forgot-password': ['Forgot password?', 'Enter the email address associated with your account.', '/api/auth/password/request'],
  '/reset-code': ['Verify your reset code', 'If an account exists with this email address, a password reset code has been sent.', '/api/auth/password/verify'],
  '/reset-password': ['Set a new password', 'Use a unique passphrase of at least 12 characters.', '/api/auth/password/reset'],
};

const messages = {
  password_reset: 'Your password has been reset. Sign in with your new password.',
  google_failed: 'Google sign-in could not be completed. Please try again.',
  google_unavailable: 'Google sign-in is currently unavailable.',
  google_sign_in_first: 'Verify your email with KickBlerp first. Then use Link Google from your dashboard.',
};

function passwordField(name, label, existing = false) {
  return `<label for="${name}">${label}</label><div class="password-field">
    <input id="${name}" name="${name}" type="password" autocomplete="${existing ? 'current-password' : 'new-password'}" ${existing ? '' : 'minlength="12"'} required>
    <button type="button" data-toggle="${name}" aria-controls="${name}" aria-pressed="false">Show</button></div>`;
}

export function renderAccountPage(route, google, status = '') {
  const [title, description, endpoint] = views[route] || views['/login'];
  const login = route === '/login' || route === '/';
  const registration = route === '/register';
  const emailField = login || registration || route === '/forgot-password';
  const reset = route === '/reset-password';
  const otp = route === '/verify-email' || route === '/reset-code';
  const resend = otp ? (route === '/verify-email' ? '/api/auth/email/resend' : '/api/auth/password/request') : '';
  const submitLabel = route === '/forgot-password' ? 'Send reset code' : otp ? 'Verify code' : title;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} · KickBlerp Studio</title><link rel="stylesheet" href="/auth.css"><script src="/auth.js" defer></script></head>
<body><main class="auth-card">
  <img src="/logo.svg" alt="KickBlerp Studio" width="56" height="56">
  <h1>${title}</h1><p>${description}</p>
  <p id="auth-status" role="status">${Object.hasOwn(messages, status) ? messages[status] : ''}</p>
  <form id="account-form" data-endpoint="${endpoint}">
    ${registration ? '<label for="displayName">Creator or channel name</label><input id="displayName" name="displayName" autocomplete="nickname" maxlength="40">' : ''}
    ${emailField ? '<label for="email">Email address</label><input id="email" name="email" type="email" maxlength="254" autocomplete="email" required>' : ''}
    ${login || registration || reset ? passwordField('password', reset ? 'New password' : 'Password', login) : ''}
    ${registration || reset ? '<p id="password-strength" class="hint" aria-live="polite">Use at least 12 characters.</p>' : ''}
    ${reset ? passwordField('confirmPassword', 'Confirm new password') : ''}
    ${otp ? '<label for="code">Six-digit code</label><input class="otp" id="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required>' : ''}
    ${login ? '<a class="forgot" href="/forgot-password">Forgot Password?</a>' : ''}
    <button class="primary" type="submit">${submitLabel}</button>
    <p id="auth-error" role="alert"></p>
  </form>
  ${resend ? `<button type="button" class="secondary" id="resend" data-endpoint="${resend}">Resend code</button>` : ''}
  ${google && (login || registration) ? `<a class="google" href="/api/auth/google/start"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="#4285F4" d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.9h5.4a4.6 4.6 0 0 1-2 3v2.5h3.3a10 10 0 0 0 2.9-7.4Z"/><path fill="#34A853" d="M12 22c2.7 0 5-.9 6.7-2.4l-3.3-2.5a6 6 0 0 1-9-3.4H3v2.6A10 10 0 0 0 12 22Z"/><path fill="#FBBC05" d="M6.4 13.7a6 6 0 0 1 0-3.4V7.7H3a10 10 0 0 0 0 8.6l3.4-2.6Z"/><path fill="#EA4335" d="M12 6c1.5 0 2.8.5 3.9 1.5l2.9-2.9A9.7 9.7 0 0 0 12 2a10 10 0 0 0-9 5.7l3.4 2.6A6 6 0 0 1 12 6Z"/></svg>${route === '/' ? 'Continue with Google' : login ? 'Sign in with Google' : 'Sign up with Google'}</a>` : ''}
  <nav aria-label="Account navigation">${login ? '<a href="/register">Create an account</a>' : '<a href="/login">Back to sign in</a>'}<a href="/">← Home</a></nav>
</main></body></html>`;
}
