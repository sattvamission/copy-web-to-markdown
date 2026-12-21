# Copy Web to Markdown

Copy the current web page as Markdown, including the controls you need to ask an AI assistant **“Which button should I press next?”**

[Download the extension ZIP](https://github.com/sattvamission/copy-web-to-markdown/releases/latest/download/copy-web-to-markdown.zip) · [Установка на русском](#установка) · [Privacy](PRIVACY.md) · [MIT license](LICENSE)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/popup-dark.png">
  <img src="assets/popup-light.png" width="368" alt="Copy Web to Markdown popup with automatic profile selection, optional images and the Copy as Markdown button">
</picture>

## Install

1. Download the ZIP above and extract it to a folder you can keep.
2. Open `chrome://extensions` in Chrome or `browser://extensions` in Yandex Browser. Turn on **Developer mode**.
3. Choose **Load unpacked** and select the extracted folder containing `manifest.json`.

If you downloaded the entire source tree, select its `LOAD_THIS_IN_BROWSER` folder. To update, replace the files in the same folder and click **Reload** on the extension card. Unpacked installations require manual updates.

## Copy a page

- Press **Alt+C** to copy Markdown immediately.
- Click the extension icon or press **Alt+Shift+M** to choose a profile, include images, preview the result or save a `.md` file.
- Leave **Auto-detect** selected for most pages. Try **Dashboard / App** for a settings screen. The text can include button names, checkboxes, selected options, tabs and disabled controls alongside headings, links, lists and tables.

**Include images** adds up to 12 readable illustrations from the main content in one PNG alongside the Markdown. The receiving app chooses which clipboard formats to use. Some chats paste only the picture or only the text. If needed, paste the picture first, then press **Alt+C** and paste the text. The downloaded file contains Markdown only.

A text export describes the interface, including some loaded content behind expandable sections. It does not show exact screen positions. Sign-in screens, browser pages, cross-origin frames and parts of a page that have not loaded may be incomplete or unavailable.

## Before sharing

Normal copying runs in your browser. A page may load more content during capture. **Check the preview** for private text, addresses, form values and links before sharing. Check pasted images too. The optional **Agent Bridge** connects to a local Page2AI MCP server and can open pages using your signed-in session. It is off by default. [Read about site access and data handling](PRIVACY.md).

## Установка

1. [Скачайте ZIP](https://github.com/sattvamission/copy-web-to-markdown/releases/latest/download/copy-web-to-markdown.zip) и распакуйте в постоянную папку.
2. Откройте `browser://extensions` в Яндекс Браузере или `chrome://extensions` в Chrome. Включите режим разработчика.
3. Нажмите **Загрузить распакованное расширение** и выберите папку с `manifest.json`. Для обновления замените файлы в той же папке и нажмите **Перезагрузить** на карточке расширения.

**Alt+C** сразу копирует Markdown. **Alt+Shift+M** открывает окно расширения. Включите **С картинками**, чтобы добавить до 12 иллюстраций одним PNG. Некоторые чаты принимают только один формат за раз. В этом случае сначала вставьте картинку, затем скопируйте текст через **Alt+C** и вставьте его отдельно.

Для вопроса «Куда нажать?» попробуйте профиль **Интерфейс сайта**. В результате могут быть названия кнопок, их доступность, состояния флажков и выбранные пункты. Проверьте текст и изображения перед отправкой, особенно на личных страницах.

## Build and test

Use Node.js 24 and a local Chrome for Testing installation. Set `CHROME_PATH` to the browser executable if needed.

```sh
npm ci
npm run package:local
npm test
```

`package:local` type-checks and builds the installable version. It also updates the legacy `Page2AI-Full-Copy` directory for existing users. The test build has broader permissions for automation. Only load the production build for daily browsing.

## License and origin

[MIT](LICENSE). Based on [Page2AI 1.7.0 by Igor Saevets](https://github.com/igorsaevets/page2ai-extension/tree/9f21e48). This independently maintained version adds full-page capture improvements, richer interface descriptions, the copy shortcut, optional clipboard images and a new popup. The Page2AI bridge protocol and its configuration key remain compatible.
