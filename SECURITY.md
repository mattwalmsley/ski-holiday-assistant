# Security policy

## Reporting a vulnerability

Please report security issues privately through GitHub: on this repository open the **Security** tab and choose
**Report a vulnerability**. Don't open a public issue for anything that could expose users' API keys or data.

Include what an attacker can do, how to reproduce it, and the extension version (shown on `chrome://extensions`).
You can expect an acknowledgement within a week. This is a small hobby project, so fixes are best-effort.

## Supported versions

Only the latest release (and the `main` branch) receives fixes.

## What's in scope

The extension handles users' AI provider API keys and reads content from web pages, so these are the areas that
matter most:

- **API keys:** stored in `chrome.storage.local` (or, if the user opts in, `chrome.storage.sync`). They must only
  ever be sent to the provider the user selected, and must never appear in logs, debug reports or error messages.
- **Untrusted page content and model output:** booking-site HTML and LLM replies are untrusted. The extension
  accepts only CSS selectors and regexes from the model (see `src/schema/validator.ts`) and must never evaluate
  model or page output as code or insert it into extension pages as HTML.
- **Permissions:** host access to booking sites is optional and requested one site at a time from a user click.
  Anything that widens access without user action is a bug.

Out of scope: issues in the AI providers, Open-Meteo or booking sites themselves, and what a provider does with
data the user chose to send it.
