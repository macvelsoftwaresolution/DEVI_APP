# Meta webhook mTLS – setup and rollback

Meta's docs: https://developers.facebook.com/docs/graph-api/webhooks/getting-started/#mtls-for-webhooks

With mTLS, nginx accepts `/webhook` calls only from a client that shows Meta's certificate
(signed by `meta-outbound-api-ca-2025-12.pem`, CN `client.webhooks.fbclientcerts.com`).
The backend still checks the App Secret signature (`X-Hub-Signature-256`) too.
Only `/webhook` and `/api/webhook` are affected: the app API, the website and the admin are not.

`devi-api.macvelsoftware.com` points straight at the VPS (no Cloudflare), so nginx sees Meta's certificate.

## Step 1 – CA certificate on the server

1. Download the "meta-outbound-api-ca-2025-12.pem" link from the Meta page above (it is a .zip), unzip it.
2. Put it on the VPS at `/etc/ssl/certs/meta-outbound-api-ca-2025-12.pem` (it is a public certificate,
   pasting it with `nano` is fine).
3. Check it:
   ```bash
   openssl x509 -in /etc/ssl/certs/meta-outbound-api-ca-2025-12.pem -noout -subject -issuer -enddate
   ```

## Step 2 – Watch only (nothing is refused yet)

1. Copy `deploy/nginx/meta-webhook-mtls.conf` to `/etc/nginx/conf.d/meta-webhook-mtls.conf`.
2. In the devi-api server block that has `listen 443 ssl` (`/etc/nginx/sites-enabled/...`), add:
   ```nginx
   ssl_client_certificate /etc/ssl/certs/meta-outbound-api-ca-2025-12.pem;
   ssl_verify_client      optional;
   ssl_verify_depth       3;
   access_log /var/log/nginx/webhook-mtls.log meta_mtls if=$is_meta_webhook;
   ```
3. `nginx -t && systemctl reload nginx`
4. Send a WhatsApp (login OTP), then:
   ```bash
   tail -5 /var/log/nginx/webhook-mtls.log
   ```
   - `verify=SUCCESS dn="CN=client.webhooks.fbclientcerts.com,..."`: Meta sends its certificate. Go to step 3.
   - `verify=NONE`: Meta does not send it yet. Turn mTLS on for the WhatsApp Business Account webhook
     in Meta, then check again. Do not go to step 3 until it says SUCCESS.
   - `verify=FAILED:...`: the CA file is wrong. Check step 1.

## Step 3 – Enforce

Add in the same server block:
```nginx
if ($meta_mtls_reject) { return 403; }
```
`nginx -t && systemctl reload nginx`, then send an OTP and check the backend log shows
`📩 [WHATSAPP EVENT RECEIVED] ... statuses: sent`. A `curl -X POST https://devi-api.macvelsoftware.com/webhook`
from anywhere else must now get 403.

## Rollback (if events stop)

Remove the `if ($meta_mtls_reject)` line (or all lines from step 2), `nginx -t && systemctl reload nginx`.

## When Meta changes its CA

The CA file name has a date (2025-12). When Meta publishes a new one, add it to the same file
(both CAs in one .pem) before the old one stops, then remove the old one.
