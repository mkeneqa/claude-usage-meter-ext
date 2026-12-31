# Claude Usage Meter

A Chrome extension that shows your Claude plan usage in the toolbar. You see your session limit and your weekly limits without a visit to the settings page.

<p>
  <img src="docs/popup-light.png" width="300" alt="Popup in light mode. It shows a 42% session gauge, three limit bars, a breakdown by app and a promotional credit.">
  <img src="docs/popup-dark.png" width="300" alt="The same popup in dark mode.">
</p>

*All numbers in these images are sample data.*

> [!WARNING]
> This is an unofficial project. Anthropic did not make it and does not endorse it.
> It reads an **undocumented** claude.ai endpoint on a timer, with your signed-in session.
> The endpoint can change or stop at any time.
> Anthropic's [Consumer Terms](https://www.anthropic.com/legal/consumer-terms) restrict automated access to its services. Read the terms, and decide if you accept the risk to your account.

## Contents

- [Install](#install)
- [Supported accounts](#supported-accounts)
- [Read the toolbar icon](#read-the-toolbar-icon)
- [Read the popup](#read-the-popup)
- [Privacy and permissions](#privacy-and-permissions)
- [How it works](#how-it-works)
- [Troubleshooting](#troubleshooting)
- [Development](#development)

## Install

You need Google Chrome and a claude.ai account with a paid plan. There is no build step.

**No API key is necessary.** There is nothing to configure. The extension uses the claude.ai sign-in in your Chrome profile, and it finds your organization itself.

1. Get the code. Clone the repository, or select **Code → Download ZIP** and extract the file.

   ```
   git clone https://github.com/mkeneqa/claude-usage-meter.git
   ```

2. Open `chrome://extensions`.
3. Turn on **Developer mode**.
4. Select **Load unpacked**.
5. Select the folder that contains `manifest.json`.
6. Open the puzzle-piece menu in the toolbar.
7. Pin **Claude Usage Meter**.
8. Sign in to [claude.ai](https://claude.ai) in the same Chrome profile.
9. Click the icon to load your numbers.

**To update:** run `git pull`, then select the reload button on the extension's card in `chrome://extensions`.

**To remove:** select **Remove** on the same card. Chrome also deletes the data that the extension stored.

Chrome does not sync unpacked extensions. Install the extension again on each computer.

## Supported accounts

The extension shows the usage of the person who is signed in. It is not tied to one account.

| Account | Expected result |
| --- | --- |
| Paid plan with usage limits, such as Pro or Max | It should work. |
| Team or Enterprise | It should work if claude.ai reports limits for you. |
| Free | The popup probably shows "This account reports no plan limits". |
| API account only (Claude Console) | It does not work. API usage is separate from claude.ai plan usage. |

This table comes from the code. Not every account type has been tested.

The extension shows one account and one organization at a time. If you switch organization in claude.ai, the numbers change at the next refresh.

## Read the toolbar icon

<img src="docs/toolbar-states.png" width="560" alt="Three enlarged toolbar icons with a green, an amber and a red badge.">

*Enlarged illustration. Chrome draws the real badge.*

| Part | Meaning |
| --- | --- |
| Outer ring | Your 5-hour session usage, or your weekly usage if your plan has no session limit |
| Inner purple ring | Your weekly usage for all models. It is absent if the outer ring shows the week. |
| Badge number | The same usage as the outer ring, in percent |
| Badge color | Your **highest** limit: green, amber or red |
| Gray badge | The last refresh failed, and the numbers are old |
| `log` badge | You are not signed in to claude.ai |
| `?` badge | No data is available |

The badge color can differ from the ring color. In the middle example the session is at 42%, but the badge is amber because the weekly limit is at 81%.

The default thresholds are 75% for amber and 90% for red. If claude.ai supplies its own thresholds, the extension uses those.

Point to the icon to see each limit and the time until it resets.

## Read the popup

<img src="docs/popup-near-limit.png" width="300" align="right" alt="Popup near the limits. The session bar is red at 93% and the weekly bar is amber at 81%.">

Click the icon to open the popup. From top to bottom, it shows:

- **Main gauge.** Your usage in the current 5-hour window, and the time until it resets. If your plan has no session limit, the gauge shows your week.
- **Pace note.** The message that claude.ai supplies about your week.
- **Limit bars.** One bar for the session (if your plan has a session limit), one for the week, and one for each model with its own weekly limit.
- **This week by app.** The share of your weekly usage that each app used, and the percentage of your limit.
- **Credits.** Promotional credits in dollars, and usage credits if you turned them on.

**The tick mark** on each bar shows where an even pace would put you now.

- If the bar ends before the tick, you are under pace.
- If the bar passes the tick, you are ahead of pace. You could reach the limit before it resets.
- If the difference is less than 3%, the popup shows "on pace".

The popup hides a section if your account has no data for it.

<br clear="both">

## Privacy and permissions

The extension has no server, no analytics and no third-party code. It sends requests only to `https://claude.ai`.

| Permission | Why the extension needs it |
| --- | --- |
| `https://claude.ai/*` | To request your usage with your existing sign-in |
| `cookies` | To read the `lastActiveOrg` cookie, which identifies your current organization |
| `scripting` | To repeat a failed request from an open claude.ai tab |
| `storage` | To keep the last result on your computer |
| `alarms` | To refresh every 3 minutes |

- The code reads one cookie by name: `lastActiveOrg`. It does not read your session cookie. Chrome attaches that cookie to requests for claude.ai.
- `chrome.storage.local` holds your last usage numbers and, in some cases, your organization ID. The data is not encrypted, and it stays in your Chrome profile.
- The extension does not read your conversations.

**Caution:** Chrome cannot limit the `cookies` permission to one cookie. Read the code before you install this extension or a fork of it. The four source files are short.

## How it works

```mermaid
flowchart LR
  A[Timer, popup or claude.ai page load] --> B[background.js]
  B --> C[usage.js]
  C -->|GET usage| D[claude.ai]
  D --> C
  C --> E[chrome.storage.local]
  E --> F[Icon, badge and tooltip]
  E --> G[Popup]
```

1. The extension finds your organization ID in the `lastActiveOrg` cookie. If the cookie is absent, it asks `/api/organizations`.
2. It requests `/api/organizations/{orgId}/usage`. The claude.ai page **Settings → Usage** uses the same data.
3. If the direct request fails, it repeats the request inside an open claude.ai tab. It does not repeat a rate-limited request.
4. `normalize()` in `usage.js` converts the response to a simple model.

| File | Purpose |
| --- | --- |
| `manifest.json` | Extension settings and permissions |
| `background.js` | Timer, icon, badge and tooltip |
| `usage.js` | Requests, response parsing and shared helpers |
| `popup.html`, `popup.css`, `popup.js` | The popup |
| `samples/usage.json` | Invented data for development |
| `samples/usage-no-session.json` | The same data without a session limit |

## Troubleshooting

| Problem | Solution |
| --- | --- |
| The badge shows `log` | Sign in to claude.ai in the same Chrome profile. Then select ↻ in the popup. |
| You are signed in, but the badge still shows `log` | Open a claude.ai tab. Then select ↻. |
| The badge is gray | Open the popup to see the error. The extension tries again within 3 minutes. |
| "Rate limited by claude.ai" | Wait. The next timed refresh tries again. |
| "This account reports no plan limits" | Your plan has no limits to show, or the endpoint changed. Compare with **Settings → Usage**. |
| The numbers belong to a different organization | Open claude.ai, and switch to the correct organization. Then select ↻. |

## Development

The project is plain JavaScript with no dependencies. After you edit a file, reload the extension in `chrome://extensions`.

To see the popup with sample data:

1. Start a static file server in the project folder, for example `npx http-server -p 8080`.
2. Open `http://localhost:8080/popup.html?mock=samples/usage.json`.
3. To see a plan with no session limit, use `mock=samples/usage-no-session.json`.

The sample uses fixed reset dates in January 2030. Change `resets_at` to a time in the near future to see realistic pace marks.

If you report a problem, remove your organization ID and account details from any response that you paste.
