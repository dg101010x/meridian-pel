# Security policy

Meridian handles shop sales data and, for shops that connect Square, OAuth tokens that can change prices. Reports
of security problems are very welcome.

## Reporting a vulnerability

Please report privately through GitHub: open the repository's **Security** tab and choose **Report a
vulnerability**. Do not open a public issue, pull request or discussion for a security problem.

Include what you found, the steps to reproduce it, and what an attacker could do with it. You should get a reply
within 7 days. Please give a reasonable time to fix the issue before sharing details publicly.

## Scope

In scope:

- The web app in this repository and the live site at https://meridian-pep.vercel.app.
- Authentication, business and connection ownership checks, and row-level security in `supabase/migrations/`.
- The Square integration (`lib/square/`, `app/api/square/`): token storage and refresh, the OAuth state check,
  and the price write-back with its owner-approval and audit steps.
- Server-signed result writes (`lib/results-store.ts`).

Out of scope:

- The private estimation engine's source, which is not in this repository.
- Denial of service, rate-limit exhaustion, and social engineering.
- Findings that need a compromised device or browser.

## How the app protects data

- Every server route checks the signed-in user, the allowlist, and ownership of the business or connection.
- Results, insights and Square data are written only by the server. Signed-in users can read their own rows only.
- Square tokens are encrypted at rest with AES-256-GCM, and refreshes are serialised per connection.
- A Square price change uses the price stored on the server, never one sent by the browser. It needs the owner's
  approval, refuses if Square's live price changed, and is recorded in an audit table.
- Secrets live in the hosting provider's environment settings and are never committed. If you find a secret in
  this repository or its history, please report it as above.

## Supported versions

Only the current `main` branch and the live site are supported.
