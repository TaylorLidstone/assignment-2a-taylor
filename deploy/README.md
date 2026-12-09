# Deploying to a server

This puts the Digital Skills Wallet on one Linux server that you control
(school data centre, on-premises box, or a VM). Nothing is hosted by a third
party. Everything runs in Docker:

```
Internet ──443──▶ Caddy (HTTPS, automatic certificates)
                    │
                    ▼
                  app (React + API, port 4000, not exposed)
                    │                    │
                    ▼                    ▼
               MongoDB 8           Hyperledger Fabric
          (mongodb/, localhost)   (fabric/: orderer, 2 peers, chaincode)
```

## 1. What you need

- A Linux server (Ubuntu 24.04 LTS is a good choice) with 2+ CPU cores,
  4 GB+ RAM and 40 GB+ disk.
- Docker Engine with the Compose plugin (`docker compose version`).
- Node.js 22 and pnpm (to run the setup commands), or run them in the app container (shown below).
- A domain name, e.g. `wallet.yourschool.edu.au`, with a DNS **A record**
  pointing at the server.
- Firewall: allow **80** and **443** in. Keep 27017 (MongoDB) and 7051/9051
  (Fabric) closed to the outside; they only listen on localhost by default.

## 2. Get the code

```bash
sudo mkdir -p /opt/dsw && sudo chown "$USER" /opt/dsw
git clone <repository-url> /opt/dsw && cd /opt/dsw
pnpm install
```

## 3. Start MongoDB

```bash
cp mongodb/.env.example mongodb/.env
nano mongodb/.env          # set strong, different root and app passwords
pnpm db:up                 # starts MongoDB and creates the least-privilege app account
```

See [`mongodb/README.md`](../mongodb/README.md) for details.

## 4. Start the blockchain network

```bash
pnpm fabric:up             # certificates, channel, smart contract (takes a few minutes the first time)
pnpm fabric:status
```

This creates the school's and Kanavoogle's certificates and keys in
`fabric/organizations/`, owned by your user. **Back this folder up**: it is
the school's identity on the network. See [`fabric/README.md`](../fabric/README.md).

## 5. Configure and start the app

```bash
cp deploy/.env.example deploy/.env
nano deploy/.env
```

| Setting | What to put |
| --- | --- |
| `DOMAIN` | Your domain, e.g. `wallet.yourschool.edu.au` |
| `APP_SECRET` | Output of `openssl rand -hex 32`. Keep a copy in your password manager. |
| `MONGODB_URI` | Use the app username and password from `mongodb/.env`, with host `mongodb` |
| `APP_UID` / `APP_GID` | Output of `id -u` and `id -g` (the user who ran `fabric:up`) |
| `ANTHROPIC_API_KEY` | Optional: turns on the AI assistant (see section 9). Leave it out and the AI buttons say *AI isn't set up*. |
| `SAMPLE_SCHOOL` | Leave it out (off). Only for a server that exists to show the sample school. |

Then build and start:

```bash
docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
docker compose -f deploy/docker-compose.yml --env-file deploy/.env ps
curl https://wallet.yourschool.edu.au/api/health
```

Caddy gets the HTTPS certificate on first start (it needs ports 80 and 443
reachable from the internet). The health check should report
`"status":"ok"` with MongoDB and Fabric both `ok`.

## 6. Set up Kanavoogle, then add schools

**The first Kanavoogle admin.** While there is no Kanavoogle admin, the app
prints a one-time **setup code** in its log:

```bash
docker compose -f deploy/docker-compose.yml --env-file deploy/.env logs app | grep -A1 "setup code"
```

Open your domain in a browser. It shows **Set up Kanavoogle**: enter the
setup code and your own details. You're signed in as the first Kanavoogle
admin and asked to set up two-factor authentication. Only someone who can
read the server's log can do this, and it works once.

(Prefer the command line? In the app container,
`node_modules/.bin/tsx server/scripts/create-admin.ts --platform --email ... --first ... --last ...`
does the same and prints a temporary password.)

