# Zet

The Telegram side of Zettel. Send it a thought, a link, a voice note, a picture or a video. It saves the original first, works out what it is, does the next step, and keeps it on one of six lists: wish list, shopping, library, ideas, to do, dates. The Zettel page reads the same store through a Claude connector called "Zet".

## Put it live, once

1. **Telegram.** Message @BotFather, send `/newbot`, keep the token.
2. **Cloudflare.** Workers & Pages, Create, Import a repository, this one. Project name `zet`, production branch `zet`, root directory `zet`. Deploy. Then Settings, Variables and Secrets, add as secrets: `TELEGRAM_TOKEN`, `ANTHROPIC_API_KEY`, `API_KEY` (any long password you make up).
3. **Wake it.** Press Start in the bot's chat, open `https://<the worker>/setup`, type the `API_KEY`.
4. **Claude.** Settings, Connectors, add a custom connector named exactly `Zet`: `https://<the worker>/mcp`, with the header `Authorization: Bearer <API_KEY>`.

The project is separate from `worker/`, which is the health bot. Nothing here touches it.

## Files

- `src/telegram.js` the conversation, buttons, reminders, the 8am note
- `src/think.js` what Claude is asked, and what comes back
- `src/look.js` reads links, pictures and sound
- `src/store.js` the database
- `src/mcp.js` the tools Claude and Zettel use
- `src/index.js` the routes and `/setup`

## Test

`node test/mock.mjs`, then `npx wrangler dev -c wrangler.test.toml --port 8788`, then `node test/flow.mjs`. The test values for `.dev.vars` are at the top of `test/flow.mjs`. Everything is faked; nothing leaves the machine.
