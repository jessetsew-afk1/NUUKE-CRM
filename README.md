# NUUKE

The studio's CRM: a one-card-at-a-time dialer for sales, a project workspace for production,
a portal for clients, attendance and payroll for everyone, an admin control room, and a little
agent for every person who signs in.

- React + TypeScript + Vite, Tailwind, Framer Motion, glass "aurora" design with light and dark themes
- Supabase: Postgres, sign-in, live notifications and scheduled jobs. Every permission is enforced
  in the database with row level security, not just hidden in the app.
- Netlify: hosts the app plus one small function that creates logins


**Outreach department** (admins: Company > Outreach department) — NUUKE's cold email, sent by Sellbird from 19 inboxes on the server. The server copies every email and reply into `email_leads` / `email_messages` every 10 minutes and carries out approvals written to `email_actions`; `email_queue` holds where each lead came from (our CRM or the nightly research) with its department, niche and hook.
  - **Priorities:** Ashar's board. *Priority 1 · build now* (approved, soonest deadline first, overdue in red, **Mark built** with the file link), *Priority 2 · said yes* (questions sent, waiting on answers), *Answered* (approve the deadline reply), *Built · ready to deliver*, then *Delivered* and *Calls booked* (Booked / Went quiet / Won / Lost).
  - **Replies:** Sellbird's drafts waiting for approval: **Approve**, edit and **Send my edit**, or **Reject**. The first-yes questions go out on their own. Plus every reply that came in.
  - **Leads:** everyone emailed, searchable by department and stage; open one for the hook, the Drive folder, notes, the stage and the whole thread.
  - **Analytics:** emails sent per day against the 165-a-day target, the path from emailed to won, and breakdowns by department (with queue left and runway), niche, inbox, lead source and reply type, plus research leads added per night.

---

## What each person gets

