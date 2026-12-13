// Draft legal texts for ONEKO OÜ to review. Single source: the pages at /privacy and /terms and docs/legal/*.md are generated from this file
// (npm run legal). Everything below describes what the application REALLY does today (see SECURITY-AUDIT.md for the sources in code).
// Text in [SQUARE BRACKETS] is information we were not given: it must be completed or confirmed by ONEKO OÜ before launch.
// Nothing here is legal advice, and no retention period, address, registry number or governing law has been invented.
export interface Section { h: string; p?: string[]; ul?: string[] }
export interface Doc { title: string; updated: string; intro: string[]; sections: Section[] }
export const DRAFT_NOTICE = 'DRAFT for review by ONEKO OÜ. It describes how We Are Here works today and is not in force until ONEKO OÜ completes the [bracketed] items, has it reviewed and publishes it.';

export const PRIVACY: Doc = {
  title: 'Privacy Policy', updated: '[date of publication]',
  intro: [
    'We Are Here helps fans find fan communities (for example WhatsApp, Telegram, Facebook or Discord groups) in their country and city. This policy explains what personal data the service handles, why, who can see it and how to delete it.',
    'Controller: ONEKO OÜ, [registered address], [registry code], contact: [privacy contact email]. We Are Here is an independent fan project. It is not affiliated with any artist, label or management.',
  ],
  sections: [
    { h: 'Who this is for (18+)', p: [
      'We Are Here is for people aged 18 or over. To create a profile you must tick a box confirming that you are 18 or older. We store that you confirmed it and when. We do not verify your age. If you believe a minor is using the service, report it from any community page or write to [privacy contact email].'] },
    { h: 'What you can do without an account', p: [
      'You can browse the globe, country pages, the community directory and public community pages without signing in. We do not ask for any personal data for that. Private group links are never shown to visitors, only a count of how many exist.'] },
    { h: 'Data we handle when you sign in', ul: [
      'Sign-in: your email address (email link) or the account details Google shares with the sign-in service (Google). They are held by our authentication provider, Supabase. We Are Here\'s own database functions never read or display your email address, and no community administrator can see it.',
      'Profile: the display name you choose (2 to 40 characters), the time you confirmed you are 18+, and when the profile was created or changed.',
      'Memberships and requests: which communities you belong to and your role there, when you joined, and the optional message (up to 500 characters) you write when you ask to join.',
      'Communities you register: the name, description, rules, country, city, languages, how people join, the links you add (and whether each is members only), events, and the fact that you created it.',
      'Reports: if you report a community, the reason and the details you write (up to 1000 characters) and which account sent it. The community and its administrators cannot see who reported.',
      'Invitations: when an administrator creates an invitation link, we store only a one-way hash of the secret token, its expiry and use count, never the token itself.',
      'Saved communities (favourites): when you are signed in, the list is stored in your account and only you can see it. When you are not signed in it stays in your browser, and it is never moved to your account unless you choose to add it after signing in.',
      'Ownership claims: if you ask to be recognised as the manager of a listed community, we store your claim, your explanation and evidence, who decided it and when. Evidence is never shown publicly or to community members.',
      'Corrections and removal requests: the text you send and the account that sent it, visible only to ONEKO reviewers.',
      'Community images: the logo and banner an administrator uploads. We check and re-encode them on our server (which removes camera and location metadata) and keep them in a private storage bucket, served only while the community is public and published.',
      'Artist suggestions: the name you suggest and the optional note.',
      'Security records: a log of sensitive actions (for example a request approved, a role changed, a community archived) with pseudonymous account identifiers, and short-lived records that prove you passed the security check (hashes only).',
    ] },
    { h: 'Who can see your name', p: [
      'Your display name is shown only to the administrators and moderators of communities that you have joined or asked to join, and to the people who run the service (database access) when needed to operate or protect it. Member lists are not public: a community page shows only how many members it has. Your join-request message is shown to the administrators and moderators of that community. We never show your email address or your location.'] },
    { h: 'Why we use data', ul: [
      'To provide the service: sign you in, show the communities you belong to, let administrators decide on requests and manage their community.',
      'To keep people safe: review new communities before they appear, handle reports, verify or suspend communities, prevent abuse and spam (security check and rate limits), and keep a record of sensitive actions.',
      'To understand use of the service in aggregate (see Analytics).',
      '[Legal bases for each purpose under the GDPR: to be confirmed by ONEKO OÜ.]'] },
    { h: 'Listed communities (not run by their members)', p: [
      'Some communities are listed by ONEKO from public information. They have no owner on We Are Here, are labelled as unmanaged, are never marked as verified, and show where the information came from and when we last reviewed it. If you run one, you can ask for a correction or removal, or claim it from its page.'] },
    { h: 'Communities are independent', p: [
      'Each community is created and run by its own administrators. They decide who joins and what is shared in their group on an external platform. We Are Here does not operate those groups and cannot see what is said in them. When you follow a link to WhatsApp, Telegram, Facebook, Discord, Instagram, X or any other site, that platform\'s own terms and privacy policy apply. Group links marked "members only" are sent to your browser only if you are an approved member; outside links we open with referrer information turned off.'] },
    { h: 'Moderation and reports', p: [
      'New communities are reviewed by the We Are Here team before they are published. While reviewing, the team can see the links the community registered (including members-only links) to check that they are legitimate. Reports are read by the team. We may remove, suspend or stop verifying a community, and we keep the related records.'] },
    { h: 'Analytics', p: [
      'If enabled, we use Umami (cookieless web analytics) to count page views and a few actions, such as "community viewed", "join requested" or "community registered", with no personal data. Page addresses are sent with placeholders instead of community names or ids, and sign-in codes, invitation tokens and search parameters are never sent. We respect the browser\'s "Do Not Track" setting. [Confirm the Umami hosting location and provider details.]'] },
    { h: 'What is stored in your browser', ul: [
      'wah_session: your sign-in session (local storage), until you sign out.',
      'wah_invite: an invitation token you opened, kept for up to one hour so you can sign in and then accept it. It is deleted when you accept it, when you sign out and when it expires.',
      'We Are Here does not set cookies. Our security check provider (Cloudflare Turnstile) and sign-in providers may use their own technologies when they run; see their policies.'] },
    { h: 'Service providers', ul: [
      'Supabase: database, authentication and server functions. [Region and data processing agreement: to be confirmed.]',
      'Vercel: hosting of the website. Requests to the website are processed by Vercel (for example IP addresses in server logs). [Confirm.]',
      'Cloudflare Turnstile: security check when you create a community, ask to join or report. It processes signals from your browser to tell people from bots.',
      'Google: only if you choose "Continue with Google".',
      'Umami: analytics, only if enabled.'] },
    { h: 'How long we keep data', p: [
      'Your profile, memberships and requests are kept until you delete them (see below) or delete the account. Reports are kept while they are open and [retention period for closed reports: to be decided by ONEKO OÜ]. The security log is kept for [retention period: to be decided by ONEKO OÜ]. Security-check records are deleted automatically two days after they expire.'] },
    { h: 'Your choices and rights', p: [
      'You can change your display name at any time on your profile page.',
      'Delete my We Are Here data (profile page): you leave every community, your join requests (and their messages) are deleted, your profile is deleted, and your name no longer appears anywhere. Communities you own pass to your highest-ranked co-administrator (administrator or moderator); if there is none they are archived. Your sign-in account itself (email) is shared with other ONEKO apps and is not deleted by this button: to delete it, write to [privacy contact email]. The security log keeps pseudonymous identifiers that no longer link to a profile.',
      'You can also ask us for access, correction, portability, restriction or erasure of your data, or object to processing, by writing to [privacy contact email]. [Supervisory authority and complaint information: to be completed by ONEKO OÜ.]'] },
    { h: 'Changes', p: ['If we change this policy in a way that matters, we will say so on this page and, for registered users, [method of notification: to be decided].'] },
  ],
};

