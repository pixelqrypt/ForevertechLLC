# Twitch Growth OS Design

## Status

- Date: 2026-07-26
- Project: Social Command Center
- Topic: Twitch Growth OS for `pixelqrypt.com`
- Design status: Approved in conversation, written for implementation planning

## Summary

This design adds a new `Twitch Growth OS` module to the existing React/Vite dashboard. The product helps the owner run legitimate live-stream growth and conversion workflows by combining two selected approaches:

1. `Guided Host Mode`
2. `Community Build OS`

The system is designed to help convert real Twitch viewers into engaged community members and potential buyers on `pixelqrypt.com`, while also turning website-building streams into structured collaboration sessions. The tool should support authentic chat engagement, tracked calls to action, community idea intake, and lightweight GitHub-driven project coordination. It must not generate fake viewers, automate deceptive clicks, or violate Twitch or website platform rules.

## Goals

- Increase authentic viewer engagement during live streams.
- Increase qualified visits from Twitch to `pixelqrypt.com`.
- Improve conversion opportunities around website exploration, product creation, gallery browsing, and future purchase flows.
- Make website-building sessions collaborative so chat participation contributes to real backlog and delivery progress.
- Provide a responsive control surface that works well on desktop and phone browsers.
- Fit naturally into the current repository and reuse the existing dashboard structure.

## Non-Goals

- Fake viewer generation or artificial audience inflation.
- Deceptive click manipulation or dark-pattern conversion tactics.
- Fully autonomous chat control that posts without user oversight.
- Native mobile app packaging in the first milestone.
- Full production backend integration in the first frontend milestone.

## Product Direction

`Twitch Growth OS` extends the current Social Command Center with a new set of creator-focused surfaces:

- `Live Host Mode`: a host-operated control panel for stream execution.
- `Community Build Room`: a structured area for viewer ideas, polls, and backlog promotion.
- `Funnel Console`: a conversion and CTA workspace for `pixelqrypt.com`.
- `Engagement Center`: prompt guidance and live audience interaction support.
- `Ops Board`: GitHub and deployment-linked progress visibility for public build sessions.
- `Mobile Control View`: a condensed responsive interface for phone use during streams.

The product should behave like a co-pilot, not an autonomous operator. It recommends, tracks, and organizes. The user stays in control of posting, launching CTAs, and accepting community ideas.

## Existing Codebase Fit

The repository already contains a dashboard shell with top-level tabs, reusable cards, tabs, charts, and interaction-oriented views. The new module should follow these existing patterns:

- Reuse the tab-driven dashboard composition in `src/App.tsx`.
- Reuse `Card`, `Tabs`, charts, and current styling conventions from the existing UI library.
- Follow the current feature-folder structure under `src/components`.
- Add frontend-only mocked flows first, then wire external services later.

Recommended new frontend directories:

- `src/components/twitch/`
- `src/components/twitch/host/`
- `src/components/twitch/community/`
- `src/components/twitch/funnel/`
- `src/components/twitch/mobile/`
- `src/lib/twitch-growth/`
- `src/types/twitch-growth.ts`

## User Personas

### Stream Host

The owner runs live streams, wants more authentic engagement, and wants to move viewers into the website funnel without feeling spammy.

### Moderator or Trusted Collaborator

A helper may assist during streams by managing prompts, notes, or community idea flow, but destructive or sensitive actions should remain protected.

### Viewer / Community Contributor

A viewer participates through chat, polls, and collaborative build discussion. Their participation should lead to visible outcomes.

## Core User Outcomes

- The host knows what to say, when to say it, and which CTA to trigger.
- Viewers can participate in building the website or product direction.
- The host can measure which stream moments send people to `pixelqrypt.com`.
- Good community ideas can be promoted into trackable work items.
- The system remains usable from a phone during live sessions.

## Screen Design

### 1. Live Host Mode

Primary purpose: run the stream in a structured, low-friction way.

Core elements:

- Session start and end controls.
- Today’s stream goals.
- Quick CTA launch buttons.
- Active CTA history for the current session.
- Prompt suggestion cards.
- Build-session agenda.
- Mod notes or host notes.
- Session timeline showing recent prompts, polls, and CTA triggers.

Expected actions:

