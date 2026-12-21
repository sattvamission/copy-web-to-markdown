# Copy Web to Markdown

[![Latest release](https://img.shields.io/github/v/release/sattvamission/copy-web-to-markdown)](https://github.com/sattvamission/copy-web-to-markdown/releases/latest)
[![CI](https://github.com/sattvamission/copy-web-to-markdown/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/sattvamission/copy-web-to-markdown/actions/workflows/ci.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Press **Alt+C** to copy a web page as Markdown in Chrome or Yandex Browser. Paste it into a chat or a note. Along with headings, links and tables, the extension captures button names, selected options and form states.

**[Download the extension ZIP](https://github.com/sattvamission/copy-web-to-markdown/releases/latest/download/copy-web-to-markdown.zip)** · [Install](#install) · [Privacy](PRIVACY.md) · [Changelog](CHANGELOG.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/popup-dark.png">
  <img src="assets/popup-light.png" width="368" alt="The extension popup with Auto-detect selected, Include images unchecked and the Copy as Markdown button">
</picture>

## Install

1. Download the [extension ZIP](https://github.com/sattvamission/copy-web-to-markdown/releases/latest/download/copy-web-to-markdown.zip) and extract it to a folder you can keep.
2. Open `chrome://extensions` in Chrome or `browser://extensions` in Yandex Browser. Turn on **Developer mode**.
3. Click **Load unpacked** and select the extracted folder containing `manifest.json`. If you downloaded the source code, select `LOAD_THIS_IN_BROWSER` inside it.

To update an unpacked installation, replace the files in the same folder and click **Reload** on the extension card.

## Ask about a website

Click the extension icon or press **Alt+Shift+M**. Leave **Auto-detect** selected for most pages. For a settings screen, try **Dashboard / App**. Click **Copy as Markdown**, review the preview, then paste the result into your chat.

For example, you can ask *“Which controls can I use, and why can’t I submit this form?”* A short excerpt might look like this.

```markdown
**Notifications**: checked
[Dropdown Button: More | popup:menu | expanded:false]
[Button: Submit | type:submit | disabled]
```

The Markdown describes controls and their states. It cannot tell you their exact screen coordinates or always explain why a control is disabled. Browser pages, embedded frames from other sites and content that has yet to load may be unavailable.

## Include images

Check **Include images** before clicking **Copy as Markdown**. The clipboard receives the Markdown and one PNG containing up to 12 readable illustrations. If no images are available, the extension still copies the text.

Some chats accept only one clipboard format at a time. If only the image appears, press **Alt+C** on the original page and paste the text separately. **Download .md** saves Markdown only.

## Before you share

Copying runs in your browser. The page may load more content during capture. Review the text and images for private information, especially form values, links and collapsed sections.

**Agent Bridge** is off by default. It connects to a local Page2AI MCP server and can open pages using your signed-in session. Read the [privacy guide](PRIVACY.md) for details about permissions and storage. [Report a security issue privately](SECURITY.md).

## Build and test

Use Node.js 24 and Chrome for Testing. Set `CHROME_PATH` to the browser executable if needed.

```sh
npm ci
npm run package:local
npm test
```

`package:local` checks types and builds the installable extension in `LOAD_THIS_IN_BROWSER`. It also updates `Page2AI-Full-Copy` for existing users. The test build has broader permissions for automation. Use the production build for daily browsing.

See [Contributing](CONTRIBUTING.md) to report a capture problem or submit a change.

## License and origin

[MIT](LICENSE). Based on [Page2AI 1.7.0 by Igor Saevets](https://github.com/igorsaevets/page2ai-extension/tree/9f21e48). This independently maintained version adds full-page capture improvements, richer interface descriptions, the copy shortcut, optional clipboard images and a new popup. It preserves compatibility with the Page2AI bridge protocol and its configuration key.
