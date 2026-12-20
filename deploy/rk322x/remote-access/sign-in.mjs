export function signInPage(message = '') {
  return `<!doctype html>
<html lang="el">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0a2624">
<meta name="apple-mobile-web-app-title" content="HelioPilot">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
<title>HelioPilot</title>
<style>
  :root { color-scheme: dark; font-family: system-ui, sans-serif; background: #0a2624; color: #effbf5; }
  * { box-sizing: border-box; }
  body { min-height: 100svh; margin: 0; display: grid; place-items: center;
    padding: max(24px, env(safe-area-inset-top)) max(24px, env(safe-area-inset-right))
      max(24px, env(safe-area-inset-bottom)) max(24px, env(safe-area-inset-left));
    background: radial-gradient(ellipse at 50% 0%, #174e45, #0a2624 70%); }
  main { width: min(100%, 390px); padding: clamp(20px, 6vw, 32px); border-radius: 30px;
    background: #153834; border: 1px solid #47736a; box-shadow: 0 18px 48px #05191760; }
  img { display: block; border-radius: 19px; }
  h1 { margin: 18px 0 5px; font-size: 1.75rem; line-height: 1.2; }
  p { color: #c4ddd5; line-height: 1.5; margin: 0 0 22px; }
  label { display: block; margin-top: 16px; font-weight: 600; }
  input, button { display: block; width: 100%; min-height: 48px; margin-top: 8px;
    border-radius: 13px; font: inherit; padding: 10px 12px; }
  input { color: #effbf5; background: #0c2926; border: 1px solid #699188; }
  button { margin-top: 22px; color: #0a2624; background: #a4e7ca; border: 0; font-weight: 700; }
  :focus-visible { outline: 2px solid #ffda91; outline-offset: 3px; }
  .error { color: #ffd2be; margin: 18px 0 0; }
</style>
<main>
  <img src="/apple-touch-icon.png" width="64" height="64" alt="">
  <h1>HelioPilot</h1>
  <p>Συνδέσου στον πίνακα ελέγχου.</p>
  <form method="post" action="/auth/session">
    <label for="username">Όνομα χρήστη</label>
    <input id="username" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="128" required>
    <label for="password">Κωδικός</label>
    <input id="password" name="password" type="password" autocomplete="current-password" maxlength="256" required>
    ${message ? `<p class="error" role="alert">${message}</p>` : ''}
    <button type="submit">Σύνδεση</button>
  </form>
</main>
</html>`
}