- Start a session.
- Load a stream plan template.
- Launch a CTA.
- Open a poll.
- Capture a viewer idea.
- Mark a segment complete.

### 2. Community Build Room

Primary purpose: make website-building streams collaborative and structured.

Core elements:

- Incoming viewer ideas.
- Categorized idea board.
- Poll creation and voting summary.
- Duplicate idea merge controls.
- Priority scoring.
- Promote-to-backlog action.
- Visibility of which stream/session produced the idea.

Expected actions:

- Capture a viewer suggestion.
- Group related ideas.
- Run a quick prioritization poll.
- Promote a winning idea into a backlog item.
- Link that backlog item to GitHub later.

### 3. Funnel Console

Primary purpose: turn stream attention into measurable site visits and buyer intent.

Core elements:

- CTA library.
- Destination links for `pixelqrypt.com`, including `Start Creating`, `Browse Gallery`, and future `Buy` or product-detail links.
- Campaign builder for tracked links.
- Click and conversion-adjacent analytics.
- Session attribution and comparison.
- Best-performing CTA summaries.

Expected actions:

- Create a CTA.
- Trigger a CTA from a live stream.
- Track clicks by stream and prompt context.
- Compare CTA performance across sessions.

### 4. Engagement Center

Primary purpose: support lively, authentic, non-spammy chat interaction.

Core elements:

- Suggested stream prompts.
- Build-session question bank.
- Viewer shout-out prompts.
- Timed reminder templates.
- Recommended follow-up actions.
- Best-performing engagement prompt analytics.

Expected actions:

- Choose the next prompt.
- Trigger a recommended discussion theme.
- Review which prompt types increase chat participation.

### 5. Ops Board

Primary purpose: make the website-building process visible during collaborative streams.

Core elements:

- Current backlog items.
- GitHub issue status.
- Deploy status placeholders for `Vercel` and `Render`.
- Build target labels such as `frontend`, `backend`, `tracking`, `design`, or `content`.
- Session-linked progress notes.

Expected actions:

- Highlight what the community is building now.
- Promote a selected idea to tracked work.
- Show progress back to viewers in future streams.

### 6. Mobile Control View

Primary purpose: provide a fast phone-friendly control surface during streams.

Core elements:

- Current live session summary.
- Large CTA trigger buttons.
- One-tap poll launch.
- One-tap idea capture.
- Quick host prompts.
- Compact analytics snapshot.

Expected actions:

- Run the most important stream controls from a mobile browser.
- Avoid deep navigation and dense tables on small screens.

## Primary User Flows

### Start Stream

1. Open `Live Host Mode`.
2. Create a new stream session.
3. Select or load a stream plan.
4. Review goals, CTAs, and build agenda.
5. Start tracking the session timeline.

### Drive Traffic

1. Trigger a CTA during a stream segment.
2. Surface the tracked website link.
3. Record which session and prompt triggered the CTA.
4. Review click response live or after the session.

### Build With Chat

1. Ask a build-related question.
2. Capture viewer ideas.
3. Group or merge duplicates.
4. Run a poll when needed.
5. Promote the winning idea into backlog.

### Convert Interest

1. Use a community moment or design reveal to create curiosity.
2. Trigger a soft CTA into `pixelqrypt.com`.
3. Send viewers to a meaningful destination such as a creator flow, gallery, or future product page.
4. Measure which moments drive traffic and buyer intent signals.

### Ship Publicly

1. Select a promoted backlog item.
2. Create or sync a GitHub issue later through backend integration.
3. Surface progress during later streams to reinforce the feedback loop.

### Run From Phone

1. Open the responsive dashboard in a phone browser.
2. Use the compact control panel during live stream segments.
3. Trigger prompts, polls, and CTAs without needing desktop interaction.

## Interaction Principles

- `Host-led`: recommendations are valuable, but final actions remain with the host.
- `Low-friction`: most live actions should take one or two taps.
- `Community-visible`: viewers should feel their input has visible consequences.
- `Soft conversion`: the website should feel like the next natural step, not a forced sale.
- `Compliant growth`: no fake viewers, no spammy behaviors, no deceptive automation.

## Architecture

### Frontend

The existing React/Vite application remains the primary dashboard. The first milestone adds a new frontend module with mocked data and service abstractions so user flows can be built and tested before external credentials exist.

