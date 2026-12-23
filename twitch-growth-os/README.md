# PixelClip

Chat-driven clip intelligence, in-browser auto-clipping and stream operations for Twitch, Kick
and YouTube. Live chat becomes a signal timeline scored across five text dimensions (hype, mood,
curiosity and community spread), the biggest spikes become clip candidates, a QUBO picks the best
non-overlapping set (QAOA-solved in the browser), and each pick is captioned from what the room
actually said. Clip studio rebuilds plans and captions automatically from each Signals analysis. **AutoClip** then cuts, reframes and renders those moments to real
MP4s on your machine, and can post them — YouTube directly, everything else through a relay you
control.

Clips can also be asked for out loud. The Live tab listens for **clip this**, **clipea esto**,
**clipe isso**, **剪这段** and whatever else you type into its keyword box, and cuts the seconds
before the word. AutoClip finds the same words in a pasted transcript. Everything the recogniser
can do — and cannot — is written down in the Live clipping section below.

Design doc: [`docs/superpowers/specs/2026-07-26-twitch-growth-os-design.md`](docs/superpowers/specs/2026-07-26-twitch-growth-os-design.md)

## What actually works

| Surface        | Real behaviour                                                                                                                    |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **Live**       | Session lifecycle, run-of-show agenda, prompt deck, CTA quick-launch with tracked links, notes, event timeline.                     |
| **Signals**    | Live Twitch IRC capture over WebSocket (no token needed), Kick public recent-chat polling, YouTube live-chat polling (OAuth), chat-log import, z-score detection, five chat dimensions and heuristic viewer-state labels. An all-channels feed watches several Twitch and Kick channels at once, plus your YouTube live chat when signed in (read-only: copy lines, filter, pause). |
| **Sources**    | Add any video URL or local video file, probe duration/dimensions/thumbnail, play it, and seek to any clip timestamp.               |
| **Convert**    | Paste a direct video link or pick a file, turn it into H.264/AAC MP4 in the browser, and optionally keep a copy on the app's server. |
| **Clips**      | Auto-built single and compound clip plans with captions, QUBO build, QAOA statevector solve + exact cross-check, quantum stamp per clip (inclusion score, solver, checksum), one-click Twitch publish for live channels, timestamp deep links, OpenQASM 3 / QUBO JSON / Qiskit Python export. |
| **AutoClip & Publish** | One press finds loud moments and cuts them, with platform presets, burned-in captions, one-click meme lines, generated sound effects and real FFmpeg renders — then posts to the connected accounts. |
| **Live**       | Screen-capture or camera/phone clipping while you play: rolling buffer, loud-moment detection, instant cut, one-button Twitch/YouTube connect. |
| **Community**  | Idea intake, votes, duplicate merge, promotion into the backlog, polls with vote tallies and winners.                              |
| **Funnel**     | CTA library, UTM campaign links attributed to session + prompt, launch history.                                                   |
| **Ops**        | Backlog columns, priority from votes, GitHub issue links, deploy dashboards, session progress.                                     |

Everything is stored in `localStorage` (plus IndexedDB for video files). There is no account,
no server-side database and no telemetry. The one exception is deliberate: a video you upload in
**Convert → step 3** is written to the app server's disk so it can be picked again elsewhere.

## AutoClip: cutting clips in the browser

