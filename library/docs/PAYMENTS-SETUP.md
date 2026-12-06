# Payments: setup, testing and going live

Status: **test mode only.** No provider account was created and no provider was contacted
while building this. Nothing here should be switched to live without the owner's explicit
approval and the checks in “Before going live”.

## Providers

| | Sandbox (built-in) | Paddle Billing | PayPal Checkout |
| --- | --- | --- | --- |
| Use | Local development and automated tests | Primary (provisional) | Optional, books only |
| Single book purchases | yes | yes | yes |
| Monthly membership | yes | yes | **no** (see below) |
| Methods the reader sees | test buttons | cards; PayPal, Apple Pay, Google Pay and local methods where Paddle offers them for the reader's country, currency and device | PayPal balance and cards through PayPal, where PayPal offers them |
| Currencies | any | Paddle's list (check with Paddle's “List currencies” API; MAD support not confirmed) | 24 PayPal REST currencies; **MAD is not one of them** |
| Seller of record | — | Paddle (merchant of record: Paddle handles sales tax/VAT) | the owner |
| Refunds | admin button | admin button → Paddle adjustment; access ends on Paddle's webhook | admin button → PayPal capture refund; access ends on PayPal's webhook |

The reader chooses between enabled providers when more than one can take that purchase in
that currency. Providers are configured independently with `PAYMENTS_PROVIDERS`
(e.g. `paddle,paypal`); removing one from the list disables it without affecting the others.
Adding another provider means implementing `PaymentProvider` (`src/server/payments/provider.ts`)
and registering it in `registry.ts`.

**Creem** remains a documented fallback only; it is not implemented.

### Why PayPal is books only

PayPal Subscriptions need billing plans created in PayPal and we could not confirm from
PayPal's public documentation that recurring billing is available to a merchant account
registered in Morocco. Until the owner confirms it with PayPal, memberships go through Paddle,
whose checkout can itself offer PayPal for subscriptions. Also, PayPal accounts in Morocco must
withdraw received funds to a Moroccan bank account within 30 days (PayPal user agreement).

## What decides that a reader has paid

Only the provider's webhook, never the return page or the browser:

1. The checkout creates a `pending` order with our order id, amount and currency.
2. The provider's webhook arrives at `POST /api/payments/webhook/<provider>`.
   - Paddle: `Paddle-Signature` HMAC-SHA256 over `timestamp:body`, rejected if older than 30 s.
   - PayPal: verified by PayPal's `verify-webhook-signature` API with `PAYPAL_WEBHOOK_ID`.
3. The event must name one of our orders/subscriptions for that provider, and its amount and
   currency must equal the order's. Anything else is rejected or ignored and logged.
4. Each event id is processed once (unique index); retries are answered with success.
5. The database refuses paid state unless written by this processor.

The PayPal return URL asks PayPal to capture the payment but does not unlock anything; the
return page shows “waiting for confirmation” until the webhook has been processed.

## Testing with provider sandboxes (owner's accounts)

1. **Paddle sandbox** (sandbox-vendors.paddle.com):
   - Developer tools → Authentication: create an API key (`PADDLE_API_KEY`) and a client-side
     token (`PADDLE_CLIENT_TOKEN`).
   - Checkout → Checkout settings → Default payment link: `https://<your test host>/checkout/paddle`
     (Paddle requires an approved domain; for local testing use a tunnel the owner controls).
   - Developer tools → Notifications: destination `https://<host>/api/payments/webhook/paddle`
     with events `transaction.completed`, `transaction.canceled`, `subscription.updated`,
     `subscription.past_due`, `subscription.canceled`, `adjustment.created`,
     `adjustment.updated`. Copy its secret key into `PADDLE_WEBHOOK_SECRET`.
   - Test cards are listed in Paddle's docs. Never use a real card.
