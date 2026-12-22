---
"@formationjs/project": patch
---

Faults in how a created project finds out who is calling, and in what it is told about it.

- Client certificates, TypeScript and Rust: `CLIENT_CERT_VERIFIED_VALUE` with no
  `CLIENT_CERT_VERIFIED_HEADER` was ignored, and no request was asked whether its
  certificate held. A header's name misspelt did that. The server now stops as it starts,
  and says the two go together.
- The app served with OIDC, TypeScript and Rust: an `OIDC_ISSUER` of
  `https://*.example.com` was taken, and the page's policy then let it send requests to
  every host under that name. A provider is one place, and the address is refused.
- The same: an `OIDC_ISSUER` that could not be read as an address was shown in the refusal,
  its password with it where it had one (`https://name:password@host:99999`). One with an
  `@` in it is not shown.
- Rust, OIDC: a key that lists what it may do (`key_ops`) and not `verify` checked a token's
  signature. It checks none, as in TypeScript.
- Rust, OIDC: after a failed fetch of the provider's keys, a token signed with a new key
  was answered as a failure for 30 seconds. The fetch is tried again after 5, as it was
  where no keys were held at all.
