# PixelClip Boost — Twitch Extension console setup

Use this checklist on your Twitch console page:

- Extension: `dp82mlzyxw9cmoiiokpy8s0hzdmomg` (version `0.0.1`)
- Upload file: `twitch-extension/pixelclip-boost.zip` (5 files, no extra files)
- Local-test copy: `https://www.pixelclip.tech/ext/`
- Terms URL: `https://www.pixelclip.tech/ext/terms.html`
- Privacy URL: `https://www.pixelclip.tech/ext/privacy.html`

The site pages above are plain files on pixelclip.tech. They must be live before
you submit. Check them in a browser first.

---

## If Twitch answers "Pending Approval" for rule 4.1 (missing images)

This means the reviewer did not see the images in the Twitch console. The
images in `twitch-extension/assets/` are ready and correct:

| Console field | File | Size |
| --- | --- | --- |
| Logo Image | `assets/logo-100.png` | 100 x 100 PNG |
| Discovery Image | `assets/discovery-300x200.png` | 300 x 200 PNG |
| Screenshot Image | `assets/screenshot-1024x768.png` | 1024 x 768 PNG, real panel render |

The screenshot is a real render of `panel.html` in use. It shows the panel at
320 x 300 with Bits on, four boosts on the meter, the three Bits buttons, and
the status line. It is not a mock channel page. `tools/render_screenshot.mjs`
makes it from the live test copy at `/ext/panel.html`.

The ZIP does not hold these images. You must upload them to the console
fields by hand. If you add an image after the version has moved to Hosted
Test, the reviewer does not see it. Do these steps in order:

1. Open the Extension in the Twitch developer console.
2. Open the **Version Details** tab.
3. Upload all three files above into **Logo Image**, **Discovery Image**, and
   **Screenshot Image**. Check that each field shows the image.
4. Click **Save**.
5. Open the **Status** tab. Move the version back to **Hosted Test**, then
   click **Submit for Review** again. This new review reads the saved images.
6. Keep the Extension active on the review channel for the whole review.

You do not need a new version and you do not need to change the ZIP.

---

## What the Extension does

A panel below the video. On channels that have Bits in Extensions turned on,
viewers use Bits to light the boost meter. Each use needs Twitch's own
confirmation dialog. The boost count is kept by each open panel and starts
again when the page reloads. The panel has no server, no chat, no identity
request, no configuration, no ads, and no external links. It loads only
Twitch's Extension Helper.

### How it is limited to Partner / Affiliate channels

Twitch has no "Partners only" checkbox. The panel reads
`twitch.ext.features.isBitsEnabled`. If that flag is false, the panel shows
"Boost is off on this channel..." and no Bits buttons. Twitch sets the flag to
true only on Partner and Affiliate channels that have Bits on. That keeps the
Bits features active only where Bits can work.

Leave **Streamer Allowlist** empty. If you fill it, only those numeric channel
IDs can install the Extension, and changes after release need a new review.

---

## Before you start

If version 0.0.1 is past **Local Test**, the details and files may be locked.
Use the **Status** tab's back step to move it to **Local Test**. If it is
already **Released**, click **Create New Version** instead. A released version
cannot be edited.

For every picture field, upload the file from `twitch-extension/assets/`.
The Screenshot Image is a real render of the live panel with Bits on and 4
boosts. It shows the actual UI that viewers see below the channel video.

---

## Version Details tab

| Field | What to put |
| --- | --- |
| Name | `PixelClip Boost` (if Twitch says it is taken, try `PixelClip Boost Panel`) |
| Summary | `Viewers use Bits to light the Boost meter on the channel page. Each boost pulses the panel and adds to the session count.` |
| Description | Paste the block below |
| Author Name | Your legal name or business name. Do not leave blank. |
| General Category | `Viewer Engagement` |
| Game Category | Leave blank |
| Logo Image | `assets/logo-100.png` |
| Discovery Image | `assets/discovery-300x200.png` |
| Screenshot Image | `assets/screenshot-1024x768.png` (real render of the panel with Bits on) |
| Taskbar Icon | `assets/taskbar-icon-24x24.png` (only if the field is shown) |
| Author Email | Your email. Click the link in the verification email Twitch sends. Without it, you will miss review and upload emails. |
| Support Email | Your email (optional, but add it) |
| EULA or Terms of Service URL | `https://www.pixelclip.tech/ext/terms.html` |
| Privacy Policy URL | `https://www.pixelclip.tech/ext/privacy.html` |

If the page shows fields for **Image Domains**, **Media Domains**, or **URL
Fetching Domains**, leave them empty. The panel loads no external images,
media, or fetched URLs. It only loads Twitch's own helper script.

Taskbar Icon is for video-component Extensions. If the field is shown, upload
`assets/taskbar-icon-24x24.png`. If the field is hidden, skip it. The panel
does not show this icon.

### Description (paste this)

PixelClip Boost adds a panel below your channel video. Viewers use Bits to
light the boost meter: each exchange pulses the panel and adds one to the
session boost count for everyone who has the panel open. Three amounts are
available: Boost (100 Bits), Super Boost (500 Bits), and Mega Boost (1,000
Bits). Twitch shows its own confirmation dialog for every use.

