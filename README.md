
# Neon Outbreak - Last Survivor

A 2D survival shooting game built for the
CIS046-3 Software for Enterprise assignment.

## Game Rules

- The player starts with one life.
- There are three survival stages.
- Losing a life opens a Banana API puzzle.
- A correct answer restores one life.
- A maximum of three revivals is allowed per run.
- The fourth death ends the game.

## Sign in with Google

Players can sign up or log in with **Continue with Google** as well as with a player name and password.

- Set `GOOGLE_CLIENT_ID` in `.env` (see `.env.example` for the Google Cloud steps) and restart the server.
  While it is empty, the Google button is hidden.
- In Google Cloud, add the address players open (e.g. `https://localhost:3443`) under **Authorized JavaScript origins**.
- The server checks every Google ID token with Google's official `google-auth-library` (signature, issuer,
  audience = our client ID, expiry), then requires a Google-verified email and a one-time nonce stored in the
  player's session, so a token cannot be replayed or used for another site.
- First sign-in: if an account already uses that email it is linked to the Google account; otherwise a new
  account is created with a player name taken from the Google name (a number is added if it is taken) and the
  avatar picked on the Sign up tab. Google accounts skip the emailed code because Google has verified the email.
- New Google accounts have no password, so they always log in with Google.

## Armory (weapons)

Every survivor can carry one of five weapons. The equipped weapon is shown in the avatar's hands on the menu,
in the game and on the leaderboard.

| Weapon | Puzzles to unlock | Style |
|---|---|---|
| Neon Blaster | free | Reliable starter sidearm |
| Scatter Gun | 1 | 5-pellet spread, short range |
| Pulse SMG | 2 | Very fast fire rate |
| Plasma Launcher | 3 | Explodes and damages every zombie in the blast |
| Rail Lance | 5 | Heavy shot that pierces every zombie in a line |

- Weapons are unlocked by solving Banana API puzzles. Each correct answer counts towards the chosen weapon
  (progress is saved); the last required answer unlocks and equips it.
- A wrong answer keeps your progress but adds one more puzzle to that weapon's requirement
  (e.g. Pulse SMG goes from 2 to 3), and the next puzzle is only available after a 20-second cool-down.
- Asking again for the same weapon returns the same unanswered puzzle, so hard ones cannot be skipped.
- Puzzle counts and ownership are checked on the server (`src/weapons.js`, `src/armory.js`);
  the puzzle solution never leaves the server.

## Controls

- Move: WASD / arrow keys, or drag on the game area (touch screens)
- Shoot: automatic at the nearest enemy; aim and hold the mouse to fire faster at the cursor
- Dash: Space / Shift / Dash button (short invulnerability, 1.2s cooldown)
- Pause: P / Esc / Pause button (auto-pauses when the window loses focus)
- Sound: M / Sound button
- Defeated enemies can drop power-ups: rapid fire, speed boost and shield

## Database

Game data is stored in SQLite using Node's built-in `node:sqlite` module (Node.js 22.13 or newer, no extra package needed).
The file is `data/neon-outbreak.db` (override with `DB_FILE` or `DATA_DIR`).
A database from the game's earlier name (`data/strawberry.db`) is renamed automatically on start-up, so accounts are kept.

| Table | Contents |
|---|---|
| `users` | Player accounts (username is unique, case-insensitive; passwords stored as bcrypt hashes; `google_id` links a Google account) |
| `runs` | Every game run: stage, status, revivals used, pending puzzle, score |
| `rescue_attempts` | Every Banana puzzle answer: question, correct solution, player's answer, correct or not |
| `scores` | Leaderboard entries for won runs |
| `owned_weapons` | Weapons each player has unlocked (`users.weapon` holds the equipped weapon) |
| `weapon_puzzles` | The Banana puzzle a player is currently solving to unlock a weapon |
| `weapon_attempts` | Every answer given to a weapon puzzle (correct answers are the unlock progress) |
| `sessions` | Login sessions (so players stay logged in across server restarts; expired rows are pruned automatically) |
| `settings` | The generated session-signing secret, used when `SESSION_SECRET` is not set |

Existing `data/*.json` files from the earlier version are imported automatically the first time the server starts.
Node prints an `ExperimentalWarning` for SQLite; it is harmless.

## HTTPS

The server runs on HTTPS only and the session cookie (`__Host-sid`) is `Secure`, `HttpOnly` and `SameSite=Lax`.

```bash
npm install
npm run cert   # one-time: self-signed localhost certificate in certs/ (needs OpenSSL, included with Git for Windows)
npm start      # https://localhost:3443  (http://localhost:3000 redirects to it)
```

Your browser will warn about the self-signed certificate once; accept it for localhost.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3443` | HTTPS port |
| `HTTP_PORT` | `3000` | Plain HTTP port that only redirects to HTTPS (`0` disables it) |
| `TLS_KEY_FILE` / `TLS_CERT_FILE` | `certs/key.pem` / `certs/cert.pem` | Certificate to use (e.g. a real one in production) |
| `TRUST_PROXY` | unset | Set (e.g. `1`) when an HTTPS reverse proxy terminates TLS; the server then listens on plain HTTP on `PORT` |
| `SESSION_SECRET` | generated, stored in SQLite | Secret used to sign session cookies |

## Two-step email verification

Signing up and logging in both take two steps:

1. Player name and password (sign up also asks for an email address).
2. A 6-digit code is emailed to the player. Only after entering it is the player logged in.

Accounts created before this feature are asked to add and verify an email the next time they log in.
Codes are stored only as salted SHA-256 hashes, expire after 10 minutes, allow 5 wrong attempts,
and can be resent after 30 seconds (at most 6 per hour).

**Sending real email:** copy `.env.example` to `.env` and fill in your SMTP settings (for Gmail, use an
[App password](https://myaccount.google.com/apppasswords)). `npm start` loads `.env` automatically.
Run `npm run mail:test` to check the settings; it connects to the mail server and sends you a test email.
Without SMTP settings (or, outside production, if sending fails) the code is printed in the server terminal
instead, which is handy for local demos. The server also prints the email status when it starts.

## Technology

- HTML5 Canvas
- CSS
- JavaScript
- Node.js
- SQLite (node:sqlite)
- Express
- Banana Game API

## Development

This project is developed incrementally
using Git and GitHub.