Responsibilities:

- Render all Twitch Growth OS screens.
- Manage local and mocked state for sessions, ideas, CTAs, polls, and backlog items.
- Provide responsive layouts for desktop and phone browsers.
- Call a future backend service through clean API boundaries.

### Backend Service

A small backend service is introduced in later milestones. It should run separately from the frontend and handle secure integration work.

Responsibilities:

- Twitch OAuth and token storage.
- `Twurple` chat and event integrations.
- Link tracking and attribution redirects or logging.
- GitHub issue creation and status sync.
- Deployment and integration status aggregation.
- Server-side audit logging.

Recommended deployment target:

- `Render` for the backend service.

### Database

`Supabase` is the recommended persistence layer for auth, structured data, and optional realtime updates.

Responsibilities:

- Persist stream sessions, CTAs, ideas, polls, backlog items, and integration state.
- Support analytics aggregation and historical views.
- Support authenticated access control for host and collaborator roles.

### Deployment

- `Vercel` for the frontend dashboard.
- `Render` for the backend integration service.
- `Supabase` for auth and database.

`Trae` is used as a development workflow environment, not a runtime dependency of the product itself.

## Integration Design

### Twitch via Twurple

Use `Twurple` for:

- Channel authentication.
- Chat-related command support.
- Stream context.
- Event subscriptions.
- Moderator-safe interaction helpers.

Important constraint:

- Twitch actions must remain rate-limited and host-controlled.
- The tool should not auto-post aggressively or impersonate natural engagement.

### GitHub

Use GitHub integration for:

- Creating issues from approved community ideas.
- Showing issue status in the `Ops Board`.
- Linking community input to actual build progress.

### pixelqrypt.com

Use tracked CTA destinations for:

- `Start Creating`
- `Browse Gallery`
- Future `Buy` or checkout-related destinations
- Future campaign or landing links

Tracking strategy:

- Generate campaign-tagged links.
- Attribute links to stream session, CTA, and prompt context.
- Record clicks and downstream engagement signals where possible.

### Vercel and Render

Use read-oriented integration first:

- Deployment status visibility.
- Service health summaries.
- Project links shown in the `Ops Board`.

Mutation actions can come later if needed.

## Data Model

### `profiles`

Stores operator and collaborator metadata.

Key fields:

- `id`
- `display_name`
- `role`
- `preferences`
- `created_at`

### `stream_sessions`

Stores live stream session metadata and summaries.

Key fields:

- `id`
- `title`
- `theme`
- `status`
- `started_at`
- `ended_at`
- `goal_summary`
- `session_notes`

### `cta_campaigns`

Stores CTA definitions and tracked destination metadata.

Key fields:

- `id`
- `name`
- `destination_url`
- `destination_type`
- `session_id`
- `source_context`
- `status`
- `created_at`

### `cta_events`

Stores CTA launches and click events.

Key fields:

- `id`
- `campaign_id`
- `session_id`
- `event_type`
- `source_prompt`
- `occurred_at`
- `metadata`

### `community_ideas`

Stores viewer-submitted or host-captured ideas.

Key fields:

- `id`
- `session_id`
- `title`
- `description`
- `category`
- `status`
- `vote_count`
- `promoted_backlog_item_id`

### `polls`

Stores active and historical polls.

Key fields:

- `id`
- `session_id`
- `question`
- `status`
- `opened_at`
- `closed_at`

### `poll_votes`

Stores poll votes and summaries.

Key fields:

- `id`
- `poll_id`
- `option_key`
- `metadata`
- `recorded_at`

### `backlog_items`

Stores promoted work items and issue references.

Key fields:

- `id`
- `title`
- `description`
- `priority`
- `status`
- `source_idea_id`
- `github_issue_number`
- `deployment_target`

### `integration_connections`

Stores connection state and metadata for supported integrations.

Key fields:

- `id`
- `provider`
- `status`
- `external_account_name`
- `last_synced_at`
- `metadata`

## API Design

The first implementation milestone can use mocked frontend services, but the interfaces should be shaped so later backend adoption is straightforward.

Suggested service boundaries:

- `sessionService`
- `ctaService`
- `communityService`
- `pollService`
- `backlogService`
- `integrationService`
- `analyticsService`