**Sales reps**
- **Texts** (only for reps who have been given a text kit): a hand-picked list of leads to text from Zoom Phone, each with its message ready.
  - **Send text** copies the message and opens a new Zoom text with the lead's number already in. The rep pastes (Ctrl+V, or hold and Paste on a phone), checks it and sends, then ticks **Texted**. Later they tick **Replied** or **Opted out**; **Undo** puts a lead back.
  - Zoom can't fill in the words of a text, only the number, so the paste is the one manual step. It needs the Zoom app (6.1 or newer), not Zoom in a browser.
  - The button only works between 9am and 8pm in the lead's own time zone; their local time is on each card.
  - **Search** by name or number (3+ digits) looks through every list, so a lead is found whether or not they've been texted.
  - **Time zone filter:** one chip per zone with its local time (green dot while it's 9am to 8pm there), plus **Open now** for everyone who can be texted right now.
  - Two message versions run side by side, and the top of the page shows texted, replied and opted out for each, to see which works better.
  - Someone who opted out can't be marked texted again. Admins see every kit. Kits are loaded by an admin with SQL into `text_kit`.
  - **Hand out leads** (admins): give any number of leads still to text from one person to another, e.g. 50 to each appointment setter. The last ones in the giver's list move; texted and replied ones stay. Admins can also view one person's list at a time.
  - **Appointment setters** get Texts in their phone's bottom bar when they have leads. The kits are written in Isaiah's voice, so a setter's copy opens with their own name ("Ashley here, from Isaiah's team.", or "Soy Ashley, del equipo de Isaiah." in Spanish).
  - **Follow-ups:** anyone who hasn't replied or opted out gets a **2nd text** 3 days after the 1st, then a **3rd** 3 days after the 2nd. When one is due the card shows it with its own Send button (same 9am to 8pm rule), and the rep ticks **2nd text sent** / **3rd text sent**. **Follow-ups due** lists them, and the page opens there when any are due. Undo takes back the latest follow-up only. Anyone who replied or opted out gets no more.
  - **Writing follow-ups** (admins): the Follow-ups panel downloads a sheet (CSV) of everyone still waiting on an answer, with what they asked for and their 1st text. A bot fills in **Follow-up 2** and **Follow-up 3**, and **Said no** (yes) for anyone who said no; **Upload filled sheet** saves them. Rows match by Text ID, or by phone. A blank follow-up keeps the one already saved; Said no opts the person out. Follow-ups are written in Isaiah's voice like the 1st text, and "Isaiah here", "it's Isaiah" or a "- Isaiah" sign-off become the sender's name.
  - **Reply assistant:** when a prospect texts back, the rep taps **They replied** and pastes their message. It's saved to that prospect's conversation, the text is marked Replied, and Claude suggests an answer, written as the rep, following the playbook and knowing everything said so far (the 1st text, follow-ups, every reply, caller notes). The rep can edit it, send it from Zoom (**Send in Zoom**), and tick **Sent** so the next suggestion knows. **Try again** takes a note ("shorter", "in Spanish"). Someone who texts STOP is opted out with no reply; "no" offers **Opt them out**. Replied prospects get a **Reply** button for the next message. Reps see their own conversations, admins see all.
  - **Playbook** (admins): the instructions every suggestion follows (who NUUKE is, the offers, tone, never quoting prices, how to handle questions), edited on the Texts page.
  - The assistant runs in `netlify/functions/reply-assist.mts` and needs **`ANTHROPIC_API_KEY`** in Netlify (an API key from console.anthropic.com, billed per use, separate from any Claude subscription). The key never reaches the browser.
- **Team** (admins, and salespeople an admin marks as **Sales lead** in Team & access): every rep's calls, connects, meetings booked, Zoom texts sent (and follow-ups), replies and texts left, for today, yesterday, 7 or 30 days (days run 10pm to 10pm US Eastern). Open a rep for how their calls ended and their calls and texts per day. Replies count against the texts sent in the same range. A sales lead sees these numbers only, not other reps' leads, deals or pay.
- **Dialer.** Filter by service, platform and enquiry date, press **Start**, and work one card at a time.
  - **Card:** name, emails, platform, service, date, query details, old notes from the sheet, and call history.
    - **Phone numbers:** each number gets its own **Copy** and **Call** button, so a lead with two or three numbers is dialled one number at a time in Zoom Phone. Numbers the sheet put under an email column, and emails it put under Phone, are shown where they belong.
    - **Edit:** fixes any detail, or adds numbers. The change is written on the lead's history. Opening Edit on a card with mixed-up columns puts each number and email in the right box, so **Save** fixes it for good.
    - Long links and queries wrap inside the card, so the outcome buttons and **Done** always stay on screen.
  - **Message ideas:** texts for Zoom Phone, emails (with **Open in email**) and a call opener, written from what the client wrote.
    - **The query comes first.** NUUKE reads the part the client typed (on Bark, the text under *Message*) and picks out the details they gave: their brand or business name, their website, a book, podcast or event and when it comes out, what they already have ("I have the content") and what they need help with.
      - Those details are written into every message. A card for someone launching *Healing Heart Co.* and a book called *Dear Healing Heart* opens with: "It was for Healing Heart Co., your brand, and also your book, Dear Healing Heart. Did the book come out on May 5 like you planned?"
      - A **What they told us** strip shows the details it found, so the rep can check it read the query right.
    - Only when there's no query are the messages written from the service they picked.
    - They follow current cold-outreach practice: give the reason for calling, acknowledge the flood of calls marketplace leads get, ask one easy question about *their* thing, and end with a no-pressure break-up message.
    - Plain punctuation only: no long dashes, which read as machine-written.
    - The messages that suit the current follow-up are highlighted.
    - Everything can be edited before copying. Do not call leads get no messages.
  - **My quick messages:** each rep writes and saves their own messages (only they can see them) and copies them onto any lead. `{first name}`, `{my name}`, `{company}` and `{service}` are filled in for the lead on screen.
  - **Logging:** a status dropdown, one-tap shortcuts, notes, then **Done** or **Skip**. Every action is logged.
  - **Coming back:** after every call the client comes back to the same dialer **2 days later** (days off are skipped), however many calls it takes. No answer, voicemail, not interested, wrong person and number not valid all come back.
    - Only **Do not call**, a **meeting set** (and anything after it), or a **won** deal take a client off the cards.
    - A call-back at a time the dialer picks comes back at that time.
  - **One client, one card:** the queue shows due call-backs first, then new numbers and 2-day repeats shuffled together (a new shuffle each day). The same client is never shown twice in a session.
    - Do not call with any dialer takes that client off every dialer's cards.
    - When one dialer sets a meeting, the other dialers holding the same client stop calling them.
  - **Booking a meeting:** the client's time zone is guessed from their area code. The rep types the time the client agreed to, and NUUKE shows Pakistan time next to it. The rep can also:
    - pick a technical manager
    - add the meeting link
    - paste the call transcript
    - add the client's website, socials and notes for the technical manager
  - **Progress:** a 250-a-day progress bar, a session timer, and a celebration at target.
  - **Cold call sheets:** reps the admin has put on a cold call sheet see a **What to dial** choice above the filters: **My leads** or the sheet, with how many cards are ready.
    - A session on a sheet shows only that sheet's businesses, Priority A first, then B, then C, in the sheet's order. Normal dialing never shows them.
    - Everyone on the sheet shares it. A business stays with whoever gets it first and comes back to them every 2 days, so no business is called by two people. Cards a rep was shown but didn't call go back for the others when they press **End** (or after 12 hours).
    - The card shows the business, who to ask for, the phone, links (website, socials, map), the call hook and review pain in colour, and everything else the sheet says.
    - **Fill in while calling:** the columns the sheet leaves for the caller (After-hours call, Lunch call, Reached owner?, numbers they're told) are on the card, with the sheet's own dropdown choices. They save as you tap.
    - The sheet's own "How to use" notes sit under the card in place of message ideas, next to **My quick messages**.
- **My leads:** search and filter every assigned lead; tap one to open its card iOS-style and log a call.
- **Pipeline:** drag-and-drop Kanban (Prospect → Meeting → Proposal → Negotiation → Won/Lost) with values, likelihood, next steps and expected close dates.
- **Meetings:** a week strip, upcoming meetings, one tap to mark held, no-show or cancelled, and **Edit** to reschedule or change anything. The technical manager is told.
- **Call log:** everything they've done, by day.
- **Analytics:** dials, pick-up rate, prospects, meetings, closed amounts, funnel, outcome mix, forecast, and a projection to pay day.
- **Leaderboard:** live podium by appointments, closed $, prospects, dials or connects. Totals only.

**Everyone on the team: Mini Games**
- Tic-Tac-Toe, Checkers, Chess and Ludo (2 to 4 players), in simple 2D.
- **Break time only.** The games unlock when you start a break and lock again when it ends.
  - Admins, and anyone whose attendance isn't tracked, have no breaks, so they can play any time.
- **Invite anyone.** People free to play right now are listed first. Everyone else gets a notification and can join on their break.
- Games wait between breaks: a move only counts while you're on a break, so a chess game can run over several days.
- The database checks every move: whose turn it is, that you're on a break, and that nobody moved in between. It also rolls the Ludo dice, so nobody picks their own number.
- Invites nobody answers lapse after 3 hours; a game nobody touches for a week ends.

**Production (developers, designers, marketing)**
- **My workspace:** today's tasks (overdue, today, this week) with tick-to-finish, team progress for the week, what's coming up, and every project they're on. Nobody sees a project they haven't been added to.
- **Each project has:**
  - **Board:** a drag-and-drop Kanban (Backlog → To do → In progress → In review → Done), or a Monday-style **table** with colour status cells. Filter by sprint, person or search; quick-add right in a column.
  - **Tasks:** owner, priority, due date, labels, sprint, comments, and an **internal** switch to hide a task from the client. Each task also says **what it involves**, its **deliverable** (what shows it's done) and **who does it**: NUUKE, the client, or both (with the owner as the plan words it). Board cards show the client's name when it's theirs, and a diamond on gates.
  - **Sprints:** plan, start and finish sprints, with a live burndown. Unfinished work rolls into the next sprint or the backlog.
  - **Calendar:** the project's plan in one place, for the team and the client alike. Every dated task is on it and on the board at the same time.
    - **At the top:** the phase you're in (its goal, days and progress), the next gate and how far away it is, and four counts: late, next 7 days, waiting on the client, done. Tap a count to see just those.
    - **Month:** days tinted by phase, "Day 12" on each day of the plan, colours for who does what (NUUKE purple, the client orange, together green), diamonds for gates and the launch, late tasks in red, campus days and holidays quietly underneath.
    - **Plan:** the whole plan as a list by phase and week, each task with its deliverable, owner, status and who's on it. It opens at today.
    - Filter by NUUKE, the client or **Mine**; hide what's done. Tap any task to open it right there.
    - **Phases** are sprints: the one whose dates have come starts by itself, and an ended phase hands its unfinished tasks to the next.
    - **Alerts:** whoever is on a task, or the project lead while nobody is, hears the day before, on the day and the first day it's late. A new task on the calendar with nobody on it alerts the lead. The client hears about their own tasks the same way.
    - **Import a plan:** drop a NUUKE plan file or a sheet with Day (or Date), Task, What it involves, Owner, Deliverable and Phase columns, pick Day 1, check the preview, and every task lands on the calendar and the board in its phase. One alert for the team and one for the client, not one per task. Importing again adds only what's missing.
    - **Move dates:** when the start or the launch moves, shift everything from a day onward by however many days; everyone is told.
  - **Content calendar:** social posts for every platform, moved from idea → drafting → ready → scheduled → posted, with the creative attached.
  - **Files:** upload wireframes, designs, documents and videos (up to 50 MB), or add Figma, Google Docs, YouTube or Loom links that play inside NUUKE. Upload new versions; send any file to the client for review.
  - **Team** and **Messages** with the client.
- **My tasks** and **Calendar** pages across all their projects.

**Clients**
- They sign in and see only their own project. If they have more than one, they switch from the top.
- **The big red dot:** when the team shares something for review, the client gets a red **Review now** alert in the app, in their notifications and on the project.
  - **Pinned comments:** they click anywhere on a design to pin a comment.
  - **Decision:** they **Approve** or **Ask for changes**, and the team is told instantly. Reminders go out if it waits more than two days.
- They see the team, progress, sprints, the board, both calendars and a live activity feed, but only what the team has marked as visible to them.
- On the calendar, tasks that are theirs show their name; they open each one to see what it involves and what it delivers, and mark their own tasks **Started** or **Done** (the team is told).
- **Messages** go straight to the team, and admins are alerted.

**Everyone on staff**
- **Shift clock:** signing in starts the shift timer; **Sign out** ends it. A break button counts down the one-hour allowance.
- **Pay & attendance:** an estimated payslip with every deduction explained, plus an attendance calendar for the 20th–20th period.
- **My agent:** dress up your agent. Items: 12 skin tones, 11 hairstyles including hijab, 11 headwear options, 9 outfits including kurta, glasses, sidekick pets and backdrops. Rare items unlock by hitting milestones.

**Owner only: Finance vault** (`/admin/vault`)
- Only the owner's login (the email in `vault_config.owner_email`, `jesse@nuuke.us`) sees it, and only after typing a passcode the owner sets the first time. Anyone else, even another admin or someone who changes their email, is refused. The vault is pinned to the owner's account when the passcode is first set.
  - The vault tables have no API access at all; everything goes through functions that check the owner and a 30-minute unlock token. Five wrong passcodes lock it for 15 minutes; every attempt is in the access log (Settings).
  - Forgot the passcode? Reset it in the database: `update vault_config set passcode_hash = null, owner_id = null;` then set a new one.
- **Log a client payment:** one form for one payment's whole trip: what the client paid ($ or £), each fee and tax taken off (a % and/or a fixed amount: PayPal fee, merchant fee, withholding tax…), the route ($ → £ → Rs, $ → Rs or £ → Rs) with the rates you got, bank charges, and optionally what actually landed. A live "money's journey" shows each step, what you kept and your real rate. Saving writes the revenue, each fee and tax, the conversion cost (against the market rate) and bank charges as separate lines that add up to what landed. It shows as one row and edits as one; the last rates and fees are remembered.
- **Money in & out:** one line per item per month: revenue, refunds, cost of delivery, commissions, salaries, rent, marketing, software, other expenses, depreciation, interest, taxes, equipment, investment received, capital returned and profit share paid. Each picks a type you name yourself (Settings → Types of money); USD or PKR at a saved rate; repeating lines copy to next month in one click; **Pull from the CRM** offers the month's payments, won deals, PayPal fees, refunds, commissions and salaries on file.
- **Monthly numbers:** agents, staff, leads, meetings, clients closed/active/lost, billable hours and the month-end balance sheet (cash, receivables, payables, loans…), for the company or each investor team.
- **Overview, Statements, Metrics & ratios:** everything is worked out from those two, so one change updates every figure. P&L, cash flow and balance sheet; 84 metrics (ROI, CAC, CTI, LTV:CAC, margins, EBITDA, churn, runway, break-even, DSO, current ratio, IRR…), each with a one-line definition, formula and benchmark. **Simple** shows the key ones in plain words; **Pro** shows everything.
- **Investors:** a card each with their investment, profit share % (of net profit, gross profit or revenue), losses carried forward or not, target return and agreement. Their panel shows the month (revenue, gross profit, agents, clients closed, commissions, rent, expenses, their share), month-by-month account, ROI, yearly ROI, total value multiple, IRR and payback. **Monthly report PDF** downloads a one-page statement for them.
- **Glossary:** ~140 accounting, investor, legal and tax terms in one line each. **Company report PDF** follows Simple/Pro.

**Admin**
- **Overview:** who's online, on break, late or missing; today's floor numbers; alerts; top closers; lead health; payroll estimate.
- **Leads & import:** upload the Google Sheet as CSV or Excel.
  - Columns are matched automatically and dates are read correctly.
  - Each client is imported once: a client who appears twice in the sheet becomes one card, and a dialer is never given a client they already have. Clients marked Do not call, or with a meeting set, are never handed out again. Blank rows are dropped.
  - Leads can go to one rep, be split evenly (every client to one rep), or follow the sheet's *Assigned to* column. Giving someone the whole sheet a second time only adds what they're missing.
  - A client is matched by phone number (last ten digits, at least 7 digits), else personal email, else work email, else an identical row. Columns the sheet mixed up are read correctly: a number under *Personal email* counts as the phone, an email under *Phone* counts as the email, and digits inside an email are never a phone number.
  - 10,000 rows take about 2 seconds.
  - Then filter, bulk-assign, recycle or delete.
  - **Remove repeats:** one click leaves each dialer one card per client, and each client with one dialer, except the dialers you mark as having the whole sheet. Call history, meetings and deals move onto the card that stays. Preview first; nothing changes until you press Remove. Cold call sheets are left alone.
  - **Cold call sheets:** on **Import a sheet**, choose **Cold call sheet**, drop the Excel file (any layout), and pick who can dial it.
    - NUUKE finds the tab with the list (skipping tabs like "How to use" and "Dashboard"), works out what each column is (business, phone, email, who to ask for, priority, sheet number), and shows the first card before you upload. Any column can be changed.
    - Columns left empty for the caller become **fill in while calling** fields, with the sheet's dropdowns. Call date, outcome, notes and next step are logged by NUUKE on every call. Formula columns are left out.
    - The sheet's "How to use" tab becomes the notes dialers see; edit them freely.
    - Each business is added once; repeats and anyone marked Do not call or with a meeting set are skipped. Uploading into an existing sheet adds only what it doesn't have.
    - **Cold call sheets** (next to Import) shows each sheet's progress, who has called what, a summary of what dialers filled in, and lets you change who can dial it, edit the notes, **Download with answers** (the sheet back in its own columns, filled in) or delete it. Someone taken off a sheet hands back the businesses they hadn't finished.
- **Meetings calendar:** every meeting the team booked, in Week, Month or List view.
  - Each meeting is coloured by the client's time zone, with the client's own time shown next to it.
  - Times can be shown in Pakistan, Eastern, Central, Mountain, Pacific or UK time.
  - Filter by rep, technical manager or time zone. See which upcoming meetings have no technical manager yet.
- **Projects:** create a project, choose its team and project lead, and add the client's login (or create one on the spot). Edit, mark delivered or archive it later. A **client messages** inbox shows the latest from every client.
- **Team & access:** create logins, set role, salary in PKR, shift time and length, working days, dial and dollar targets; reset passwords; switch logins off; mark people as **technical managers**.
  - **When a salesperson leaves:** switch their login off and press Save; NUUKE goes straight on to **Hand over their work** (also on their card any time, and a switched-off person who still has work is flagged).
    - Pick one colleague (they get everything) or several (shared out evenly). A preview shows who gets how many clients, open leads, pipeline, deals and meetings before anything changes.
    - Each client goes to one person. A colleague who already has that client keeps it, and the two cards become one with both call histories.
    - Leads keep their place: call-backs, 2-day repeats, Do not call and meetings carry on. Open deals and booked meetings go with their client.
    - Cold call sheets: businesses they hadn't called yet go back on the sheet; the rest go to the colleague, who joins that sheet.
    - Won and lost deals, past meetings and every call they made stay in their name, so pay, stats and the leaderboard don't change. Everyone who gets work is told.

**Payment links** (salespeople, project managers who lead a project, and admins: **Payments** in the menu)
- **New payment link:** pick NUUKE, NUUKE.MARKETING or Story&House, type the client, what it's for, the lines, a discount and the tax (any name and %), in USD or GBP. A live preview shows exactly what the client will see.
- **Share it:** copy the link, or email it from billing@nuuke.us / billing@nuuke.marketing / billing@storyandhouse.us. The client pays by PayPal, card or Venmo with no PayPal account needed, and the same link becomes an animated receipt they can save as a PDF. They also get the receipt by email.
- **Follow it:** waiting → paid live on the page; refunds and disputes come in from PayPal by themselves. Links never expire; every 10 days a link stays unpaid, its maker is asked to keep it open or close it.
- **Commission:** a paid link becomes a won deal for its maker, worth the amount before tax in USD (GBP at the rate in Settings). Admins can give the credit to someone else, change the amount or switch it off. Test (sandbox) payments never count.
- Each company has its own look on the client's page, receipt and emails, and its own invoice numbers: NK-, NM- and SH-<year>-0001. One PayPal account takes the money for all three.
- Setup (PayPal app, Netlify keys, pay.nuuke.us / pay.nuuke.marketing / pay.storyandhouse.us, email) is in **Putting it online → Payments** below.

**Appointment setters** (role "Appointment setter": Outreach only, built for a phone)
- **Today:** what's due, in order: tomorrow's call reminders, rebooks, people who said yes, follow-ups due, then the next prospect, with a ring for the day's target (10, then 25, 50 and 100 a day by week).
- **Each prospect:** their latest episode or post, the 2-minute check, the voice-memo script with their personal line, and one tap to copy each message and open their Instagram (or Facebook) chat. A 90-second pause between memos keeps Instagram happy.
- **Automatic:** day-3 and day-7 follow-ups, "No reply" three days after the last note, the closer told about every yes, "send me info" and booking, a day-before reminder, $50 per held call, and the week's five numbers to the closer and admins every Friday.
- **Closer and admins:** Outreach in the menu shows every prospect and the numbers; mark each call Held or No-show, add prospects, and (admins) set the booking link, message, closer and pay per held call.
- Add NUUKE to the phone's home screen (Safari → Share → Add to Home Screen) and it opens full screen like an app.

**Technical managers** (any staff member the admin marks)
- **Client meetings:** the meetings they've been put on, as a calendar and an "Up next" list.
- **Prep sheet:** each meeting shows the lead's numbers, emails and query, plus everything the rep added: website, socials, notes and the call transcript.
- **Alerts:** they're notified when a meeting is booked, moved or cancelled, and 15 minutes before it starts. Production staff also see these meetings on their calendar.
- **Attendance:** a live board for any day, with each person's calendar, and day corrections (leave, holiday, forgiven late) with a note.
- **Payroll:** each period's salaries, deductions, tiers and commission; full payslips; CSV export; **Release** to freeze a period and notify everyone.
- **Activity log:** every change and every sign-in or sign-out.
- **Rules & settings:** every threshold below is editable, plus holidays.

### The rules (all editable)

| | |
|---|---|
| Late by under 15 min | on time |
| 15–45 min | **short day**: first one in a period is a warning, each after deducts a day |
| 45–90 min | **half day**: first one deducts half a day, each after deducts a day |
| Over 90 min, or not in | absent: one day deducted |
| Break | 1 hour within the 9-hour shift; alerts if exceeded |
| Forgot to sign out | reminder at shift end, automatic sign-out an hour later, admin told |
| No-show | admin and person told 30 min after shift start |
| Pay period | 20th to the 19th; a day's pay = salary ÷ scheduled working days |
| Sales ≤ 30% of target | 30% of salary |
| 30%–100% | full salary |
| ≥ 100% | full salary + 25% commission on the period's closings (USD → PKR at the set rate) |
| Follow-ups | the next working day, up to 4 calls, then the lead rests |
| Recycling | every closed lead except *Do not call* (and *Won*) returns to the same rep after 2 days for a new round |

---

## Running it on your computer

You need Node 20+, Docker Desktop and the [Supabase CLI](https://supabase.com/docs/guides/cli).

```bash
npm install
supabase start          # local Postgres + Auth + API in Docker
npm run seed            # demo studio: 9 staff, 2 clients, 15,000 leads, 4 projects, six weeks of history
npm run dev             # http://localhost:5173
```

Copy `.env.example` to `.env.local` and fill it from the output of `supabase start`
(API URL, publishable key, secret key), plus
`DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres` for the seed.

Demo logins (password `NuukeDemo!2026`):

| | |
|---|---|
| Admin | `admin@nuuke.test` |
| Sales | `zoya@nuuke.test`, `hamza@nuuke.test`, `sana@nuuke.test`, `bilal@nuuke.test`, `mehak@nuuke.test` |
| Production | `faisal@nuuke.test`, `ayesha@nuuke.test`, `umar@nuuke.test` |
| Clients | `sarah@halcyon.test` (two projects), `leo@brightbrew.test` |

`node scripts/check-rules.mjs` signs in as different people and checks 230 permission and business rules.
For example:
- a rep cannot see a colleague's leads or pay
- a client never sees internal tasks, files, or another client's project
- only the client can approve a deliverable
- a rep can only edit their own leads
- a technical manager sees only their own meetings and those leads
- Do not call never comes back

---

## Putting it online (Supabase + Netlify)

Supabase is needed: it is the database, the logins and the scheduled jobs. The free plan works
to start. Free projects pause after a week with no visits, so move to Pro ($25/month) once the team relies on it.

### 1. Supabase
1. Create a project at [supabase.com](https://supabase.com). Pick the Mumbai or Singapore region (closest to Pakistan).
2. **Database → Extensions:** turn on **pg_cron** (it runs the attendance and meeting jobs every five minutes).
3. Load the database. Either:
   - with the CLI: `supabase link --project-ref <your-ref>` then `supabase db push`, **or**
   - in **SQL Editor → New query**, paste all of `supabase/setup-all.sql` (every migration in one file) and press **Run**.
4. **Authentication → Sign In / Providers → Email:** turn **off** "Allow new users to sign up".
   Only the admin creates logins. You can also turn off "Confirm email".
5. **Authentication → URL Configuration:** set **Site URL** to your Netlify address.
6. Create yourself: **Authentication → Users → Add user** (your email and a password), then in **SQL Editor**:
   ```sql
   select public.bootstrap_admin('you@yourcompany.com', 'Your Name');
   ```
7. **Project Settings → API Keys:** keep the **Project URL**, the **publishable** key and the **secret** key for the next step.

### 2. Netlify
1. **Add new site → Import from Git →** this repository. Build settings come from `netlify.toml`.
2. **Site configuration → Environment variables:**

   | Variable | Value |
   |---|---|
   | `VITE_SUPABASE_URL` | Project URL |
   | `VITE_SUPABASE_PUBLISHABLE_KEY` | publishable key |
   | `SUPABASE_URL` | Project URL |
   | `SUPABASE_SECRET_KEY` | secret key. **Never** prefix this one with `VITE_` |
   | `ANTHROPIC_API_KEY` | for the texts reply assistant: an API key from console.anthropic.com. **Never** prefix this one with `VITE_` |

3. Deploy. Sign in with the admin you created and add your team from **Team & access**.
4. Custom domain: **Domain management → Add a domain**, then update the Supabase Site URL to match.

**Payments (PayPal).** Payment links work without these, but clients can only pay once they're set:

| Variable | Value |
|---|---|
| `PAYPAL_MODE` | `sandbox` while testing, `live` to take real money |
| `PAYPAL_SANDBOX_CLIENT_ID` / `PAYPAL_LIVE_CLIENT_ID` | the app's Client ID (developer.paypal.com → Apps & Credentials) |
| `PAYPAL_SANDBOX_SECRET` / `PAYPAL_LIVE_SECRET` | the app's Secret. **Never** prefix with `VITE_` |
| `PAYPAL_SANDBOX_WEBHOOK_ID` / `PAYPAL_LIVE_WEBHOOK_ID` | the webhook for `https://nuuke.space/.netlify/functions/paypal-webhook` (all events) |
| `RESEND_API_KEY` | Resend key, to email invoices and receipts from the company addresses |

The client's page is `pay.html` (`/pay/<code>`). Add `pay.nuuke.us`, `pay.nuuke.marketing` and `pay.storyandhouse.us` as domains on this site,
then set `PAY_HOSTS_READY` in `src/payments/brands.ts` so new links use them.

**File storage.** Wireframes, designs and documents live in Supabase Storage, in a private
`project-files` bucket that the database setup creates. It's part of the same project, so
there's nothing extra to sign up for. The free plan includes 1 GB, and Pro includes 100 GB.

### Already live? Adding new parts
When an update adds a new file to `supabase/migrations/`, run **only that file** in
**SQL Editor → New query**: open it on GitHub, use **Copy raw file**, paste it in, then press **Run**.
For example:
- `20261001001000_projects.sql` adds projects, the client portal and file storage.
- `20261005000100_dialer_meetings.sql` adds lead editing, meeting time zones, technical managers and recycling.
- `20261005000200_quick_messages_games.sql` adds quick messages and Mini Games.
- `20261005000300_games_untracked_anytime.sql` lets people whose attendance isn't tracked play any time.
- `20261006000100_one_client_one_dialer.sql` brings every client back every 2 days until Do not call or a meeting, one card per client, Remove repeats, and imports without repeats.
- `20261006000200_fast_lead_access.sql` makes lead lists, the dialer's filters and counts fast with tens of thousands of leads.
- `20261006000300_contact_keys.sql` reads phone numbers and emails typed in the wrong column, stops short stray digits from making different people one client, and reopens anyone the old matching closed by mistake. Run it before pressing **Remove repeats**.
- `20261007000100_cold_call_sheets.sql` adds cold call sheets: their own list for the dialers you pick, kept apart from the normal leads.
- `20261007000200_hand_over_work.sql` hands a leaving salesperson's clients, deals and meetings to colleagues.
- `20261020000100_project_plans.sql` adds project plans on the calendar: who does each task and its deliverable, Import a plan, Move dates, day-before reminders and phases that move on by themselves.
- `20261026000100_payment_links.sql` adds PayPal payment links, receipts, the 10-day keep-or-close check and commission from paid links.
- `20261027000100_longer_comments.sql` lets task comments, file comments and project messages be up to 100,000 characters (pasted meeting transcripts).
- `20261027000200_setter_role.sql`, then `20261027000300_outreach.sql`, then `20261027000400_outreach_sweep_no_settings.sql` add appointment setters and Outreach (run them in that order, as separate queries).
- `20261028000100_text_kit.sql` adds text kits (the Texts page).
- `20261029000100_text_kit_assign.sql` lets admins hand out text kit leads.
- `20261029000200_team_activity.sql` adds sales leads and the Team page's numbers.
- `20261030000100_team_day.sql` makes the Team page's days run 10pm to 10pm Eastern.
- `20261103000100_text_followups.sql` adds 2nd and 3rd follow-up texts, the follow-up sheet upload, and counts follow-ups on the Team page.
- `20261104000100_text_ai_replies.sql` adds each prospect's text conversation and the reply assistant's playbook.
- `20261228000100_story_house_payment_links.sql` adds Story&House as a third company for payment links (SH- invoice numbers).

---

## Code map

```
supabase/migrations/   the whole backend: tables, permissions, rules, jobs
  …100_core            people, roles, settings, notifications, audit log
  …200_attendance      shifts, breaks, lateness, automatic sign-out sweep
  …300_sales           leads, the dialer queue, outcomes, pipeline, meetings, stats, import
  …400_payroll         20th–20th periods, deductions, sales tiers, release
  …500_agents          earnable wardrobe items
  …600_admin           admin helpers
  …700_tracking_start  attendance counts from the go-live date
  …800_import_keep_…   lead import keeps repeats, drops blank rows
  …900_schedule        pg_cron + live notifications
  …1000_projects       projects, sprints, tasks, files & reviews, calendars, messages, storage
  …20261005_dialer…    lead editing, meeting time zones & prep, technical managers, recycling
  …20261005_quick_…    reps' quick messages; mini games (break-time rules, turns, dice)
  …20261006_one_client one client one card: 2-day repeats, Do not call/meeting for everyone, Remove repeats
  …20261006_contact_…  who a client is when the sheet's phone and email columns are mixed up
  …20261007_cold_call… cold call sheets: who's on them, the shared pile, fill-in answers, uploads
  …20261007_hand_over… handing a leaver's clients, deals and meetings to colleagues
  …20261020_project_p… plans on the project calendar: owners, deliverables, import, move dates, reminders, phases
netlify/functions/     admin-users: create logins, reset passwords, switch access
scripts/               seed.mjs + seed-projects.mjs (demo data), check-rules.mjs (permission tests)
src/agent/             the agent artwork and wardrobe catalogue
src/ui/                glass UI kit, charts, toasts
src/shell/             sidebar, tab bar, shift clock, notifications
src/sales/             the lead card, outcome form, message ideas (outreach.ts reads the query), quick messages, meeting calendar & prep sheet,
                       ColdCard.tsx (a cold-sheet business on the card, fill-in fields, the sheet's notes)
src/admin/             lead import, cold call sheet import (workbook.ts reads tabs, dropdowns and formulas), Cold call sheets, Remove repeats,
                       HandOver.tsx (a leaver's work to colleagues)
src/games/             Tic-Tac-Toe, Checkers, Chess and Ludo rules, and their boards
src/lib/               phones.ts (splitting numbers), timezones.ts (client time zones)
src/projects/          the project page: board, sprints, calendars (PlanCalendar.tsx, PlanTools.tsx: import a plan, move dates),
                       files & review viewer, messages
src/pages/             sales/, admin/, work/ (production), portal/ (clients), me/ and shared pages
```
