# Local AI gate

Lets the [browser chat](https://tavernworks.dev/local-ai/chat/) and
[Rosin](https://tavernworks.dev/rosin/) reach the FX705 from any device,
through Tailscale Funnel. The devices don't need Tailscale, but they do need
**the laptop key**: the gate only answers browsers that have it (step 4).

The funnel points at this small server, not at Ollama itself. Anyone can
reach a funnel address, and Ollama's own API can also download, copy and
delete models. This server only lets the chat through:

- `GET /api/tags` lists the installed models (names and sizes only).
- `POST /api/chat` streams one reply from an installed model. Only the
  model, the messages, images and a context size go through, all capped. If
  the chat asks for tools, the model only gets the two web tools.
- `GET /search` and `GET /fetch` go to the [web search server](../web-search/)
  on the laptop, so 🌐 works too.
- `GET /health` tells the chat whether Ollama, search, Whisper and the voices are up.
- `GET /api/voices` and `POST /api/speak` give Rosin natural voices: Kokoro,
  in the same speaches server as Whisper (`TTS_URL`, `TTS_MODEL`). Text is
  capped at 1,000 characters a request, and only Kokoro's English voices are
  allowed. Setup: tavernworks.dev/local-ai/#voices
- `GET /api/ics?url=…` reads a calendar's iCal link (https or webcal) for
  Rosin's mood compass, since most calendars don't let a web page read them
  directly. Only public internet addresses: nothing on the laptop, the home
  network or the tailnet. Up to 4 redirects, 3 MB, and it must be a calendar.
  It counts against the search limit.
- Images in a chat (Ollama's `images`, base64) go to the AI Pool as OpenAI
  `image_url` parts when its llama-server has a vision file (`/props` says
  `modalities.vision`); `/health` reports that as `poolVision`. Without one
  they're left out and the reply starts with a note. `pool-eyes.sh` starts
  the pool with the vision file named like its model (see the Local AI page,
  "let Rosin see photos").
- `GET /api/self` and `POST /api/self/draft|approve|reject|undo|diff|retry|dismiss|repos`
  let Rosin change its own app and any other repo the GitHub token reaches.
  The repo is the one picked, or the one the request names, else tavernworks.
  A model on the laptop drafts search-and-replace edits; the gate checks them
  (never workflows, dotfiles like `.env`, secrets, keys, settings or build
  config, or the gate itself; code must still parse, JSON must be valid, at
  most 260 lines; in Rosin's page also no outside web addresses or eval, which
  in other repos show as warnings on the card) and opens a pull request on a
  `rosin-self/…` branch. Approve merges it, Reject closes it, Undo puts the
  files back as they were. Needs a fine-grained GitHub token for the repos
  Rosin may change (Contents and Pull requests: read and write), loaded as the
  systemd credential `github-token`, read once when the gate starts; stray
  paste codes, quotes and spaces around it are removed. Setup: tavernworks.dev/local-ai/#changes
- Everything except `/health` needs the laptop key, sent as an `X-Gate-Key`
  header. With no key set up, the gate turns every chat away. 20 wrong keys
  from one address lock that address out for 10 minutes.
- Replies keep going on the laptop if the browser drops off (a phone locking,
  a tab put to sleep). The page picks the reply back up with
  `GET /api/reply?id=…&from=N` once it's back; `POST /api/stop?id=…` stops one.
  Replies are kept in memory for 10 minutes after they end.
- Only tavernworks.dev is allowed in from a browser. Each address gets 60
  replies per 10 minutes (400 for everyone together) and 120 searches; at
  most 4 replies wait for the GPU at once. Rosin is never turned away as busy.
- Rosin goes first on the AI Pool: its requests reach the pool with an `X-Pool-Lane` header (`rosin`,
  `rosin-discord`, `rosin-job`) that the [priority door](../../pool/priority/) puts ahead of everything
  else and gives a llama-server slot of its own.

The Claude Code bridge does **not** go through here. It can run commands on
the laptop, so it stays on the tailnet behind its token.

Needs Node 18 or newer (the laptop has Node 22), no dependencies. All steps
run as **root** on the laptop.

## 1. Copy it to the laptop

```sh
mkdir -p /opt/local-ai-gate
curl -fsSL https://tavernworks.dev/local-ai/gate/server.mjs -o /opt/local-ai-gate/server.mjs
```

## 2. Run it as a service

`/etc/systemd/system/local-ai-gate.service`:

```ini
[Unit]
Description=Local AI gate
After=network-online.target ollama.service local-ai-search.service
Wants=network-online.target

[Service]
ExecStart=/usr/bin/node /opt/local-ai-gate/server.mjs
DynamicUser=yes
LoadCredential=gate-key:/etc/local-ai-gate/key
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

```sh
systemctl daemon-reload
systemctl enable --now local-ai-gate
curl http://127.0.0.1:8793/health
```

It should say `"ollama":true`, `"keySet":true` (after step 4), and
`"search":true` if the web search server is running. It listens on
`127.0.0.1:8793` only.

## 3. Put it on the funnel

Funnel can only use ports 443, 8443 and 10000. 443 is Ollama on the tailnet
and 8443 is the Verrowen narrator, so the gate gets 10000:

```sh
tailscale funnel --bg --https=10000 http://127.0.0.1:8793
tailscale funnel status
```

From any device, even one not on the tailnet:

```sh
curl https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000/health
```

The chat has that address built in (`LAPTOP` near the top of its script). If
the laptop's name ever changes, update it there.

## 4. The laptop key

Make the key once. It's a random 24-character password that only lives in this
file and in the browsers you put it in:

```sh
install -d -m 700 /etc/local-ai-gate
openssl rand -base64 18 | tr '+/' '-_' > /etc/local-ai-gate/key
chmod 600 /etc/local-ai-gate/key
```

If the service was set up before the key existed, add the credential line to it
with a drop-in, then restart:

```sh
mkdir -p /etc/systemd/system/local-ai-gate.service.d
printf '[Service]\nLoadCredential=gate-key:/etc/local-ai-gate/key\n' > /etc/systemd/system/local-ai-gate.service.d/key.conf
systemctl daemon-reload
systemctl restart local-ai-gate
curl -s http://127.0.0.1:8793/health      # "keySet":true
```

Put the key on a device, one of these ways (one device per browser; the chat
and Rosin share it):

- **Type it:** `cat /etc/local-ai-gate/key` shows it. Paste it into the chat's
  ⚙ Settings, Laptop key, or Rosin's ⋯ menu, Laptop key.
- **Key link:** `echo "https://tavernworks.dev/rosin/#key=$(cat /etc/local-ai-gate/key)"`
  and open that link on the device. The key rides after the `#`, which
  browsers never send to tavernworks.dev; the page asks first, saves it, and
  clears it from the address bar.
- **Phone, by QR code:** on a device that already has the key, open the chat's
  ⚙ Settings, tick "Include the laptop key", then Show QR code, and scan it
  with the phone.

To change the key (say a device is lost): run the `openssl` line again,
`systemctl restart local-ai-gate`, and put the new key on your devices.
Anyone with the key can chat with the laptop, so keep it to your own devices.

## Google (optional)

Rosin can read Sheamus's Gmail, Calendar and Drive through the gate. Make a Google Cloud project with the Gmail,
Calendar and Drive APIs on, an External consent screen published to production, and a **Desktop app** OAuth client
(steps: tavernworks.dev/local-ai/#google). Then, as root:

```sh
node /opt/local-ai-gate/server.mjs google-setup
```

It asks for the client ID and secret, prints a sign-in link, and takes the 127.0.0.1 address Google sends you to. The
refresh token goes in `/etc/local-ai-gate/google.json` (mode 600), loaded as the systemd credential `google` through
`local-ai-gate.service.d/google.conf`. Scopes: `gmail.modify` (read, draft, send, archive, label, trash, never delete
for good), `calendar.events`, `drive.readonly`. Reading answers straight away; anything that sends or changes something
is only prepared and runs on `/api/google/confirm`, which the page calls only when Sheamus taps the card showing it.
Prepared actions expire after 30 minutes or when the gate restarts.

## YouTube (optional)

The same Google sign-in can take YouTube (`google-setup`, press Enter for all four parts; turn on **YouTube Data API
v3** in the Cloud project first, and make the channel on youtube.com yourself). Scopes: `youtube.upload` and
`youtube.force-ssl`. Steps: tavernworks.dev/local-ai/#youtube.

`/api/youtube/*` (all need the key, all Sheamus's): `status`, `queue`, `twitch` (his VODs, Twitch clips and the busy
chat moments the gate notices from `/api/twitch/here` reports), `clip` (yt-dlp fetches the part, ffmpeg cuts it,
vertical 1080x1920 by default, the model writes a title), `script` and `short` (Rosin's page records the avatar saying
the script and sends the video here), `comments`, `replies`, `post`, `channel`, `edit`, `drop`, `settings`, and
`approve`. Everything is a draft on the queue (`youtube.json` in the state folder, videos beside it in `youtube/`)
until `approve`, which the page calls only when Sheamus taps it: `upload` (private unless he picks otherwise),
`publish` (change privacy), `post` (a reply, or a community post through `posts.insert`, falling back to copy and paste
where YouTube won't take it), `done`. At most 30 approvals an hour. `GET /api/youtube/file?id=&peek=` streams a
queued video to the page's preview with a per-item token. Clips need `ffmpeg` and `yt-dlp` on the PATH
(`GATE_FFMPEG`, `GATE_YTDLP` override).

## Auto clips (optional)

Clips of stream moments, cut tall (1080x1920, for Reels, Shorts and TikTok) and wide, for Sheamus to save or share.
Steps: tavernworks.dev/local-ai/#clips. Moments are marked by the gate itself when chat gets busy (the same
`/api/twitch/here` counts as YouTube's busy moments) and by the page (`!clip` from the broadcaster, a mod or a VIP;
raids, 5+ gifted subs and 100+ bit cheers; Rosin laughing, off by default; his own Clip that). Marks within 45 s join
one clip; automatic ones are held to one a minute and 20 in six hours. Once Twitch's archive (`helix/videos`) covers the
moment, yt-dlp fetches just that part and ffmpeg (under `nice`, one at a time, two threads) cuts the tall and wide
versions and a picture; the model writes a title and a caption (emojis stripped, the Twitch link added). A clip that
Twitch never saves fails after three hours with a note about Store past broadcasts. A `mark` while Twitch says
he isn't live (`helix/streams`, asked at most once a minute) is turned down at once with `why: "offline"`, since there's
nothing to cut, unless the Windows app is recording (below); when Twitch can't be asked, the mark goes ahead as before.

Off stream (steps: tavernworks.dev/local-ai/#offstream): the Rosin Windows app (apps/rosin-desktop/replay.js) keeps a
rolling recording of its main screen and sound in 10 s webm pieces while a game runs, and the page (rosin/rosin-replay.js)
checks in every 10 s with `POST /api/clips/recorder { id, label, now, state: { recording, game, sound, secs, err } }`.
The answer says whether to record (`record`: not while Twitch says he's live, and not with the `offline` setting off),
the gate's clock (`now`, so the PC's clock doesn't matter) and `want`: off-stream clips whose moment (with its "after"
part) is over. While a recorder that checked in within 45 s is recording and he isn't live, a `mark` makes a `local`
clip from that PC (state `waiting`, its game from the recorder when nothing else names one). The page then sends the
pieces that cover it, `POST /api/clips/part?id=&i=&n=&start=&end=` with the webm as the body (up to 24 pieces of 80 MB),
or `POST /api/clips/missing { id, why }` when the PC has nothing. ffmpeg joins them (each scaled to the first piece's size,
30 fps; with sound only when every piece has it), trims to the moment and cuts it like a Twitch clip; the pieces are
deleted once it's cut. A recording that never comes fails after five minutes. `list` carries `recorder` (or null).

`/api/clips/*` (all need the key, all Sheamus's): `list`, `mark`, `settings`, `edit`, `keep`, `drop`, `retry`, and
`youtube` (copies a cut onto the YouTube queue as a draft; uploading still needs his tap there). Nothing is posted
anywhere from here; "Clipped!" in Twitch chat after `!clip` is the only thing the gate says, and that can be switched
off. `GET /api/clips/file?id=&shape=tall|wide|thumb&peek=` (with `&dl=1` to save) streams a clip with its own token.
The list is `clips.json` in the state folder, files in `clips/`; clips older than the keep time (14 days by default)
go unless kept. `GATE_CLIPS_NICE=0` turns off the low priority, `GATE_FFPROBE` points at ffprobe.

Minecraft (Bedrock and Java Edition; steps: tavernworks.dev/local-ai/#minecraft): `POST /api/clips/game { minecraft:
"bedrock"|"java"|"", launcher, label }` is the Windows app saying whether Minecraft runs on that PC (it only reads Windows'
list of running programs; nothing touches the game). Minecraft mode (`minecraft` in `list`, `settings` and `/api/sync`)
is on while that report is under a minute old and names an edition, or OBS is live on a scene with "Minecraft" in its
name, unless the `mc` setting says `on` or `off`. While it's on, every new clip carries `game` (the edition's name) and
its title knows the game. The page marks Minecraft moments with reason `game` (his death screen seen in ⋯ → Watch, a wave
of F/RIP/o7 from three viewers, held to the usual one a minute); the `game` setting switches those off. His Ctrl+Alt+K
and the chip's Clip button are taps.

## Fortnite chest counter

Fortnite (launched through the Epic Games launcher) and a treasure chest count. Steps: tavernworks.dev/local-ai/#fortnite.
Fortnite has no way to report a chest, so Sheamus counts them (a tap, a hotkey on the Windows app, voice, or `!chest`
from him or a mod); the gate keeps the count in `chests.json` in the state folder: this match, this stream, the best
match and a short log. `POST /api/chests { op }` (key only): `add` (n from -5 to 5, never below 0), `match` (a new
match; twice within a minute counts once), `stream` (a new stream's count), `set` (fix a number by hand), `mode` (auto,
on or off) and `say` (Rosin's callouts). `POST /api/chests/game { fortnite, epic, label }` is the Windows app saying
whether Fortnite is running (it only reads Windows' list of running programs; nothing touches the game). Fortnite mode is
on while that report is under a minute old and says Fortnite runs, or OBS is live on a scene with "Fortnite" in its name,
or the game auto clips say he's playing Fortnite (`playing`: "app" or "twitch"), or it's switched on by hand. Fortnite starting begins a new match; a count with nothing for six hours
(`GATE_CHEST_NEW_STREAM_MS`) starts a new stream's count. `GET /api/chests?since=REV&wait=25` takes the key or the
stage pass (the chest counter page in OBS) and only reads. Every device also gets it as `chests` in `/api/sync`.

## Sync between devices, Twitch posting and Spotify

Rosin's settings (name, voice, Twitch channel and answer mode, Initiative, Compass, Changes, Google cards) sync between
the phone, the Windows app and any browser through `GET /api/sync?since=REV&wait=25` (a long poll that answers as soon
as something changes) and `POST /api/sync`. Only the settings on the gate's list sync; the microphone pick, the device
name and voices only one device has stay put. One device at a time answers Twitch chat (`POST /api/twitch/here`, every
15 s; the Windows app takes over from a phone unless the phone took it by hand).

The gate keeps the links that every device shares: the Spotify refresh token (devices get short-lived access tokens
from `/api/spotify/token`) and, if Sheamus links one, a Twitch account that types Rosin's answers in chat
(`/api/twitch/link`, Twitch's own code sign-in at twitch.tv/activate; `/api/twitch/say` posts at most one line every
4 s and 40 every 10 minutes). They're saved in the service's state folder (`sync.json`, `links.json`, mode 600), so the
service needs one, once, as root:

```sh
printf '[Service]\nStateDirectory=local-ai-gate\n' > /etc/systemd/system/local-ai-gate.service.d/state.conf
```

then `systemctl daemon-reload` and `systemctl restart local-ai-gate`. Without it the gate keeps them in memory only and
they're gone after a restart.

## Your pages in OBS (stage)

Sheamus's own tavernworks pages, running as OBS browser sources, load `/stage.js` (the sudoku, `overlays/link.html`,
`overlays/project.html`). Each page long-polls `POST /api/stage/pull` with its name, and Rosin queues commands with
`POST /api/stage/do` (`{ page, action, value, seconds }`; `page` "all" reaches every open page). Only the actions on the
gate's list go through: every page flash, show, hide, reload; the sudoku new, pause, resume, hint, clearnotes, level,
variant; the project card project. A command for a page that isn't open is refused with "isn't open", so Rosin can say so.
`GET /api/stage` and the sync snapshot carry which pages are open and a few words of their status.

OBS pages don't carry the laptop key. They use a stage pass (`POST /api/stage/pass`, `{ renew: true }` makes a new one and
drops the old), sent as `X-Stage-Pass`, which can only pull commands and report status. It's kept in `links.json` in the
state folder. No OBS WebSocket.

## OBS scenes and sources (OBS WebSocket)

`rosin/rosin-obs.js` switches OBS scenes and shows or hides sources through OBS WebSocket 5 (`ws://127.0.0.1:4455`). The
Rosin page on the PC that runs OBS connects to it from ⋯ → OBS; the OBS password is kept only in that browser's
localStorage (`rosin.web.obs.pass`, not a synced key) and never goes to the gate. That page also long-polls
`POST /api/stage/pull` as page `obs`, with the laptop key only (a stage pass is refused), reporting `{ scene, scenes,
sources, off }`, and does the commands other devices queue with `POST /api/stage/do`: `{ page: "obs", action: "scene" |
"source_on" | "source_off", value, scene }`. "all" never reaches it. `{ report: true }` only updates the status and
`{ gone: true }` drops OBS at once when it disconnects there. It only uses GetSceneList, GetSceneItemList,
SetCurrentProgramScene and SetSceneItemEnabled.

## Discord

Rosin can be a member of Sheamus's Discord servers. The bot runs inside the gate, so it's there whenever the laptop is
on, whether or not the Rosin app is open. Set it up from the app, ⋯ → Discord:

1. At discord.com/developers/applications, make a New Application named Rosin.
2. Under Bot, turn on Message Content Intent and save. (Without it Rosin still hears @mentions and DMs.)
3. Still under Bot, Reset Token and copy it, then paste it into ⋯ → Discord. It goes over the laptop key to the gate
   (`POST /api/discord/link`), is saved in `links.json` in the state folder and is never sent back to any device.
4. Tap Add Rosin to a server and pick the server.

In the channels ticked under "Where Rosin answers everything" Rosin answers every line, a few at a time when chat is
busy. Everywhere else it answers when it's @mentioned, replied to or called by name ("Rosin, ..."). DMs follow "Who can
DM Rosin". It never pings anyone, leaves lines starting with ! or / to other bots, answers at most 240 times an hour,
and uses the same AI Pool as the app. `/api/discord/settings`, `/reconnect` and `/unlink` back the rest of the panel;
the state (never the token) rides along in `/api/sync`. It needs the state folder above.

### Voice channels

Rosin can sit in one voice channel at a time: ⋯ → Discord → Voice → Join voice, or Sheamus says "Rosin, join voice" in
any text channel while he's in a voice channel. It hears each person on their own, writes down what they said with the
Whisper server, answers with the same model, and says the answer in its laptop voice (the Kokoro voice picked in the
app, or the first one). Out loud, "Rosin, stop" cuts it off and "Rosin, leave" sends it off; it also leaves after 2
minutes alone, and after a restart it goes back to the channel it was in. "In voice, Rosin answers" can be everything
said or only lines with its name. `POST /api/discord/voice { join: { guild, channel } | leave: true | mode | auto |
tx | notice | txOpen | keepDays }`.

**Joining on its own.** With "Join voice on its own" on (the default), Rosin goes into a voice channel as soon as a
person (not a bot) is in one, and leaves about 10 seconds after the last person goes. It never joins the server's AFK
channel or a stage. With people in more than one channel it picks Sheamus's channel, then the one it was last put in,
then the busiest. A channel it was sent away from ("Rosin, leave", or Leave voice) stays off its list until that
channel empties.

**Transcripts.** While Rosin is in voice it writes down what everyone says, and what it says back, with times. When it
starts it says so in that voice channel's chat. When everyone has gone it posts a link to the transcript in the same
chat (no pings, no preview). The link opens tavernworks.dev/rosin/transcript/, which asks the laptop for it; the code
after the `#` never reaches a web server. "Who can open the links" is "Anyone with the link" (the default) or "Only my
devices", which needs the laptop key. Transcripts are kept 30 days by default (7, 30, 90 or 365), each in its own file
in `discord-transcripts/` in the state folder, and can be deleted from ⋯ → Discord → Show transcripts.
`GET /api/discord/transcript?id&peek` (no key unless "Only my devices") and `POST /api/discord/transcripts { drop? }`.

Discord's voice protocol (with its end-to-end encryption, DAVE) needs packages the rest of the gate doesn't, pinned in
`discord-voice/`, and Node 22.12 or newer. Once, as root:

```sh
mkdir -p /opt/local-ai-gate/discord-voice
curl -fsSL https://tavernworks.dev/local-ai/gate/discord-voice/package.json -o /opt/local-ai-gate/discord-voice/package.json
curl -fsSL https://tavernworks.dev/local-ai/gate/discord-voice/package-lock.json -o /opt/local-ai-gate/discord-voice/package-lock.json
npm ci --omit=dev --prefix /opt/local-ai-gate/discord-voice
systemctl restart local-ai-gate
```

Without them, text chat works as before and the panel says voice needs this.

## Rosin plays Minecraft (optional)

Rosin can play Minecraft as its own player, with its own commentary (Sheamus, Dec 6: "I want it to play bedrock"). The
gate runs Rosin's player as a small child process while ⋯ → Stream → Rosin's Minecraft → "Rosin plays" is ticked:
`minecraft/bedrock.mjs` (bedrock-protocol) for **Bedrock**, the default, or `minecraft/player.mjs` (mineflayer) for
Java. It joins over the network, like any other player: nothing on his PC or in his game is opened, read or changed. It
plays by itself (wood, tools, mining, hunting, exploring, fighting back, sleeping, eating, coming back after it dies),
and the Rosin page says a short line about what happens, picks what to do next with its `minecraft_play` tool, and
answers "Rosin, play Minecraft" / "Rosin, stop playing Minecraft". The player runs at a lower CPU priority than the AI
model, with a small view distance, and gets none of the gate's keys or tokens. If it drops out, the gate tries again
after 10 s, then waits longer each time (up to 5 minutes). Some servers (Dragonfly-based ones) turn away about half of
all joins from players like this one and block the address for 10 s, so a Bedrock join that hasn't started after 7 s
gives up and the gate tries again.

**Where Rosin plays (Bedrock).**

- A Bedrock server: his own Bedrock Dedicated Server on another PC on the tailnet (not the AI laptop). With
  `online-mode=false` Rosin needs no account; keep such a server on the tailnet only, never open to the internet. With
  `online-mode=true`, pick "Rosin's own Microsoft account".
- His Realm (by its name, or its invite link or code): Rosin needs its own Microsoft account that has Minecraft, with
  an invite to the Realm.
- His world, as his friend (by his gamertag): Rosin's own Microsoft account, added as his Xbox friend, joins the world
  he's playing (over NetherNet). This one hasn't been tried against a real world yet.

Rosin's Microsoft account is his to make. The first time, the panel shows a code to enter at microsoft.com/link; the
sign-in is kept in `minecraft-signin/` in the state folder.

**Java.** Pick Java under Game. A Java server (1.8 to 1.21.x): his own (Paper, with Geyser and Floodgate for Bedrock
players), or one where he's allowed to bring a bot; `online-mode=true` needs Rosin's own account with Minecraft Java.

**On stream.** "Copy the Minecraft link" in the panel gives `overlays/minecraft.html#stage=…` for an OBS Browser
Source (1280 x 720): for Bedrock, a map of Rosin's surroundings from above (blocks, players, mobs, Rosin in the middle);
for Java, Rosin's view of its world (prismarine-viewer, textures up to 1.21.4). Beside it, its hearts and what it's
doing. The player serves the view on `127.0.0.1:8794` only; the gate passes it on at `/mc/view/<stage pass>/`. Its
spoken commentary comes from Rosin's page, in its usual voice.

`GET /api/mcplay`, `POST /api/mcplay/settings { on, edition, join, host, port, realm, friend, name, auth, version, view, auto, chatty }`,
`POST /api/mcplay/do { what, target, text }` (game chat only, never a `/` command), `POST /api/mcplay/claim { upto,
from }` (one device speaks each batch), `GET /api/mcplay/hud` (stage pass); the state rides along in `/api/sync` as
`mcplay`. Health shows `"mcplay":true` and `"mcplayInstalled"`.

The player needs its own packages, pinned in `minecraft/`. Once, as root, one line at a time:

```sh
mkdir -p /opt/local-ai-gate/minecraft
```

```sh
curl -fsSL https://tavernworks.dev/local-ai/gate/minecraft/package.json -o /opt/local-ai-gate/minecraft/package.json
```

```sh
curl -fsSL https://tavernworks.dev/local-ai/gate/minecraft/package-lock.json -o /opt/local-ai-gate/minecraft/package-lock.json
```

```sh
curl -fsSL https://tavernworks.dev/local-ai/gate/minecraft/bedrock.mjs -o /opt/local-ai-gate/minecraft/bedrock.mjs
```

```sh
curl -fsSL https://tavernworks.dev/local-ai/gate/minecraft/player.mjs -o /opt/local-ai-gate/minecraft/player.mjs
```

```sh
npm ci --omit=dev --ignore-scripts --prefix /opt/local-ai-gate/minecraft
```

```sh
systemctl restart local-ai-gate
```

## Rosin plays Slay the Spire (optional)

Rosin can play its own run of Slay the Spire on stream, make the big choices itself and talk about it (Sheamus, Dec 14:
"Give rosin the ability to play slay the spire"). Slay the Spire can't be joined over the network, so the game runs on a
PC (Windows, Mac or Linux) with the free **CommunicationMod**, which lets another program play it. Nothing extra goes on
the laptop: the strategy is in `server.mjs`.

How it fits together: CommunicationMod starts Rosin's bridge, `spire/rosin-spire.ps1` (Windows PowerShell, nothing to
install) or `spire/rosin-spire.mjs` (anywhere with Node 18+), and hands it the game's state as JSON. The bridge passes it
to this gate with the **spire pass** (its own pass, not the laptop key; it can only send game states and get moves back)
and types the gate's answer back to the game: play a card on a monster, end the turn, take a reward, pick a path. The
gate plays the fights itself (finishing blows, then powers, then blocking what's coming, then the hardest hits, with
potions at the start of elites and bosses or when it's in danger), and keeps the big choices (which card to add, which
way on the map, events, campfires, boss relics) open for up to 25 s so Rosin can make them from its page with its
`spire_play` tool and say why; if it doesn't in time, the gate's own pick stands. When a run ends, the next one starts by
itself, as the hero picked in the panel. The game window goes to OBS like any game.

**Set up, once, on the PC with the game:**

1. On the Steam Workshop, subscribe to **ModTheSpire**, **BaseMod** and **CommunicationMod**.
2. Start Slay the Spire with mods (Steam: Play → "Play With Mods"), tick BaseMod and CommunicationMod, play once and
   quit. That makes CommunicationMod's settings file:
   `%LOCALAPPDATA%\ModTheSpire\CommunicationMod\config.properties` on Windows.
3. Save the bridge as `C:\Rosin\rosin-spire.ps1` (Rosin's ⋯ → Stream → Rosin's Slay the Spire has the link, or
   `https://tavernworks.dev/local-ai/gate/spire/rosin-spire.ps1`).
4. In the same panel, **Copy the bridge line** and put it in `config.properties` in place of the `command=` line. It looks
   like `command=powershell -NoProfile -ExecutionPolicy Bypass -File C:/Rosin/rosin-spire.ps1 -Gate https://… -Pass …`
   (forward slashes, no spaces in the path: CommunicationMod splits the line at spaces).
   With Node instead: `command=node C:/Rosin/rosin-spire.mjs --gate https://… --pass …`.
5. In the same file, change `runAtGameStart=false` to `runAtGameStart=true`. CommunicationMod doesn't start the bridge
   by itself otherwise (in the game, Mods → CommunicationMod → Config has the same switch, "Start external process at
   game launch", and a "Start external process" button for right now).
6. Tick **Rosin plays** in the panel and start the game with mods. Rosin takes over from the main menu.

**Rosin's avatar plays along.** With Rosin's Windows app on the same PC (just-Rosin, the small orb or the app window:
it comes out at full size while it plays, then goes back), Rosin flies over the game window as it plays: to the card in its hand and onto the monster it hits, to End Turn,
to the card, path or option it picks, with a little tap each time; while it thinks over a choice it looks across the
options. Between moves it drifts over the game, and a little while after the run stops it goes back to its spot. Drag
it and it stays put for 20 s. It never clicks anything: the gate plays, the avatar acts it out for viewers. Its spots
are always kept on the screen. Set the game to Borderless or Windowed: nothing can show over Fullscreen.

**On stream.** OBS's Game Capture or Window Capture of the game doesn't include Rosin's window. Add a Browser Source with
`https://tavernworks.dev/rosin/?view=stream&from=app&bg=clear&spire=1` (the panel's "Copy the OBS overlay link"), sized
like the game (1920x1080) and laid exactly over it: a see-through page where a small Rosin flies to the same spots,
fed by the Windows app on that PC (127.0.0.1:8796). This needs the newest Windows app.

"Rosin, play Slay the Spire" / "Rosin, stop playing Slay the Spire" switch it on and off. While it's off, the bridge
just waits and you can play yourself. **New pass** in the panel makes a new spire pass (the old bridge line stops
working). If the game seems stuck, `communication_mod_errors.log` in the game's install folder (Steam: right-click Slay
the Spire → Manage → Browse local files) has what the bridge said; it waits 10 s for the bridge to say it's ready.

`GET /api/spire`, `POST /api/spire/settings { on, character, ascension, style, think, speed, chatty }` (character
`IRONCLAD`, `THE_SILENT`, `DEFECT`, `WATCHER` or `random`; style `careful` or `bold`; speed `slow`, `normal` or `fast`),
`POST /api/spire/do { what: "choose", option, why }` or `{ what: "style", style }`, `POST /api/spire/claim { upto, from }`
(one device speaks each batch), `POST /api/spire/pass { renew }` (key), `POST /api/spire/step { msg }` (spire pass: the
bridge). The state rides along in `/api/sync` as `spire`. Health shows `"spire":true`.

## Bitaxe miner (optional)

Rosin can check on and control Sheamus's Bitaxe (a Gamma 601; any Bitaxe on AxeOS / ESP-Miner should answer the same way).
The miner's API only exists on the home network, so this gate, on the laptop, talks to it; the laptop and the miner have
to be on the same network. Nothing extra to install.

Set up, once: ⋯ → Rosin → **Bitaxe miner** → **Find my Bitaxe**, or type the address from the miner's little screen. If
AxeOS has a password, type it there too. The gate checks that a miner really answers, then keeps the address and password in
`links.json` in the state folder (no page ever gets the password back). Give the miner a fixed address in the router, or
it has to be found again when its address changes.

Then: "Rosin, how's the miner?", "pause the miner", "resume the miner", or ask for the fan, a restart or a slower clock.
Limits, held by the gate: clock and core voltage only take values the miner lists for its own chip; Rosin stays at or
under stock (a Gamma's is 525 MHz, 1150 mV) and going past that only works by hand in the panel; no tuning after an
overheat shutdown until it's cleared on the miner's page; a hand-set fan is 30% or more. Pool, wallet, Wi-Fi and firmware are never shown or
changed. Twitch viewers can't use it. A pause lasts until it's resumed or the miner restarts.

`GET /api/miner`, `POST /api/miner/link { host, pass }`, `/unlink`, `/find`, and `/do { what, fan, mhz, mv, by }` (`what`:
`pause`, `resume`, `restart`, `identify`, `fan` with `"auto"` or a percent, `tune`). All need the key. Health shows
`"miner":true`.

## Settings

Environment variables, set with `Environment=` in the service file:

| Variable | Default | What it does |
| --- | --- | --- |
| `GATE_MODELS` | every installed model | Only offer these models, comma-separated |
| `GATE_MC_DIR` | `minecraft/` beside the gate | Where Rosin's Minecraft player and its packages are |
| `GATE_MC_VIEW_PORT` | `8794` | The local port for Rosin's Minecraft view (127.0.0.1 only) |
| `GATE_SPIRE_THINK_MS` | `25000` | How long a big Slay the Spire choice waits for Rosin to make it |
| `GATE_MAX_CTX` | `32768` | Largest context window a chat may ask for |
| `GATE_PORT` | `8793` | Port to listen on |
| `GATE_HOST` | `127.0.0.1` | Address to listen on |
| `GATE_KEY_FILE` | (none) | Read the key from this file instead of the systemd credential |
| `GATE_POOL_URL` | found from `tailscale ip -4`, port 8090 | Where the AI Pool's brain is; `off` hides the pool |
| `GATE_POOL_FALLBACK` | a qwen3 model, else the first | The Ollama model that answers when the pool can't |
| `GATE_VIDEO_URL` | unset (off) | A video backend for making videos with AI, meant for the AI Pool split. It answers `GET /health` and `POST /generate` with `{ prompt, seconds, width, height }`, returning the video (mp4 or webm). Until it's set, Rosin's 🪄 Make a video says it needs the pool split |
| `WHISPER_URL` | `http://127.0.0.1:8000` | The laptop's Whisper server (speaches), for `POST /api/transcribe` |
| `WHISPER_MODEL` | `Systran/faster-distil-whisper-small.en` | Which Whisper model it uses |
| `WHISPER_LANGUAGE` | `en` | The language it listens for |
| `WHISPER_PROMPT` | names like Rosin and Sheamus | A hint that steers how Whisper spells names it would mishear |
| `SELF_UPDATE_REPO` | `sheastolp/tavernworks` | The repo Rosin's own changes go to |
| `SELF_UPDATE_BRANCH` | `main` | The branch they're drafted against and merged into |
| `SELF_UPDATE_MODEL` | the AI Pool, else the usual fallback | An Ollama model to draft changes with when the pool is off |
| `GITHUB_TOKEN_FILE` | (the `github-token` credential) | Another place to read the GitHub token from |
| `TTS_URL` | same as `WHISPER_URL` | The speaches server that speaks Rosin's natural voices, for `POST /api/speak` |
| `TTS_MODEL` | `speaches-ai/Kokoro-82M-v1.0-ONNX` | The voice model downloaded into it |
| `GATE_ORIGINS` | `https://tavernworks.dev` | Websites allowed to use it, comma-separated |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | Where Ollama is |
| `SEARCH_URL` | `http://127.0.0.1:8791` | Where the web search server is |

Ollama doesn't need `OLLAMA_ORIGINS` for this: the browser talks to the gate,
and the gate talks to Ollama on the laptop itself.

## Good to know

- **Speech to text for Rosin.** `POST /api/transcribe` takes a short recording
  (webm, ogg, mp4 or wav, up to 12 MB) and returns `{"text": …}` from the laptop's
  Whisper server. Rosin uses it when the browser can't turn speech into text itself.
  `/health` shows `whisper: true` once that server answers.
- **The AI Pool is a model too.** The model lists on the chat and Rosin show
  "AI Pool" (the pool's brain from `pool/m1`, solo or split, on this laptop's
  tailnet address, port 8090). The gate turns the chat into the brain's
  OpenAI-style request and its reply back into Ollama's, web search included.
  If the brain is off, still loading, can't fit the chat or doesn't start
  answering within 5 minutes, an Ollama model answers instead and the reply
  says so. The pool can't see images, so it only gets the text.

- **The laptop has to be awake.** The chat says "Can't reach the laptop" when
  it can't reach the gate.
- **Big models are slow for everyone.** The GPU writes one reply at a time.
  `GATE_MODELS` keeps the list to the ones that run well.
- **Updating:** run step 1's `curl` again, then `systemctl restart local-ai-gate`.
  The pages need this version of the gate: an older gate makes them say it
  "needs its update".
- Logs: `journalctl -u local-ai-gate`.
