# Showing the Digital Skills Wallet: Kanavoogle and the sample schools

A 20–25 minute demo. Kanavoogle adds a school and hands it over; then one
school is shown from three sides: the student does something, the teacher
reacts to it (with help from the AI), and the school admin sees the whole
picture, including the blockchain record. It ends with what Kanavoogle sees
across schools: separation, AI costs and the allowance.

It uses ready-made **sample schools**, Riverside High School (Sample) and
Bayview College (Sample), with simple logins. Run it on a **test
installation** (your laptop is fine), never on a real school's server.

---

## 1. Before people arrive (about 10 minutes)

### a. Start from a clean test install

On the machine you're presenting from (in WSL, in the project folder):

```bash
git pull && pnpm install

# Wipe the test database and blockchain (deletes all data on THIS machine)
docker compose -f mongodb/docker-compose.yml down -v && pnpm db:up
pnpm fabric:clean && pnpm fabric:up
```

### b. Build the sample schools

```bash
pnpm sample:school
```

In about a minute it builds everything through the app's real flows: Kanavoogle
setup, plans, inviting each school, the school admin's setup, sign-up,
assessment, marking and AI. Everyone's password is **`password123`**:

| Who | Email | Notes |
| --- | --- | --- |
| **Kanavoogle admin** Jordan Blake | `admin@kanavoogle.com` | Runs the app for every school |
| **Riverside school admin** Alex Morgan | `schooladmin@sample.school` | Standard plan, AI marking on |
| **Riverside teacher** Sam Rivera | `teacher@sample.school` | Teaches *10 Thinking A* |
| **Riverside student** Mia Chen | `student@sample.school` | Has one assessment waiting to sit **live** |
| 11 classmates | `<first name>@sample.school`, e.g. `noah@sample.school` | Noah **hasn't given consent**; Leo joined late (no results) |
| **Bayview school admin** Priya Shah | `schooladmin@bayview.sample.school` | Starter plan (no AI marking) |
| **Bayview teacher** Tom Hughes | `teacher@bayview.sample.school` | Also has a class called *10 Thinking A*, on purpose |
| **Bayview student** Ella Jones | `student@bayview.sample.school` | |

It also creates (at Riverside unless noted):
- **Three past assessments**, marked and released over the last five weeks, so the trend charts have history.
- **A current assessment**, *Term Check-in: All Seven Skills*. Most of the class has submitted it, so the teacher's marking queue isn't empty.
- **Skill coins on the blockchain**, plus Mia's consent to her teacher and a verification link for an employer (printed at the end).
- **Four AI-drafted questions** waiting in the teacher's review queue, and the Kanavoogle starter questions imported and approved.
- **Bayview**: a smaller school with its own class, results and coins.
- **AI usage this month** for both schools, marked as sample, so Kanavoogle's usage and revenue screen has numbers.

The sample accounts skip two-factor sign-in, and they only work while
**sample mode** is on. It's on by default in development and off in
production, so a forgotten `password123` account can't be used on a real
server.

### c. Start the app

```bash
pnpm dev:full          # then open http://localhost:8443
```

The sign-in page now has a **Try the sample schools** card with one button per
account, grouped as Kanavoogle, Riverside and Bayview. Each person's screens
show a *Sample school · not for real data* tag.

### d. Open three separate browser sessions, side by side

Cookies are shared within one browser profile, so each role needs its own:

| Window | Browser | Click |
| --- | --- | --- |
| **Student** | Chrome (normal window) | Riverside → *Student · Mia Chen* |
| **Teacher** | Chrome **Incognito** (or a second Chrome profile) | Riverside → *Teacher · Sam Rivera* |
| **School admin** | Edge | Riverside → *School admin · Alex Morgan* |
| **Kanavoogle** | Firefox | Kanavoogle → *Kanavoogle admin · Jordan Blake* |

Sessions last 12 hours, so sign in before the audience arrives.

### About the AI

Without an API key the app runs the AI screens in **offline demo** mode: a
scripted stand-in goes through the same steps (an author drafts, a validator
checks, failures are revised) and every result is labelled *Offline demo · not
real AI*. To use real Claude, put `ANTHROPIC_API_KEY=...` in `.env.local`
before `pnpm sample:school` and `pnpm dev:full`. The screens are the same;
the labels change to *AI-drafted*.

---

## 2. The run (talk track)

