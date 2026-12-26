# PixelClip: legal and security setup guide

This guide lists what is already in the site and what the owner must do on
GitHub, Vercel, Render, and the connected platforms. It is not legal advice.
No website text can stop every lawsuit or every attack. The pages and headers
give you a clear defence and make abuse harder. For legal questions, talk to a
business lawyer in New York.

## 1. What this repository now does

### Legal pages (site hash links)

- `#terms` — Terms of Service. Adds the operator name and address (ForeverTech
  LLC, Brooklyn, NY), rules for posting, an indemnity clause, a copyright
  complaint clause, a liability cap, and New York law and venue.
- `#privacy` — Privacy Policy: what stays in the browser and what leaves it.
- `#cookies` — Cookie Notice: no PixelClip cookies, no ads or analytics, third
  party sign-in and player cookies.
- `#legal` — Legal Help: copyright notice steps, rules for clips, trademarks,
  legal requests, repeat infringer note.
- `#accessibility` — Accessibility Statement: goal, known limits, feedback
  contact. It is honest about not having an independent audit.
- `#ai-help` — AI Help: what runs on the device and what can be wrong.

The footer and header link to all of these pages.

### Security changes

- `public/robots.txt` and `public/sitemap.xml` now exist as real files.
- `public/.well-known/security.txt` now exists for security reports.
- `vercel.json` now sends:
  - a Content Security Policy (CSP) for the app and a stricter one for `/ext/`;
  - `X-Frame-Options: SAMEORIGIN` for the app, while `/ext/` may be framed by
    Twitch only;
  - `Cross-Origin-Opener-Policy: same-origin-allow-popups`;
  - `X-Permitted-Cross-Domain-Policies: none`;
  - `Permissions-Policy: camera=(self), microphone=(self), geolocation=()`.
    The old value `camera=()` blocked the camera features in Live and AutoClip.
  - `Cache-Control: no-store` on `/api/*`.
- `api/_security.js` adds per-IP rate limits to all API routes. It also
  restricts CORS on `/api/social` and `/api/videos` to the site's own origins
  instead of `*`.
- `api/videos.js` serves uploaded files with `private, no-store` instead of a
  public cache, and rate-limits uploads and deletes.
- `server.mjs` (Render) sends the same security headers and fixes a path check
  in static file serving.
- `.github/dependabot.yml` turns on weekly dependency update pull requests.
- `SECURITY.md` gives a place to report vulnerabilities.

## 2. Legal steps for the owner

These steps lower risk. They do not replace a lawyer.

1. **Read the new terms with a New York business lawyer.** Ask about the
   indemnity clause, the liability cap, the New York venue clause, and whether
   to add an arbitration or class-action waiver clause. Change anything the
   lawyer says is wrong for your business.
2. **Check the operator details.** The pages now say ForeverTech LLC, 84 Luisa
   St, Brooklyn, NY 10223, USA. Confirm this address and company name are right
   and that the LLC is in good standing in New York.
3. **Add a real contact email for legal notices.** Right now the contact link
   is GitHub Issues. A lawyer often wants a direct email and postal address.
   If you make one, add it to the legal pages and to `SECURITY.md`.
4. **Register a DMCA designated agent** if the site will host content uploaded
   by other people. The US Copyright Office form costs $6:
   <https://www.copyright.gov/dmca-directory/>. Put the agent name, address,
   phone, and email on the Legal Help page.
5. **Keep evidence of your own content rights.** Keep source files, receipts,
   and licence records for images, fonts, logos, and videos you use. Do not
   copy photos or clips from other sites or streams without written permission.
6. **Use only claims you can prove.** Avoid words like "guaranteed", "best",
   or "viral" without evidence. The Terms now say you do not promise views,
   followers, or income.
7. **Follow privacy and cookie law where you sell.** The site sets no own
   cookies and has no ads or analytics. If you add analytics, ads, or a
   newsletter later, update the Cookie Notice and Privacy Policy and add
   consent where needed (for example under GDPR/ePrivacy in the EU/UK).
8. **Add accessibility checks to your release routine.** Test with the keyboard
   and a screen reader. The Accessibility page says the site aims at WCAG 2.2
   AA and has not had an independent audit. Links:
   <https://www.w3.org/WAI/WCAG22/quickref/> and
   <https://www.w3.org/WAI/test-evaluate/>.
9. **Consider business insurance.** General liability and cyber liability
   insurance can cover defence costs if a claim or breach happens. Talk to an
   insurance broker.
10. **Keep copies.** Keep a dated copy of each published legal page and a log
    of when it changed. The Terms say the "Last updated" date shows the current
    version.

## 3. GitHub steps (do these once, then check monthly)

Do these on every repository that holds the site: `pixelqrypt/ForevertechLLC`
and the deploy repository `pixelqrypt/social-command-center`.

1. **Turn on two-factor authentication for the account.**
   <https://github.com/settings/security> — use a passkey or security key, then
   save recovery codes somewhere offline.
2. **Review sign-in and access.**
   - Sessions: <https://github.com/settings/sessions> — sign out of old ones.
   - SSH and GPG keys: <https://github.com/settings/keys> — remove unknown keys.
   - Authorized OAuth apps: <https://github.com/settings/applications> — remove
     apps you do not use.
   - Organization members: Organization → People — remove former members.
3. **Open Security settings for the repository.**
   `https://github.com/pixelqrypt/ForevertechLLC/settings/security_analysis`
   and
   `https://github.com/pixelqrypt/social-command-center/settings/security_analysis`.
   Turn on:
   - Dependabot alerts;
   - Dependabot security updates;
   - Secret scanning and push protection (public repos get this free; private
     repos need GitHub Secret Protection);
   - Code scanning with CodeQL default setup.
