# Launch guide

## What only you can do

1. **Domain** and a server or hosting account.
2. **Anthropic API key** from console.anthropic.com, with a monthly spending limit set there too.
3. **E-mail account** for sending (SMTP), with SPF and DKIM set for your domain. Without them confirmation e-mails land in spam.
4. **Company details** for the legal pages.
5. **A lawyer** reads the terms, privacy notice and data-processing agreement in `server/pages.js`. They are working drafts, not legal advice. Ask in particular about the liability limit, the EU transfer to the AI provider and the retention periods.
6. **Your agreement with AMCEF**: check that it allows you to sell a neighbouring product.
7. Optional: a **Stripe** account for card payments.

## Server with Docker (recommended)

A server in the EU with 2 CPU, 4 GB memory and 40 GB disk is enough to start.

1. Point the domain's A record at the server. Open ports 80 and 443 only, plus SSH with keys.
2. Install Docker, copy this folder there, then:

       cp .env.example .env && chmod 600 .env     # fill it in
       docker compose up -d --build
       docker compose logs -f app

   If a setting is missing, the log names it. HTTPS is set up automatically.
3. Open the site, create an account with an address listed in `ADMIN_EMAILS`, confirm it. You now have the **Operator** page. **Do this right after the first start.** The page shows your address as the server sees it: it must be your own, otherwise correct `TRUST_PROXY`.

Update later with `docker compose up -d --build`. Running readings get 25 seconds to finish; those cut off are given back to the customer.

## Railway

No server to look after. The address, storage folder and visitor addresses are found by themselves.

1. Railway: **New project**, **GitHub repo**, `quote-desk`. It builds from the `Dockerfile`.
2. Right-click the service, **Attach Volume**, mount path `/data`.
3. Service **Settings**, **Networking**, **Generate Domain**. Open the address: a page lists what is still missing.
4. **Variables**, **Raw Editor**: paste the block from that page with `ADMIN_EMAILS` and `ANTHROPIC_API_KEY` filled in. Deploy.
5. Create your account with that e-mail. Without an e-mail service the confirmation link is in the service's **Deploy Logs** (search for "Open this link").

The service is now in **private mode**: only `ADMIN_EMAILS` can sign up and search engines are kept out. Try your own old jobs there. It opens to customers once these are set (the Operator page lists what is missing): `RESEND_API_KEY`, `MAIL_FROM`, `OPERATOR_NAME`, `OPERATOR_ADDRESS`, `OPERATOR_ID`, `OPERATOR_EMAIL`. **Do the go / no-go list below before setting them.**

- **Mail:** Railway blocks SMTP below the Pro plan, so use Resend (verify your domain there first). On Pro, `SMTP_URL` works too.
- **Region:** choose the EU region in the service settings before the first customer.
- **Space:** volumes hold 0.5 GB on the trial, 5 GB on Hobby, 50 GB on Pro. Trial is for trying only. Give the service at least 1 GB of memory.
- **Own domain:** add it under Networking and set `APP_URL=https://your-domain`.
- **Visitor addresses:** the Operator page must show your own address. If it does not, tell whoever looks after the code before opening.
- Leave replicas at one. An update means a short pause.
- There is no `railway.json`: Railway stops reading it on 1 January 2027.

### A real one-click button

Once the project runs: project **Settings**, **Generate Template from Project**. Mark `ADMIN_EMAILS` and `ANTHROPIC_API_KEY` as required and **remove their values**. The template's link then sets up the service, volume and address in one go, for example for a second, separate copy.

## Backups

- On Railway also turn on the volume's own backups.
- Every night the service writes a copy of the database to `/data/backups` and keeps 14. That protects against mistakes, not against losing the disk.
- **Turn on daily snapshots of the whole server or volume at your host.** They also hold the drawings.
- Practise a restore before the first paying customer:

      docker compose stop app
      docker compose run --rm --entrypoint sh app scripts/restore.sh /data 2027-01-31
      docker compose start app

## Card payments (optional)

1. In Stripe create a product with a monthly price; put its `price_...` id in `STRIPE_PRICE_ID`. The amount must match `PLAN_PRICE`.
2. Add a webhook to `https://YOUR-DOMAIN/stripe/webhook` with: `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`. Put its secret in `STRIPE_WEBHOOK_SECRET`.
3. In the customer portal settings allow changing the card and cancelling at the end of the period.
4. Try it in Stripe's test mode first: pay, cancel, and use the test card that declines.
5. Ask your accountant about VAT on the invoices and the Slovak e-invoice duty from 1 January 2027.

Without Stripe, send an invoice and switch the customer on under **Operator**: plan *active*, date paid until, optional higher limit.

## Go / no-go before the first paying customer

- [ ] `node scripts/evaluate.js` on 10 to 20 of your own finished jobs, including real phone photos of handwriting. No job more than 5 % off **with nothing flagged**.
- [ ] One real document read on the live site, quote sent to yourself, accepted from a phone.
- [ ] Confirmation and password e-mails arrive in Gmail and Outlook, not in spam.
- [ ] A backup restored once.
- [ ] Legal pages read by a lawyer; your details are correct on them.
- [ ] Uptime monitor on `https://YOUR-DOMAIN/healthz`.
- [ ] First three customers get a call after a week.

## Running it

| What | Where |
|---|---|
| Who pays, what readings cost, failures | Operator page |
| Trouble: failed readings, full disk, failed backup, daily limit | e-mail to `ADMIN_EMAILS`, at most one per 30 minutes |
| Logs | `docker compose logs app` (no document contents, no passwords) |
| Someone asks for their data to be deleted | their company's owner does it under Account; you can point them there |
| A leaked API key | replace it at the provider, change `.env`, `docker compose up -d` |

Update the libraries monthly: `npm update && npm audit && npm test`, then rebuild.