### Act 0: Kanavoogle adds a school, about 3 minutes

- **Kanavoogle → Schools** (Kanavoogle window). "Kanavoogle runs one app for
   many schools. Each row is a school: its plan, seats, how much of this
   month's AI allowance it has used, and what it's worth to us."
- **Add school.** Enter a made-up school (e.g. *Hillcrest State School*,
   prefix `HSS`), the Standard plan and a school admin's name and an email you
   make up. "The app makes a one-time setup link for the school admin. It
   works once, for a week."
- **Copy the link and open it in a private window.** The school admin sees
   their school's name, chooses a password and sets up two-factor sign-in
   (have an authenticator app ready on your phone). "From here the school runs itself: the admin sets up classes and
   people, and Kanavoogle doesn't need to be involved."

### Act 1: The student (Mia), about 5 minutes

1. **Dashboard.** "This is Mia's skills wallet. The headline tells her where
   she's strongest and what to focus on. Each bar is a skill against four
   levels, Beginning to Advanced."
2. **My Assessments → Term Check-in → Start.** Sit it live: answer a few
   questions (write a sentence or two in the written ones), flag one for
   review, point out *"All answers saved"* and the timer, then **Submit**.
   "Every student gets their own paper, drawn from teacher-approved questions."
3. **Results.** Pick an earlier result from the drop-down. "She sees each skill
   compared with her class, every question, and her teacher's feedback."
4. **Skills Wallet.** "Coins come from results: 10 per mark. *On blockchain*
   means every coin is a transaction recorded by both the school and
   Kanavoogle."
5. **Sharing & Privacy.** "Mia decides which teachers can see her individual
   results, and creates links for employers that show only the skills she
   picks." Show that her teacher is **Allowed**.

### Act 2: The teacher (Sam) and the AI, about 8 minutes

6. **Class Results.** "The title states the finding: the class is strongest
   in this skill and weakest in that one. The heatmap is every student and
   every skill. Filter by level or export to CSV."
7. **Drill-down on Mia**, then **Noah**. "Mia consented, so Sam sees her
   profile against the class. Noah hasn't, so it's refused, and the refusal
   is logged where Noah can see it."
8. **Question Bank → Needs review.** "These four were drafted by the AI. One
   agent writes each question using the school's approved questions as
   examples. A *second* agent, which never sees the first one's reasoning,
   checks the answer key, that there's one best answer, the skill and the
   difficulty." Open one: the validator's notes are on it. **Approve** it.
   "Nothing the AI writes reaches a student until a teacher approves it."
