# LiveNote

A Windows note-taking app for SACE students. You don't need an account, and your notes are saved on your PC as you type.

## Features

- **Notes:** text, font sizes, colours, highlights, tables, equations (including chemistry), sketches, graphs and images
- **Equations:** click an equation to edit it in the note. Press Space to add words and units, such as `ms^-1 @ 69* below the horizontal`. The button beside it opens the full editor.
- **Vectors:** projectile paths, velocity triangles and vector addition. Describe them in the AI panel and LiveNote works them out without AI, or add vectors by hand in the graph window.
- **Organisation:** notebooks, stacked topics, search, page history, trash and daily backups
- **Transcripts:** speech is turned into text on your PC. The audio isn't kept.
- **AI:** chat, accuracy and SACE outline checks, equations and suggestions. Transcripts and replies of more than 100 words are added as summaries, which you see first. Notes only change when you approve it.
- **AI graphs:** describe a graph (such as “an exothermic reaction pathway”) in the AI panel to preview it. To change a graph, click it and describe the change, or double-click it to edit it by hand. Graphs with made-up values are labelled as examples.
- **Accounts (optional):** create an account with an email and password in Settings > Account. For now it only works on your PC, and doesn't sync or lock your notes.
- **Practice:** summary sheets, flashcards, quizzes and exam-style questions with marking and solutions

## Install

Run `dist/LiveNote-Setup-1.1.0.exe`. This file isn't in Git, so you can build it using the steps below or share it directly. The installer isn't code-signed, so Windows may show a warning.

Version 1.0.0 can't update itself, so install 1.1.0 over it. Your notes are kept. After that, LiveNote checks for updates when it opens, downloads them in the background, and installs them when you close it or choose **Restart to update**. Windows may ask for permission. You can also check in Settings > Updates.

## Set up

1. **AI:** in Settings > AI, choose an Ollama model or add a Claude API key. Reading sketches and photos needs a model that supports images. Smaller Ollama models that fit in your graphics memory are much faster.
2. **SACE:** in Settings > SACE subjects, add a subject, then download or import its outline. You can also import past exams. Then right-click a notebook and choose its subject.
3. **Transcripts:** the speech model downloads the first time you record (about 240 MB for the default). After that, it works offline. Get permission before recording anyone.

## Privacy and limits

- Accounts are stored on your PC in `accounts.json`, and never sent online. Only a salted hash of the password is saved. Forgotten passwords can't be reset yet.
- Notes, transcripts, outlines and exams are stored on your PC. If you use Claude or an online Ollama model, the content needed for each AI request is sent online.
- If Claude declines a request, another Claude model may answer it. You can turn this off in Settings > AI. LiveNote never switches between Ollama and Claude by itself.
- Updates come from this repository's GitHub releases, so GitHub can see your IP address and app version. Your notes and settings are never sent.
- Many formulas in SACE outlines are pictures that LiveNote can't read, so check those yourself.
- AI results can be wrong. Marks and grades are estimates, not official SACE results.
- Uninstalling LiveNote doesn't delete your notes.

## Development

Use a current version of Node.js (tested with 24).

| Command | What it does |
| --- | --- |
| `npm install` | Installs everything |
| `npm run dev` | Runs the app while you work on it |
| `npm test` | Runs the unit tests |
| `npm run test:app` | Builds and tests the real app with temporary data and a pretend Ollama server |
| `npm run dist` | Builds the installer in `dist/` |

The options for `test:app` are at the top of `tests/app.e2e.mjs`.

### Moving accounts online

Accounts go through the `AccountService` interface in `src/main/account.ts`. To use an online service, write a class with the same methods, use it instead of `LocalAccounts` in `src/main/ipc.ts`, and update the wording in `src/renderer/Account.tsx`. Accounts made on a PC don't move across by themselves, so people would sign up again.

### Publishing an update

Updates only work if this repository is public, because LiveNote doesn't sign in to GitHub. This also makes its code public.

1. Increase `version` in `package.json` (for example, with `npm version patch --no-git-tag-version`).
2. Run `npm run dist`. This only builds the files and doesn't publish anything.
3. On GitHub, create a release with a tag that matches the version, such as `v1.1.1`.
4. Upload `LiveNote-Setup-<version>.exe` and `latest.yml` from `dist/`. Both must come from the same build.
5. Publish it as a normal release, not a draft or pre-release.

LiveNote updates from the newest release that has a `latest.yml` file, so releases without one are skipped. An update is only offered when that file's version is higher than the installed version.

Instead of steps 2–4, you can run `npm run release` with a `GH_TOKEN` environment variable set to a GitHub token that can write to this repository. It builds the app and uploads both files to a draft release tagged `v<version>`, which you then publish.
