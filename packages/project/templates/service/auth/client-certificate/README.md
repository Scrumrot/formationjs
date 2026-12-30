<!-- formation:blocks -->

<!-- formation:block handing-the-tools-to-an-agent -->

An agent is whoever its certificate says, as every other caller is: it connects to the
proxy with a certificate of its own, issued by an authority that counts, and is given roles
under that certificate's subject in `CLIENT_CERT_ROLES`. It is never given a header to
send. The proxy writes those.

While developing there is no proxy, so the headers are sent by hand. Start the service
told which they are, as [Who is calling](#who-is-calling) does:

```bash
CLIENT_CERT_SUBJECT_HEADER=x-client-subject \
CLIENT_CERT_ISSUER_HEADER=x-client-issuer \
CLIENT_CERT_ISSUERS='["CN=MY AUTHORITY"]' \
  npm run dev
```

This lists the tools, and calls one:

```bash
curl http://localhost:3000/mcp -H 'content-type: application/json' \
  -H 'x-client-subject: CN=AGENT' -H 'x-client-issuer: CN=MY AUTHORITY' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
curl http://localhost:3000/mcp -H 'content-type: application/json' \
  -H 'x-client-subject: CN=AGENT' -H 'x-client-issuer: CN=MY AUTHORITY' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"tasks_list","arguments":{"limit":10}}}'
```

The answer to a call with no such headers is a result that says `unauthenticated`. The
list of tools is answered to anyone, as `/openapi.json` is.

An MCP client is given the address, and most take it in a file of this shape, though the
names in it differ from one to the next:

```json
{
  "mcpServers": {
    "{{slug}}": {
      "type": "http",
      "url": "https://<the proxy>/mcp"
    }
  }
}
```

It has to show a certificate as well, and that is the client's own to be told, where it can
be told at all: the file above has no common name for it. One that cannot show a
certificate cannot call this service through the proxy. A certificate runs out, and nothing
here renews it.

<!-- formation:end -->
