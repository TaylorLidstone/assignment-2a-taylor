# Digital Skills Wallet

Agentic AI-enabled authentic assessments and a Digital Skills Wallet, built
for Kanavoogle (IFQ711, Team 01C). Students demonstrate seven core skills
through subject assessments. Results become skill coins in a wallet the
student owns and can selectively share. Teachers manage assessments and see
class and individual results.

- **Front end:** the React app designed in Figma Make (`src/`): Vite, React 19, Tailwind v4.
- **API server:** Node.js + Express (`server/`). Connects the screens to the data.
- **Database:** a self-hosted MongoDB server (`mongodb/`).
- **Blockchain:** a Hyperledger Fabric 2.5 network (`fabric/`). It is the tamper-proof record of skill coins.

Kanavoogle runs one installation for many schools and charges each school for
access. Each school's data is kept separate, and Kanavoogle's own admins
manage the schools, plans and AI costs. Everything runs on servers Kanavoogle
controls; the only outside service is Claude, for the AI features, and that is optional.

## Who does what

| Role | Signs in with | Can |
| --- | --- | --- |
| **Kanavoogle admin** | password + 2FA | Run the whole app: add schools and send each one's setup link, set plans, seats and AI allowances, add AI top-ups, suspend or close schools, see AI cost and revenue per school, keep the shared starter questions, read Kanavoogle's audit log and the whole blockchain. Can open any school as its admin to help, with a reason; that is logged where the school can see it |
| **School admin** | password + 2FA | Set up and run one school: its details, accounts, classes, codes and AI settings; oversee its results, coins, blockchain records and audit log; see the school's plan, seats and AI allowance |
| **Teacher** | password + 2FA | Approve questions, build and assign assessments, mark and release results, see their own classes (individual results only with student consent) |
| **Student** | password | Sit assessments, see results and their skills wallet, give or withdraw consent, share verified skills with a link, see who accessed their data |
| **Employer / anyone** | nothing | Check a credential a student shared (`/verify/<code>`) |

