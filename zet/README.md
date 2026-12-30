# Zet

The Telegram side of Zettel. Send it a thought, a link, a voice note, a picture or a video. It saves the original first, works out what it is, does the next step, and keeps it on one of eight lists: looks, wish list, wardrobe, shopping, library, ideas, to do, dates. An outfit picture comes back as its pieces, each of which can be tapped onto the wish list; shops, prices and pictures are found just after. `/today` is a list he can tick, and the page applies those ticks to the real steps. The Zettel page reads the same store through a Claude connector called "Zet".

## Put it live, once

1. **Telegram.** Message @BotFather, send `/newbot`, keep the token.
2. **Cloudflare.** Workers & Pages, Create, Import a repository, this one. Project name `zet`, production branch `zet`, root directory `zet`. Deploy. Then Settings, Variables and Secrets, add as secrets: `TELEGRAM_TOKEN`, `ANTHROPIC_API_KEY`, `API_KEY` (any long password you make up).
3. **Wake it.** Press Start in the bot's chat, open `https://<the worker>/setup`, type the `API_KEY`.
4. **Claude.** Settings, Connectors, add a custom connector named exactly `Zet`: `https://<the worker>/mcp`, sign-in method API key, sent as `Authorization: Bearer`, with the API_KEY as the key.

The project is separate from `worker/`, which is the health bot. Nothing here touches it.

## Files

- `src/telegram.js` the conversation, buttons, reminders, the 8am note
- `src/think.js` what Claude is asked, and what comes back
- `src/look.js` reads links, pictures and sound
- `src/store.js` the database
- `src/shop.js` outfits, their pieces and where to buy them
- `src/day.js` /today and the ticks
- `src/mcp.js` the tools Claude and Zettel use
- `src/index.js` the routes and `/setup`

## Test

`node test/mock.mjs`, then `npx wrangler dev -c wrangler.test.toml --port 8788`, then `node test/flow.mjs`. The test values for `.dev.vars` are at the top of `test/flow.mjs`. Everything is faked; nothing leaves the machine.
