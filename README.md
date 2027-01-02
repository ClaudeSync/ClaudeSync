# ClaudeSync

![Two chats side by side with their activity and the workshop](docs/app.jpg)

All your Claudes side by side in one Windows window: simple chats that work on your computer, Claude's terminal,
or the claude.ai page. They can work on a task as a team, a friend can join in from another computer, and you can see
and steer everything from your iPhone.
Unofficial and free: not made by or affiliated with Anthropic.

## Installing

1. Download `ClaudeSync-Setup.exe` and double-click it. The browser may ask whether to keep the file, and Windows may show
   "Windows protected your PC", because it is not signed (signing costs money): choose **More info**, then **Run anyway**.
2. Choose **Install**, or **Run without installing**. No administrator rights are needed.
3. A short tour explains everything. The question mark at the top right brings it back.

To update, run a newer setup; accounts and settings stay. To remove it, use Windows' own list of installed apps.

## Updates

ClaudeSync looks for a new version on GitHub every hour, downloads it, and opens it the next time it starts, or when you click
**Restart** in the message at the bottom left. It never restarts by itself, so no Claude is interrupted. If a new version does
not start, the one before it comes back. Click your name at the bottom left to check at once or to switch this off. A copy
that runs without being installed only tells you that there is a new version.

An iPhone app from outside the App Store cannot update itself. When a new one is out, it says so and opens the download page.
Install the new one over the old one, and it stays connected.

## Closing the window

Closing the window does not end ClaudeSync: chats and teams go on, and your friend stays connected. An icon next to the
clock (perhaps behind the small arrow there) opens the window again, and so does starting ClaudeSync once more. When a
Claude is done or needs your OK, Windows shows a notification. To really quit, right-click the icon and choose
**Quit ClaudeSync**. If closing the window should quit, change that in your profile at the bottom left.

## Two kinds of chats

| | Claude on this computer | claude.ai |
| --- | --- | --- |
| What it is | Claude Code, Anthropic's own program, with ClaudeSync's simple chat or its real terminal | The normal Claude page |
| Works with your files and programs | Yes, and asks before it changes or runs something | No |
| Plan | Pro, Max, Team or Enterprise | Every plan, also Free |
| Sending | Straight from ClaudeSync | ClaudeSync fills in the message box, you press Enter |

Claude Code is installed from Anthropic's site with one click if it is missing. Each account signs in on Claude's own
page. On claude.ai use "Continue with email": Google may refuse to sign in inside apps.

## On your iPhone

<img src="docs/phone.png" alt="The iPhone app: all chats, one chat with a question, and the task board" width="720">

The iPhone app shows the chats, limits, workshop, task board and past chats of your computer. You can write to your
Claudes, send them photos, give or refuse your OK, change mode and model, start and stop. It needs iOS 16.4 or newer.
From iOS 26 on, its bar is made of Apple's Liquid Glass; older versions get a similar one.