Representative backend endpoints:

- `POST /api/sessions`
- `POST /api/sessions/:id/end`
- `GET /api/sessions/:id`
- `POST /api/ctas`
- `POST /api/ctas/:id/launch`
- `GET /api/analytics/ctas`
- `POST /api/community/ideas`
- `POST /api/polls`
- `POST /api/backlog/promote`
- `POST /api/github/issues`
- `GET /api/integrations/status`

## Phase 1 Frontend Scope

The first repo implementation should remain frontend-first with mocked integrations.

Build now:

- Add top-level `Twitch Growth OS` access in the app.
- Build `Live Host Mode`.
- Build `Community Build Room`.
- Build `Funnel Console`.
- Build `Mobile Control View`.
- Add shared types and local mock services.
- Add focused tests for state and high-value UI behavior.

Do not build yet:

- Production backend auth.
- Live Twitch token handling.
- Real GitHub issue creation.
- Live deploy mutations.
- Native mobile packaging.

## State and Mocking Strategy

Phase 1 should use a local service layer that simulates external behaviors.

Examples:

- Mock Twitch session state.
- Mock CTA launch and click metrics.
- Mock community idea submission and promotion.
- Mock GitHub issue creation responses.
- Mock deploy status for `Vercel` and `Render`.

This allows the product flows to be validated before secrets or live infrastructure are configured.

## Testing Strategy

### Unit Tests

Add focused tests for:

- CTA tracking utility logic.
- Session status transitions.
- Poll aggregation and winner selection.
- Idea promotion transforms.
- Mobile control state derivations.

### Component Tests

Add focused tests for:

- `Live Host Mode`
- `Community Build Room`
- `Funnel Console`
- `Mobile Control View`

### Integration-Level UI Tests

Validate mocked user journeys for:

- Starting a session.
- Launching a CTA.
- Creating and closing a poll.
- Capturing and promoting an idea.

### Manual Verification

Before production wiring:

- Check desktop layout.
- Check phone layout.
- Validate the `pixelqrypt.com` CTA destinations used by the funnel module.
- Confirm the experience is understandable without live backend integration.

## Security and Compliance

- Never store secrets in frontend code.
- Keep integration credentials in backend-managed environment variables.
- Add audit logging for sensitive actions such as chat posting, CTA launching, and issue promotion.
- Require explicit user action for sensitive mutations unless limited automation is later approved.
- Add cooldowns and rate limits for any Twitch-triggered actions.
- Prefer clear consent and transparent participation over manipulative conversion tactics.

## Error Handling

The system should degrade gracefully when integrations are unavailable.

Examples:

- If Twitch is disconnected, the UI should still show local planning and mock actions.
- If GitHub is unavailable, backlog items should still be created locally and marked unsynced.
- If analytics data is missing, show empty states with guidance instead of broken charts.
- If mobile layout reduces information density, expose only the highest-priority actions.

## Rollout Plan

### Milestone 1

Frontend-only `Twitch Growth OS` with mocked services and responsive layouts.

### Milestone 2

Tracked CTA logic and backend-ready interfaces for `pixelqrypt.com` funnel attribution.

### Milestone 3

`Twurple` integration for Twitch auth, session context, and host-controlled actions.

### Milestone 4

Persistent community ideas, polls, and GitHub issue promotion.

### Milestone 5

Ops visibility for `Vercel`, `Render`, and deployment-linked work tracking.

### Milestone 6

Optional `PWA` support and phone-focused polish.

## Open Implementation Notes

- Use the current app shell rather than creating a second dashboard paradigm.
- Prefer small, focused components instead of one large Twitch feature file.
- Keep visual hierarchy close to the current product style so the new module feels native to the app.
- Make mobile behavior a first-class layout concern from the start.
- Keep service interfaces stable even while implementations are mocked.

## Why This Design

This design balances the user’s desired outcomes:

- more authentic viewers,
- more chat participation,
- more collaborative website building,
- more qualified website traffic,
- and more buyer opportunities.

It does so without relying on fake engagement or unsafe automation. The selected combination of `Guided Host Mode` and `Community Build OS` gives the best foundation for a product that is both useful on stream and extensible into real operations tooling.
