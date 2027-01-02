/**
 * House rules for free samples, version 1 (researched December 2026; sources in the last section).
 * Project managers edit any section in the app: their version is saved in public.sample_rules and
 * replaces the one here. *(house)* marks our own rules with no source behind them.
 */
export type RuleGroup = 'Basics' | 'Clips' | 'Niches' | 'Books' | 'Build' | 'Sources';
export interface RuleSection { key: string; title: string; group: RuleGroup; prompt: boolean; body: string }

export const DEFAULT_RULES: RuleSection[] = [
  { key: 'general', title: 'Every sample', group: 'Basics', prompt: false, body: `**Every sample** *(house)*
1. **It's theirs.** Use their real name, business, brand colour, logo, prices and words from their reply. Nothing generic.
2. **Never say AI.** Nothing the prospect sees mentions AI, Claude or any tool. No tool watermarks.
3. **Check it like a client would.** Watch or read it start to finish on a phone before you send it.
4. **Files:** videos as MP4 (H.264, under 100 MB), images as PNG or JPG, documents as PDF. Any other file works too. Name them for the prospect, e.g. "Torres Realty - clip 1.mp4".` },
  { key: 'clips_rules', title: 'Talking-head clips', group: 'Clips', prompt: false, body: `### House rules
1. **Format.** Export 9:16 MP4 at 1080×1920 [S1].
2. **Length.** Reels: 30–60 s. In a 9.7M-Reel 2026 study, the 45–60 s band had the best engagement (0.35%) and median views (10,374). Reels over 180 s dropped sharply [S2]. Shorts: 15–30 s, since 11–20 s earned the most median views [S3].
3. **Hook.** Land it within 1–1.5 s [S4] and make the promise by 3 s [S5]. Skip greetings and logos and open on the strongest sentence, even mid-thought.
4. **Hook in three places:** the spoken line, an on-screen text hook and the post caption's first line [S6]. Keep the text hook to 8 words or fewer, on screen from frame 1 *(house)*.
5. **Opening frame.** Show motion within 1 s (a punch-in or a gesture), never a static stare. Put a number, price, place or timeframe in the first 3 s [S7].
6. **Cut dead air.** Cut pauses, ums, false starts and retakes [S1]. Run silence removal first, then tighten by hand [S8].
7. **Punch-ins.** Zoom to about 110% at jump cuts and about 120% for emphasis. Change only at sentence boundaries, never mid-word. A shot running past 8–9 s is a good place for a punch-in [S9].
8. **B-roll.** Cut to B-roll when the speaker describes something visual or lists items. Come back to the face for the hook, the main point and the CTA [S1].
9. **Sound effects.** Use only a few, on purpose: a whoosh on a transition, a pop on a graphic [S1].
10. **Audio.**
    - Denoise, then set voice peaks at −6 to −3 dB. Fade music in over 200 ms [S7].
    - Keep the music bed about −18 to −22 dB under the voice [S10].
    - Master to about −14 LUFS [S11].
11. **Captions.**
    - Use word-by-word karaoke highlight, now the default for talking videos [S12].
    - Show 1–3 words at a time for opinion or energy, 3–5 for teaching [S12], max 2 lines [S1].
    - Font: Montserrat Bold or ExtraBold. Alternates: Proxima Nova Bold, Anton, Poppins [S12][S13].
    - Size 55–75 pt. White with a black stroke or shadow. Color one emphasis word per line in the brand color or yellow [S12].
    - Emoji: 0–1 per clip *(house)*.
12. **Safe zones.**
    - Keep text inside the centered 900×1400 cross-platform area [S14].
    - Avoid the bottom 25% and the top 15% [S15].
    - TikTok margins: 108 top, 320 bottom, 60 left, 120 right. Reels: 220 top, 420 bottom [S16].
    - Never put text over the face.
13. **Dated, avoid:** thin fonts, unoutlined light text, rainbow gradients, flashing or spinning text, typewriter effects on speech, walls of text [S12].
14. **Keep it human.** Instagram's head expects raw, real content to win in 2026, and "too slick, skin too smooth" now reads as AI [S17]. No beauty filters, no AI avatars.
15. **Watermarks.** No other app's watermark: Instagram doesn't recommend those Reels. The prospect's own logo is fine [S18].
16. **Ending.** Either loop, with the last line flowing back into the opening and the CTA in the post caption [S19], or end on a 2 s CTA. Comment-keyword CTAs ("Comment PLAN and I'll DM it") were used by every top post in one creator analysis [S20].

### Hook bank
- "Stop [habit]. It's why [pain]."
- "Everyone says [belief], but [contrarian take]." [S5]
- "3 signs your [problem] isn't [assumed cause]." Lists work best at 3–7 items [S5].
- "I wish I knew this before [event]." or "Can I be honest about [topic]?" [S5]

### Three mixable looks
Pick one base look and borrow at most one element from another.

- **A. Bold & Punchy.** ALL CAPS Montserrat ExtraBold, 1–3 words, emphasis word in the brand color. Punch in at every jump cut, whoosh on hard transitions, upbeat bed. 20–40 s. For coaches, agents and younger audiences.
- **B. Podcast Split + Karaoke.**
  - Stack both speakers (Split) to show them talking and reacting, or use Fill to cut to whoever is talking [S21].
  - 3–5-word karaoke captions.
  - An episode-name chip at the top, little or no music. 30–60 s.
- **C. Calm Premium.** Mixed case, 3–5 words, white with a soft shadow. Slow push from 1× to 1.08× over 4–7 s [S9]. Almost no sound effects, bed at −22 dB, and meaningful pauses kept. 30–60 s. For health, luxury real estate and therapists.` },
  { key: 'clips_prompt', title: 'Clip prompt', group: 'Clips', prompt: true, body: `Cut a FREE SAMPLE short-form clip. Apply §1 house rules, Look {A|B|C} (+ borrow: {element}), and the {niche} add-on in §2.
Prospect: {prospect_name}, {business_name}, niche: {niche}
Source video: {source_link} (consider: {timestamps|"find the best"})
Main pain/goal: {pain}
Discovery answers: {answers}
Brand color: {hex}; logo: {logo_link|none}
CTA: {comment keyword|call|DM|link}: {phone_or_cta_text}
Platform: {Reels|TikTok|Shorts}
Deliver:
1. Top 3 moments (timestamps), each with its opening line and why it hooks in 1.5 s.
2. Edit list: cuts, punch-ins with %, B-roll beats, sound effects, music dB.
3. On-screen text hook (≤8 words) plus 3 alternates from the hook bank.
4. Caption spec: word groups, emphasis words in {hex}.
5. Ending: loop or CTA, with exact wording.
6. Post caption (≤2 lines + CTA) and a {niche} compliance check.` },
  { key: 'realestate', title: 'Real estate', group: 'Niches', prompt: false, body: `**Real estate**
- **Opening frame.** Open on the most specific, striking frame, not the address or an agent intro [S22]. Another source prefers the exterior [S23], so test both.
- **Price hook.** "$700,000 in [city], right now." Then show the house and name the trade-off [S23].
- **Structure.** 3–5 clips of 1–3 s each, one per feature: exterior, living room, kitchen, primary bedroom, outdoor space. Put the CTA in the final 3–5 s. Total 20–30 s, with burned-in captions [S22]. For before/after, open on the payoff [S23].
- **Fair Housing.** Describe the property, never the people who should live there. "Four blocks from the light rail" is fine. "Great for families", "safe" and "good schools" can read as steering [S23]. Violations are judged by effect, not intent [S24]. Label virtual staging and AI edits [S23].` },
  { key: 'podcast', title: 'Podcast and YouTube', group: 'Niches', prompt: false, body: `**Podcast / YouTube**
- **Where to start.** Start on the claim, not the setup question; most clips fail by starting in the wrong place [S25].
- **What to pick.** The clip must make sense on its own [S26]. Look for opinions, stories with a payoff, disagreements and numbers. If the clip needs context, add one line of text *(house)*.
- **Layout.** Split for back-and-forth, Fill for monologue [S21]. Cut at natural pauses [S26].` },
  { key: 'health', title: 'Health practitioners', group: 'Niches', prompt: false, body: `**Health practitioners (physio, chiro, dental, therapy)**
- **Formats:**
  - Myth-busts
  - "3 signs…"
  - A narrow claim plus when it fails, e.g. "Knee pain doesn't always mean stop squatting" [S27]
- **Claims.** Educate, don't promise. No guaranteed results [S28] and no treatment claims without evidence [S29]. Use phrasing like "may help" or "book an assessment".
- **Testimonials and consent.**
  - Australia: no testimonials in ads the clinic controls [S29].
  - US: an identifiable patient needs written HIPAA authorization, and any material connection to a product must be disclosed (FTC) [S30].
- **Titles.** A non-medical "Dr" must name the profession, e.g. "Dr Lin (chiropractor)" [S29].
- **Default look:** C.` },
  { key: 'cover_rules', title: 'Book covers', group: 'Books', prompt: false, body: `**Rules**
1. **Copy the genre.** It's a lookalike contest: match the subgenre's top 100 on imagery, color and type. Brief the design from 2–3 reference covers [S31].
2. **Read at thumbnail size.** One focal point, high contrast. Titles often fill 70–80% of the cover. "Clarity beats cleverness" [S32].
3. **Genre cues:**
   - Thriller: bold condensed type, author name as the brand.
   - Fantasy: ornate display type.
   - Literary: oversized sans or clean serif [S32].
   - Romance: cartoony illustration.
   - Self-help: mostly text-only covers [S31].
   - Memoir: photoreal works [S32].
4. **Trends.** Painterly or textured art over stock photos, and stark white backgrounds. Avoid busy AI compositions: "Covers are not summaries. They are signals." [S32]
5. **Export.** 2,560 px tall × 1,600 px wide (1.6:1), JPEG or TIFF [S33].` },
  { key: 'cover_prompt', title: 'Cover prompt', group: 'Books', prompt: true, body: `Design a FREE SAMPLE ebook cover. Apply §3.
Prospect: {prospect_name}. Title: {title}. Subtitle: {subtitle}. Author: {author}
Genre/subgenre: {genre}; reader: {reader}; promise: {promise}
Reference bestsellers: {2-3 links}; brand color (optional): {hex}
Give 3 concepts (image, palette, font pairing, layout), then produce the best one at 2560×1600 (H×W).
Self-check: title readable at thumbnail size, one focal point, genre obvious in 1 second.` },
  { key: 'read_rules', title: 'Free editorial read', group: 'Books', prompt: false, body: `**Rules** *(house)*
1. **One page, warm and specific.** Open with what already works, in their words: quote two lines you loved.
2. **Three strengths, three fixes.** Each fix names the page or chapter, shows the problem in one sentence and the better version in one sentence.
3. **A sample edit.** Edit their first 300 words line by line (tracked changes or before/after), so they feel what working with us is like.
4. **Market fit.** Name 2–3 comparable bestsellers and where their book sits next to them.
5. **No grades, no scores, no "AI said".** Sound like a senior editor who read it closely.
6. **Export.** A PDF on our letterhead, plus the sample edit as a second page.` },
  { key: 'read_prompt', title: 'Read prompt', group: 'Books', prompt: true, body: `Write a FREE SAMPLE editorial read. Apply the free-read rules.
Prospect: {prospect_name}. Title: {title}. Genre: {genre}
Manuscript or excerpt: {source_link}
What they want from the book: {pain}
Their answers: {answers}
Deliver: the one-page letter (3 strengths with quotes, 3 fixes with before/after), a line edit of the first 300 words, and 2-3 comparable bestsellers.` },
  { key: 'prototype_rules', title: 'App prototypes', group: 'Build', prompt: false, body: `**Rules**
1. **Three screens:**
   1. Welcome screen: a one-line value prop and passkey sign-in [S34].
   2. Home dashboard: bento cards with one hero number *(house)*.
   3. The "money" screen: the core result, such as a confirmed booking or a progress report.
2. **Real content.** Use the prospect's real brand, services and prices. That is what makes it a wow *(house)*.
3. **Layout.** Put primary actions in the bottom third and use a bottom tab bar [S34].
4. **Style.**
   - A flat base with subtle depth.
   - Glass blur only on overlays and toasts, never on forms.
   - A dark variant with layered surfaces [S34].
5. **Motion.** Keep it restrained and purposeful, not decorative [S35].
6. **Deliverable.** One PNG per screen in an iPhone frame, plus a combined hero image *(house)*.` },
  { key: 'prototype_prompt', title: 'Prototype prompt', group: 'Build', prompt: true, body: `Build a FREE SAMPLE 3-screen mobile app prototype. Apply §4.
Prospect: {prospect_name}, {business}, niche: {niche}
Users: {who}; core job: {core_action}; pain today: {pain}
Brand: {hex}, logo {link}, tone {tone}; real content: {services/prices/names}
Screens: 1) Welcome 2) Home dashboard 3) {money_screen}
Output: one HTML/Tailwind file, 3 phone-framed screens side by side, light/dark toggle.` },
  { key: 'sources', title: 'Sources', group: 'Sources', prompt: false, body: `## 5. Sources
- S1 https://www.submagic.co/blog/how-to-edit-talking-head-videos
- S2 https://socialinsider.io/blog/instagram-reels-length/
- S3 https://quso.ai/research/youtube-shorts-length
- S4 https://nestscale.com/blog/increase-tiktok-hook-rate.html
- S5 https://www.opus.pro/blog/instagram-reels-hook-formulas
- S6 https://nowbam.com/?p=168932
- S7 https://www.opus.pro/blog/viral-tiktoks-first-3-seconds-2026
- S8 https://www.opus.pro/blog/video-editing-tips
- S9 https://www.skills.sh/forward-future/scarlet/punch-in
- S10 https://www.storyblocks.com/resources/tutorials/how-to-balance-audio-premiere-pro
- S11 https://dj-master-web.vercel.app/en/blog/instagram-reels-audio-en
- S12 https://blitzcutai.com/blog/tiktok-caption-trends-2026
- S13 https://www.submagic.co/blog/best-font-for-subtitle ; https://blitzcutai.com/blog/best-caption-fonts-reels-2026
- S14 https://adaptlypost.com/blog/social-media-safe-zones-2026-complete-guide
- S15 https://www.opus.pro/blog/tiktok-caption-subtitle-best-practices
- S16 https://www.ignitesocialmedia.com/content-creation/what-are-the-safe-zones-for-tiktoks-and-instagram-reels/
- S17 https://www.engadget.com/social-media/instagram-chief-ai-is-so-ubiquitous-it-will-be-more-practical-to-fingerprint-real-media-than-fake-media-202620080.html ; https://www.socialmediatoday.com/news/instagram-chief-outlines-the-challenges-of-ai-content/808674/
- S18 https://creators.instagram.com/original-content-guidelines/ ; https://www.tubefilter.com/2021/02/10/instagram-reels-with-tiktok-watermark-less-discoverable/amp/
- S19 https://virvid.ai/blog/looping-structure-shorts-retention-2026
- S20 https://dev.to/whoffagents/i-studied-40-viral-ai-reels-to-find-what-actually-works-with-real-numbers-m6e
- S21 https://www.opus.pro/blog/how-to-edit-podcast-shorts-like-a-pro-using-opus-clip-pc-mac
- S22 https://trydunphy.com/blog/how-to-create-instagram-reels-for-property-listings
- S23 https://shhots.ai/blog/real-estate-reels-ideas/
- S24 https://bulletins.ncrec.gov/fair-housing-10/
- S25 https://www.buzzsprout.com/2616339/episodes/19403150-i-beat-the-world-s-best-editors-with-one-simple-trick
- S26 https://quso.ai/blog/how-to-edit-podcast-shorts-like-a-pro.html
- S27 https://www.physitrack.com/insights/how-to-grow-instagram-physical-therapist
- S28 https://collegept.org/standard/advertising-standard
- S29 https://www.ahpra.gov.au/Resources/Advertising-hub/Resources-for-advertisers/All-professions-examples.aspx ; https://www.ahpra.gov.au/Publications/Advertising-resources/Legislation-guidelines/Summary-of-advertising-obligations.aspx
- S30 https://www.hipaajournal.com/social-media-in-healthcare/ ; https://www.jdsupra.com/legalnews/physicians-beware-of-ftc-rules-for-6500782
- S31 https://kindlepreneur.com/book-cover-design-lessons/
- S32 https://damonza.com/6-book-cover-design-trends-for-2026/
- S33 https://kdp.amazon.com/en_US/help/topic/G200645690
- S34 https://muz.li/blog/whats-changing-in-mobile-app-design-ui-patterns-that-matter-in-2026/
- S35 https://inkbotdesign.com/creative-app-design-trends/` },
];
