# Privacy in Copy Web to Markdown

## Copying a page

Clicking the extension or using the copy shortcut gives it temporary access to the active tab. The extension reads the current document, including its URL, metadata, links, loaded sections and interface controls. The generated Markdown may include ordinary form values and text behind collapsed sections. Password, hidden and file inputs are excluded from value capture. Automatic filtering cannot identify every secret in a page.

The extension processes the content locally. It does not send copies to the maintainer, an AI service or an analytics service. The page itself may request more resources as content loads, sections expand or lazy images become visible. With images enabled, up to 12 eligible illustrations are combined into a PNG. Browser security restrictions can prevent some images from being read.

The extension writes the result to your clipboard and offers a Markdown download. Your clipboard history, clipboard sync, downloads and the application you paste into are under your control. Check text and images before sharing them.

## Browser storage and permissions

- `activeTab` and `scripting` let the extension read the page you activate it on.
- `clipboardWrite` lets it copy text and optional images.
- `storage` holds the most recent result for a tab in browser session storage so that reopening the popup can recover it. The extension clears the entry on tab closure. Browser session storage is cleared on browser restart.
- `alarms` supports reconnection for the optional Agent Bridge.

## Optional Agent Bridge

The installation does not include permanent access to all websites. Enabling **Agent Bridge** requests access to HTTP and HTTPS pages. This lets a local Page2AI MCP server ask the browser to open pages in background tabs and return Markdown to the connected client. These pages may use your existing sign-ins. What the client does with those results depends on its settings and services.

The switch and pairing key are stored in the browser's local extension storage. Keep the key private. If it is exposed, use **New key** and update your MCP clients. Turning the bridge off stops it and releases its optional site access.

[Report a problem](SUPPORT.md) using a minimal public example without private page contents or pairing keys.
