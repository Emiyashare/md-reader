# MD Reader

Docs: **English** / [中文](README.zh-CN.md) / [日本語](README.ja.md)

A Windows app for reading the Markdown and text files on your computer. Headings, tables, lists and code are laid out as a page, and a file that another program changes is updated on screen at once, with a mark beside what changed.

![Reading a document. The changed line has a red mark, and a file changed since it was last read has a red dot](docs/en-light.png)

## What it does

- **Opens whole folders.** The folder stays in the list and follows the disk: new, renamed and deleted files show up by themselves. There is nothing to import.
- **Shows what changed.** While a document is open, changed paragraphs get a red line in the margin. Files that changed since you last read them get a red dot in the list.
- **Reads several files as one.** Select files with Ctrl or Shift, then read them one after another on one page or copy all of their text.
- **Searches names and text** across every open folder, and within the page.
- **Shows the length.** The word count is next to the file name. In Chinese and Japanese text every character counts as one.
- **Copies with the source.** Right-click selected text to copy it with the file name and line number.
- **Works with Japanese and Chinese text.** Bold next to Japanese or Chinese characters is recognised, and Shift_JIS, GB18030 and UTF-16 files open correctly.
- **Looks the way you like.** Text size, line width, sans or serif, light or dark. The interface is in English, Chinese and Japanese.

It only reads. Your documents are never changed.

![Dark theme with search results](docs/en-dark.png)

## Install

1. Download `MdReader-1.1.0.zip` from [Releases](https://github.com/Emiyashare/md-reader/releases/latest).
2. Unzip it into a folder of your choice.
3. Start `MdReader.exe`, then drop a folder or files into the window.

To open `.md` files with a double-click, press **Aa** at the top right and choose **Open .md files with this app…**

The program needs 64-bit Windows 10 or 11 and the [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/), which is part of Windows 11. It is not code-signed, so Windows may show a warning the first time you start it.

## Keys

| Key | Action |
|---|---|
| Ctrl+O / Ctrl+Shift+O | Open files / a folder |
| Ctrl+K | Search names and text |
| Ctrl+F, then F3 / Shift+F3 | Find in the page, next / previous |
| ↑ / ↓ in the list | Previous / next file |
| Alt+← / Alt+→ | Back / forward |
| Ctrl+B | Show or hide the sidebar |
| Ctrl+= / Ctrl+− / Ctrl+0 | Text size larger / smaller / default |
| Ctrl+W | Close the window |

## Your data

Settings, the list of open folders and a copy of each file as you last read it (used to find what changed) are kept in the `data` folder beside the program. If that folder cannot be written to, they go to `%LOCALAPPDATA%\MdReader`. Delete the folder to start fresh.

The program loads nothing from the internet except pictures that a document links to.

## Build

```powershell
powershell -ExecutionPolicy Bypass -File build.ps1
```

This uses the C# compiler that comes with Windows, so there is nothing to install. The first run downloads the WebView2 SDK from nuget.org and checks it against a fixed checksum. The result is in `dist\MdReader`; add `-Zip` to pack it.

| Folder | Contents |
|---|---|
| `src` | The window: files, search, live updates (C#) |
| `ui` | The page inside it (HTML, CSS, JavaScript) |
| `ui/i18n.js` | Every word of the interface. To add a language, add a block here and a button in `ui/index.html` |

## License

[MIT](LICENSE). The components it uses are listed in [THIRD-PARTY.md](THIRD-PARTY.md).