4. **Turn on private vulnerability reporting** on the same page. Then update
   `SECURITY.md` with the direct link.
5. **Protect the main branch.** Settings → Rules → Rulesets (or Branches):
   `https://github.com/pixelqrypt/ForevertechLLC/settings/rules`.
   Require a pull request before merging, require the CI check to pass, block
   force pushes, and block deletion. Guide:
   <https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches>.
6. **Limit GitHub Actions.** Settings → Actions → General:
   `https://github.com/pixelqrypt/ForevertechLLC/settings/actions`.
   Set the workflow token to read-only by default, and allow only selected
   actions if your team does not need others. The repository workflow now sets
   `permissions: contents: read`.
7. **Check webhooks and deploy keys.** Settings → Webhooks and Settings → Deploy
   keys: remove anything you do not recognise.
8. **Dependabot pull requests.** Review and merge the weekly pull requests from
   the new `.github/dependabot.yml` file. Run `npm test` and `npm run build`
   before you merge.

## 4. Vercel steps

1. **Turn on 2FA for every Vercel team member.** Account Settings → Security.
2. **Check team members and tokens.** Remove old members. Revoke old access
   tokens at <https://vercel.com/account/tokens>.
3. **Check environment variables.** Project → Settings → Environment Variables.
   - Anything named `VITE_*` is public and is sent to the browser. Never put a
     secret there.
   - Secrets belong only in server routes: `KICK_CLIENT_SECRET`,
     `SOCIAL_RELAY_TOKEN`, `FACEBOOK_PAGE_TOKEN`, `FACEBOOK_APP_SECRET`,
     `BLOB_READ_WRITE_TOKEN`, `YOUTUBE_*` keys.
   - If a secret was ever pasted into a chat, issue, screenshot, or commit,
     rotate it at the provider, then save the new value in Vercel.
4. **Turn on the firewall and rate limits.** Project → Firewall:
   <https://vercel.com/docs/vercel-firewall>. Add a rate limit rule for
   `/api/*` and a bot challenge if you see abuse. The in-code limits in
   `api/_security.js` only apply per serverless instance; firewall rules apply
   across the site.
5. **Protect preview deployments.** Project → Settings → Deployment Protection:
   turn on Vercel Authentication for previews so old preview links are not
   public.
6. **Redeploy, then check the live headers:**

   ```bash
   curl -sI https://www.pixelclip.tech/ | grep -iE 'content-security|x-frame|permissions-policy|referrer-policy|x-content-type'
   curl -sI https://www.pixelclip.tech/ext/panel.html | grep -iE 'content-security|frame|permissions-policy'
   curl -s  https://www.pixelclip.tech/robots.txt
   curl -s  https://www.pixelclip.tech/sitemap.xml
   curl -s  https://www.pixelclip.tech/.well-known/security.txt
   ```

   The CSP can block a feature if a new tool needs another domain. Open the
   browser console and check for "Content Security Policy" messages after each
   release. Add the exact origin to `vercel.json` (and `server.mjs` for Render)
   only when you trust that origin.

## 5. Render steps (video library server, if used)

1. Turn on 2FA for the Render account.
2. Set `MEDIA_UPLOAD_KEY` in the service environment variables. Without it,
   `api/videos.js` allows uploads and deletes without a key.
3. Do not make the service public more than needed. Use a private service and a
   secret header from the site if you can.
4. Redeploy after you set the key.

## 6. Connected platform keys

Rotate these where you created them, and keep the allowed origins/redirects
tight:

- Twitch Developer Console: <https://dev.twitch.tv/console/apps> — check the
  OAuth Redirect URL and the Extension Testing Base URI
  (`https://www.pixelclip.tech/ext/`). Rotate the Client Secret if exposed.
- Google Cloud OAuth: <https://console.cloud.google.com/apis/credentials> —
  restrict "Authorized JavaScript origins" to `https://www.pixelclip.tech`.
- Meta for Developers: <https://developers.facebook.com/apps/> — rotate the App
  Secret, check Valid OAuth Redirect URIs, and remove unused permissions.
- Kick Developers: check your app's Redirect URL and rotate the Client Secret.
- Supabase (if used): <https://supabase.com/dashboard> — check row level
  security (RLS) on every table; the service role key must never be a `VITE_*`
  variable.

## 7. Ongoing routine (weekly, about 15 minutes)

1. Open GitHub Security → Dependabot alerts and Code scanning alerts.
2. Review Dependabot pull requests; run `npm test` and `npm run build`; merge.
3. Check Vercel → Firewall and logs for a jump in 4xx/5xx or 429 errors.
4. Check Twitch, Meta, Google, and Kick developer emails for unusual activity.
5. Keep one offline backup of the repository and legal page copies.

## 8. If a key or account leaks

1. Rotate the key or password first at the provider.
2. Revoke active sessions and tokens.
3. Read the logs (GitHub audit log, Vercel logs, provider logs) and write down
   what was exposed and when.
4. Remove the leaked value from the repository history if it was committed
   (changing it in a new commit is not enough). GitHub secret scanning push
   protection stops the next one.
5. Notify users and authorities if the law requires it (for example, personal
   data breach rules in your state or the EU).

## 9. Further reading

- OWASP Top 10: <https://owasp.org/www-project-top-ten/>
- OWASP Cheat Sheet Series: <https://cheatsheetseries.owasp.org/>
- OWASP ASVS: <https://owasp.org/www-project-application-security-verification-standard/>
- GitHub security features: <https://docs.github.com/en/code-security>
- Google web.dev CSP guide: <https://web.dev/articles/csp>
- W3C WCAG 2.2 quick reference: <https://www.w3.org/WAI/WCAG22/quickref/>
