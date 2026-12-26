/**
 * The site information pages: Terms of Service, Privacy Policy, Legal Help and
 * AI Help.
 *
 * They live behind plain hash links (#terms, #privacy, #legal, #ai-help) so
 * every page has a shareable address on the same static site, with no server
 * route and no extra build. Every page is written in plain words and states
 * what the app really does.
 */
import type { ReactNode } from 'react';
import {
  Accessibility,
  AlertTriangle,
  ArrowLeft,
  Cookie,
  ExternalLink,
  LifeBuoy,
  Scale,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export type InfoPageId = 'terms' | 'privacy' | 'cookies' | 'legal' | 'accessibility' | 'ai-help';

export const INFO_PAGES: { id: InfoPageId; label: string; title: string; summary: string }[] = [
  {
    id: 'terms',
    label: 'Terms of Service',
    title: 'Terms of Service',
    summary: 'The rules for using PixelClip at pixelclip.tech.',
  },
  {
    id: 'privacy',
    label: 'Privacy Policy',
    title: 'Privacy Policy',
    summary: 'What stays in your browser, and what leaves your device when you use a connected service.',
  },
  {
    id: 'cookies',
    label: 'Cookie Notice',
    title: 'Cookie Notice',
    summary: 'Cookies, browser storage, and the choices you have on pixelclip.tech.',
  },
  {
    id: 'legal',
    label: 'Legal Help',
    title: 'Legal Help',
    summary: 'Plain-language help for copyright, content, platform rules and legal requests.',
  },
  {
    id: 'accessibility',
    label: 'Accessibility',
    title: 'Accessibility Statement',
    summary: 'Our accessibility goal, known limits, and how to report a barrier.',
  },
  {
    id: 'ai-help',
    label: 'AI Help',
    title: 'AI Help',
    summary: 'How PixelClip uses AI in simple words: what runs on your device, what it can do, and what it cannot.',
  },
];

/** Reads a page from the address hash, or null for the main app. */
export function infoPageFromHash(hash: string): InfoPageId | null {
  const clean = hash.replace(/^#\/?/, '').trim().toLowerCase();
  if (clean === 'terms' || clean === 'terms-of-service') return 'terms';
  if (clean === 'privacy' || clean === 'privacy-policy') return 'privacy';
  if (clean === 'cookies' || clean === 'cookie-notice' || clean === 'cookie-policy') return 'cookies';
  if (clean === 'legal' || clean === 'legal-help') return 'legal';
  if (clean === 'accessibility' || clean === 'accessibility-statement' || clean === 'a11y') {
    return 'accessibility';
  }
  if (clean === 'ai-help' || clean === 'ai' || clean === 'help') return 'ai-help';
  return null;
}

const UPDATED = '26 December 2026';
const OPERATOR = 'ForeverTech LLC';
const OPERATOR_ADDRESS = '84 Luisa St, Brooklyn, NY 10223, USA';
const CONTACT_URL = 'https://github.com/pixelqrypt/social-command-center/issues';
const REPO_URL = 'https://github.com/pixelqrypt/social-command-center';

function P({ children }: { children: ReactNode }) {
  return <p className="text-sm leading-relaxed text-foreground/90">{children}</p>;
}

function List({ items }: { items: ReactNode[] }) {
  return (
    <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-foreground/90">
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ul>
  );
}

function Section({
  n,
  title,
  children,
}: {
  n?: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold tracking-tight">
        {n ? `${n}. ` : ''}
        {title}
      </h2>
      {children}
    </section>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-lg border border-dashed bg-muted/40 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
      <span>{children}</span>
    </p>
  );
}

function Ext({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      className="inline-flex items-center gap-1 font-medium text-primary underline underline-offset-2"
      href={href}
      target="_blank"
      rel="noreferrer noopener"
    >
      {children}
      <ExternalLink className="h-3 w-3" />
    </a>
  );
}

function ContactLine() {
  return (
    <>
      <P>
        PixelClip is operated by {OPERATOR}, {OPERATOR_ADDRESS}.
      </P>
      <P>
        Contact us by opening an issue in the{' '}
        <Ext href={CONTACT_URL}>PixelClip repository</Ext>. Do not include passwords, tokens or
        private personal details in a public issue.
      </P>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Terms of Service                                                    */
/* ------------------------------------------------------------------ */

function Terms() {
  return (
    <>
      <Section title="The short version">
        <P>
          PixelClip is a free tool that runs in your browser. It is operated by ForeverTech LLC,
          84 Luisa St, Brooklyn, NY 10223, USA (“we”, “us”, “our”). It helps you find, cut, caption
          and post clips from streams and videos you have the right to use. You sign in with your
          own accounts on other services. You choose what to post. Nothing is sent unless you press
          a post button or turn auto-send on.
        </P>
      </Section>

      <Section n="1" title="What PixelClip does">
        <P>
          PixelClip at pixelclip.tech reads Twitch and YouTube chat to find moments where the room
          reacted, and its all-channels feed reads several Twitch and Kick chats together, plus your
          YouTube live chat when signed in. It can hear a live screen capture or your camera or
          phone for loud moments and trigger words, cut clips on this device with FFmpeg, write
          captions and automatic titles on this device, let you type your own title and caption
          lines, and send finished clips to accounts you connect. It can also link your Twitch, Kick
          and Google (YouTube) channels, convert videos to MP4, and keep stream plans, ideas, polls
          and tracked links in your browser.
        </P>
      </Section>

      <Section n="2" title="Accepting these terms">
        <P>
          By using PixelClip, you agree to these Terms of Service and to the Privacy Policy. If
          you do not agree, do not use the site. If you use the site for a business or another
          person, you confirm that you may accept these terms for them.
        </P>
      </Section>

      <Section n="3" title="Who can use PixelClip">
        <P>
          You must be old enough to use the connected platforms under their rules and under the
          law where you live. You must have the right to use and post every video, stream, chat
          log, image and other item you add. Do not use PixelClip if you are under 13, or under
          the minimum age for digital consent in your country.
        </P>
      </Section>

      <Section n="4" title="Your accounts and sign-ins">
        <List
          items={[
            'You sign in with your own account on Twitch, Kick, Google (YouTube) or Facebook and Instagram. PixelClip never asks for or sees your password.',
            'When you sign in, the platform gives this browser an access token. The token is kept in this browser’s local storage and is sent only to that platform or to this site’s own routes that forward your request.',
            'PixelClip does not control those platforms. They may change their rules, limits or APIs, or refuse an upload or sign-in at any time.',
            'You can disconnect or reset each sign-in at any time with the buttons on the page. Tokens expire on their own sometimes; you may need to sign in again.',
            'Keep your device and browser safe. Anyone who can use your browser may be able to use your saved sign-ins. On a shared device, press Sign out or Reset, or clear browser data.',
          ]}
        />
      </Section>

      <Section n="5" title="Your content">
        <P>
          You keep all rights to the videos, clips, recordings, chat logs, titles, captions,
          images and other content you add or make with PixelClip. You give PixelClip only the
          permission it needs to process that content in your browser and to send it to the
          destinations you choose. Nothing in these terms gives PixelClip ownership of your
          content.
        </P>
        <P>
          You must have permission to use the content you add. That includes your own streams and
          recordings, content you own, or content whose owner has allowed you to use it. Do not
          copy or repost another person’s stream or video without permission.
        </P>
      </Section>

      <Section n="6" title="Posting clips">
        <List
          items={[
            'Nothing is posted to another service unless you press a Post or Send button, or you turn auto-send on yourself.',
            'Auto-send runs only in a tab you keep open. It sends one clip per gap and up to the daily limit you set. A closed tab sends nothing.',
            'Before a clip goes out, check its title, caption, burned words, privacy setting and the rules of each destination. You are responsible for what you post.',
            'You must follow each platform’s terms, copyright rules, disclosure rules and rules about paid content, age limits and sensitive topics.',
            'PixelClip does not promise that a platform will accept a clip, keep it online, or pay you anything.',
          ]}
        />
      </Section>

      <Section n="7" title="Acceptable use">
        <P>You agree not to:</P>
        <List
          items={[
            'Use PixelClip for anything illegal, or post content that breaks the law or the rules of the platform you send it to.',
            'Post hateful, harassing, violent, deceptive or sexually exploitative content, especially anything harmful to minors.',
            'Spam other people, or use the site to send unwanted messages.',
            'Capture, download or repost streams or videos you do not have the right to use. The site cannot pull a Twitch, YouTube or Kick stream by link, and using screen capture to copy a stream you do not own may break that platform’s terms and copyright law.',
            'Try to bypass platform limits, scrape private data, overload the site, probe its security, or interfere with another person’s account or device.',
          ]}
        />
      </Section>

      <Section n="8" title="Third-party services">
        <P>
          PixelClip works with services run by other companies: Twitch, Kick, Google and YouTube,
          Meta (Facebook and Instagram), Vercel for hosting, Hugging Face for downloading the free
          speech model, and unpkg for downloading the FFmpeg video engine. Those services have
          their own terms and privacy policies, and your use of them is governed by those terms.
          PixelClip is not sponsored, endorsed by or affiliated with any of them. Their names and
          logos belong to their owners.
        </P>
      </Section>

      <Section n="9" title="Fees and availability">
        <P>
          PixelClip is provided free of charge, “as is” and “as available”. There is no promise
          that the site will always work, that a feature will stay, or that a clip or setting
          will stay saved. Features may change or stop at any time.
        </P>
        <P>
          Your clips, sources, settings and sign-ins are stored in this browser, not on a PixelClip
          account. Clearing browser data, using private mode, or a browser storage limit can
          delete them. Download or keep copies of anything important.
        </P>
        <P>
          PixelClip has no paid plans, subscriptions, or in-app purchases. We do not charge you.
          Bits used in the PixelClip Boost Twitch Extension are handled and billed by Twitch, not
          by us.
        </P>
      </Section>

      <Section n="10" title="Accuracy and AI">
        <P>
          Speech-to-text, automatic captions, automatic titles and browser translation can make
          mistakes. They can mishear words, names, music and accents. Check the text and the clip
          before you post. The AI Help page explains what runs on your device and what its limits
          are.
        </P>
        <P>
          We do not promise any number of views, followers, subscribers, or income, and we do not
          promise that a platform will accept, keep, or promote a clip. Nothing on PixelClip is
          legal, financial, tax, or other professional advice.
        </P>
      </Section>

      <Section n="11" title="Disclaimer and limit of liability">
        <P>
          To the fullest extent the law allows, PixelClip is provided without warranties of any
          kind, express or implied, including warranties of merchantability, fitness for a
          particular purpose and non-infringement. PixelClip and its operator are not liable for
          indirect, incidental, special, consequential or punitive damages, or for lost profits,
          revenue, data, clips, accounts or platform actions.
        </P>
        <P>
          Some countries do not allow parts of this limit, so parts of it may not apply to you.
          Nothing in these terms limits rights you have under mandatory consumer law where you
          live.
        </P>
        <P>
          To the fullest extent the law allows, our total liability for all claims about PixelClip
          is limited to the amount you paid us for PixelClip in the 12 months before the event that
          gave rise to the claim. PixelClip is free, so that amount is zero (US$0).
        </P>
      </Section>

      <Section n="12" title="Indemnity">
        <P>
          To the fullest extent the law allows, you agree to defend, indemnify, and hold harmless
          ForeverTech LLC and its members, officers, employees, and agents from claims, damages,
          losses, and reasonable legal fees that arise from: (a) content you add, cut, caption, or
          post with PixelClip; (b) your breach of these terms or of another person’s rights,
          including copyright, trademark, privacy, or publicity rights; or (c) your misuse of the
          site or a connected service.
        </P>
      </Section>

      <Section n="13" title="Copyright complaints">
        <P>
          If you believe content on pixelclip.tech infringes your copyright, follow the notice
          steps on the{' '}
          <a className="font-medium text-primary underline underline-offset-2" href="#legal">
            Legal Help
          </a>{' '}
          page. We may remove or disable the content and may stop access for people who repeat
          infringement.
        </P>
      </Section>

      <Section n="14" title="Ending use">
        <P>
          You can stop using PixelClip at any time. Clear this browser’s data and disconnect the
          apps you connected in your Twitch, Kick, Google, Facebook or Instagram account settings.
          We may limit or stop access to the site if someone breaks these terms or misuses the
          site.
        </P>
      </Section>

      <Section n="15" title="Changes to these terms">
        <P>
          We may update these terms when the site changes. The new version is shown on this page
          with a new “Last updated” date. If you keep using PixelClip after a change, you accept
          the updated terms.
        </P>
      </Section>

      <Section n="16" title="Governing law and venue">
        <P>
          These terms are governed by the laws of the State of New York, USA, without regard to
          its conflict-of-law rules. To the fullest extent the law allows, you and we agree that
          any court case about PixelClip or these terms must be brought only in the state or
          federal courts located in Kings County, New York. If the law where you live gives you a
          right to bring a case in another place that cannot be waived, that right stays.
        </P>
      </Section>

      <Section n="17" title="Contact">
        <ContactLine />
        <P>
          These terms are about your use of pixelclip.tech. They do not create a partnership,
          agency, or employment relationship with any platform.
        </P>
      </Section>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Privacy Policy                                                      */
/* ------------------------------------------------------------------ */

function Privacy() {
  return (
    <>
      <Section title="The short version">
        <P>
          PixelClip has no PixelClip accounts and no database of your videos, clips, chats or
          ideas. Almost everything stays in this browser. Information leaves your device only
          when you use a connected service, download something the site needs, or open a link to
          another site. We do not sell your data, and we do not show ads.
        </P>
      </Section>

      <Section n="1" title="What stays in your browser">
        <P>
          PixelClip saves your work in this browser’s local storage and IndexedDB. The operator
          of the website cannot read this storage. It stays on your device until you delete it,
          clear browser data, or uninstall the browser.
        </P>
        <List
          items={[
            'Stream sessions, agendas, notes, ideas, polls and backlog items.',
            'Video source links and local video files stored in IndexedDB, plus their details.',
            'Finished clips, captions, transcripts, automatic titles, your own title and caption lines, caption style, logo and address settings.',
            'Sign-in tokens and channel details for Twitch, Kick, YouTube (Google) and Facebook/Instagram, plus any public app or Client ID saved in this browser.',
            'Publishing settings, the clip pool, posting limits and post results.',
            'Live chat captured in memory while a capture is open.',
          ]}
        />
        <P>
          To remove this data, use the Sign out or Reset buttons for each sign-in, delete clips
          and sources in the app, or clear site data for pixelclip.tech in your browser settings.
        </P>
      </Section>

      <Section n="2" title="What leaves your device">
        <P>PixelClip sends data to another service only for the feature you use:</P>
        <List
          items={[
            'Twitch sign-in and Twitch data: sign-in happens in a Twitch window. Requests for your Twitch channel, broadcasts and clips go through this site’s /api/twitch route, which forwards them to Twitch with your own token and stores nothing.',
            'Kick sign-in and Kick channel: sign-in happens in a Kick window. This site’s /api/kick route exchanges the one-time code for a token using the app’s Client Secret, which is kept in the site’s server environment and never sent to the browser. It then reads your Kick user name and channel name with your token.',
            'Google and YouTube: sign-in uses Google Identity Services in your browser. Your Google token is used with YouTube’s Data API to read your channel and live chat and to upload a clip when you press Post or auto-send sends it. Read requests can go through this site’s /api/youtube route.',
            'Facebook and Instagram: you sign in on Facebook. This site’s /api/social route reads the Pages your login can post to, and posts a clip to a Page or Instagram account you manage. For posting, the clip is put in a temporary Vercel Blob copy and removed after a successful post when the site has that storage set up. If you save the site’s relay token, the server’s own account page is used instead of your login.',
            'AI and video engines: when you use speech-to-text, your browser downloads the free Whisper model from the Hugging Face CDN. When you cut clips, it downloads the FFmpeg engine from unpkg. These downloads are ordinary file requests, so those hosts see your IP address and browser details. Your audio and video are not sent to them.',
            'Links and players: when you open or preview a YouTube, Twitch or other video link, your browser connects to that site to load its player, picture or page. Those sites may set their own cookies.',
            'Hosting logs: pixelclip.tech is hosted by Vercel. Vercel may keep standard server logs, such as IP address, time, browser type and the URL requested, for security and operation.',
          ]}
        />
      </Section>

      <Section n="3" title="What we do not do">
        <List
          items={[
            'We do not sell your personal information or share it for cross-context advertising.',
            'PixelClip does not use advertising cookies, analytics scripts or third-party trackers.',
            'We do not upload your local files, clips or chat to a PixelClip server just to store them.',
            'We do not ask for or keep your passwords.',
          ]}
        />
      </Section>

      <Section n="4" title="Cookies and browser storage">
        <P>
          PixelClip does not set its own cookies. When you sign in with Google, the browser loads
          Google’s sign-in script from accounts.google.com, and that script can read or set
          Google’s cookies. When you sign in on Twitch, Kick, YouTube or Facebook, those sites
          may set their own cookies on their domains. Local storage and IndexedDB are not
          cookies; they are stored by your browser for this site only.
        </P>
      </Section>

      <Section n="5" title="Why we use data">
        <P>
          Where data protection law such as the UK GDPR or EU GDPR applies, PixelClip relies on:
        </P>
        <List
          items={[
            'Your request: to provide features you use, such as signing in, cutting a clip or posting it (performance of a request or contract).',
            'Your consent: to connect an account and to post clips with it. You can withdraw consent at any time by signing out or resetting the sign-in.',
            'Legitimate interests: to keep the site working, secure and free from abuse.',
            'Legal duties: to answer lawful requests where the law requires it.',
          ]}
        />
      </Section>

      <Section n="6" title="Your rights">
        <P>
          Depending on where you live, you may have the right to access, correct, delete, or get
          a copy of your personal data, to object to or restrict some uses, and to withdraw
          consent. Most of your data is in your own browser, so you can read, export or delete it
          yourself. For anything held on the site’s servers, contact us and we will help as the
          law requires. You may also complain to your local data protection authority.
        </P>
        <P>
          If you live in California or another US state with a privacy law, you have rights to
          know, delete, correct and opt out of sale or sharing of personal information.
          PixelClip does not sell personal information and does not share it for cross-context
          advertising, so there is nothing to opt out of. We do not knowingly collect sensitive
          personal information.
        </P>
      </Section>

      <Section n="7" title="Children">
        <P>
          PixelClip is not directed to children under 13, or under the minimum age for digital
          consent in your country. Do not use the site if you are below that age. If you believe
          a child has used the site, contact us.
        </P>
      </Section>

      <Section n="8" title="How long data is kept">
        <P>
          Data in your browser is kept until you delete it or your browser removes it. Server
          logs are kept by the hosting provider for the period set by its standard policy.
          Tokens you revoke or forget with Sign out or Reset are removed from this browser, and
          revoke requests are sent to the platform where supported.
        </P>
      </Section>

      <Section n="9" title="Security and international processing">
        <P>
          The site is served over HTTPS. No method of storage or transfer is fully secure, so
          keep your device and browser safe. Our hosting and service providers may process
          requests in other countries; they protect data under their own agreements and applicable
          law.
        </P>
      </Section>

      <Section n="10" title="Changes and contact">
        <P>
          We may update this policy when the site changes. The new version appears here with a
          new “Last updated” date.
        </P>
        <ContactLine />
      </Section>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Cookie Notice                                                       */
/* ------------------------------------------------------------------ */

function Cookies() {
  return (
    <>
      <Note>
        In short: PixelClip sets no cookies of its own. We use no advertising cookies, analytics
        scripts, or third-party trackers.
      </Note>

      <Section n="1" title="What PixelClip stores on your device">
        <P>
          PixelClip saves your work in your browser’s local storage and IndexedDB. This is not
          cookie data, and it is not sent to us. It holds your settings, sources, clips, captions,
          and the sign-in tokens for the accounts you connect. The Privacy Policy lists what is
          kept and how to remove it.
        </P>
      </Section>

      <Section n="2" title="Third-party services">
        <P>
          Some features load a script or open a window from another company. When you use those
          features, that company may set its own cookies or read its own cookies under its own
          privacy policy. This can happen when you sign in with Google, Twitch, Kick, YouTube,
          Facebook, or Instagram, or when you open an embedded video player. We do not control
          those cookies.
        </P>
        <List
          items={[
            <>
              Google: <Ext href="https://policies.google.com/technologies/cookies">policies.google.com/technologies/cookies</Ext>
            </>,
            <>
              Twitch: <Ext href="https://www.twitch.tv/p/legal/cookie-policy/">twitch.tv/p/legal/cookie-policy</Ext>
            </>,
            <>
              Meta (Facebook and Instagram): <Ext href="https://www.facebook.com/privacy/policy/">facebook.com/privacy/policy</Ext>
            </>,
            <>
              Kick: <Ext href="https://kick.com/">kick.com</Ext> (see the cookie and privacy links on that site)
            </>,
          ]}
        />
      </Section>

      <Section n="3" title="No cookie banner">
        <P>
          PixelClip sets no non-essential cookies and runs no ads or analytics, so we do not show a
          cookie consent banner. If we add a feature that needs consent, we will update this
          notice and ask for consent where the law requires it.
        </P>
      </Section>

      <Section n="4" title="Your choices">
        <P>
          You can block or delete cookies and site data in your browser settings. Clearing site
          data for pixelclip.tech also removes your PixelClip settings, clips, and saved sign-ins.
          Use Sign out or Reset on the page to forget a connected account without clearing your
          work.
        </P>
      </Section>

      <Section n="5" title="Changes and contact">
        <P>
          We may update this notice when the site changes. The new version appears here with a
          new “Last updated” date.
        </P>
        <ContactLine />
      </Section>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Accessibility Statement                                             */
/* ------------------------------------------------------------------ */

function AccessibilityStatement() {
  return (
    <>
      <Note>
        Accessibility is ongoing work. This statement describes our goal and how to report a
        barrier. It is not a claim that every page fully meets a standard.
      </Note>

      <Section title="Our goal">
        <P>
          We want people to be able to use PixelClip with a keyboard, a screen reader, zoom, and
          reduced motion where the browser supports it. We aim to follow the Web Content
          Accessibility Guidelines (WCAG) 2.2 Level AA where we can. We have not completed an
          independent accessibility audit.
        </P>
      </Section>

      <Section title="Known limits">
        <List
          items={[
            'Video clipping, live capture, drag and drop, and canvas drawing need a pointing device or touch in some parts.',
            'Automatic captions and speech-to-text can be wrong. You can edit or replace the text before you post.',
            'Sign-in windows, embedded video players, and other sites we link to are run by other companies. We cannot change their accessibility.',
            'Some features need a fast device, a current browser, or a stable internet connection.',
          ]}
        />
      </Section>

      <Section title="Tell us about a problem">
        <P>
          If a page or feature blocks you, contact us through the link below. Say which page or
          feature you used, which browser or assistive technology you use, and what happened. We
          will try to fix it or give you another way to do the task.
        </P>
        <ContactLine />
      </Section>

      <Section title="Changes">
        <P>
          We may update this statement when the site changes. The new version appears here with a
          new “Last updated” date.
        </P>
      </Section>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Legal Help                                                          */
/* ------------------------------------------------------------------ */

function LegalHelp() {
  return (
    <>
      <Note>
        This page gives plain-language information about legal questions on PixelClip. It is not
        legal advice. If your situation is serious, talk to a lawyer in your country.
      </Note>

      <Section title="Where content lives">
        <P>
          PixelClip does not publish clips to a public PixelClip feed. Clips you do not post stay
          in your own browser. Clips you post with your own login live on the platform you sent
          them to — YouTube, Facebook or Instagram — and those platforms control them.
        </P>
        <P>
          If someone posted your content, the fastest route is to report that post to the
          platform where it is shown. If your content or personal information appears on the
          PixelClip site itself or in its public repository, contact us below.
        </P>
      </Section>

      <Section title="Copyright complaints">
        <P>
          If you believe content on pixelclip.tech or in the project’s repository infringes your
          copyright, send a notice to us through the contact link below. A useful notice includes:
        </P>
        <List
          items={[
            'What work you own and how it is protected (for example, a link or a description).',
            'The exact URL or clear description of the content you say infringes it, so we can find it.',
            'Your name, address, phone number and email address.',
            'A statement that you believe in good faith that the use is not allowed by the copyright owner, its agent or the law.',
            'A statement, under penalty of perjury, that the information in the notice is accurate and that you are the owner or allowed to act for the owner.',
            'Your physical or electronic signature.',
          ]}
        />
        <P>
          We may remove or disable the content and tell the person who posted it. If the content
          came from a user, we may pass the notice to that user. A person who gets a valid
          counter-notice may ask for the content to be restored after the waiting period the law
          requires. Do not send a false or misleading notice: it can have legal consequences. We
          may stop access to the site for people who repeatedly infringe copyright.
        </P>
      </Section>

      <Section title="Rules for the content you clip">
        <List
          items={[
            'Clip your own streams and videos, or content you have permission to use.',
            'Follow each platform’s terms. PixelClip does not replace those terms and cannot give you permission the platform’s owner does not give.',
            'Respect music, game footage, artwork and other third-party rights. Burned captions and titles do not change who owns the footage.',
            'Do not use PixelClip to capture or copy a stream you do not own. The site cannot pull stream URLs, and capturing someone else’s stream may break copyright and platform rules.',
            'If a posted clip includes paid content, sponsorship, or other disclosures, follow the advertising and disclosure rules where your viewers live.',
          ]}
        />
        <P>
          Platform terms: <Ext href="https://www.twitch.tv/p/en/legal/terms-of-service/">Twitch</Ext>{' '}
          · <Ext href="https://www.youtube.com/t/terms">YouTube</Ext> ·{' '}
          <Ext href="https://www.facebook.com/legal/terms">Meta</Ext> · Kick terms are on{' '}
          <Ext href="https://kick.com/">kick.com</Ext>.
        </P>
      </Section>

      <Section title="Names and trademarks">
        <P>
          PixelClip is an independent tool. Twitch, Kick, YouTube, Google, Facebook, Instagram,
          TikTok, X, LinkedIn and their logos belong to their owners. PixelClip uses their names
          only to describe which service a feature connects to. No sponsorship, partnership or
          endorsement is implied.
        </P>
      </Section>

      <Section title="Legal requests and notices">
        <P>
          If you are a lawyer, a rights holder or a public authority and need to contact us,
          write to us through the contact link below and say what law or right your request is
          under. We hold very little server-side data; most user data is in the user’s own
          browser and is not available to us. We answer lawful requests when the law requires
          it, and we may tell the affected person when we are allowed to.
        </P>
        <ContactLine />
      </Section>

      <Section title="Privacy, liability and changes">
        <P>
          How PixelClip handles personal data is explained in the Privacy Policy. The rules for
          using the site, disclaimers and limits of liability are in the Terms of Service.
        </P>
        <P>
          We may update this page when the site or the law changes. The “Last updated” date at
          the top always shows the current version.
        </P>
      </Section>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* AI Help                                                             */
/* ------------------------------------------------------------------ */

function AiHelp() {
  return (
    <>
      <Note>
        The short answer: PixelClip has no chatbot and no AI server. It uses one small
        speech-to-text model that runs on your own device. Your sound never goes to us or to an
        AI service. Chat analytics, viewer-state labels and clip selection are rules, word lists
        and math — not AI models.
      </Note>

      <Section title="What runs on your device">
        <P>
          PixelClip uses the free Whisper speech model for speech-to-text. It runs inside your
          browser, using your computer’s CPU and memory.
        </P>
        <List
          items={[
            'The first time you use it, your browser downloads the model once from the Hugging Face CDN (about 40 to 250 MB, depending on the size you pick).',
            'After that download, it works offline for that browser, until you clear site data or the browser removes its cache.',
            'Your audio and video are read on your device and are not uploaded anywhere for this.',
            'A model may be too heavy for a slow computer or phone. The tiny model is the fastest; the small model is the most accurate.',
          ]}
        />
      </Section>

      <Section title="Automatic captions and titles">
        <List
          items={[
            'Automatic captions come from what the speech model hears in the video, or from captions you paste or load as .srt / .vtt. No hosted AI service writes them.',
            'An automatic title is simple: it takes the first words of the clip. This is a rule, not a generative AI model.',
            'Both are on by default in AutoClip & Publish. You can turn listening off in step 5 and paste a transcript instead.',
            'Captions are drawn into the clip file when it renders, and the clip card says whether captions are burned in.',
          ]}
        />
      </Section>

      <Section title="Your own text always wins">
        <P>
          You can write your own words whenever the automatic text is not good enough:
        </P>
        <List
          items={[
            'In step 5 and in the Live tab, the “Top line — your title” box replaces the automatic title at the top of the picture. The “Bottom line — your caption” box adds your own line at the bottom. Empty boxes keep the automatic text.',
            'On each clip card, press “Write title & caption” to type your own post title and caption. They replace the automatic text in the card, on Copy and in every send. Press “Use auto text” to go back.',
            'You can edit the transcript lines in step 6, use word fixes, or correct any line by hand before cutting.',
          ]}
        />
      </Section>

      <Section title="Translation">
        <P>
          The Translate button uses the translator built into some browsers (Chrome and Edge 138
          or newer). It runs on your device and downloads one language model the first time. No
          account or key is needed and nothing is sent to a server. If your browser has no
          built-in translator, you can type or paste your own translation under each subtitle
          line.
        </P>
      </Section>

      <Section title="What is not AI">
        <List
          items={[
            'Live loud-moment detection measures volume only. It finds loud stretches; it does not understand the video.',
            'Word listening in the Live tab checks for your trigger words. It does not write text for you.',
            'Chat analysis scores five text signals — hype, positive mood, negative mood, curiosity and community spread — with simple counting and a fixed word list. Viewer-state labels come from those numbers. It does not invent chat and is a shortlist, not a prediction of trends.',
            'Clip selection with QAOA is a math method for choosing a good set of moments. It is not an AI model. Each moment also gets a quantum score — the QAOA probability that its bit measures as 1 — and each clip plan carries a quantum stamp with the score, solver details and a checksum. The same problem exports as OpenQASM 3 and a Qiskit Python script for your own local or IBM Quantum run; this site holds no IBM credentials, does not submit hardware jobs itself, and the quantum score is a ranking signal, not a view forecast.',
            'Signals reads public chat text from Twitch, Kick and YouTube (YouTube needs your own sign-in). Kick capture polls recent public messages and keeps only messages that arrive after you start. The all-channels feed combines several Twitch and Kick chats, plus your YouTube live chat, and is read-only: it does not send chat messages.',
            'Auto-send pacing and “learning” count your past sends from this browser. There is no model behind them.',
          ]}
        />
      </Section>

      <Section title="What it can get wrong">
        <List
          items={[
            'Speech-to-text can mishear names, slang, accents, music, game sounds and overlapping voices.',
            'A clip can be cut at a slightly wrong second, or a quiet but funny moment can be missed. Use manual capture or your own timestamps for those.',
            'Automatic titles can be dull or wrong. Check them, or write your own.',
            'Always watch or check a clip and READ its title and caption before you post. You are responsible for what you publish.',
          ]}
        />
      </Section>

      <Section title="How to use it, step by step">
        <List
          items={[
            '1. Add a video file or a direct .mp4/.webm link in Sources, and pick it in AutoClip & Publish.',
            '2. Let the page listen. The first run downloads the model; later runs start straight away.',
            '3. Check the caption lines in step 6. Fix words or paste your own transcript if you want.',
            '4. Type a top line or bottom line in step 5 if you want your own words on the picture.',
            '5. Pick the clip times and press Cut. The file is made on your device.',
            '6. On each clip card, write your own post title and caption if you want, then press Post.',
          ]}
        />
      </Section>

      <Section title="If something does not work">
        <List
          items={[
            'No captions: check the video has sound, the right spoken language is picked, and the transcript has timed lines. Then cut the clip again.',
            'The model will not load: check your internet connection, turn off script or download blockers for this site, and try the tiny model.',
            'Words are wrong: edit them in step 6, use word fixes, or paste your own transcript. You can also type your own title and caption on the clip card.',
            'The browser has no translator: update Chrome or Edge, or paste your own translation.',
            'You do not want automatic listening: turn it off in step 5 and paste a transcript or type your own lines.',
          ]}
        />
      </Section>

      <Section title="Your data">
        <P>
          The speech model needs no account and no API key. Model files are stored in your
          browser’s cache. To remove them, clear site data for pixelclip.tech in your browser.
          Read the Privacy Policy for the full list of what stays on your device and what leaves
          it.
        </P>
        <ContactLine />
      </Section>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Page shell                                                          */
/* ------------------------------------------------------------------ */

export function SiteInfoPage({ page, onBack }: { page: InfoPageId; onBack: () => void }) {
  const meta = INFO_PAGES.find((item) => item.id === page) ?? INFO_PAGES[0];
  const ICONS: Record<InfoPageId, typeof Scale> = {
    terms: Scale,
    privacy: ShieldCheck,
    cookies: Cookie,
    legal: LifeBuoy,
    accessibility: Accessibility,
    'ai-help': Sparkles,
  };
  const Icon = ICONS[page] ?? Sparkles;

  return (
    <div className="min-h-screen bg-background pb-16 font-sans text-foreground">
      <div className="container mx-auto max-w-4xl space-y-5 px-4 py-6 md:px-6 md:py-8">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-full ring-1 ring-border">
              <img src="/logo.webp" alt="PixelClip" className="h-9 w-9 object-contain" />
            </span>
            <h1 className="text-2xl font-black tracking-tight">PixelClip</h1>
            <Badge variant="outline">Site information</Badge>
          </div>
          <Button size="sm" variant="outline" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" />
            Back to PixelClip
          </Button>
        </header>

        <nav aria-label="Site information pages" className="flex flex-wrap gap-1.5">
          {INFO_PAGES.map((item) => {
            const active = item.id === page;
            return (
              <a
                key={item.id}
                href={`#${item.id}`}
                aria-current={active ? 'page' : undefined}
                className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'bg-background text-muted-foreground hover:border-primary/50 hover:text-foreground'
                }`}
              >
                {item.label}
              </a>
            );
          })}
        </nav>

        <article className="space-y-6 rounded-xl border bg-card p-5 shadow-sm md:p-7">
          <div className="space-y-2 border-b pb-4">
            <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <Icon className="h-4 w-4" />
              {meta.label}
            </p>
            <h2 className="text-2xl font-bold tracking-tight">{meta.title}</h2>
            <p className="text-sm text-muted-foreground">{meta.summary}</p>
            <p className="text-xs text-muted-foreground">Last updated: {UPDATED}</p>
          </div>

          {page === 'terms' ? (
            <Terms />
          ) : page === 'privacy' ? (
            <Privacy />
          ) : page === 'cookies' ? (
            <Cookies />
          ) : page === 'legal' ? (
            <LegalHelp />
          ) : page === 'accessibility' ? (
            <AccessibilityStatement />
          ) : (
            <AiHelp />
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
            <p className="text-xs text-muted-foreground">
              More pages:{' '}
              {INFO_PAGES.filter((item) => item.id !== page).map((item, index, all) => (
                <span key={item.id}>
                  <a
                    href={`#${item.id}`}
                    className="font-medium text-primary underline underline-offset-2"
                  >
                    {item.label}
                  </a>
                  {index < all.length - 1 ? ' · ' : ''}
                </span>
              ))}
            </p>
            <Button size="sm" variant="ghost" onClick={onBack}>
              <ArrowLeft className="h-4 w-4" />
              Back to PixelClip
            </Button>
          </div>
        </article>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t pt-4 text-xs text-muted-foreground">
          <p>© 2026 PixelClip · pixelclip.tech</p>
          <p>
            <a
              className="underline underline-offset-2 hover:text-foreground"
              href={REPO_URL}
              target="_blank"
              rel="noreferrer noopener"
            >
              Source code
            </a>
          </p>
        </footer>
      </div>
    </div>
  );
}
