# Security policy for PixelClip

PixelClip is the site at <https://www.pixelclip.tech/>. This repository also
holds the Twitch Extension `pixelclip-boost.zip` under `twitch-extension/`.

## Report a security problem

Open an issue at
<https://github.com/pixelqrypt/social-command-center/issues> with a short
description and the page or route you tested. Do **not** include passwords,
tokens, API keys, or other private data in a public issue.

If the problem is sensitive, use GitHub private vulnerability reporting on the
repository (Security → Report a vulnerability) when it is turned on. Never test
on another person's account, do not change data, and do not run denial of
service tests.

We try to answer within 3 business days and will say what we found. We do not
offer a paid bug bounty.

## Safe harbor

If you follow this policy, we will not ask a platform or authority to act
against you for your research. This does not cover tests on systems you do not
own or have permission to use.

## What is in scope

- <https://www.pixelclip.tech/>
- `/api/*` routes of the site
- The static files in `twitch-extension/src/`
- Secrets or keys committed to this repository

Public reports are not a substitute for fixing a live problem. If a key is
exposed, rotate it first, then tell us.