Boost works on Twitch Partner and Affiliate channels that have Bits in
Extensions turned on. On other channels the panel shows a short note and no
Bits buttons.

The boost count is kept by each open panel and starts again when the page
reloads. Boost is a visual reaction only. It gives no goods, prizes, or money.

No setup is needed. The Extension does not use chat, ask for identity, store
data, or send data to a server. It has no ads or external links.

---

## Capabilities tab

| Field | What to choose |
| --- | --- |
| Request Identity Link | No |
| Chat Capabilities | No |
| Select how you will configure your Extension | `No configuration` |

Leave the other capability fields as they are. The panel reads no channel
configuration.

---

## Asset Hosting tab

| Field | What to put |
| --- | --- |
| Testing Base URI | `https://www.pixelclip.tech/ext/` |
| Type of Extension | `Panel` |
| Viewer Path | `panel.html` |
| Panel Height | `300` |
| Config Path | `config.html` (if the field is still shown with "No configuration") |

Leave all video paths, Live Config Path, and path fields for other Extension
types empty. The Base URI must keep its `/` at the end.

---

## Files tab

Click **Upload Version in Assets** and upload `pixelclip-boost.zip`.

The ZIP has these files at its top level:

- `panel.html`
- `panel.css`
- `panel.js`
- `config.html`
- `config.css`

All scripts are plain, human-readable JavaScript. There are no inline
scripts, no iframes, no audio, and no external requests. `panel.html` and
`config.html` load the Twitch Extension Helper as their first script.

Do not add the legal pages, images, or ZIP itself to this upload. Twitch wants
only the files the Extension front end uses.

---

## Access tab

Leave **Streamer Allowlist** and **Testing Account Allowlist** empty for
launch. Lists use numeric Twitch user IDs, not channel names.

If you want a Partner or Affiliate friend to test before release, first get
their numeric Twitch user ID and add it to **Testing Account Allowlist**.

---

## Monetization tab

1. If you are **not** a Twitch Affiliate or Partner, click **Continue to
   Onboarding** and fill every step:
   - legal entity details (must match your tax details);
   - the Twitch Extensions Developer Agreement;
   - the two tax interviews;
   - financial identity details and a payment method.
   Approval can take up to 2 business days.
2. Set **Bits Support** to **Bits enabled**.
3. Set **Subscription Support** to **No subscription support**.
4. In **Bits Products**, add these three products and click **Save All**:

| Product Name | SKU | Amount (in Bits) | In Development | Broadcast |
| --- | --- | --- | --- | --- |
| `Boost` | `boost100` | `100` | No | Yes |
| `Super Boost` | `boost500` | `500` | No | Yes |
| `Mega Boost` | `boost1000` | `1,000` | No | Yes |

Notes:

- The SKUs must match exactly. They are written into `panel.js`. A saved SKU
  cannot be changed later.
- **Broadcast: Yes** sends each completed boost to every open panel on the
  channel, so the other open panels update their meter too.
- **In Development: No** makes the products show after release. If you test on
  an eligible channel before release and do not want Bits deducted, set it to
  Yes for the test, then set it back to No before release. Products left In
  Development are hidden in production.
- Bits wording rules matter. Keep the suggested names. Do not rename them to
  "cheer", "donate", "support", "buy", or "spend".

---

## Status tab: move to review

1. With all tabs filled, click the next step to **Move to Hosted Test**.
2. Install and activate **PixelClip Boost** on your channel from the Twitch
   Creator Dashboard extension manager (Hosted Test section).
3. Check the panel on your channel page.
   - Your channel is not an Affiliate or Partner channel yet, so the panel
     will show **"Boost is off on this channel..."** with no Bits buttons.
     That is correct, not a bug.
   - To see the Bits buttons, a Partner or Affiliate channel with Bits on must
     activate the Extension. Ask that channel owner for permission and add
     their numeric user ID to **Testing Account Allowlist** so they can test.
4. Back on the Status tab, click **Submit for Review**. Twitch opens a small
   form:
   - **Name of Channel for Review**: the URL path of the review channel, for
     example `yourchannel` (the part after `twitch.tv/` in
     `https://www.twitch.tv/yourchannel`). The version must be active on this
     channel during the whole review. Use a Partner or Affiliate channel that
     has Bits in Extensions turned on, if you can. Your own channel only shows
     the Bits-off note. If you must use your own channel, keep the sentence
     about it in the walkthrough below.
   - **Walkthrough Guide and Change Log**: paste the block below. Replace the
     line `REVIEW CHANNEL: ...` with your channel URL before you paste. The
     `LINKS` list in the block has every page the reviewer may need.
   - Tick the checkbox to confirm you read the Extension Review Guidelines,
     Developer Services Agreement and Community Guidelines.

Review takes about 8–14 days. Keep PixelClip Boost active on the review
channel for the whole review. If Twitch answers **Pending Action**, fix the
points, take the version back to a test state, and resubmit. You do not need
a new version. When you get **Approved**, release the version.

### Walkthrough Guide and Change Log (paste this)