2. **PayPal sandbox** (developer.paypal.com):
   - Apps & Credentials (Sandbox) → create an app: `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`.
   - Add a webhook `https://<host>/api/payments/webhook/paypal` with
     `PAYMENT.CAPTURE.COMPLETED`, `PAYMENT.CAPTURE.DENIED`, `PAYMENT.CAPTURE.DECLINED`,
     `PAYMENT.CAPTURE.REFUNDED`, `PAYMENT.CAPTURE.REVERSED`; copy its id into `PAYPAL_WEBHOOK_ID`.
   - Pay with a sandbox personal account, never a real one.
3. Set `PAYMENTS_PROVIDERS=paddle,paypal` and `PAYMENTS_MODE=test` in `.env.local` (not
   committed). Check Admin → Settings → “Before taking real payments”.

These steps have **not** been run against real sandbox accounts: the code was tested with
signed fixtures and mocked provider APIs (`tests/integration/providers.test.ts`).

## Prices and currency

Nothing is hard-coded. The store currency is chosen in Admin → Settings; each book and plan
has its own price and currency. The checklist warns when a published price's currency can't
be taken by any enabled provider. No price in the seed data is final.

## Discount codes

Admin → Discount codes creates codes for **single-book purchases** (a percentage from 1 to 90,
or a fixed amount in one currency), for all books or chosen ones, with optional start and end
times (UTC), a total use limit and "once per reader". At checkout the code is checked on the
server, and the reduced total is written on the order and sent to the provider as the
order's price. The webhook must then match that reduced total exactly, as for any order. A
discount can never bring a book to zero (use a grant for that). Codes count as used by paid
orders and by checkouts still open. A code's terms can't be edited, only switched off, so
past orders keep an accurate record.

Memberships aren't discounted by these codes. A recurring discount has to be created in the
provider (for example a Paddle discount) and would need its own integration.

## Receipts

The site emails the reader after each verified payment event: purchase receipt, refund
confirmation, and membership started, renewed, payment failed, cancellation scheduled and
ended. Test payments are marked "[TEST]". Paddle also sends its own receipt or invoice as
merchant of record, and the site's email says so. The site's emails aren't tax invoices.

## Before going live (owner or a legally authorised person)

1. **Merchant eligibility.** Apply to Paddle with the real business details and confirm in
   writing that a seller based in Morocco is accepted, which payout method works (bank or
   other), and which currencies/methods buyers will see. Do the same with PayPal for a
   business account (and ask whether Subscriptions are available). If either refuses,
   evaluate Creem or another merchant of record.
2. **Legal/tax.** Confirm with an accountant: business registration, how foreign-currency
   income is received and declared (Office des Changes rules), and VAT/withholding duties —
   even with Paddle as merchant of record.
3. **Policies.** Finalise terms of sale, privacy policy and the refund policy draft in
   `docs/legal/` (including that downloaded files can't be taken back); Paddle reviews these.
4. **Prices.** Set the final prices and currency in the admin.
5. **Live keys.** Create live keys/webhooks in each live dashboard and put them only in the
   hosting provider's secret settings.
6. **Approval.** Only then set `PAYMENTS_MODE=live` and `PAYMENTS_LIVE_APPROVED=true`. Make one
   small real purchase and refund it, and check that access was granted and removed by the
   webhooks.

## Environment variables

`PAYMENTS_PROVIDERS`, `PAYMENTS_MODE`, `PAYMENTS_LIVE_APPROVED`, `SANDBOX_WEBHOOK_SECRET`,
`PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_CLIENT_TOKEN`, `PADDLE_TAX_CATEGORY`,
`PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID`. Values never go in the repository.

## Known uncertainties

- Paddle adjustment fields used for refunds/chargebacks (`action`, `status`, `type`) should be
  checked against a real sandbox event.
- PayPal's verify API re-serialises the event JSON; real deliveries should be checked once.
- `PAYMENT.CAPTURE.REVERSED` is treated like a refund (access removed).
- Paddle's acceptance of ebooks under the `standard` tax category must be confirmed.