export const TERMS: Doc = {
  title: 'Terms of Use', updated: '[date of publication]',
  intro: [
    'These terms govern your use of We Are Here, provided by ONEKO OÜ, [registered address], [registry code]. By using the service you accept them. If you do not, please do not use it.',
  ],
  sections: [
    { h: 'What We Are Here is', p: [
      'A directory and map that helps fans find fan communities. We Are Here does not run, host or moderate the groups listed on it. They live on external platforms and are run by their administrators. We Are Here is an independent fan project and is not affiliated with, endorsed by or sponsored by any artist, band, label, management or promoter.'] },
    { h: 'Adults only', p: [
      'You must be 18 or older. You confirm this when you create your profile. If you are under 18 you must not create a profile, join or register a community. We may remove accounts or communities that put minors at risk.'] },
    { h: 'Your account', ul: [
      'Give a truthful display name that does not impersonate someone else.',
      'You are responsible for what happens under your account. Do not share your sign-in link.',
      'We may limit or end access if these terms are broken.'] },
    { h: 'Registering and running a community', ul: [
      'Register only communities that really exist and that you are authorised to represent. Describe them accurately.',
      'New communities are reviewed before they appear. We may decline, suspend or archive a community, and we do not have to give a reason.',
      'Group links must come from the platform you select. Keep invitation links "members only" unless you want them public.',
      'You decide who joins your community and are responsible for how it is run. Do not use We Are Here to collect people for scams, spam, harassment, ticket fraud or any illegal purpose.',
      'If you change a verified community\'s name, description, rules, city or links, its verification is removed until we review it again.'] },
    { h: 'What "Verified" means', p: [
      'A "Verified by We Are Here" badge means that, at the time of review, the We Are Here team saw that the community exists and matches its description. It is not an endorsement or a guarantee of anyone\'s conduct, and it can be removed at any time.'] },
    { h: 'Directory, listings and claims', ul: [
      'Listed communities are added by ONEKO from public information and are not endorsed by, or affiliated with, the people who run them or any artist.',
      'You may ask to claim a listed community only if you genuinely run it. ONEKO reviews claims; false or misleading evidence leads to rejection and may lead to suspension of your account. Approving a claim does not verify the community; verification is a separate decision.',
      'Images you upload must be yours or used with permission, must not use official artist artwork you have no right to use, and must not show other people\'s personal data. We may remove any image.',
      'Meetups listed here are organised by community administrators, not by artists or promoters, and are not official concerts.',
      'Saving a community is private to you. Following a link to another platform is your own decision; We Are Here never joins you to an external community.'] },
    { h: 'Acceptable use', ul: [
      'No harassment, hate, threats, doxxing or sharing other people\'s private information.',
      'No impersonation, scams, fraud, spam or misleading communities.',
      'No content that is illegal or that sexualises or endangers minors.',
      'No attempts to break, overload or bypass the service or its security checks, and no automated scraping of members or private links.'] },
    { h: 'Reports and moderation', p: [
      'You can report a community from its page. The team reviews reports and may suspend communities, remove verification, or restrict accounts. [Appeals process: to be defined by ONEKO OÜ.]'] },
    { h: 'Your content', p: [
      'You keep ownership of what you write (community names, descriptions, messages). You give ONEKO OÜ permission to store and display it as needed to run the service (for example showing a public community description on its page). Do not post anything you do not have the right to share.'] },
    { h: 'Third-party platforms', p: [
      'Links lead to services we do not control. Their terms and privacy practices apply there, and we are not responsible for them.'] },
    { h: 'Availability, changes and liability', p: [
      'We try to keep the service available but do not promise it will always work or be error free. We may change or stop features. [Limitation of liability, warranty disclaimers and consumer-law wording: to be drafted by ONEKO OÜ\'s legal adviser, as required by applicable law.]'] },
    { h: 'Privacy', p: ['How we handle personal data is explained in the Privacy Policy at /privacy.'] },
    { h: 'Governing law and contact', p: ['[Governing law and competent courts: to be defined by ONEKO OÜ.] Contact: [contact email].'] },
  ],
};
