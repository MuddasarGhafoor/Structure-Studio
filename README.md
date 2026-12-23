<div align="center">

<img src="src/assets/logo.svg" alt="Structure Studio logo" width="96" />

# Structure Studio

**Plan, build and share project structures, and work on them with any AI chat.**

A small Windows app that turns a pasted folder tree into real files, gives you starters with working code, packs your project into one message for an AI chat, and applies the reply after you have seen every change. No account, and your files stay on your computer.

[![Download for Windows](https://img.shields.io/badge/Download-for_Windows-7C3AED?style=for-the-badge&logo=github&logoColor=white)](https://github.com/MuddasarGhafoor/Structure-Studio/releases/latest)

![Tauri](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-2021-000000?logo=rust&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-no_framework-F7DF1E?logo=javascript&logoColor=black)
![Vite](https://img.shields.io/badge/Vite-6-646CFF?logo=vite&logoColor=white)
![CSS](https://img.shields.io/badge/CSS-hand--written-663399?logo=css&logoColor=white)
![Windows](https://img.shields.io/badge/Windows-10_and_11-0078D4)
[![License: MIT](https://img.shields.io/badge/License-MIT-7C3AED)](LICENSE)

</div>

<p align="center">
  <img src="docs/screenshots/main.png" alt="A project open in Structure Studio: projects on the left, the files in the middle and the structure as text on the right" width="100%" />
</p>

| Export for AI | Apply AI reply |
| :---: | :---: |
| ![The Export for AI window with files ticked and a token count](docs/screenshots/export-for-ai.png) | ![The review window with the current file next to the version from the AI](docs/screenshots/apply-ai-reply.png) |
| **Paste a tree** | **Starters and templates** |
| ![A pasted folder tree with a preview of what will be created](docs/screenshots/paste-tree.png) | ![The list of starters with a preview of the Next.js one](docs/screenshots/templates.png) |

## Table of contents

- [About](#about)
- [Install](#install)
- [Features](#features)
- [Working with an AI chat](#working-with-an-ai-chat)
- [More screenshots](#more-screenshots)
- [Shortcuts](#shortcuts)
- [Privacy](#privacy)
- [Tech stack](#tech-stack)
- [Project structure](#project-structure)
- [Getting started](#getting-started)
- [Testing](#testing)
- [License](#license)

## About

AI chats are good at suggesting a project structure, but you still have to create every folder and file by hand. Later you copy files into the chat one by one, and copy the answers back the same way. **Structure Studio** does both. Paste the tree and the files are there. Export the project as one message, paste the reply, look at the changes and apply them.

It works with any AI chat, because everything goes through the clipboard.

## Install

1. Open the [latest release](https://github.com/MuddasarGhafoor/Structure-Studio/releases/latest) and download the file that ends in `setup.exe`.
2. Run it and follow the steps. It does not need administrator rights.

> [!NOTE]
> The installer is not signed, so Windows may show "Windows protected your PC". Choose **More info**, then **Run anyway**.

To remove the app, use **Installed apps** in the Windows settings. Your projects are kept.

## Features

### Start a project

| | |
| --- | --- |
| **Paste a tree** | Reads trees from AI chats and READMEs, indented lists, bullet lists, plain paths and the output of the Windows `tree` command, and shows a preview first. |
| **Starters** | Working code for React + Vite, Next.js, Tauri + Vite, React Native (Expo), a Node.js API, a Python package and a static website, with your project's name filled in. |
| **Your own templates** | Save any project as a template, with or without its code. Its name is replaced in every new project. |
| **From GitHub** | Load the structure of a public repository, or of one folder inside it. The files are created empty. |
| **Import a folder** | Pick a folder or drop it on the window. It stays where it is. |

### Work on it

| | |
| --- | --- |
| **Edit the tree** | Add, rename and delete files and folders, and drag them to move them. Deleted items go to the Recycle Bin, and <kbd>Ctrl</kbd> + <kbd>Z</kbd> undoes the last steps. |
| **Always up to date** | Changes from your editor or other apps show up by themselves. |
| **Health check** | Finds possible secrets, large files, empty folders, and a missing README or `.gitignore`, and can create the missing files. |
| **Quick actions** | <kbd>Ctrl</kbd> + <kbd>K</kbd> finds any action, project or file. |
| **Open in** | VS Code, a terminal or File Explorer, already in the right folder. |
| **Hidden files** | Follows `.gitignore` and hides folders such as `node_modules`. You choose what else to hide. |

### Share it

| | |
| --- | --- |
| **Structure as text** | Copy it as a tree or a list of paths, or save it as `.txt` or `.md`. |
| **Structure as an image** | PNG or SVG, dark or light, with as many levels as you want. |
| **ZIP** | The whole project, without the hidden files. |

## Working with an AI chat

1. **Export for AI.** Choose the files and copy them as one message, together with the structure.
2. **Ask.** Paste it into any AI chat and say what you want changed.
3. **Apply AI reply.** Paste the whole reply. You see the current and the new version of every file side by side, and only the files you tick are saved. <kbd>Ctrl</kbd> + <kbd>Z</kbd> undoes it.

| | |
| --- | --- |
| **Saved selections** | Keep a set of files under a name, or use the last export again. |
| **Only what changed** | Export just the files changed since the last Git commit. |
| **Large projects** | Split the export into parts of 8k to 128k tokens. A file is never cut in half. |
| **Hidden keys and passwords** | The ones the app recognizes are replaced before the export and put back when you apply the reply. |
| **Warnings** | Files that look shortened, cut off or doubtful are marked and not ticked. |

> [!IMPORTANT]
> The app cannot recognize every key or password. Look through an export before you send it.

## More screenshots

<table>
  <tr>
    <td width="50%" valign="top" align="center">
      <img src="docs/screenshots/health-check.png" alt="Health check with a possible secret, a large file, missing files and empty folders" width="100%" />
      <p align="center"><b>Health check</b><br /><sub>Problems to fix before you share a project</sub></p>
    </td>
    <td width="50%" valign="top" align="center">
      <img src="docs/screenshots/quick-actions.png" alt="The quick actions menu" width="100%" />
      <p align="center"><b>Quick actions</b><br /><sub>Everything from the keyboard</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top" align="center">
      <img src="docs/screenshots/github.png" alt="The structure of a GitHub repository loaded in the new project window" width="100%" />
      <p align="center"><b>From GitHub</b><br /><sub>Start from the structure of a public repository</sub></p>
    </td>
    <td width="50%" valign="top" align="center">
      <img src="docs/screenshots/save-image.png" alt="The Save as image window with a preview" width="100%" />
      <p align="center"><b>Save as image</b><br /><sub>For a README, slides or a report</sub></p>
    </td>
  </tr>
  <tr>
    <td colspan="2" valign="top">
      <img src="docs/screenshots/light-theme.png" alt="Structure Studio in the light theme" width="100%" />
      <p align="center"><b>Light theme</b></p>
    </td>
  </tr>
</table>

## Shortcuts

| Keys | Action |
| --- | --- |
| <kbd>Ctrl</kbd> + <kbd>K</kbd> | Quick actions |
| <kbd>Ctrl</kbd> + <kbd>F</kbd> | Search files and folders |
| <kbd>Ctrl</kbd> + <kbd>Z</kbd> | Undo |

## Privacy

| | |
| --- | --- |
| **Accounts** | None |
| **Analytics and tracking** | None |
| **Internet** | Only used to load a structure from GitHub, and only when you ask for it |
| **Storage** | The project list and your templates are in the `.structure-studio` folder in your user folder. New projects are saved there too, unless you choose another place. |

## Tech stack

| Part | Technology |
| --- | --- |
| **App** | [Tauri 2](https://tauri.app), using the WebView2 that comes with Windows |
| **Backend** | Rust: files, undo, ZIP, Git changes, the health check and finding secrets |
| **Interface** | JavaScript modules and CSS, without a framework |
| **Build** | Vite 6 and pnpm |

## Project structure

```text
structure-studio/
├── src/                  Interface
│   ├── lib/              Reading trees and AI replies, exports, GitHub, starters
│   ├── ui/               Windows, dropdowns, quick actions and dragging
│   ├── starters/         The code of the built-in starters
│   ├── main.js           State, actions and events
│   ├── views.js          The main screen
│   └── style.css
├── src-tauri/            Rust backend
│   ├── src/              Commands, files, health check, secrets and tests
│   ├── icons/            App icons, made from src/assets/logo.svg
│   └── tauri.conf.json   Window and installer settings
└── docs/screenshots/
```

## Getting started

You need [Node.js](https://nodejs.org), [pnpm](https://pnpm.io) and [Rust with the C++ build tools](https://tauri.app/start/prerequisites/).

```powershell
git clone https://github.com/MuddasarGhafoor/Structure-Studio.git
cd Structure-Studio
pnpm install
pnpm tauri dev
```

To make the installer, run the command below. It is saved in `src-tauri/target/release/bundle/nsis`.

```powershell
pnpm tauri build
```

## Testing

The backend has 19 tests for file safety, undo, filters, secrets and Git changes:

```powershell
cd src-tauri
cargo test
```

## License

Released under the [MIT License](LICENSE). © 2026 Muddasar Ali Ghafoor.

---

<div align="center">

Built by [MuddasarGhafoor](https://github.com/MuddasarGhafoor) · [Download](https://github.com/MuddasarGhafoor/Structure-Studio/releases/latest)

</div>