**Putting it on the iPhone.** It is not in the App Store, so it is "sideloaded" with your own Apple ID, for example from
Windows with [Sideloadly](https://sideloadly.io):

1. Install Sideloadly. It also needs iTunes from Apple's site, not the one from the Microsoft Store.
2. Connect the iPhone with a cable, drop `ClaudeSync.ipa` into Sideloadly, enter your Apple ID and press **Start**.
3. On the iPhone, allow it under **Settings, General, VPN & Device Management**, and turn on **Settings, Privacy &
   Security, Developer Mode**.

With a free Apple ID, Apple lets the app run for 7 days. After that do step 2 again: the app stays connected. Sideloadly
can also renew it by itself.

**Connecting it.** Click the little phone at the top right of ClaudeSync on the computer and point the iPhone's camera at
the code, or type the code into the app. A code works once, and only while it is on the screen. After that the phone finds
the computer by itself, at home and on the go.

Good to know:

- The computer does the work. It has to be on, not asleep, with ClaudeSync running; in the background is enough.
- iOS stops the connection when the app is closed. So there are no notifications on the phone; what happened
  meanwhile is there when you open it.
- Whoever holds the unlocked phone can use your Claudes. If you lose it, remove it on the computer with the little phone.
  "Bypass" can only be turned on at the computer.
- claude.ai chats open in Claude's own app, and chats in the terminal style can be switched to the app style.

## Windows

**New window** on the left opens an empty window with chats of its own, for example one for work and one for home. The
tabs at the top switch between them. Only one is on the screen, but the chats in the others go on working, and a dot on the
tab shows when they are at work or need you. Each window remembers its chats and how they are arranged, also after ClaudeSync
was quit. The dots on a tab rename or close the window; to move a chat, drag it by its title onto another tab. Broadcast,
Multi-prompt and new teams use the chats of the window you see. The task board, the workshop and the iPhone show all chats.

## Model, effort and modes

The two lists under the message box of a chat on this computer:

- **Model and effort**: which Claude answers, and how hard it thinks (Low, Medium, High, Extra, Max). More effort and bigger
  models use up the limit faster. Both can be changed in the middle of a chat. The models are sorted into Fable, Opus,
  Sonnet and Haiku, each with its versions (Opus 5.6, Opus 5.5, …). "Default" follows what Claude suggests for the plan.
  The list has every version that can still be chosen, and new ones appear once Claude Code knows them. Which of them an
  account may use depends on its plan: if one is not available, the chat says so and offers the default model.
- **What Claude may do**, the same modes as in Claude Code:

| Mode | What it does |
| --- | --- |
| Ask first | Asks before it changes a file or runs a command. |
| Accept edits | Changes files by itself, asks before most commands. |
| Plan | Looks around and writes a plan. Start it from there, also straight in Auto. |
| Auto | Works by itself. Claude Code's safety check stops steps it finds risky. Not every model and plan has it. |
| Don't ask | Never asks, and skips whatever is not allowed already. |
| Bypass | No questions and no checks at all. Asks for a confirmation, holds for one chat, and ends with ClaudeSync. |

New chats start with what was chosen last for that account, but never in Bypass. In Auto and Bypass a prompt is acted on
at once, so read a friend's draft before sending it.

### While Claude works

- **Progress**: for bigger tasks Claude keeps a list of steps. It shows above the message box with the step Claude is at and
  how many are done. A click folds the list. In a live team it shows the team's tasks if Claude has no list of its own.
- **Follow-ups**: write while Claude works and press Enter. Claude reads it before its next step.
- **Queue**: "Queue" or Ctrl+Enter keeps a message until Claude is done. Several go out one after the other. In the row above
  the message box you can change them, throw them away or send them now. After a stop or a usage limit the queue waits until
  you send something. It is still there after a restart, except pictures from the clipboard.

### Pictures and videos

Files you add with the plus, and pictures you paste, show as small previews before and after you send them. So do pictures
Claude looks at or makes. A click shows them large, or plays the video. Pictures and videos can also be dragged onto a chat.

Claude sees a **video** as still pictures: ClaudeSync takes up to 16 moments of it, one a second in a short video and spread
over all of it in a longer one, and writes the time on each. This happens on your own device. Claude does not hear the sound
and can miss what happens in between, so cut a long video down to the part that matters. MP4 and WebM work best. If a video
cannot be read, for example some iPhone recordings on a PC that lacks the codec for them, ClaudeSync says so and Claude only
gets the file. On the iPhone, the plus takes videos as well, two at a time.

## Usage limits

Every chat has two little rings, under the message box or at the top. The outer one shows how much of the 5-hour limit is
used, the inner one the weekly limit. They turn yellow from 75 percent and red from 90. A click shows the numbers and when
each limit resets, and also the weekly limits of single models if the plan has them.

The limits belong to the account, so all its chats show the same. The numbers come from Claude Code, which has to be signed
in for that account, and are renewed after an answer, every ten minutes and when you open the rings. This uses up nothing.
ClaudeSync does not read claude.ai pages: an account that is only used there has empty rings, with a button to Claude's own
usage page.

## Helpers

For bigger tasks Claude sends off helpers. In the workshop they come out of its critter, small and in the same colour, and
go back when they are done. Each has its own chat to look into: from the row on top of the chat, the sidebar, or a click
on the small critter. "Stop" stops them too.

## Prompts

| Mode | What it does |
| --- | --- |
| Individual | Type in any chat. |
| Broadcast | One prompt for every selected chat. |
| Multi-prompt | A different prompt for each selected chat, prepared together. |
| Team | Several Claudes share one task, a friend's too if you like. See "Teams" below. |

## Teams

A team needs two or more chats with Claude on this computer, from one account or from several. "How they work" offers:

- **Together, live**: all at the same time. The first one splits the task up and tells you about the result at the end.
  They see each other's tasks, steps and changed files, and write each other messages, also in the middle of the work.
  You can write to one of them in its chat, or to all of them at the bottom.
- **Take turns**: one after the other. Each gets what the others said, for up to five rounds.
- **First one builds, others check**: like taking turns, with the others looking for mistakes.

A team uses up the usage of every account in it. "Small", "Normal" and "Big task" set how many turns each one gets at
most. A team stops when that is used up, when you stop it, or when an account reaches its usage limit.

### With a friend's Claudes

While you are connected, the Team box also offers "Sam's Claudes" (with your friend's name) for "Together, live". One chat
of yours is enough then. Both of you need ClaudeSync 2.7 or newer.

1. You pick your chats and your friend's Claudes, write the task and click "Invite". The first of your chats leads.
2. Your friend sees the task and picks which of their chats join. Nothing happens before they say yes. If they choose
   "Later", the invitation stays next to your name in their sidebar.
3. The team starts by itself. Both of you see the task board and the messages, and both can write to the whole team.

- Everyone works in a folder on their own computer. The Claudes cannot open each other's files. They send each other text,
  up to 30,000 characters in one message, so for a bigger project both of you should have it in a folder already.
- Each Claude keeps its own mode: one that asks first asks its owner, on the owner's computer. Chats in Bypass cannot join.
- Every Claude is told that the others work for somebody else, and that nothing they say is permission for anything. In
  "Auto" or "Accept edits" yours still acts on their messages without asking you, so "Ask first" is the careful choice.
- Each of you uses up your own limits.
- Either of you can stop the team, and that stops all of them. If the connection breaks, the team waits two minutes for it.

## Task board

"Task board" at the top shows sticky notes in three columns: Planned, Doing and Done. They hold what you asked for, the
list a Claude makes for itself on bigger tasks, and the tasks of a team. Notes move by themselves.

The plus adds a note of your own. Drag it onto a chat or use "Give to…", and that Claude starts on it. If it is still at
work, it does the note next. On claude.ai pages the text is only filled in, and you press Enter there. After a stop or a
usage limit, the note goes back to Planned and nothing starts by itself. Your notes stay on this computer.

"Send to…" under an answer passes it on to another chat, or to your friend as a draft. The workshop at the bottom shows
what every Claude is doing. All accounts keep their own usage limits; ClaudeSync never switches accounts to get
around one.

## Your chats

The sidebar lists chats made on this computer and claude.ai chats that were opened here. The clock next to "Chats" shows
all of them, with a search. The arrow brings in the other claude.ai chats: apps may not read them by themselves, so they
come from the export Claude mails you (Settings, Privacy, Export data). ClaudeSync notices the downloaded file and offers
to add it. For that it only looks into ZIP files in the Downloads folder that are at most 60 days old. The chats can be
read, opened on claude.ai, or continued on this computer.

## What stays private

- Sign-ins, chats, files and answers never leave the computer, except to Claude itself. ClaudeSync does not read
  passwords or keys. Each account has its own browser profile and its own Claude Code folder.
- Usage limits: Claude Code asks Anthropic for them with its own sign-in and gives ClaudeSync only the numbers. They are not
  stored, and your friend does not see them.
- Looking for updates asks GitHub for the newest version. Nothing about you is sent along, but GitHub sees your internet
  address, like any website.
- Your phone talks only to your computer. What it shows is not stored on it, except the key that your computer knows it by.
- Your friend sees: your name, account names, colours and activity, shared prompts, and drafts you send. They cannot
  use your accounts, your Claude or your computer. Tick "Hide this account" to leave an account out.
- In a team with your friend's Claudes, your friend also sees the task, the board and the messages, and of the chats you
  put into it: their steps, the names of files they change, and their latest answer. That starts with the team; what was in
  a chat before is not sent. A Claude can still mention it, so a new chat is best. Nothing of it goes to your friend
  without a team that both of you agreed to.
- The connection is end-to-end encrypted. Free public relays run by the iroh project introduce the two computers
  and forward encrypted data if no direct connection is possible.
- Anthropic's terms do not allow sharing an account or its login. That is why each person signs in to their
  own accounts, and a draft from a friend is only sent when you send it. In a shared team, too, each Claude runs on its
  owner's computer with its owner's account, after the owner has agreed to that team.

Everything is stored in `%LOCALAPPDATA%\ClaudeSync`.

## Building

On Windows, with nothing installed: extract the zip, open the folder and run `build.cmd`. It downloads a C compiler
and Rust into `C:\ClaudeSyncBuild`, builds, and puts `ClaudeSync.exe` next to itself. That one
file is both the setup and the program (`ClaudeSync.exe --portable` skips the setup). It needs about 4 GB of
disk space while building and no administrator rights. Delete `C:\ClaudeSyncBuild` afterwards if you like. If one of
the steps fails, run `build.cmd` again: it continues where it stopped.

On Linux:

    rustup target add x86_64-pc-windows-gnu      # plus the mingw-w64 toolchain
    cargo build --release --target x86_64-pc-windows-gnu
    cargo test && node --test tests/*.test.mjs

The iPhone app is in `ios`. On a Mac with Xcode, `ios/build.sh` makes `ios/dist/ClaudeSync.ipa`; without a Mac, GitHub
does it (Actions, "Build"), and tries it in the simulator. Publishing a release builds both files and adds them. `cargo run` in `ios` shows the app in a window on Linux.

`tests/e2e` drives two running copies against a stand-in for claude.ai (`run.mjs`, `again.mjs`), and the real Claude Code
against a stand-in for the model (`code.mjs`, `work.mjs`, `team.mjs`, `board.mjs`, `usage.mjs`,
`background.mjs`, `phone.mjs`, `follow.mjs`, `pair.mjs`, with `api.mjs`, `limits.mjs` and `window.c`). `pocket.mjs` connects the phone's page and the computer's page in a browser.
`CLAUDESYNC_RELAY=http://host:3340` uses your own relay (`cargo run --example relay`) instead of the public ones.
`CLAUDESYNC_UPDATES=http://127.0.0.1:…` takes updates from a stand-in for GitHub on the same computer.
