<!-- formation:blocks -->

<!-- formation:block handing-the-tools-to-an-agent -->

An agent sends a token, as every other caller does, and is held to the same rules: the
roles it needs are the ones `formation.config.json` asks for. An agent is a program, and
most providers give a program a token for a name and a secret of its own (the client
credentials grant). Make it a client at your provider, whose tokens name this service as
their audience, and ask the provider's token endpoint:

```bash
TOKEN=$(curl -s "$TOKEN_URL" -d grant_type=client_credentials \
  -d "client_id=$CLIENT_ID" -d "client_secret=$CLIENT_SECRET" \
  | node -p 'JSON.parse(require("node:fs").readFileSync(0, "utf8")).access_token')
```

`TOKEN_URL` is the `token_endpoint` in the provider's
`/.well-known/openid-configuration`, and some providers want a `scope` or an `audience`
as well. This project has no provider of its own to develop against. One created with
`--template fullstack` has. This lists the tools, and calls one:

```bash
curl http://localhost:3000/mcp -H 'content-type: application/json' \
  -H "authorization: Bearer $TOKEN" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
curl http://localhost:3000/mcp -H 'content-type: application/json' \
  -H "authorization: Bearer $TOKEN" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"tasks_list","arguments":{"limit":10}}}'
```

The answer to a call without the header, or with a token that will not do, is a result that
says `unauthenticated`. The list of tools is answered to anyone, as `/openapi.json` is.

An MCP client is given two things, the address and that header. Most take them in a file
of this shape, though the names in it differ from one to the next:

```json
{
  "mcpServers": {
    "{{slug}}": {
      "type": "http",
      "url": "http://localhost:3000/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

A token runs out, and nothing here renews it. The endpoint has none of the part of MCP by
which a client signs in for itself, so the client goes on sending the token it was given.
When that has run out every call is answered `unauthenticated`, until somebody asks for
another and puts it in its place. Keep a file with a token in it out of the repository.

<!-- formation:end -->