**Plans.** Under **Kanavoogle → Plans**, create at least one plan: price per
student per year, the monthly AI allowance (credits, plus credits per seat),
the AI features it includes, and limits per teacher. Every school is on a plan.

**Each new school.** Under **Kanavoogle → Schools → Add school**, enter the
school's name, a unique wallet ID prefix (2–6 letters), its plan and seats, and
the school admin's name and email. The app shows a **setup link**, once. Send
it to the school admin; it works once, for 7 days. (There is no email
service, so you send it yourself. A new link can be made from the school's
page, which cancels the old one.)

**The school admin** opens the link, chooses a password, sets up 2FA, and
does the rest in the web app under **Administration**:

1. **School Settings**: name, year, term, and the **staff sign-up code**.
   The wallet ID prefix is locked once the first wallet is issued.
2. **People**, either way:
   - **They sign up themselves.** Turn on the staff code and give it to
     teachers; each class has a **class code** (shown to its teachers on Class
     Results) that students use to sign up and join that class, or a share
     link like `https://your-domain/join/K7Q2-M9XD`. Codes can be turned off
     or replaced at any time.
   - **The school admin creates them.** **Users** → create accounts one at a time or paste a
     list from a spreadsheet. Each gets a temporary password (shown once).
3. **Classes**: create classes and choose their teachers (students who sign up
   with a class code are enrolled automatically).

Teachers then use **Question Bank** (approve or import questions), **Assessment
Templates** (build and assign an assessment) and **Marking & Release**.

Optional: load the shared starter set of 28 questions (four per skill), which
schools can import into their own bank from the Question Bank:

```bash
docker compose -f deploy/docker-compose.yml --env-file deploy/.env exec app \
  node_modules/.bin/tsx server/scripts/starter-items.ts
```

**Helping a school.** A Kanavoogle admin can open any school as its admin
(**Open as admin**, with a reason). A banner shows while they do; every
action is written to the school's audit log, where the school can see it, and
to Kanavoogle's.

## 7. Backups

`deploy/backup.sh` saves the database, the Fabric certificates, the ledger
data and `deploy/.env`, and keeps 14 days:

```bash
sudo mkdir -p /srv/dsw-backups && sudo chown "$USER" /srv/dsw-backups
crontab -e
# add:
30 2 * * * /opt/dsw/deploy/backup.sh /srv/dsw-backups >> /var/log/dsw-backup.log 2>&1
```

Copy `/srv/dsw-backups` to another location too (another server, or
encrypted offsite storage). To restore the database: `mongodb/restore.sh <archive>`.

## 8. Checking the blockchain

`pnpm ledger:verify` compares every student's coins and assessment
fingerprints on the ledger with the database. It is read-only, so it is safe to run
any time, or nightly from cron. It exits with an error if anything doesn't
match. Add `--probe` to also confirm that Kanavoogle can't issue coins, and
`--school <prefix>` to check one school.

Skill coins are written to the ledger automatically when results are
released, and retried every 5 minutes if the network was unavailable.
School admins can see the status of each coin under **Skill Coins**.

## 9. The AI assistant (optional)

With `ANTHROPIC_API_KEY` in `deploy/.env` (then `up -d` again), teachers get:

- **✦ Generate with AI** in the Question Bank, and **✦ Draft the missing
  questions** on a template: an author agent drafts questions using the
  school's approved ones as examples, a separate validator agent checks each
  one, and failures are revised once. They arrive as **Needs review** (or as
  drafts if they still fail): nothing is used until a teacher approves it.
- **✦ Suggest marks** and **✦ Draft feedback** in Marking & Release, but only
  once a school admin turns on **School Settings → AI assistant → Let
  teachers use AI when marking**. Written answers are then sent to the AI
  provider (Anthropic) with no name, email or wallet ID. The teacher still
  decides every mark, and nothing is saved until they save it.

