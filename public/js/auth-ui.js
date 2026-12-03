(function () {
  // Behaviour for the Login / Sign up screen. Submitting is handled in app.js.
  const $ = id => document.getElementById(id);
  const section = $('authSection');
  const card = $('authCard');
  const username = $('username');
  const password = $('password');
  const confirm = $('passwordConfirm');
  const email = $('email');
  const submit = $('authSubmit');
  const errorBox = $('authError');
  const USERNAME_RULE = /^[a-zA-Z0-9_]{3,20}$/;
  const EMAIL_RULE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const ACCOUNT_FLAG = 'neon-has-account';

  const copy = {
    login: {
      heading: 'Welcome back, survivor',
      sub: 'Log in to continue your run.',
      submit: 'Log in',
      switchText: 'New here?',
      switchBtn: 'Create an account',
      passwordPlaceholder: 'Your password',
      autocomplete: 'current-password'
    },
    register: {
      heading: 'Join the survivors',
      sub: 'Create a player name to save your runs and leaderboard scores.',
      submit: 'Create account',
      switchText: 'Already have an account?',
      switchBtn: 'Log in instead',
      passwordPlaceholder: 'At least 8 characters',
      autocomplete: 'new-password'
    }
  };

  let mode = 'register';
  try {
    // 'strawberry-has-account' is the key used before the game was renamed.
    if (localStorage.getItem(ACCOUNT_FLAG) === '1' || localStorage.getItem('strawberry-has-account') === '1') mode = 'login';
  } catch { /* storage unavailable */ }

  // ---- Mode switching (tabs) ----------------------------------------------
  function setMode(next, focus = true) {
    mode = next;
    const text = copy[mode];
    section.dataset.mode = mode;
    for (const tab of document.querySelectorAll('.auth-tabs [role="tab"]')) {
      const selected = tab.dataset.mode === mode;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
    }
    $('authHeading').textContent = text.heading;
    $('authSub').textContent = text.sub;
    $('switchText').textContent = text.switchText;
    $('switchBtn').textContent = text.switchBtn;
    submit.textContent = text.submit;
    password.placeholder = text.passwordPlaceholder;
    password.autocomplete = text.autocomplete;
    clearError();
    refresh();
    if (focus) (username.value ? password : username).focus();
  }

  const tabs = Array.from(document.querySelectorAll('.auth-tabs [role="tab"]'));
  for (const tab of tabs) {
    tab.addEventListener('click', () => setMode(tab.dataset.mode));
    tab.addEventListener('keydown', e => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const other = tabs.find(t => t !== tab);
      other.focus();
      setMode(other.dataset.mode, false);
    });
  }
  $('switchBtn').addEventListener('click', () => setMode(mode === 'login' ? 'register' : 'login'));

  // ---- Live validation feedback -------------------------------------------
  function setState(wrap, status, hint, state, message) {
    wrap.classList.toggle('valid', state === 'ok');
    wrap.classList.toggle('invalid', state === 'bad');
    if (status) {
      status.textContent = state === 'ok' ? '✓' : state === 'bad' ? '!' : '';
      status.className = 'input-status' + (state ? ' ' + state : '');
    }
    if (hint && message !== undefined) {
      hint.textContent = message;
      hint.className = 'hint' + (state ? ' ' + state : '');
    }
  }

  function passwordStrength(value) {
    if (value.length < 8) return { score: 0, label: `Too short — ${8 - value.length} more character${value.length === 7 ? '' : 's'}` };
    let score = 1;
    if (value.length >= 12) score++;
    if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score++;
    if (/\d/.test(value)) score++;
    if (/[^a-zA-Z0-9]/.test(value)) score++;
    score = Math.min(score, 4);
    return { score, label: ['', 'Weak — try adding numbers or symbols', 'Okay', 'Good', 'Strong password'][score] };
  }

  function refresh() {
    const register = mode === 'register';
    const name = username.value.trim();

    // Username
    const nameWrap = username.closest('.input-wrap');
    if (!register || name === '') {
      setState(nameWrap, $('usernameStatus'), $('usernameHint'), '',
        register ? '3–20 letters, numbers or underscores.' : '');
    } else if (USERNAME_RULE.test(name)) {
      setState(nameWrap, $('usernameStatus'), $('usernameHint'), 'ok', 'Looks good!');
    } else {
      const reason = name.length < 3 ? 'At least 3 characters.' : 'Only letters, numbers and underscores.';
      setState(nameWrap, $('usernameStatus'), $('usernameHint'), 'bad', reason);
    }

    // Email (sign up only)
    const mail = email.value.trim();
    const emailWrap = email.closest('.input-wrap');
    if (!register || mail === '') {
      setState(emailWrap, $('emailStatus'), $('emailHint'), '', "We'll send a code here to verify it's you.");
    } else if (EMAIL_RULE.test(mail)) {
      setState(emailWrap, $('emailStatus'), $('emailHint'), 'ok', "We'll send a 6-digit code to this address.");
    } else {
      setState(emailWrap, $('emailStatus'), $('emailHint'), 'bad', 'Enter a valid email, like name@example.com.');
    }

    // Password strength (sign up only)
    const bar = $('strengthBar');
    if (register && password.value) {
      const { score, label } = passwordStrength(password.value);
      const colors = ['#ff4d6d', '#ff9f1c', '#ffd23f', '#a3ff3c', '#22e1ff'];
      bar.style.width = `${Math.max(12, score * 25)}%`;
      bar.style.background = colors[score];
      $('passwordHint').textContent = label;
      $('passwordHint').className = 'hint' + (score === 0 ? ' bad' : score >= 3 ? ' ok' : '');
    } else {
      bar.style.width = '0';
      $('passwordHint').textContent = 'At least 8 characters.';
      $('passwordHint').className = 'hint';
    }

    // Confirm password
    const confirmWrap = confirm.closest('.input-wrap');
    if (!register || confirm.value === '') {
      setState(confirmWrap, $('confirmStatus'), $('confirmHint'), '', '');
    } else if (confirm.value === password.value) {
      setState(confirmWrap, $('confirmStatus'), $('confirmHint'), 'ok', 'Passwords match.');
    } else {
      setState(confirmWrap, $('confirmStatus'), $('confirmHint'), 'bad', 'Passwords do not match yet.');
    }
  }

  for (const input of [username, email, password, confirm]) {
    input.addEventListener('input', () => { clearError(); refresh(); });
  }

  // ---- Show / hide password -----------------------------------------------
  for (const button of document.querySelectorAll('.toggle-visibility')) {
    button.addEventListener('click', () => {
      const showing = password.type === 'text';
      password.type = confirm.type = showing ? 'password' : 'text';
      button.textContent = showing ? 'Show' : 'Hide';
      button.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
    });
  }

  // ---- Caps Lock warning --------------------------------------------------
  function checkCaps(e) {
    if (typeof e.getModifierState === 'function') $('capsWarning').hidden = !e.getModifierState('CapsLock');
  }
  for (const input of [password, confirm]) {
    input.addEventListener('keydown', checkCaps);
    input.addEventListener('keyup', checkCaps);
    input.addEventListener('blur', () => { $('capsWarning').hidden = true; });
  }

  // ---- Rising neon embers -------------------------------------------------
  const rain = $('authRain');
  const emberColors = ['#22e1ff', '#ff3ea5', '#b86bff', '#a3ff3c'];
  for (let i = 0; i < 28; i++) {
    const ember = document.createElement('span');
    const size = 2 + Math.random() * 4;
    ember.style.left = `${Math.random() * 100}%`;
    ember.style.width = ember.style.height = `${size}px`;
    ember.style.setProperty('--ember', emberColors[i % emberColors.length]);
    ember.style.animationDuration = `${10 + Math.random() * 14}s`;
    ember.style.animationDelay = `${-Math.random() * 24}s`;
    rain.appendChild(ember);
  }

  // ---- Top survivors preview ----------------------------------------------
  async function loadTop() {
    try {
      const { entries } = await window.GameApi.get('/api/leaderboard');
      const list = $('authTopList');
      const medals = ['🥇', '🥈', '🥉'];
      list.replaceChildren(...entries.slice(0, 3).map((entry, i) => {
        const li = document.createElement('li');
        const medal = document.createElement('span');
        medal.className = 'medal';
        medal.textContent = medals[i];
        const name = document.createElement('span');
        name.className = 'name';
        name.textContent = entry.username;
        const pts = document.createElement('span');
        pts.className = 'pts';
        pts.textContent = `${entry.score} pts`;
        li.append(medal, window.SurvivalAvatars.canvas(entry.avatar, 30, entry.weapon), name, pts);
        return li;
      }));
      $('authTop').hidden = entries.length === 0;
    } catch {
      $('authTop').hidden = true;
    }
  }

  // ---- API used by app.js -------------------------------------------------
  function validate() {
    const name = username.value.trim();
    if (!name) { username.focus(); return 'Enter your player name.'; }
    if (!password.value) { password.focus(); return 'Enter your password.'; }
    if (mode === 'register') {
      if (!USERNAME_RULE.test(name)) { username.focus(); return 'Player name must be 3–20 letters, numbers or underscores.'; }
      if (!EMAIL_RULE.test(email.value.trim())) { email.focus(); return 'Enter a valid email address.'; }
      if (password.value.length < 8) { password.focus(); return 'Password must be at least 8 characters.'; }
      if (password.value !== confirm.value) { confirm.focus(); return 'The two passwords do not match.'; }
    }
    return '';
  }

  function showError(message) {
    errorBox.textContent = message;
    card.classList.remove('shake');
    void card.offsetWidth; // restart the animation
    card.classList.add('shake');
  }

  function clearError() { errorBox.textContent = ''; }

  function setBusy(busy) {
    submit.disabled = busy;
    submit.classList.toggle('loading', busy);
    submit.setAttribute('aria-busy', String(busy));
  }

  function rememberAccount() {
    try { localStorage.setItem(ACCOUNT_FLAG, '1'); } catch { /* ignore */ }
  }

  // ---- Two-step verification (step 2: code sent by email) -------------------
  const steps = { credentials: $('stepCredentials'), email: $('stepEmail'), verify: $('stepVerify') };
  const ACTIONS = { register: 'finish creating your account', login: 'log in', 'add-email': 'confirm your email' };
  let onAuthenticated = () => {};
  let timer = null;
  let verifying = false;

  function showStep(name) {
    for (const [key, el] of Object.entries(steps)) el.hidden = key !== name;
  }
  function shake() {
    card.classList.remove('shake');
    void card.offsetWidth; // restart the animation
    card.classList.add('shake');
  }
  function buttonBusy(button, busy) {
    button.disabled = busy;
    button.classList.toggle('loading', busy);
    button.setAttribute('aria-busy', String(busy));
  }

  // Six one-digit boxes: auto-advance, backspace to go back, paste/autofill a whole code.
  const codeBox = $('codeInputs');
  const boxes = Array.from({ length: 6 }, (_, i) => {
    const input = document.createElement('input');
    input.type = 'text';
    input.inputMode = 'numeric';
    input.autocomplete = i === 0 ? 'one-time-code' : 'off';
    input.setAttribute('aria-label', `Digit ${i + 1} of 6`);
    input.addEventListener('input', () => {
      const digits = input.value.replace(/\D/g, '');
      if (digits.length > 1) return fillCode(digits, i);
      input.value = digits;
      input.classList.toggle('filled', digits !== '');
      $('verifyError').textContent = '';
      codeBox.classList.remove('bad');
      if (digits && i < 5) boxes[i + 1].focus();
      submitWhenComplete();
    });
    input.addEventListener('keydown', e => {
      if (e.key === 'Backspace' && !input.value && i > 0) {
        e.preventDefault();
        boxes[i - 1].value = '';
        boxes[i - 1].classList.remove('filled');
        boxes[i - 1].focus();
      } else if (e.key === 'ArrowLeft' && i > 0) boxes[i - 1].focus();
      else if (e.key === 'ArrowRight' && i < 5) boxes[i + 1].focus();
    });
    input.addEventListener('paste', e => {
      e.preventDefault();
      fillCode((e.clipboardData.getData('text') || '').replace(/\D/g, ''), 0);
    });
    input.addEventListener('focus', () => input.select());
    codeBox.appendChild(input);
    return input;
  });
  const enteredCode = () => boxes.map(box => box.value).join('');
  function fillCode(digits, start) {
    digits.slice(0, 6 - start).split('').forEach((digit, k) => {
      boxes[start + k].value = digit;
      boxes[start + k].classList.add('filled');
    });
    boxes[Math.min(start + digits.length, 5)].focus();
    submitWhenComplete();
  }
  function resetCode() {
    for (const box of boxes) { box.value = ''; box.classList.remove('filled'); }
    codeBox.classList.remove('bad');
  }
  function submitWhenComplete() {
    if (/^\d{6}$/.test(enteredCode())) $('verifyForm').requestSubmit();
  }

  // Countdown for code expiry and the resend button.
  function startTimer(expiresIn, resendIn) {
    clearInterval(timer);
    let expires = expiresIn;
    let resend = resendIn;
    const resendBtn = $('resendBtn');
    const tick = () => {
      if (expires === undefined) $('verifyTimer').textContent = '';
      else if (expires > 0) $('verifyTimer').textContent = `Code expires in ${Math.floor(expires / 60)}:${String(expires % 60).padStart(2, '0')}`;
      else $('verifyTimer').textContent = 'This code has expired — request a new one.';
      resendBtn.disabled = resend > 0;
      resendBtn.textContent = resend > 0 ? `Resend code (${resend}s)` : 'Resend code';
      if (expires > 0) expires--;
      if (resend > 0) resend--;
    };
    tick();
    timer = setInterval(tick, 1000);
  }

  function showVerify(info) {
    showStep('verify');
    $('verifyEmail').textContent = info.email || 'your email';
    $('verifyAction').textContent = ACTIONS[info.purpose] || 'log in';
    $('devNote').hidden = info.delivered !== false;
    $('verifyError').textContent = '';
    resetCode();
    startTimer(info.expiresIn, info.resendIn || 0);
    boxes[0].focus();
  }

  function showAddEmail() {
    clearInterval(timer);
    showStep('email');
    $('emailError').textContent = '';
    $('addEmail').value = '';
    $('addEmail').focus();
  }

  function finish(user) {
    clearInterval(timer);
    rememberAccount();
    showStep('credentials');
    onAuthenticated(user);
  }

  // Handles the reply to step 1 (log in / sign up).
  function handleResponse(data) {
    if (data.user) return finish(data.user);
    if (data.verify) return showVerify(data.verify);
    if (data.needsEmail) return showAddEmail();
  }

  $('verifyForm').addEventListener('submit', async e => {
    e.preventDefault();
    if (verifying) return;
    if (!/^\d{6}$/.test(enteredCode())) { $('verifyError').textContent = 'Enter all 6 digits of the code.'; return; }
    verifying = true;
    buttonBusy($('verifySubmit'), true);
    try {
      const { user } = await window.GameApi.post('/api/auth/verify', { code: enteredCode() });
      finish(user);
    } catch (error) {
      $('verifyError').textContent = error.message;
      shake();
      resetCode();
      codeBox.classList.add('bad');
      boxes[0].focus();
    } finally {
      verifying = false;
      buttonBusy($('verifySubmit'), false);
    }
  });

  $('resendBtn').addEventListener('click', async () => {
    $('resendBtn').disabled = true;
    try {
      const { verify } = await window.GameApi.post('/api/auth/resend');
      showVerify(verify);
      $('verifyTimer').textContent = 'A new code is on its way.';
    } catch (error) {
      $('verifyError').textContent = error.message;
      $('resendBtn').disabled = false;
    }
  });

  $('emailForm').addEventListener('submit', async e => {
    e.preventDefault();
    const value = $('addEmail').value.trim();
    if (!EMAIL_RULE.test(value)) { $('emailError').textContent = 'Enter a valid email address.'; shake(); return; }
    buttonBusy($('emailSubmit'), true);
    try {
      handleResponse(await window.GameApi.post('/api/auth/email', { email: value }));
    } catch (error) {
      $('emailError').textContent = error.message;
      shake();
    } finally {
      buttonBusy($('emailSubmit'), false);
    }
  });

  for (const back of document.querySelectorAll('[data-auth-back]')) {
    back.addEventListener('click', () => {
      window.GameApi.post('/api/auth/cancel').catch(() => {});
      clearInterval(timer);
      password.value = '';
      showStep('credentials');
      setMode(mode);
    });
  }

  // Called whenever the auth screen is shown.
  function onShow() {
    clearInterval(timer);
    showStep('credentials');
    password.value = '';
    confirm.value = '';
    setBusy(false);
    setMode(mode, false);
    loadTop();
    setupGoogle();
    (username.value ? password : username).focus();
  }

  // ---- Avatar choice on sign up -------------------------------------------
  const randomAvatar = window.SurvivalAvatars.list[Math.floor(Math.random() * window.SurvivalAvatars.list.length)].id;
  const signupAvatar = window.SurvivalAvatars.picker($('signupAvatars'), { selected: randomAvatar, size: 40 });
  // After a page reload in the middle of verification.
  function resume(pending) {
    if (pending.purpose === 'add-email' && !pending.email) return showAddEmail();
    showVerify({ email: pending.email, purpose: pending.purpose });
  }

  // ---- Sign in with Google ------------------------------------------------
  // Google's script is only loaded when the server has a client ID. Every attempt uses a fresh
  // one-time nonce from the server, so the button is set up again each time the screen is shown.
  const googleBox = $('googleSignIn');
  let googleScript = null;
  let googleSetup = 0;

  function loadGoogleScript() {
    if (window.google && window.google.accounts && window.google.accounts.id) return Promise.resolve();
    if (!googleScript) {
      googleScript = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://accounts.google.com/gsi/client?hl=en';
        script.async = true;
        script.onload = resolve;
        script.onerror = () => { googleScript = null; reject(new Error('Google sign-in could not be loaded')); };
        document.head.append(script);
      });
    }
    return googleScript;
  }

  async function setupGoogle() {
    const attempt = ++googleSetup;
    try {
      const config = await window.GameApi.get('/api/auth/google');
      if (!config.enabled) { googleBox.hidden = true; return; }
      await loadGoogleScript();
      if (attempt !== googleSetup) return; // a newer setup started meanwhile
      window.google.accounts.id.initialize({
        client_id: config.clientId,
        nonce: config.nonce,
        callback: onGoogleCredential,
        ux_mode: 'popup',
        auto_select: false,
        cancel_on_tap_outside: true,
        itp_support: true
      });
      googleBox.hidden = false;
      const width = Math.round(Math.min(400, Math.max(220, $('authForm').clientWidth || 320)));
      window.google.accounts.id.renderButton($('googleButton'), {
        type: 'standard', theme: 'filled_black', size: 'large', shape: 'pill',
        text: 'continue_with', logo_alignment: 'left', locale: 'en', width
      });
    } catch {
      if (attempt === googleSetup) googleBox.hidden = true; // offline or blocked: password login still works
    }
  }

  async function onGoogleCredential(response) {
    clearError();
    googleBox.classList.add('busy');
    try {
      // The avatar picked on the Sign up tab is used if a new account is created.
      const data = await window.GameApi.post('/api/auth/google', { credential: response.credential, avatar: signupAvatar.value });
      handleResponse(data);
    } catch (error) {
      showError(error.message);
      setupGoogle(); // the nonce was used up: get a fresh one for the next try
    } finally {
      googleBox.classList.remove('busy');
    }
  }

  setMode(mode, false);

  window.AuthUI = {
    mode: () => mode,
    credentials: () => mode === 'register'
      ? { username: username.value.trim(), email: email.value.trim(), password: password.value, avatar: signupAvatar.value }
      : { username: username.value.trim(), password: password.value },
    onAuthenticated: callback => { onAuthenticated = callback; },
    validate, showError, clearError, setBusy, rememberAccount, onShow, handleResponse, resume
  };
})();