REVIEW CHANNEL: https://www.twitch.tv/yourchannel (replace with your channel.
PixelClip Boost is a panel-only Extension, so the channel does not need to be
live during review. Keep the Extension active on this channel while Twitch
reviews it. If this channel is not a Partner or Affiliate channel with Bits
in Extensions turned on, the panel shows the Bits-off note and no Bits
buttons. That is expected.)

LINKS
- Extension console (Status tab): https://dev.twitch.tv/console/extensions/dp82mlzyxw9cmoiiokpy8s0hzdmomg/0.0.1/status
- Hosted test copy (Testing Base URI): https://www.pixelclip.tech/ext/
- Viewer panel (Viewer Path): https://www.pixelclip.tech/ext/panel.html
- Configuration page (Config Path): https://www.pixelclip.tech/ext/config.html
- Terms of Service: https://www.pixelclip.tech/ext/terms.html
- Privacy Policy: https://www.pixelclip.tech/ext/privacy.html
- Contact and support: https://github.com/pixelqrypt/social-command-center/issues
- Twitch Bits Acceptable Use Policy: https://www.twitch.tv/p/legal/bits-acceptable-use/
- Twitch Terms of Service: https://www.twitch.tv/p/legal/terms-of-service/
- Twitch Privacy Policy: https://www.twitch.tv/p/legal/privacy-policy/

No backend or accounts: PixelClip Boost is static HTML, CSS, and JavaScript
from the uploaded ZIP. The JavaScript is human-readable. It has no backend
service, no external requests, no allowlist URLs, and no accounts. It is a
panel-only Extension. No configuration is needed.

Changelog v0.0.1
- First submission of the Extension.
- Boost panel with three Bits products (boost100, boost500, boost1000), a
  session boost meter, and a Bits-off note for ineligible channels.
- Uses Twitch's Bits dialog and checks twitch.ext.features.isBitsEnabled.

Steps for testing the Extension
1. Install and activate PixelClip Boost on a Twitch Partner or Affiliate
   channel that has Bits in Extensions turned on. No configuration is needed.
2. Open the channel page and find the PixelClip Boost panel below the video.
   It shows the boost meter, the hint "Use Bits to light the boost meter.",
   and three buttons: Boost (Use 100 Bits), Super Boost (Use 500 Bits), and
   Mega Boost (Use 1,000 Bits).
3. Select "Use 100 Bits" on Boost. Twitch's Bits dialog appears. Confirm it.
   The meter pulses, the count goes from 0 to 1, and the status line says
   "Boost added. 1 boost this session."
4. Select another amount, then close or cancel the Twitch dialog. The count
   does not change and the panel says "No boost added."
5. Reload the page. The count starts again at 0. The count is kept per open
   panel and is not stored on a server.
6. Open the channel page on a channel that is not a Partner or Affiliate, or
   where Bits in Extensions is off. The panel shows "Boost is off on this
   channel..." and no Bits buttons.
7. Open the panel in two browsers on the same channel and complete a boost in
   one. The other open panel receives the transaction and updates its count.

Notes for the reviewer
- Bits buttons show only when twitch.ext.features.isBitsEnabled is true
  (Partner or Affiliate channel with Bits on).
- No chat, identity link, data storage, analytics, ads, or external links.
- Products: boost100 = 100 Bits, boost500 = 500 Bits, boost1000 = 1,000 Bits.
  Each is set to broadcast to all open panels.
- If test products are set to In Development, Bits are not deducted in tests.

---

## Paying out: what to expect

- The developer share is 20% of 1 US cent per Bit used, which is $0.20 per
  100 Bits.
- The minimum payout is $100.
- Twitch pays about 45 days after the month ends.
- Payouts need your completed tax and payment details from onboarding.
- Bits only work on Partner and Affiliate channels with Bits on. Your channel
  is not eligible yet, so Bits will not earn on your channel until you become
  an Affiliate.

### Path to Affiliate (all in the same 30 days)

- 25 followers
- Stream for 4 hours
- Stream on 4 different days
- Average of 3 viewers on 4 different days
- Turn on 2FA before onboarding

Track progress at `https://dashboard.twitch.tv/achievements`. Twitch sends
the invite by email and dashboard note. Stats can take up to 48 hours to
update.

---

## If review pushes back

- **Bits not visible**: make sure Bits Support is enabled, the version is
  approved/released, and the product is not In Development. Test on a Partner
  or Affiliate channel with Bits on.
- **No buttons even with Bits on**: check the catalog SKUs are exactly
  `boost100`, `boost500`, and `boost1000`, saved with Save All.
- **Description rejected**: do not use Bits words like cheer, donate, support,
  buy, spend, price, or purchase in the catalog, the Extension, or the
  listing.
- **Screenshot / 4.1 missing images**: upload all three images in **Version
  Details** (`logo-100.png`, `discovery-300x200.png`,
  `screenshot-1024x768.png`), save, then move the version back to **Hosted
  Test** and submit for review again. See the 4.1 section at the top. The
  screenshot is a real render of the live panel, not a mock channel page.
- **Lost approval email**: verify the Author Email link, and make sure Support
  Email is set.