A new school starts with a Kanavoogle admin choosing **Add school** (name,
wallet ID prefix, plan, seats and the school admin's details). The app makes
a one-time setup link (valid 7 days) for the school admin, who chooses a
password, sets up 2FA and fills in the school's details. Teachers and students
then join as before. An email address belongs to one account across the whole
app, so a person who works at two schools needs two accounts.

## Showing it to people

On a test machine, `pnpm sample:school` builds Kanavoogle with two sample
schools:

- **Riverside High School (Sample)**, on the Standard plan: a class with a few
  weeks of results, coins on the blockchain, starter and AI-drafted questions
  waiting for review, and an assessment left to sit live.
- **Bayview College (Sample)**, on the Starter plan: a smaller school with a
  class of the same name, to show that the schools can't see each other's data.
- Some AI usage history, so the Kanavoogle usage and revenue screens have data.

The sign-in page then has one-click buttons, grouped by school. Or sign in with:

| Who | Email | Password |
| --- | --- | --- |
| Kanavoogle admin | `admin@kanavoogle.com` | `password123` |
| Riverside school admin | `schooladmin@sample.school` | `password123` |
| Riverside teacher (Sam Rivera) | `teacher@sample.school` | `password123` |
| Riverside student (Mia Chen) | `student@sample.school` | `password123` |
| Bayview school admin | `schooladmin@bayview.sample.school` | `password123` |
| Bayview teacher | `teacher@bayview.sample.school` | `password123` |
| Bayview student | `student@bayview.sample.school` | `password123` |

Sample accounts skip 2FA and only work in **sample mode** (on by default in
development, off in production unless `SAMPLE_SCHOOL=on`). The script refuses
to run on a database that already has accounts.
**[`docs/DEMO.md`](docs/DEMO.md)** is a run sheet for showing it: Kanavoogle
adding a school, then the school, teacher and student views.

## The AI assistant

The plan's agentic AI drafts and independently checks assessment questions,
and helps teachers mark. A teacher stays in charge of everything:

- **Generate questions** (Question Bank, or *Draft the missing questions* on a
  template). An author agent drafts each question using the school's approved
  questions as examples and checks for duplicates; a separate validator agent
  checks the answer key, that there is one best answer, the skill and the
  complexity; failures are revised once. Results wait in **Needs review** for
  a teacher to approve. The screen shows the agents' steps as they work.
- **Suggest marks** for written answers, with a reason for each, and **draft
  feedback**. Only once a school admin turns it on in School Settings. Answers are sent
  without names or IDs, and nothing is saved until the teacher saves it.

By default question writing and checking use Claude Opus 5.5, and marking help
and feedback drafts use the cheaper Claude Sonnet 5.5 (`AI_MODEL`,
`AI_VALIDATOR_MODEL` and `AI_MARKING_MODEL` change them).

Add `ANTHROPIC_API_KEY` on the server to use Claude. Without a key the AI
buttons say *AI isn't set up*, except in sample mode, where a scripted
**offline demo** runs the same steps and labels everything *Offline demo · not
real AI*. See [`server/README.md`](server/README.md#the-ai-assistant-ai).

## Plans and AI costs

Claude is the main running cost, so every school is on a **plan**, which Kanavoogle
admins create and edit (Kanavoogle → Plans). A plan sets:

- a price **per student per year** (A$), which the school's licensed seats are charged at;
- a **monthly AI allowance** in credits (1 credit = US$0.01 of Claude cost): a fixed
  amount plus an amount per seat;
- which AI features are included, and limits per teacher.

Every Claude response is metered and priced at the model that actually
answered. It is charged to the school's allowance first, then to any
**top-up** credits Kanavoogle has added (top-ups carry over from month to
month until they are used). When both run out, **AI pauses** for that school until
the allowance resets next month or a top-up is added. The AI buttons say why
they are off; a question job that runs out partway keeps the questions it
finished. School admins see their plan, seats and credits in School Settings,
with warnings at 80% and 100%.

Seats are enforced too: once a school's active students fill its seats (plus
a few grace seats), new students can't join until Kanavoogle adds seats. A
suspended school is read-only with AI off; a closed school can't sign in.
Shared verification links keep working either way.

The Kanavoogle **AI usage & revenue** screen shows, per school and in total,
the Claude cost this month (US$ and A$), revenue, margin and allowance used,
broken down by feature and model. There are no card payments in the app yet:
Kanavoogle invoices schools outside the app.

## Putting it on a server

See **[`deploy/README.md`](deploy/README.md)**: MongoDB, the Fabric network and
the app in Docker on one Linux server, with automatic HTTPS (Caddy), backups
and updates. The first Kanavoogle admin is created with the setup code from the
server log (or from the command line); everything else is done in the web app.
Upgrading an installation that served a single school? Back up, then run
`pnpm db:migrate-multi-school` (see [`deploy/README.md`](deploy/README.md)).

## Running it on your computer (development)

Needs Node.js 22, pnpm and Docker.

```bash
pnpm install

# Database
cp mongodb/.env.example mongodb/.env   # set the passwords
cp .env.example .env.local             # same app password in MONGODB_URI
pnpm db:up

# Blockchain
pnpm fabric:up

# The API prints a one-time setup code in its log while there's no Kanavoogle admin.
# Open the app and choose "Set up Kanavoogle". (Or: pnpm admin:create --platform --email ... --first ... --last ...)

# Optional: the shared starter questions (schools import them; teachers approve them)
pnpm db:starter-items

# App + API
pnpm dev:full                          # open the address Vite prints (http://localhost:8443 by default)
```

Then, as the Kanavoogle admin, create a plan (Kanavoogle → Plans) and add a
school; open its setup link to set the school up as its school admin, and
follow the **Getting started** checklist. People can be added by the school
admin, or sign up themselves: teachers with the school's staff code, students
with their class's code (or a `/join/<code>` link).

### Reading the charts

Every chart uses the same four skill levels: **Beginning** (under 50%),
**Developing** (50–74), **Proficient** (75–89) and **Advanced** (90+), drawn as
gray bands behind the bars. The purple bar is the person in focus; a dark tick
is the class average. Chart titles state the finding (e.g. *"Above the class
average in 4 of 6 skills"*), every value is printed, skills not assessed yet say
so instead of showing 0, and trends only appear once there are two results. The
components live in `src/components/charts.tsx`.

The screens only ever show real data. In development, if the API isn't
running (for example in the Figma Make preview), the sign-in page offers a
**design preview** that shows each screen with its sample data, clearly
labelled. Production builds don't include it.

## Proving the blockchain works

- **Blockchain Ledger** (school admin: their own students; Kanavoogle admin: the whole chain): the organisations, a student's wallet read
  from the ledger, each result's fingerprint checked against the database,
  and the chain of blocks with their hashes recomputed.
- `pnpm ledger:verify` checks every wallet against the database and exits
  with an error if anything was changed (`--probe` also shows Kanavoogle can't issue coins).
- A shared verification link checks the ledger live, so an employer sees
  whether the result was changed after the coins were recorded.

See [`fabric/README.md`](fabric/README.md) for how the network works.

## Project structure

```
src/        React app (screens in src/pages, API client in src/lib/api.ts, sign-in in src/lib/auth.tsx)
server/     API server, MongoDB models, Fabric client, scripts. See server/README.md
mongodb/    Self-hosted MongoDB: Docker Compose, config, backups. See mongodb/README.md
fabric/     Hyperledger Fabric network and the skillcoin smart contract. See fabric/README.md
deploy/     Production: app Dockerfile, Docker Compose with Caddy (HTTPS), backups. See deploy/README.md
```

## Scripts

| Command | Description |
| --- | --- |
| `pnpm dev` / `build` / `preview` | Front end only (Vite), as set up by Figma Make |
| `pnpm dev:full` | API server + front end together |
| `pnpm api` | API server only (restarts on changes) |
| `pnpm start` | Production mode without Docker: serves the built app and the API from one process (`pnpm build` first; needs `APP_SECRET`) |
| `pnpm typecheck` | Type-check the front end and the server |
| `pnpm db:up` / `db:down` / `db:indexes` / `db:shell` / `db:logs` / `db:backup` | MongoDB |
| `pnpm admin:create` | Create a Kanavoogle admin (`--platform`) or a school admin (`--school <prefix>`); `--reset-password` for a locked-out admin |
| `pnpm db:starter-items` | Load the 28 shared starter questions that schools can import |
| `pnpm db:migrate-multi-school` | Upgrade a single-school database (`--dry-run` first, then `--yes`; back up before) |
| `pnpm sample:school` | Build Kanavoogle and two sample schools on an empty test install (see docs/DEMO.md) |
| `pnpm fabric:up` / `fabric:down` / `fabric:status` / `fabric:clean` | Hyperledger Fabric network |
| `pnpm ledger:sync` | Write pending skill coins to the ledger now (the app also does this automatically) |
| `pnpm ledger:verify` | Audit the ledger against the database (read-only; `--school <prefix>` for one school) |
| `pnpm test:ai` | Test the AI agents' Claude code paths with a scripted stand-in (needs MongoDB, no API key) |
| `pnpm test:schools` | Two-school tests: isolation, onboarding, acting as a school, plans, allowance, seats, audit chains. **Wipes the database** (test installs only) |
| `pnpm test:migration` | Tests the single-school → multi-school migration. **Wipes the database** (test installs only) |
| `pnpm test:ui [dir]` | Browser walkthrough of Kanavoogle and both sample schools, with screenshots (29 checks). Needs a fresh `pnpm sample:school` and `pnpm dev:full` running; adds a school each run |