The key stays on the server; browsers never see it. Each request is in the
audit log. The app needs outbound HTTPS to `api.anthropic.com`.

**Costs.** Every Claude response is metered (tokens, the model that answered,
cost) and charged to the school's monthly AI allowance, then to any top-up
credits. When both run out, AI pauses for that school until next month or a
top-up (**Kanavoogle → Schools → the school → Add top-up**). **Kanavoogle → AI
usage & revenue** shows cost, revenue and margin per school. Prices are in
`server/billing/prices.ts`; check them against your Anthropic invoices.

Models: `AI_MODEL` writes questions (default: Opus), `AI_VALIDATOR_MODEL`
checks them (default: the same) and `AI_MARKING_MODEL` suggests marks and drafts
feedback (default: Sonnet, which costs about half as much). The plan's limits
per teacher apply first; `AI_DAILY_JOBS` (default 20) and `AI_MAX_ITEMS_PER_JOB`
(default 10) are used when a plan sets none.

## 10. Sample schools (demo servers only)

For a server that exists only to show the product: set `SAMPLE_SCHOOL=on` in
`deploy/.env`, start the app on an empty database, then

```bash
docker compose -f deploy/docker-compose.yml --env-file deploy/.env exec app \
  node_modules/.bin/tsx server/scripts/sample-school.ts --i-understand
```

It builds Kanavoogle (`admin@kanavoogle.com`) with two sample schools,
Riverside (`schooladmin@`, `teacher@` and `student@sample.school`) and
Bayview (the same at `bayview.sample.school`). The sample accounts use
`password123` and skip 2FA, and the sign-in page shows one-click buttons for
them. They stop working as soon as `SAMPLE_SCHOOL` is removed. **Never turn
this on for a real school.** See `docs/DEMO.md`.

## Updating

```bash
cd /opt/dsw
git pull
pnpm install
docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
```

Database changes are applied automatically (indexes are created at start-up).

### Upgrading from a single-school version

Versions before Kanavoogle hosted several schools kept one school per
database. The new version refuses to start on such a database until it has
been migrated:

```bash
deploy/backup.sh /srv/dsw-backups          # back up first
docker compose -f deploy/docker-compose.yml --env-file deploy/.env run --rm app \
  node_modules/.bin/tsx server/scripts/migrate-multi-school.ts --dry-run   # shows what would change
docker compose -f deploy/docker-compose.yml --env-file deploy/.env run --rm app \
  node_modules/.bin/tsx server/scripts/migrate-multi-school.ts --yes
```

The migration gives every record the school's id, turns the old
administrators into school admins, puts the school on a Standard plan with
seats for its current students, and keeps the old audit log as the start of
the school's chain. It is safe to run twice. Then create the first Kanavoogle
admin (`create-admin.ts --platform ...`) and check the school's plan under
**Kanavoogle → Schools**.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Browser shows a certificate error | Check the DNS A record points at this server and ports 80/443 are open, then `docker compose ... logs caddy` |
| Health check: `mongo: ok: false` | `pnpm db:up`; check the username and password in `MONGODB_URI` match `mongodb/.env` |
| Health check: `fabric: ok: false` | `pnpm fabric:status`; check `APP_UID`/`APP_GID` match the owner of `fabric/organizations` |
| A staff member lost their phone | Admin → Users → **Reset 2FA**. They set it up again at next sign-in. |
| Someone forgot their password | Admin → Users → **Reset password** gives a new temporary password. |
| An admin is locked out | Run `create-admin.ts --email <their email> --reset-password` in the app container (as in step 6). Works for Kanavoogle and school admins. |
| `APP_SECRET` was lost | Set a new one; every staff member then needs their 2FA reset by an admin, and each school's staff code must be regenerated. |
| The app won't start: "This database is from the single-school version of the app" | See *Upgrading from a single-school version* above. |
| A school's AI buttons say the allowance is used up | Add a top-up for the school, or wait for the monthly reset. |
