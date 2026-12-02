(function () {
  // Armory panel on the menu: equip owned weapons, and unlock new ones by solving Banana puzzles.
  // Each weapon needs a set number of correct answers; the last one unlocks and equips it.
  const $ = id => document.getElementById(id);
  const Weapons = window.SurvivalWeapons;
  const dialog = $('weaponDialog');
  const image = $('weaponPuzzleImage');
  const loading = $('weaponPuzzleLoading');
  const answer = $('weaponAnswer');
  const submit = $('weaponSubmit');
  const message = $('weaponMessage');
  const reload = $('weaponReload');

  let armory = null;        // last summary from the server
  let unlocking = null;     // weapon id in the puzzle dialog
  let cooldownTimer = null;
  let nextTimer = null;
  let changed = () => {};   // app.js is told when the equipped weapon changes

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const weaponState = id => armory.weapons.find(w => w.id === id);
  const plural = n => `${n} puzzle${n === 1 ? '' : 's'}`;

  // One pip per required puzzle, lit for each one solved.
  function progress(target, solved, needed) {
    target.replaceChildren(...Array.from({ length: needed }, (_, i) => el('span', i < solved ? 'done' : '')));
    return target;
  }

  // ---- Panel --------------------------------------------------------------
  function statRow(label, value) {
    const row = el('div', 'wstat');
    const bar = el('span', 'wstat-bar');
    const fill = el('span');
    fill.style.width = `${Math.round(value * 100)}%`;
    bar.append(fill);
    row.append(el('small', '', label), bar);
    return row;
  }

  function puzzleIcon() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'ico');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#i-puzzle');
    svg.append(use);
    return svg;
  }

  function card(weapon) {
    const info = Weapons.get(weapon.id);
    const equipped = armory.equipped === weapon.id;
    const state = equipped ? 'equipped' : weapon.owned ? 'owned' : 'locked';
    const node = el('article', `weapon-card ${state}`);
    node.style.setProperty('--wc', info.color);

    const art = el('div', 'weapon-art');
    art.append(Weapons.canvas(weapon.id, 128, 64));
    if (!weapon.owned) art.append(el('span', 'weapon-lock', '🔒'));

    const ratings = Weapons.ratings(weapon.id);
    const stats = el('div', 'wstats');
    stats.append(statRow('DMG', ratings.damage), statRow('RATE', ratings.rate), statRow('RANGE', ratings.range));

    const action = el('button', 'weapon-action');
    action.type = 'button';
    if (equipped) {
      action.textContent = '✓ Equipped';
      action.disabled = true;
    } else if (weapon.owned) {
      action.textContent = 'Equip';
      action.addEventListener('click', () => equip(weapon.id, action));
    } else {
      const pending = armory.pending && armory.pending.weapon === weapon.id;
      action.textContent = pending ? 'Continue puzzle'
        : weapon.solved ? `Solve puzzle · ${weapon.solved}/${weapon.puzzles}` : `Unlock · ${plural(weapon.puzzles)}`;
      action.classList.add('buy');
      action.addEventListener('click', () => openUnlock(weapon.id));
    }

    const price = el('span', 'weapon-price', weapon.puzzles ? `${weapon.solved}/${weapon.puzzles}` : 'Free');
    if (weapon.puzzles) {
      price.prepend(puzzleIcon());
      price.title = `${weapon.solved} of ${plural(weapon.puzzles)} solved`
        + (weapon.wrong ? ` (+${weapon.wrong} for wrong answers)` : '');
    }

    const head = el('div', 'weapon-head');
    head.append(el('h4', '', info.name), price);
    node.append(art, head, el('p', 'weapon-tag', info.tagline), stats);
    if (!weapon.owned) node.append(progress(el('div', 'unlock-progress'), weapon.solved, weapon.puzzles));
    node.append(action);
    return node;
  }

  function render(next) {
    const before = armory && armory.weapons.filter(w => w.owned).length;
    armory = next;
    const owned = armory.weapons.filter(w => w.owned).length;
    $('unlockCount').textContent = `${owned}/${armory.weapons.length}`;
    if (before !== null && before !== undefined && owned > before) bumpChip();
    $('armoryList').replaceChildren(...armory.weapons.map(card));
    $('armoryError').hidden = true;
    changed(armory);
  }

  function bumpChip() {
    const chip = $('unlockCount').parentElement;
    chip.classList.remove('bump');
    void chip.offsetWidth; // restart the animation
    chip.classList.add('bump');
  }

  async function load() {
    try {
      render((await window.GameApi.get('/api/armory')).armory);
    } catch (error) {
      $('armoryError').hidden = false;
      $('armoryError').textContent = `Armory could not be loaded: ${error.message}`;
    }
  }

  async function equip(id, button) {
    button.disabled = true;
    try {
      render((await window.GameApi.post('/api/armory/equip', { weapon: id })).armory);
      window.SurvivalEffects.sound('power');
    } catch (error) {
      $('armoryError').hidden = false;
      $('armoryError').textContent = error.message;
      button.disabled = false;
    }
  }

  // ---- Unlock dialog (Banana puzzles) ------------------------------------
  function setMessage(text, tone = '') {
    message.textContent = text;
    message.className = `puzzle-message ${tone}`;
  }

  function showProgress() {
    const weapon = weaponState(unlocking);
    $('weaponDialogPrice').textContent = `${weapon.solved} of ${plural(weapon.puzzles)} solved`
      + (weapon.wrong ? ` · +${weapon.wrong} for wrong answers` : '');
    progress($('weaponProgress'), weapon.solved, weapon.puzzles);
  }

  function waitThen(seconds) {
    clearInterval(cooldownTimer);
    let left = seconds;
    reload.disabled = true;
    const tick = () => {
      if (left <= 0) {
        clearInterval(cooldownTimer);
        reload.disabled = false;
        reload.textContent = 'New puzzle';
        setMessage('Ready — try a new puzzle.', '');
        return;
      }
      reload.textContent = `New puzzle in ${left}s`;
      left--;
    };
    tick();
    cooldownTimer = setInterval(tick, 1000);
  }

  async function requestPuzzle() {
    if (!unlocking) return;
    clearInterval(cooldownTimer);
    clearTimeout(nextTimer);
    reload.textContent = 'Reload image';
    reload.disabled = false;
    image.hidden = true;
    loading.hidden = false;
    loading.textContent = 'Loading a Banana puzzle…';
    submit.disabled = true;
    answer.value = '';
    setMessage('');
    try {
      const { puzzle } = await window.GameApi.post('/api/armory/puzzle', { weapon: unlocking });
      const weapon = weaponState(unlocking);
      setMessage(`Puzzle ${weapon.solved + 1} of ${weapon.puzzles} — find the missing digit (0–9).`);
      // The same puzzle comes back for the same weapon; an unchanged src would not fire "load" again.
      if (image.getAttribute('src') === puzzle.question && image.complete && image.naturalWidth) showImage();
      else image.src = puzzle.question;
    } catch (error) {
      loading.textContent = '⚠';
      setMessage(error.message, 'bad');
      if (error.retryAfter) waitThen(error.retryAfter);
    }
  }

  function showImage() {
    if (!unlocking) return;
    loading.hidden = true;
    image.hidden = false;
    submit.disabled = false;
    answer.focus();
  }
  image.addEventListener('load', showImage);
  image.addEventListener('error', () => {
    if (!image.getAttribute('src')) return;
    loading.textContent = '⚠';
    setMessage('The puzzle image failed to load. Use “Reload image”.', 'bad');
  });
  answer.addEventListener('input', () => { answer.value = answer.value.replace(/\D/g, '').slice(-1); });

  function openUnlock(id) {
    unlocking = id;
    const weapon = weaponState(id);
    $('weaponDialogTitle').textContent = Weapons.get(id).name;
    $('weaponIntro').textContent = `Solve ${plural(weapon.puzzles)} to unlock this weapon. Every correct answer counts, `
      + 'but each wrong answer adds one more puzzle.';
    $('weaponDialogArt').replaceChildren(Weapons.canvas(id, 150, 80));
    dialog.style.setProperty('--wc', Weapons.get(id).color);
    showProgress();
    dialog.showModal();
    requestPuzzle();
  }

  function closeUnlock() {
    clearInterval(cooldownTimer);
    clearTimeout(nextTimer);
    unlocking = null;
    image.removeAttribute('src');
    if (dialog.open) dialog.close();
  }

  $('weaponForm').addEventListener('submit', async e => {
    e.preventDefault();
    const value = Number(answer.value);
    if (answer.value === '' || !Number.isInteger(value)) { setMessage('Enter one digit between 0 and 9.', 'bad'); return; }
    submit.disabled = true;
    try {
      const result = await window.GameApi.post('/api/armory/answer', { answer: value });
      render(result.armory);
      if (unlocking) showProgress();
      image.hidden = true;
      loading.hidden = false;
      if (result.unlocked) {
        window.SurvivalEffects.sound('buy');
        loading.textContent = '🔓';
        setMessage(`Correct! ${Weapons.get(result.weapon).name} unlocked and equipped.`, 'ok');
        nextTimer = setTimeout(closeUnlock, 1600);
      } else if (result.correct) {
        window.SurvivalEffects.sound('power');
        loading.textContent = '✔';
        const left = result.needed - result.solved;
        setMessage(`Correct! ${result.solved}/${result.needed} solved — ${plural(left)} to go. Next one coming…`, 'ok');
        nextTimer = setTimeout(requestPuzzle, 1400);
      } else {
        window.SurvivalEffects.sound('hurt');
        loading.textContent = '✖';
        setMessage(`Wrong answer — this weapon now needs ${plural(result.needed)} (${result.solved} solved). `
          + 'Wait before the next puzzle.', 'bad');
        waitThen(result.armory.cooldown || 20);
      }
    } catch (error) {
      setMessage(error.message, 'bad');
      submit.disabled = false;
    }
  });
  reload.addEventListener('click', requestPuzzle);
  $('weaponCancel').addEventListener('click', closeUnlock);
  dialog.addEventListener('close', () => { clearInterval(cooldownTimer); clearTimeout(nextTimer); unlocking = null; });
  dialog.addEventListener('click', e => { if (e.target === dialog) closeUnlock(); }); // backdrop

  window.GameArmory = {
    load,
    current: () => armory,
    onChange: callback => { changed = callback; }
  };
})();
