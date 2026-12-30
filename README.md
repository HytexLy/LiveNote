# Quillium

A Windows note-taking app for Australian students in Years 11 and 12 and at university. You don't need an account, and your notes are saved on your PC as you type.

## Features

- **Notes:** text, font sizes, colours, highlights, tables, equations (including chemistry), sketches, graphs and images
- **Equations:** click an equation to edit it in the note. Press Space to add words and units, such as `ms^-1 @ 69* below the horizontal`. The button beside it opens the full editor.
- **Vectors:** projectile paths, velocity triangles and vector addition. Describe them in the AI panel and Quillium works them out without AI, or add vectors by hand in the graph window.
- **Organisation:** notebooks, stacked topics, search, page history, trash and daily backups
- **Transcripts:** speech is turned into text on your PC. The audio isn't kept.
- **Your course:** Quillium asks which state you study in. Name a notebook after a subject, such as Physics, and it offers to download the official course outline.
- **AI:** chat, accuracy and course outline checks, equations and suggestions. Transcripts and replies of more than 100 words are added as summaries, which you see first. Notes only change when you approve it.
- **AI graphs:** describe a graph (such as “an exothermic reaction pathway”) in the AI panel to preview it. To change a graph, click it and describe the change, or double-click it to edit it by hand. Graphs with made-up values are labelled as examples.
- **Accounts (optional):** create an account with an email and password in Settings > Account. It doesn't sync or lock your notes yet.
- **Practice:** summary sheets, flashcards, quizzes and exam-style questions with marking and solutions

## Install

Build the installers using the steps below, then run `dist/Quillium-Setup-<version>-x64.exe` (Intel and AMD PCs) or `dist/Quillium-Setup-<version>-arm64.exe` (Windows on ARM). The installer isn't code-signed, so Windows may show a warning.

Quillium was called LiveNote. Installing it over LiveNote keeps your notes, settings and sign-in. They stay in the `LiveNote` folder in `%APPDATA%`, and backups keep going to `Documents\LiveNote Backups` if you already have that folder.

Version 1.0.0 can't update itself, so install the newer version over it. After that, Quillium checks for updates when it opens, downloads them in the background, and installs them when you close it or choose **Restart to update**. Windows may ask for permission. You can also check in Settings > Updates.

## Set up

1. **First launch:** choose your state or territory and your year, then choose **Set up the AI**. This downloads and installs [Ollama](https://ollama.com), which runs AI on your PC, and Quillium's own model (up to 5 GB in total). You can skip this and do it later from the AI panel.
2. **Courses:** create a notebook named after a subject, and Quillium finds its outline. You can also add subjects, outlines and past exams in Settings > Courses.
3. **Transcripts:** the speech model downloads the first time you record (about 240 MB for the default). After that, it works offline. Get permission before recording anyone.

### Where outlines come from

| State or territory | Source | What Quillium can download |
| --- | --- | --- |
| SA and NT | SACE Board | Subject outlines |
| Victoria | VCAA | Study designs |
| Queensland | QCAA | Syllabuses |
| WA | SCSA | Syllabuses |
| Tasmania | TASC | Course documents |
| ACT | BSSS | Course documents |
| NSW | NESA | Older syllabuses with a Word file. Newer ones are only web pages, so Quillium links to NESA's download page and you import the file. |

If a website changes or you're offline, you can still import an outline yourself.

### Advanced AI options

In Settings > AI, you can use Claude with your own API key. Under **Advanced**, you can choose another Ollama model or address, change the context size, and show the model menus next to the AI tools. Reading sketches and photos needs a model that supports images.

## Privacy and limits

- If you create an account, your email and a hashed copy of your password are stored online with Supabase, in Sydney. Your notes are never sent there. You can delete your account in Settings > Account.
- Notes, transcripts, outlines and exams are stored on your PC. If you use Claude or an online Ollama model, the content needed for each AI request is sent online.
- If Claude declines a request, another Claude model may answer it. You can turn this off in Settings > AI. Quillium never switches between Ollama and Claude by itself.
- Updates come from this repository's GitHub releases, so GitHub can see your IP address and app version. Your notes and settings are never sent.
- Many formulas in course outlines are pictures that Quillium can't read, so check those yourself.
- AI results can be wrong. Marks and grades are estimates, not official results.
- Uninstalling Quillium doesn't delete your notes.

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

### Accounts

Accounts use a [Supabase](https://supabase.com) project. Its address and publishable key are at the top of `src/main/account.ts`. That key is safe to publish, but never add a secret key. To use another project, change those two values and run the SQL in `supabase/migrations` in it.

Before other people can sign up, the project needs these settings, because Supabase's built-in emails only go to its own team members:

1. In **Authentication > Emails**, set up custom SMTP with an email-sending service.
2. In the **Confirm sign up** and **Reset password** templates, show the code by adding `{{ .Token }}`. Quillium asks for the code, so the link isn't needed.

If you turn off **Confirm email**, people can sign up without a code, but also with an address that isn't theirs.

### Publishing an update

Updates only work if this repository is public, because Quillium doesn't sign in to GitHub. This also makes its code public.

1. Increase `version` in `package.json` (for example, with `npm version patch --no-git-tag-version`).
2. Run `npm run dist`. This only builds the files and doesn't publish anything.
3. On GitHub, create a release with a tag that matches the version, such as `v1.1.1`.
4. Upload `Quillium-Setup-<version>-x64.exe`, `Quillium-Setup-<version>-arm64.exe` and `latest.yml` from `dist/`. All three must come from the same build.
5. Publish it as a normal release, not a draft or pre-release.

Quillium updates from the newest release that has a `latest.yml` file, so releases without one are skipped. An update is only offered when that file's version is higher than the installed version.

Instead of steps 2–4, you can run `npm run release` with a `GH_TOKEN` environment variable set to a GitHub token that can write to this repository. It builds the app and uploads them to a draft release tagged `v<version>`, which you then publish.
