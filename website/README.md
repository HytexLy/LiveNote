# Website and sign-in email

The website is the static page in `site/`. Sign-in emails are sent by [Resend](https://resend.com), not by the server.

## 1. Point the domain at the server

In Cloudflare, open **quillium.dev > DNS > Records** and add these, with the cloud switched to **DNS only** (grey):

| Type | Name | Content |
| --- | --- | --- |
| A | `@` | the server's public IPv4 address |
| A | `www` | the same address |

Remove any other `A` or `AAAA` records for those two names, unless something you want is using them.

## 2. Put the website on the server

On the server (Debian or Ubuntu):

```bash
git clone --branch claude/project-thread-gw1szh https://github.com/HytexLy/Quillium quillium-web
sudo bash quillium-web/website/setup.sh
```

Then open <https://quillium.dev>. If it doesn't load, check that your hosting provider's firewall allows ports 80 and 443.

## 3. Set up sign-in email

1. Create a [Resend](https://resend.com) account and add the domain `quillium.dev`. Add the DNS records it shows you in Cloudflare.
2. Once Resend says the domain is verified, create an API key with sending access only.
3. In Supabase, open [SMTP settings](https://supabase.com/dashboard/project/weowueaxmdtoeevtheer/auth/smtp) and enter:

| Field | Value |
| --- | --- |
| Sender email | `no-reply@quillium.dev` |
| Sender name | `Quillium` |
| Host | `smtp.resend.com` |
| Port | `465` |
| Username | `resend` |
| Password | your Resend API key |

4. In [Email templates](https://supabase.com/dashboard/project/weowueaxmdtoeevtheer/auth/templates), paste `emails/confirm-sign-up.html` into **Confirm sign up** (subject `Your Quillium code`) and `emails/reset-password.html` into **Reset password** (subject `Reset your Quillium password`).

Enter the API key only in Supabase. Don't put it in a chat or in this repository.

Resend's free plan sends up to 100 emails a day and 3,000 a month. Supabase also starts custom email at 30 an hour, which you can change under [Rate limits](https://supabase.com/dashboard/project/weowueaxmdtoeevtheer/auth/rate-limits).

## Before telling people about the site

The download button opens the newest GitHub release. Publish a Quillium release first, so it doesn't hand out an installer named LiveNote.
