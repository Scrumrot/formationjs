<!-- formation:blocks -->

<!-- formation:block handing-the-tools-to-an-agent -->

An agent sends a token, as every other caller does, and is held to the same rules: the
roles it needs are the ones `formation.config.json` asks for. While developing, it signs in
to the development provider as itself, as any script does ([Signing in](#signing-in)).
Name it in `dev.env`, on one line, with the roles it gets, and start `npm run dev` again:

```bash
DEV_CLIENTS='[{"id":"agent","secret":"development-only-agent","roles":[]}]'
```

Then ask for a token, list the tools, and call one:

```bash
TOKEN=$(curl -s http://localhost:9090/token -d grant_type=client_credentials \
  -d client_id=agent -d client_secret=development-only-agent \
  | node -p 'JSON.parse(require("node:fs").readFileSync(0, "utf8")).access_token')
curl http://localhost:3000/mcp -H 'content-type: application/json' \
  -H "authorization: Bearer $TOKEN" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
curl http://localhost:3000/mcp -H 'content-type: application/json' \
  -H "authorization: Bearer $TOKEN" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"tasks_list","arguments":{"limit":10}}}'
```

Deployed, the agent is a client at your provider, with a secret that is one, and it asks
there for a token that names this service as its audience.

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