[AutoClip](https://github.com/zhouxiaoka/autoclip) (MIT) is a Python/Tauri desktop app built on
FFmpeg, Whisper and yt-dlp. That stack cannot run inside a static website, so this app
reimplements the part that matters on top of **ffmpeg.wasm**. The panel opens with a single
**Find moments and cut** button that runs the detection and the renders in one go; the numbered
cards below it are the same steps with every setting exposed, for when you want to change one.

1. **Source.** A local video file (from IndexedDB) or a direct `.mp4`/`.webm` URL. Page links
   such as a YouTube watch page cannot be downloaded by a browser — add the file instead.
2. **Detect.** The audio track is decoded with Web Audio, split into 250 ms frames and scored by
   RMS loudness. The best non-overlapping windows become candidates. This finds loud, energetic
   stretches; it does **not** understand speech, and the UI says so.
3. **Captions.** Paste an `.srt`/`.vtt` (or transcript text). Cues inside each window are
   word-wrapped into an ASS document and burned in with libass. No transcript means no captions
   and no invented titles. The **spoken language** is one stored value shared with the Live tab,
   so Twitch speech and a pasted transcript are described the same way. **Your own translation**
   (one line per subtitle line, or a full `.srt` with the same times) burns under each line in
   smaller text. Nothing is machine-translated.
4. **Look.** Pick one of six caption templates — Impact, Pill, Top hook, Minimal, Neon, Brand —
   each a real libass style (font size scaled to the canvas, outline, box or shadow, placement).
   **Match a screenshot** reads an image on this device, finds its most vivid colour and uses it
   as the Brand/Neon accent, so captions match the channel instead of a preset.
5. **Meme text.** Optional top and bottom lines, drawn as a second libass pass over the whole
   clip: white bold capitals with a black outline, sized to fit the frame and cut with `…`
   rather than running off the edge. Twelve **funny lines** fill both fields in one click and are
   plain editable text afterwards. When captions are on, the caption block moves up so the two
   never overlap. This follows [meme-maker](https://github.com/SudoDEMON/meme-maker) (ISC), which
   draws top/bottom captions before the crop; here the same idea is an ASS overlay.
6. **Sound effect.** Optional: Boom, Impact, Ding, Pop, Whoosh, Horn or Drum roll, with a volume
   slider. Each one is **synthesised in this file as a WAV** (`src/lib/autoclip/sound.ts`) — no
   sound file is downloaded and no one else's recording is used — then mixed under the clip's own
   audio at its start by the same ffmpeg pass. If the mix fails, the clip still renders with its
   original audio and the panel says the effect was skipped.
7. **Render.** ffmpeg.wasm cuts the window, scales it to **fit** the chosen aspect
   (1080×1920, 1920×1080 or 1080×1080) and fills the short side with a blurred copy of the same
   frame, so a 16:9 capture in a 9:16 clip keeps everybody who was on screen. Centre-cropping
   still exists (`framing: 'fill'`) but it is no longer the default, because it cut people off
   at the edges. It then encodes H.264/AAC and returns an MP4 you can download.
   Rendering is single-threaded WASM, so a 30 s clip takes tens of seconds; nothing is uploaded.
   Live cuts render at 720×1280 and 30 fps instead of full 1080×1920, which is most of the
   reason a live cut now lands instead of hitting its deadline; the platforms re-encode anyway.

The first render downloads the FFmpeg core (~32 MB) from unpkg; the loader and its worker are
bundled with the app. On the **Live** tab that download starts as soon as the tab opens, so the
first cut does not have to pay for it. Rendering runs on the device, so a phone or a low-power
laptop will be slow.

**A YouTube link is not a source.** YouTube serves no CORS headers and its terms do not allow
ripping, so the app cannot fetch a watch page — the **Convert** tab states this plainly and turns
a video file you own into MP4 instead (FFmpeg WebAssembly, on the device), then adds it to Sources.
A **direct** `.mp4`/`.webm` link from storage that allows browser downloads is fetched and
converted the same way; page links (YouTube, Twitch) never are.
It cannot fetch a watch page — and it does not train anything: detection is a
loudness heuristic, not a model. To clip an episode you either own or are allowed to use, export
the MP4 (YouTube Studio → Download for your own uploads) and drop it into Sources. Templates,
captions and posting then apply to it normally.

## Live clipping: cutting clips while you play

The **Live** tab records a screen, app window or your camera/phone, keeps a rolling buffer on the
device, and cuts a clip when the captured audio gets loud. It is the same loudness rule AutoClip
uses on a file, running while the stream is still going.

1. **Capture.** Three screen buttons choose which tab the browser's picker opens on: **Entire
   screen** (`displaySurface: monitor`), **Browser window** (`browser`) and **App window**
   (`window`). They are hints — the picker always shows the full list. To clip an OBS scene, pick
   the OBS preview or a projector window under **App window**. **Camera / phone** uses
   `getUserMedia` with the device's own camera and microphone (front/back choice), so opening
   pixelclip.tech on a phone records with that phone's camera — no app or pair code, and the video
   stays on that phone. iPhone Safari records MP4; the uncut fallback keeps the right extension.
   A phone browser has no screen capture, so use Camera / phone there. A camera records only while
   the page stays open and in front. Turn on **Share audio** or **Share system audio** when it is
   offered for a screen capture. The page asks Chromium
   browsers, Opera included, for screen and window audio (`systemAudio: "include"` and
   `windowAudio: "system"`), but the browser still decides what it offers: Opera gives audio for a
   shared tab, and for a window or whole screen only when its picker shows the tick box. When no
   audio arrives the panel offers **Use my microphone**, which both detects loud moments and is
   mixed into the recording, so the clip is not silent. **Add my microphone too** mixes your
   microphone with shared video audio in one clip instead of replacing it.
2. **Cut.** **Auto** opens a moment when the level rises 9 dB above the median of the last 30 s
   and closes it after 1.5 s back near that baseline, keeping 8 s of lead-in and 2 s of tail.
   **Manual** cuts only when you press **Clip the last 30 s**. Length is 15/30/45/60 s.
3. **Say the word.** The **Say the word** card listens through the browser's own speech
   recognition (`SpeechRecognition` / `webkitSpeechRecognition`, nothing shipped by this app)
   and cuts on the first configured phrase it hears, in either mode, at most once every 10 s.
   The default list covers English (*clip this*, *clip it*, *start clipping*, *clippers*),
   Spanish (*clipea esto*, *cliperos*, *corta el clip*), Portuguese (*clipe isso*, *corta o clipe*)
   and Chinese (剪这段, 切片, 剪辑). The box is editable, so any word or phrase a creator wants —
   including one they invent — works; the list is shared with AutoClip. A hit keeps 20 s before
   the word and 3 s after it. The recogniser listens to the **microphone**, so it hears the
   creator and whatever the speakers play; it cannot listen to the captured tab directly, and the
   panel says so. Chrome and Edge expose it, some Chromium builds (Opera among them) do not — when
   it is missing the card says that instead of pretending to listen.
4. **Keep.** Each clip appears with a player, **Download**, and **Add to Sources**, so AutoClip,
   Clips and the rest of the app can use it. Meme text and the caption look come from the
   AutoClip settings, so the two tabs stay in step.

The recording is one segment: chunk 0 carries the WebM header, so dropping it would make the
rest undecodable. The buffer therefore rotates only while the stream is quiet (after 45 s, or
forced at 90 s), which keeps a moment from being split across two recordings and keeps the blob
handed to the wasm encoder small.

The first cut downloads the 32 MB video engine once and reuses it afterwards; loading is capped at
3 minutes, and a cut is capped at 90 s–6 min depending on clip length. When either cap is hit the
clip is not lost: the panel reports it and saves the uncut WebM with a note, so “Cutting…” can
never sit there forever. The card shows which stage it is on — loading the engine, preparing,
encoding — with a running second count.

**AutoClip and spoken words.** A video file alone cannot be searched for speech: the browser has
no way to transcribe it, and AutoClip's file detection is loudness only. With a transcript pasted
into step 5 (`.srt`, `.vtt` or timed lines), **Find spoken words** turns every line containing one
of the keywords into a candidate, and a normal run of **Detect** merges those with the loudness
peaks instead of duplicating them.

**Leaving the tab.** Recording keeps running when the tab is in the background — switching to the
game is the normal case, not a special one. Loudness sampling, buffer rotation and the elapsed
timer are driven by the recorder's own one-second chunks (and a worker timer), not only by
`setInterval`, which browsers clamp to about once a minute in a hidden tab. The screen is held
awake with the Screen Wake Lock API while capturing, so a sleeping display cannot freeze the
share, and the lock is re-taken when the tab comes back. Speech recognition, which stops itself
on silence, is re-opened on the same heartbeat instead of waiting on a throttled timer. Only
**Stop**, closing the page, or the browser's own “Stop sharing” ends a capture.

The panel is never unmounted when you switch to another tab inside PixelClip. Radix Tabs normally
throws an inactive panel away, which stopped the recorder and lost the clips, so the Live panel is
`forceMount`ed and only hidden with a `data-state` rule. Finished clips are written to IndexedDB
(newest 12, `src/lib/live/clip-store.ts`) as they are cut, so they are still listed after Stop and
after a reload; a restored clip loads its bytes only when you press Play, Download or Add to
Sources.

**Seeing clips as they are made.** A loud moment, a spoken trigger or the button queues a cut the
instant it happens: the entry appears at the top of “Your clips” straight away, with its stage and
progress, and its bytes are snapshotted at that moment so a buffer rotation cannot lose it. Cuts
run one at a time — finishing one starts the next, and a cut that fails moves on instead of
blocking the queue. Three cuts may wait behind the running one; a further moment stays in “Loud
moments found” with its Clip button, and the toast says the queue is full. Nothing is encoded in
parallel, because two wasm encodes at once is what makes a laptop stutter.

**A cut can never hang.** The 32 MB wasm engine is downloaded when the Live tab opens; the card
says *loading*, *ready* or *could not load* (with a retry button), so a blocker or flaky line is
named instead of turning into a silent wait. A cut's deadline is the render's own budget — it
grows with the clip length, with 15 s of slack on top — rather than the fixed 100 s that used to
fire in the middle of a cut that was still encoding. The cutting card carries **Give me the file
now**: either route hands over the recording captured at detection as an uncut WebM with a note,
saved to the device, and the queue moves on. The card also names the stage and the elapsed
seconds.

Stated plainly: the page has to stay open (a background tab is fine), the recording buffer is
memory only until a clip is cut, and a browser cannot download a Twitch/YouTube/Kick stream URL —
screen sharing is the supported route. Loudness is not understanding, so a quiet-but-funny moment
is not found automatically: press the button, or say the word.

## Publishing: what can actually post

| Platform | Transport | What it needs |
| -------- | --------- | ------------- |
| YouTube / Shorts | **Direct from this tab** | OAuth token with `youtube.upload` (Connect YouTube in AutoClip & Publish). |
| TikTok | Relay | Content Posting API app, audited by TikTok. |
| Instagram Reels | Relay | Business/Creator account, Graph API token. |
| X | Relay | API v2 access with media upload. |
| Facebook | Relay | Page + Graph token with publish rights. |
| LinkedIn | Relay | App with `w_member_social`. |

**AutoClip & Publish** is one tab, numbered top to bottom: **1** connect and choose where clips go,
**2** pick a recording and press **Find moments and cut**, **3** detection settings, **4** caption
look, **5** funny line and sound, **6** subtitles, language and translation, then the clips the
**Live** panel finished.
Setting an account up once covers both kinds of clip. There is no second tab and no duplicate
connect list: the global connect bar is hidden on **Live** and **AutoClip & Publish**, because each
of those pages already carries its own connect card at the top.

**Connect** is a row of buttons. **Connect YouTube** is a real one-click sign-in (Google's own
token flow, `youtube.upload`, nothing secret in the page). The other buttons open that network's
site so you can create the app credentials. Those platforms reject a browser upload, so this
site's own posting service at `/api/social` sends them; nobody pastes an endpoint. The app never
ships platform secrets and never shows a destination as ready when it is not: the card repeats
what `GET /api/social` reports about its own credentials.

**Send to** chooses the destinations; **Auto-send finished clips** queues each clip that finishes,
from either the file clipper or the Live panel. It is off until you turn it on. Posts are spaced:
the first goes at once and each later clip waits the gap you set (20 minutes by default), with a
limit of clips per day (six by default, which matches YouTube's upload quota). The card shows how
many are used today and when the next clip may go. A clip over the day's limit is not sent; the
app says so instead of posting a burst the platform would refuse.

Before each send, a check reads the clip's real length, frame size, file size and words, and
compares them with what each destination documents: YouTube Shorts takes up to 3 minutes and must
be square or vertical, Instagram Reels takes 3 to 60 seconds at 9:16, Facebook takes any length. The
clipper cuts every clip to 60 seconds or less, so one file works on every destination: Meta must
process an Instagram upload before it publishes, and the relay can only wait about a minute for
that. A destination that cannot take the file is skipped with the number that refuses it, and a
clip no destination can take is held, so it does not spend one of the day's posts. The same check
spots a clip whose title or file matches a recent post, because a repeat looks like reused content.
It cannot hear the music or know who recorded the stream; it says so, and it does not guess.

A destination marked *not set up* cannot be added at all — pressing **Add** says what is missing
instead of failing later — and a selection saved before it was set up shows a **Stop sending
there** button. Under each clip, a failed platform now prints the reason it gave, not just the
word *failed*. The send runs in the open tab: nothing is queued on a server, so a closed or
sleeping PixelClip sends nothing. The same clips also appear in the **Clips** tab, so a clip that
was never sent is still there to play, download or send later.

### Relay contract

```
POST <endpoint>            multipart/form-data, CORS from this origin required
  platforms   JSON string[]            e.g. ["tiktok","instagram","x"]
  metadata    JSON ClipMetadata        { title, description, tags, privacy, categoryId }
  fileName    string                   e.g. clip-01-1m0s.mp4
  file        the video (last part)
  Authorization: Bearer <token>        when a token is configured

200 → {"results":[{"platform":"tiktok","ok":true,"id":"…","url":"…","message":"…"}]}
non-2xx → the error text is shown to the user; platforms missing from `results` are failures
```

## The quantum part, precisely

Clip selection is a real optimisation problem, not a decorative badge:

1. **QUBO.** One binary variable per candidate moment. The objective rewards signal
   strength, penalises overlapping clips, caps the number published (`maxClips`) and adds a
   small bonus for adjacent moments so they get woven into a compound clip.
2. **QAOA.** A statevector simulator runs `p` layers of `RZ`/`RZZ` cost rotations and `RX`
   mixers, with `gamma`/`beta` chosen by a grid search on the expected energy. Up to 14
   variables.
3. **Exact cross-check.** For `n ≤ 16` the optimiser also brute-forces every subset, and the
   app reports the better of the two. You never get a worse plan than a laptop could find.
4. **Qiskit hand-off.** The same problem exports as **OpenQASM 3** (with the chosen angles
   baked in), as **QUBO JSON** for `qiskit-optimization`, and as a standalone **Qiskit Python
   script** (`pixelclip-qaoa.py`). The script runs the exact circuit locally with `qiskit-aer`, or
   on IBM Quantum when the operator supplies their own `QISKIT_IBM_TOKEN` and instance CRN.

5. **Quantum dimension and clip stamps.** Every detected moment is also a variable in the
   selection QUBO. The QAOA state's inclusion probability (P(bit = 1)) is stored as the moment's
   **quantum score**, and every clip plan copies it into a **quantum stamp** (mean score, solver,
   qubits, layers, energy, exact optimum, measured bitstring, short FNV-1a checksum). Copy a
   single clip stamp or download all of them as `quantum-stamps.json`; the Markdown plan and
   JSON plan include them too.

No quantum hardware and no IBM account are called by the site itself — that is not possible from
a static site without credentials, and the UI says so where the numbers are shown. Viewer-state
labels ("hyped", "curious", "supportive", "critical", "steady") are heuristics from the five chat
dimensions, not an AI model. Quantum scores come from the browser statevector run; they are a
ranking signal and a record of the solver, not a forecast of views.

## What it deliberately does not do

- **It does not understand the audio.** AutoClip detection is loudness, not speech recognition,
  and the chat analysis reads text only. No audio transcription is bundled: bring an `.srt`.
- **It does not download YouTube or Twitch pages.** The browser cannot; add the file.
- **It does not predict Twitch's, Kick's or YouTube's algorithm.** The "momentum" score is a
  heuristic over chat velocity, audience breadth, emote variety, sentiment intensity and the five
  text dimensions. It is a shortlist, not a forecast.
- **It does not use an AI model for chat or clip choice.** Chat dimensions use a fixed word list
  and counters; clip choice is QUBO/QAOA math. The only on-device model is Whisper speech-to-text
  in AutoClip & Publish.
- **It does not capture old Kick chat as live.** Kick capture polls kick.com's public
  recent-messages endpoint and keeps only messages that arrive after Start; no sign-in is needed.
- **It does not invent chat or captions.** Every moment, quote and caption traces back to real
  captured messages or your transcript. Empty states stay empty.
- **It does not post without a button press**, and it cannot post to a platform whose API
  rejects browser uploads unless a relay is configured.
- **Twitch clip creation is live-only.** Twitch's API clips the broadcast at the moment it is
  called, so "Publish all to Twitch" makes clips of the live moment, not timestamps from an hour
  ago. YouTube has no public clip/trim API, so YouTube plans link to the exact second and to Studio
  instead. A compound plan is a cut list with timestamps and caption for your editor.

## Quick start

```bash
npm install
npm run dev      # http://localhost:5173, includes the /api/twitch and /api/youtube dev proxies
npm run build    # tsc && vite build -> dist/
npm test         # vitest
```

Two optional variables turn on one-click sign-in; without them the app still runs, and each card
shows what is missing instead of failing quietly.

## Connecting Twitch and YouTube

Both connections are one click, and every visitor signs in as themselves. The site needs one
public Client ID per provider — never a secret — so you never prepare credentials for a
customer, and nothing is shared between accounts.

| Variable                | Turns on                                     | Where it comes from                                                    |
| ----------------------- | -------------------------------------------- | ---------------------------------------------------------------------- |
| `VITE_TWITCH_CLIENT_ID` | Top of page → **Sign in with Twitch**         | <https://dev.twitch.tv/console/apps> → your app → Client ID             |
| `VITE_GOOGLE_CLIENT_ID` | Top of page → **Connect YouTube** (Google)    | Google Cloud → Credentials → OAuth client (Web application) → Client ID |

Set both in Vercel → Settings → Environment Variables and redeploy. They are compiled into the
bundle, which is safe: a Client ID is public. No client secret is used anywhere.

The **Sign in** bar sits under the title on every tab, so the Google button is on screen the
moment the site opens. While the Vercel variable is missing it reads **Turn on Google sign-in**
and, once opened, offers a one-time field for the Client ID: saving it switches sign-in on in
that browser immediately, without a redeploy. That value is kept in that browser only.

**Twitch.** Create an app in the Twitch developer console, add this site's root URL as an OAuth
Redirect URL (`https://<your-domain>/`, plus `http://localhost:5173/` for local work), and copy
its Client ID. Sign-in uses Twitch's implicit grant (`response_type=token`): the visitor
approves `clips:edit`, `chat:read` and `channel:read:videos` in Twitch's own window, and the
token comes back in the URL fragment, which this page reads and strips. Nothing is stored on a
server.

Live chat capture still works anonymously, with no Client ID and no sign-in: in the **Connect your
channels** card at the top of the page, type a channel login and press **Connect**, then start
capture on **Signals**. That channel-only connection reads chat; VOD listing and clip creation
need the Twitch sign-in above.

**YouTube.** In Google Cloud, enable **YouTube Data API v3**, configure the OAuth consent screen
with `youtube.readonly` and `youtube.upload`, and create an OAuth client of type **Web
application** with the site's origin under **Authorized JavaScript origins**. Sign-in uses Google
Identity Services' token model: no secret, no redirect URI, and the token lasts about an hour —
the card shows when it expires and offers Reconnect. Google shows an “unverified app” warning to
accounts outside your test users until the consent screen passes verification. Google never
allows live chat with an API key alone, so an API key is offered only as a metadata fallback
under **Advanced**.

A token you already own still works: both cards keep a collapsed **Advanced** section for pasting
one by hand. Tokens live in this browser's `localStorage` and are sent per request to this site's
own `/api/twitch` and `/api/youtube` proxies, because Twitch does not send CORS headers and
googleapis.com would otherwise see the key in a third-party URL. Use **Disconnect** on a shared
machine.

## Adding video sources

**Sources** accepts YouTube, Twitch VOD/clip, Vimeo, direct video URLs, any other page (link
only) and local files (stored in IndexedDB, never uploaded). **AutoClip** can only render from
sources it can read bytes for: local files and direct video URLs.

Adding a file has three routes: the **Choose file** picker, **drag and drop**, or **paste**
(Ctrl/⌘+V) anywhere on the page — the last two work even when a preview frame suppresses the
system file dialog, which is what the in-panel preview does. Expiring, IP-signed CDN links such
as `googlevideo.com/videoplayback` cannot be played or clipped here; export the file instead.

## Uploading a video to the server (Convert → step 3)

Conversion always happens in the tab with FFmpeg WebAssembly. Step 3 additionally stores an
uploaded MP4 on the app's own Node server, so the file can be picked again on another device or by
someone you send the link to. The server never transcodes: it streams the body to disk and hands
the bytes back with `Range` support.

That backend is `server.mjs` + `api/videos.js` (`npm start`), which needs a long-lived process with
a disk — the Render web service — not a Vercel function, whose request body is capped at a few
megabytes and which has no writable storage that outlives the request. On Vercel the endpoint
answers `501` and says exactly that.

| Endpoint                  | What it does                                                                  |
| ------------------------- | ----------------------------------------------------------------------------- |
| `GET /api/videos`         | list stored videos (`id`, `name`, `size`, `type`, `addedAt`, `url`)            |
| `GET /api/videos?id=…`    | the file; `206` for `Range` requests, `&download=1` sends it as an attachment   |
| `POST /api/videos`        | the raw file as the body, with `Content-Type: video/*` and `X-Filename`        |
| `DELETE /api/videos?id=…` | remove one file                                                               |

| Variable             | Default       | Meaning                                                          |
| -------------------- | ------------- | ---------------------------------------------------------------- |
| `MEDIA_DIR`          | `./var/media` | where uploads are written                                        |
| `MEDIA_MAX_BYTES`    | `1073741824`  | largest accepted upload (1 GiB)                                  |
| `MEDIA_UPLOAD_KEY`   | unset (open)  | when set, `POST`/`DELETE` must send `X-Upload-Key: <value>`       |
| `VITE_MEDIA_API_URL` | Render URL    | where the page finds the server; `same-origin` uses the page's host |

Stored files sit behind unguessable UUID links, but they are **not private**: anyone with a link
can download one. The disk is ephemeral too — a redeploy or restart clears uploads — and the card
says both. Set `MEDIA_UPLOAD_KEY` on the server if uploads must require a key, and
`VITE_MEDIA_API_URL` if the backend moves to another host.

## Architecture

```
api/twitch.js                     Vercel function: allowlisted Helix proxy, no stored secrets
api/youtube.js                    Vercel function: allowlisted YouTube Data API proxy
api/videos.js                     Node server: video upload store, streamed to disk, Range support
server.mjs                        Long-lived Node server (Render): dist + /api handlers
src/lib/media/serverVideos.ts     Client for the upload store: list, upload, read back, remove
src/lib/media/convert.ts          File -> H.264/AAC MP4 with ffmpeg.wasm, on the device
src/lib/twitch/helix.ts           Typed Helix client (users, streams, videos, clips, validate)
src/lib/twitch/chat.ts            IRCv3 WebSocket client, tags, reconnect with backoff
src/lib/youtube/api.ts            YouTube client: videos, liveBroadcasts, liveChatMessages
src/lib/sources/url.ts            Link parsing, timestamp deep links, embed URLs
src/lib/sources/probe.ts          Duration/dimensions/thumbnail probing for URLs and files
src/lib/sources/db.ts             IndexedDB blob store for local video files
src/lib/autoclip/types.ts         Shared autoclipper vocabulary, platform export presets
src/lib/autoclip/detect.ts        Loudness profile, window scoring, audio decoding
src/lib/autoclip/transcript.ts    SRT/VTT parsing, caption text, ASS documents for libass
src/lib/autoclip/ffmpeg.ts        ffmpeg.wasm loader, filter graph, render + progress
src/lib/autoclip/templates.ts     Six libass caption templates, ASS colours, accent handling
src/lib/autoclip/meme.ts          Classic top/bottom meme text, auto-fit sizes, ASS overlay
src/lib/autoclip/meme-presets.ts  Twelve one-click funny lines for the top/bottom fields
src/lib/autoclip/sound.ts         Sound effects synthesised to a WAV, mixed in by ffmpeg
src/components/twitch/studio/Studio.tsx  Merged AutoClip + Publish tab (targets, clips, live clips)
src/components/twitch/publish/PublishTargets.tsx  One-click connect, destinations, relay, auto-send
src/components/twitch/publish/AutoSendBoard.tsx   The clip being cut/sent: video, progress, each answer
src/lib/publish/activity.ts       Live auto-send state + the clip preview kept in memory
src/lib/publish/learn.ts          Learned order, pause and slot pick from real platform answers
src/lib/publish/limits.ts         Platform daily caps + the ledger that keeps auto-send under them
src/lib/autoclip/palette.ts       Accent extraction from a screenshot (vivid-colour histogram)
src/lib/autoclip/plan.ts          Candidates + cues -> jobs, metadata, file names
src/lib/autoclip/window.ts        Time bar: best moments inside a chosen slice
src/lib/autoclip/translate.ts     Built-in browser translator: lines in, lines out
src/lib/autoclip/transcribe.ts    On-device Whisper: a file's speech to timed .srt lines
src/lib/live/detect.ts            Loud-moment detector for live capture (baseline + threshold)
src/lib/live/segment.ts           Recording segment offsets, rotation rule, timers
src/components/twitch/live/LiveClipper.tsx  Live panel: capture, buffer, auto-cut, clips
src/lib/publish/platforms.ts      What each network needs, and how it is reached
src/lib/publish/youtube.ts        Resumable upload, byte progress, Google error messages
src/lib/cloud/client.ts           Env-gated Supabase client (app runs without it)
src/lib/cloud/rows.ts             Workspace <-> Postgres row mapping, no credentials
src/lib/cloud/sync.ts             Magic-link sign-in, push, pull, local install
supabase/migrations/0001_tgos_cloud.sql  Tables, updated_at triggers, owner-only RLS
src/lib/publish/relay.ts          Relay clients: URL mode for this site, multipart for others
src/lib/publish/blob.ts           Clip -> Vercel Blob upload, so the relay gets a public URL
api/social.js                     The relay: Facebook Page video, Instagram Reels, status
api/blob-upload.js                Issues the Blob upload key to a caller holding the relay token
src/lib/signals/analyze.ts        Bucketing, median/MAD z-score, peak + moment detection
src/lib/signals/dimensions.ts     Five chat dimensions and viewer-state labels (heuristics)
src/lib/quantum/dimension.ts      Quantum dimension: per-moment QAOA inclusion scores, QUBO weights
src/lib/clips/quantumStamp.ts     Clip quantum stamp certificate (copy / download JSON)
src/lib/signals/sentiment.ts      Explicit lexicon scorer (words + Twitch emotes)
src/lib/kick/chat.ts              Kick public chat reader (polling, emote parsing, fallback helper)
src/lib/signals/chatLog.ts        Chat-log import (timestamped, plain, JSON)
src/lib/quantum/qubo.ts           QUBO construction, energy, Ising transform, Qiskit JSON
src/lib/quantum/qaoa.ts           Statevector QAOA, exact solver, classical fallback
src/lib/quantum/qasm.ts           OpenQASM 3 export
src/lib/quantum/qiskit.ts         Standalone Qiskit / IBM Quantum Python script export
src/lib/clips/caption.ts          Deterministic caption/title/hashtag synthesis
src/lib/clips/compose.ts          Selection -> single/compound clip plans, Markdown/JSON
src/lib/growth/state.ts           Local-first sessions, CTAs, ideas, polls, backlog
src/lib/growth/funnel.ts          UTM link builder and launch summaries
src/hooks/use-signal-engine.ts    Capture session (Twitch IRC, Kick or YouTube polling) that survives tab switches
```

### Storage keys

`tgos.sessions.v1`, `tgos.active-session.v1`, `tgos.ctas.v1`, `tgos.ideas.v1`,
`tgos.polls.v1`, `tgos.backlog.v1`, `tgos.twitch.v1`, `tgos.youtube.v1`, `tgos.sources.v1`,
`tgos.active-source.v1`, `tgos.autoclip.template.v1`, `tgos.autoclip.accent.v1`,
`tgos.autoclip.translation.v1` (your own translation lines), `tgos.autoclip.target-lang.v1`
(the language the built-in translator writes in), `tgos.autoclip.meme-top.v1`,
`tgos.autoclip.meme-bottom.v1`, `tgos.autoclip.sound.v1`,
`tgos.autoclip.sound-volume.v1`, `tgos.live.clips.v1`,
`tgos.publish.auto.v1` (the merged tab's destinations, privacy, relay and auto-send switch),
`tgos.publish.results.v1` (what was sent, per clip), `tgos.publish.activity.v1` (the live
progress card: stage, percent, each destination's answer, newest six clips),
`tgos.publish.learn.v1` (the answers smart auto-send learns from: platform, accepted or
refused, time and clip length; 30 days), `tgos.publish.posts.v1` (posts each platform
accepted, so its own daily cap is never run over). Video blobs live in
the `tgos-video-files` IndexedDB database; the progress card's video preview is memory only, so it
shows for a clip this page still holds and says so after a reload.

Swapping `useLocalStorage` for a hosted database is the whole migration path: the state
shape already matches the design doc's tables.

### `/api/twitch` contract

| Method | Query                    | Headers                          | Result           |
| ------ | ------------------------ | -------------------------------- | ---------------- |
| GET    | `path=/users&login=…`     | `Client-Id`, `Authorization`     | Helix JSON       |
| GET    | `path=/validate`          | `Authorization`                  | Helix JSON       |
| POST   | `path=/clips&broadcaster_id=…` | `Client-Id`, `Authorization` | Helix JSON |

Allowlisted paths only: `/users`, `/streams`, `/videos`, `/clips`, `/channels`, `/validate`.
The proxy never sees a caller-supplied host.

### `/api/youtube` contract

| Method | Query                                                    | Headers                        | Result             |
| ------ | -------------------------------------------------------- | ------------------------------ | ------------------ |
| GET    | `path=/videos&part=snippet&id=…`                           | `?key=` or `Authorization`     | YouTube JSON       |
| GET    | `path=/liveBroadcasts&part=snippet,status&mine=true`       | `Authorization: Bearer …`      | YouTube JSON       |
| GET    | `path=/liveChatMessages&liveChatId=…&pageToken=…`          | `Authorization: Bearer …`      | YouTube JSON       |

Allowlisted paths: `/videos`, `/liveBroadcasts`, `/liveChatMessages`, `/channels`, `/search`.
Uploads do not use this proxy: the browser talks to `googleapis.com` directly so the video never
passes through the site's own function.

## Deploying

**Vercel (the site).** Import the repository, set **Root Directory** to this folder, and keep the
detected **Vite** preset. `vercel.json` pins the rest: `npm ci` → `npm run build`, output `dist`,
the two functions under `api/` (1 GB, 30 s), the SPA fallback and cache headers.

- The only environment variables are the two public Client IDs above. Both functions take the
  caller's own token per request and store nothing, so there is no secret to configure and
  nothing to leak.
- The SPA fallback excludes `/api/*`: `/((?!api/).*)` → `/index.html`, so a missing route still
  lands on the app while `/api/twitch` and `/api/youtube` reach their functions.
- After the first deploy, check the two things that are easy to get wrong:
  `curl -sI https://<domain>/api/twitch?path=/users` must return `401` with a JSON body (not the
  HTML shell), and `curl -s https://<domain>/` must return the app shell. Then add the custom
  domain and point `pixelclip.tech` at it.
- ffmpeg.wasm loads its ~32 MB core from unpkg at render time, so rendering needs ordinary
  outbound HTTPS from the visitor's browser. Nothing about clipping runs on Vercel, so function
  size and duration limits do not apply to it.

**Supabase (accounts and the cloud copy).** Optional; the app is fully local without it.

1. Create a project, open **SQL Editor** and run `supabase/migrations/0001_tgos_cloud.sql`. That
   creates five tables (`tgos_sessions`, `tgos_ctas`, `tgos_ideas`, `tgos_polls`, `tgos_backlog`),
   the `updated_at` triggers, and owner-only row level security on every one of them.
2. In Vercel add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (Settings → Environment
   Variables) and redeploy. The anon key is public by design: RLS is what protects the rows.
3. In Supabase → **Authentication → URL configuration**, add the site URL and
   `https://<domain>/**` as redirect URLs, or the emailed sign-in link will bounce.
4. Ops → **Cloud workspace**: enter your email, open the link, then **Push** this workspace or
   **Pull** it onto another device. Pull replaces the local workspace wholesale, so push first
   when this device is ahead. Twitch/YouTube tokens and local video files are never uploaded.

**Render (the upload server).** The video library needs a process with a disk, so it runs on a
Render web service: root directory `twitch-growth-os`, build `npm ci --include=dev && npm run
build`, start `npm run start`. That service serves the same SPA and adds `/api/videos`; it
auto-deploys from the branch it is pointed at. Render's disk is ephemeral, so uploads disappear on
a redeploy — attach a persistent disk and set `MEDIA_DIR` to its mount path if they must stay.

**Posting.** YouTube and Facebook/Instagram are per-person: each visitor signs in with Google or
Facebook in this browser, and a clip goes to that person's own channel, Page or Reel. The site
needs only public app ids (`VITE_GOOGLE_CLIENT_ID`, `VITE_FACEBOOK_APP_ID`) and no secret for
either sign-in.

Facebook sign-in is a full-page redirect, not a pop-up: the button sends the whole page to
`facebook.com/v21.0/dialog/oauth` with `response_type=token`, Facebook returns to this page with
the token after the `#`, and the card reads it, tidies the address bar and asks `/api/social`
which Pages that login can post to. Browsers that block script-opened windows (Opera, Firefox)
therefore cannot stop it. The card shows which Meta app id it is using (the site default or one
saved in this browser); **Manage Meta app id** opens the box to paste a different id, and
**Reset Facebook & Instagram in this browser** signs out, forgets the saved id and reloads.

**The posting relay.** Facebook and Instagram fetch the video by URL themselves, so the browser
puts the clip in Vercel Blob first (`/api/blob-upload` issues the key), then `/api/social` gets a
public URL. The relay carries the visitor's own Facebook token, trades it for the Page's token
with `pages_show_list`, and posts as that person's Page. The browser puts the clip
in Vercel Blob first (`/api/blob-upload` issues the key), then `/api/social` gets a public URL,
because a Vercel function refuses a body over 4.5 MB and both networks fetch the video
themselves. The temporary copy is deleted when every destination said yes. Instagram often needs
more than one function's 60 seconds to process a clip. When it is still working at the end of the
wait, the result says so and keeps the upload's container; the studio then asks
`/api/social?instagram=<containerId>` every 20 seconds for up to four minutes. Each of those
calls reads Instagram's status again before it publishes, and asks `media_publish` again if
Instagram answers code 9007 ("Media ID is not available") — that code means the upload is not
ready yet, not that the clip is bad. Code 2207085 is a temporary fault inside Instagram: Meta's
own answer is "try again later", and the clip and the token are fine. The relay keeps the same
container, asks `media_publish` again three times, then says it is Instagram's fault and lets the
studio keep trying that upload for four minutes. The relay publishes the moment Instagram says it
is finished. The clip is never sent twice.

Set these in Vercel → Settings → Environment Variables, then redeploy:

| Variable | Needed for | Where it comes from |
| --- | --- | --- |
| `VITE_FACEBOOK_APP_ID` | Facebook, Instagram sign-in | Meta App dashboard → Settings → Basic → App ID. Public, like the Google id |
| `SOCIAL_RELAY_TOKEN` | the site's own fallback account | Any long random text. Only needed when the site itself posts, with no visitor signed in |
| `FACEBOOK_PAGE_ID` | the fallback account | Meta App dashboard → your Page → Page id |
| `FACEBOOK_PAGE_TOKEN` | the fallback account | A long-lived Page access token with `pages_manage_posts` and `instagram_content_publish` |
| `FACEBOOK_APP_ID` | the Facebook token check | App dashboard → Settings → Basic → App ID |
| `FACEBOOK_APP_SECRET` | the Facebook token check | Same page → App secret. The check reads the token's permissions and still refuses to post |
| `INSTAGRAM_BUSINESS_ID` | the fallback account | Graph API: `GET /{page-id}?fields=instagram_business_account` |
| `BLOB_READ_WRITE_TOKEN` | every post | Added by Vercel when a Blob store is connected to the project |

The Meta app needs `pages_show_list`, `pages_manage_posts`, `instagram_basic` and
`instagram_content_publish`. Outside Development mode each one needs Meta's review before a
stranger can use it; until then only people with a role on the app can sign in.

In the Meta app, Facebook Login → Settings: list `https://www.pixelclip.tech/` and
`https://pixelclip.tech/` under **Valid OAuth redirect URIs**, and turn **Client OAuth Login**
and **Web OAuth Login** on. Facebook sends the person back only to an address on that list.

The app always posts to `/api/social` on the site it is served from, so there is nothing to paste.
`GET /api/social` answers with the exact variable names this deployment still misses; it never
returns a value.

TikTok, X and LinkedIn are not wired: each needs an approved app (TikTok Content Posting audit,
X paid API tier, LinkedIn product access), and the relay says so instead of failing late. Their
names are reserved for that work: `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`, `X_CLIENT_ID`,
`X_CLIENT_SECRET`, `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`.


This workspace has no Vercel token, so deployment is the one step that has to run from your side:
`npx vercel --prod` after `vercel login`, or the dashboard's Git import.

## Tests

`npm test` covers the parts where a bug would silently produce wrong clips:

- flat chat yields no moments, a burst yields one at the right time; sentiment polarity;
  chat-log parsing;
- QUBO penalties, Ising transform equivalence, solver optimality, QASM shape;
- video link parsing, timestamp deep links, embed URLs, ISO-8601 durations;
- SRT/WebVTT parsing, caption windows, ASS output with shifted times and wrapping;
- loudness profile normalisation, non-overlapping window selection, score bounds;
- template ASS output (uppercase, alignment, box vs outline, accent colours, font scaling);
- accent extraction and its grey/empty fallbacks;
- job/metadata/file-name building;
- workspace ↔ Postgres row round-trip, owner stamping, null handling, and a check that no
  credential-shaped key ever appears in a cloud row;
- the publishing relay contract (multipart fields, mixed results, error text).

## Compliance

No fake viewers, no automated clicking, no chat spam. Every sensitive action is a button the
host presses, and the app says plainly when something is a heuristic, needs a relay, or is
impossible in a browser.

## Credits

AutoClip ([zhouxiaoka/autoclip](https://github.com/zhouxiaoka/autoclip), MIT) defines the
auto-clipping workflow this tab follows. This implementation shares no code with it: the
original is Python/Tauri, this one is TypeScript + ffmpeg.wasm.

Meme text ([SudoDEMON/meme-maker](https://github.com/SudoDEMON/meme-maker), ISC) is the model
for the top/bottom overlay: captions drawn with the picture, each line positioned and sized on
its own. That project renders with ffmpeg `drawtext` on the command line; this one builds a
second ASS document so it runs inside ffmpeg.wasm.

Platform presets — Shorts, TikTok, Reels, YouTube, square — follow the way
[clipcutter](https://github.com/pandeymynk/clipcutter),
[auto-video-editor](https://github.com/kiy0ni/auto-video-editor) and
[Prompt2Clip](https://github.com/Jit-Roy/Prompt2Clip) organise their output: pick the platform,
and its canvas and length limits are applied for you.

## License

MIT
