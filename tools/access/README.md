# Dashboard network access

November 18 diagnosis: a direct HTTPS request to the private Site returned a
Cloudflare 403 block. The same request through the existing local Trojan HTTP
proxy returned the normal 401 sign-in page. The sign-in route reached OpenAI Auth.
The AI-only PAC omitted `chatgpt.site`, even though it included `chatgpt.com` and
`openai.com`. This is a network routing problem before the application.

The owned **Trojan Proxy Switch** source and its generated app's `ai-only.pac`
resource now include `chatgpt.site`. No Trojan configuration file or stored
credentials were edited directly. When the existing switch applies AI-only mode,
it uses that updated resource. The switch's existing rollback behavior is unchanged.
The current Global connection was left in place during owner sign-in.

This directory contains the equivalent narrow PAC as a reference. Run
`node tools/access/test-routing.mjs` to verify that Sites and the existing AI
domains use `127.0.0.1:58591`, while unrelated domains and loopback remain direct.
No new proxy service or background listener is needed.

If a browser still shows the old block page after routing changes, reload it.
An OpenAI security verification or owner sign-in is a separate step. Keep the
Site private; changing Site sharing does not fix network routing.