9. **✦ Generate with AI.** Pick a skill or two and a topic (e.g. *"Planning
   the school fete"*), then generate 3 questions. The timeline shows the agents
   working: searching the question bank, checking for duplicates, drafting,
   validating, revising. When it finishes, **Review** jumps to the new ones.
10. **Marking & Release → Mia's paper** (from step 2). Click **✦ Suggest
    marks with AI**: each written answer gets a suggested mark with the
    reason, checked against the marking guide. "The AI sees the answer, never
    Mia's name." Change one mark to show the teacher decides. Then **✦ Draft
    feedback with AI**, edit a word, and **Save and release to student**.
    "Releasing issues her coins and writes them to the blockchain."
11. (Optional) **Assessment Templates**: a template's blueprint says how many
    questions per skill and complexity. If the bank is short, **✦ Draft the
    missing questions with AI** fills exactly the gaps.

### Back to the student, 30 seconds

12. Refresh Mia's window: her new result and feedback are on **Results**, and
    her coin total went up.

### Act 3: The school admin (Alex), about 5 minutes

13. **Overview.** Everything that needs attention: marking, unsynced coins,
    and whether the audit log's tamper check passes.
14. **Users** and **Classes.** "Create accounts or import a class list. Teachers
    and students can also sign themselves up with a staff or class code."
15. **School Settings.** "The **Plan & usage** card shows what the school pays
    for: student seats and this month's AI credits, and when they reset."
    Then **AI assistant**: "The school admin decides whether teachers may use
    AI for marking. When it's on, written answers go to the AI provider
    without names or IDs." Show the switch and the status.
16. **Skill Coins.** Mia's new coins are at the top, each with its **block
    number**. (Optionally revoke a few with a reason: the original stays on the
    blockchain and a revocation is added.)
17. **Blockchain Ledger.** "Two organisations keep a full copy each. Every
    coin needs both to sign. Each result's fingerprint is checked against the
    blockchain: ✓ Genuine. Alex sees only Riverside's students here."
18. **Audit Log.** "Every view and change is recorded and hash-chained. Here's
    the teacher's refused attempt to see Noah, and every AI request."

### Act 4: The employer, 1 minute

19. Open **Mia's verification link** (printed by `pnpm sample:school`) in a
    private window: no login needed. "Only the skills Mia chose, checked live
    against the blockchain."

### Act 5: Kanavoogle across schools, about 4 minutes

20. **Schools are kept apart.** In a private window, sign in as Bayview's
    teacher (*Tom Hughes*). "Bayview also has a class called *10 Thinking A*,
    but Tom only ever sees Bayview's students. Every database query has to
    name the school, or the server refuses it."
21. **Kanavoogle → AI usage & revenue** (Kanavoogle window). "Claude is our
    biggest running cost, so every AI request is metered and priced. Per
    school: cost this month in US and Australian dollars, revenue from seats,
    and the margin. Writing questions uses Opus; marking help uses Sonnet,
    which costs about half as much."
22. **Kanavoogle → Schools → Riverside → Open as admin.** Give a reason (e.g.
    *"Helping with a question about seats"*). "When Kanavoogle helps a
    school, a banner shows the whole time, and every action goes in the
    school's own audit log, so the school sees exactly what we did." Show the
    banner, then **Exit**.
23. (Optional) **The allowance.** On Riverside's page, note the credits left.
    "When a school's monthly allowance runs out, AI pauses for that school
    until next month or until we add a top-up. The AI buttons say why they're
    off; nothing else stops working." **Add top-up** to show how it comes back.

### Optional: sign someone up live

The class code is printed at the end of `pnpm sample:school`. Open
`http://localhost:8443/join/<class code>` in a private window, create a
student, and show them appear in the teacher's **Class Results**.

---

## 3. Questions people usually ask

- **Does the AI mark the students?** No. It suggests marks and drafts
  feedback; the teacher changes what they like and decides when to save and
  release. Multiple-choice questions are marked automatically without AI.
- **Can the AI put a bad question in front of students?** No. A second agent
  checks every question, failures stay as drafts, and only questions a teacher
  approves are ever used.
- **What does the AI see?** For questions: the request and the school's
  approved questions. For marking: the question, marking guide and answer
  text, with no name, email or wallet ID, and only if the school admin turned AI
  marking on.
- **Can the school change results after the fact?** It can edit its own
  database, but the blockchain holds each result's fingerprint, so the Ledger
  screen, `pnpm ledger:verify` and the employer's link would show *changed
  after recording*.
- **Why not Ethereum?** Fabric is permissioned: only known organisations take
  part, there are no fees, and nothing is public. Student data stays
  off-chain; the ledger holds wallet IDs, coins and fingerprints.
- **Is this hosted somewhere?** Kanavoogle runs it on its own servers for
  many schools (see `deploy/README.md`). The only outside service is the AI
  provider, and only when a key is added.
- **Can one school see another's data?** No. Every record carries its school,
  and the server refuses any database query that doesn't name one. Records
  from another school answer *not found*, and the automated tests try exactly
  that for every kind of record.
- **How does Kanavoogle make money, and what if AI costs run away?** Schools
  pay per student per year. Each plan includes a monthly AI allowance; AI
  pauses when it's used up, so one school's heavy use can't cost more than
  its plan covers unless Kanavoogle sells it a top-up.
- **Is the history real?** The three past assessments were sat, marked and
  released by the app, then dated over the last five weeks so the trend charts
  have something to show. Everything else happened live.

---

## 4. Reset after the demo

(The school you added in Act 0 is deleted by the reset too.)

```bash
docker compose -f mongodb/docker-compose.yml down -v && pnpm db:up
pnpm fabric:clean && pnpm fabric:up
pnpm sample:school
```

`pnpm sample:school` refuses to run on a database that already has accounts,
so it can't overwrite anything.

## Presenting to a group on their own devices

Deploy to a **separate demo server** (`deploy/README.md`), set
`SAMPLE_SCHOOL=on` in its `deploy/.env`, and run `pnpm sample:school
--i-understand` there. Put the class code on the screen: everyone can sign up
as a student and sit the current assessment, and their results appear in your
teacher view as you watch. Never turn sample mode on for a real school.
