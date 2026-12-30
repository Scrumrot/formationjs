<!-- formation:blocks -->

<!-- formation:block handing-the-tools-to-an-agent -->

An agent is whoever its certificate says, as every other caller is: it connects to the
proxy with a certificate of its own, issued by an authority that counts, and is given roles
under that certificate's subject in `CLIENT_CERT_ROLES`. It is never given a header to
send. The proxy writes those.

While developing, `npm run dev` stands in for the proxy, at the app's address, and says of
every request that it is `DEV_CLIENT_SUBJECT`'s ([Signing in](#signing-in)). So an agent
there is whoever you are. This lists the tools, and calls one:

```bash
curl http://localhost:5173/api/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
curl http://localhost:5173/api/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"tasks_list","arguments":{"limit":10}}}'
```

At `http://localhost:3000/mcp` nobody has written those headers, and a call is answered
with a result that says `unauthenticated`. The list of tools is answered to anyone, as
`/openapi.json` is.

An MCP client is given the address, and most take it in a file of this shape, though the
names in it differ from one to the next:

```json
{
  "mcpServers": {
    "{{slug}}": {
      "type": "http",
      "url": "https://<the proxy>/api/mcp"
    }
  }
}
```

It has to show a certificate as well, and that is the client's own to be told, where it can
be told at all: the file above has no common name for it. One that cannot show a
certificate cannot call this service through the proxy. A certificate runs out, and nothing
here renews it.

<!-- formation:end -->
