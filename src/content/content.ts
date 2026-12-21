import { CardFinder } from "../dom/cardFinder";
import { PageSampler } from "../dom/pageSampler";
import { DomReducer } from "../dom/reducer";
import { CardWatcher } from "../dom/cardWatcher";
import type { CardsChangedMessage, ContentRequest, ContentResponse } from "../messages";
import { SchemaExtractor } from "../schema/extractor";
import { SameOriginPageReader } from "../enrich/pageText";

type Listener = (message: ContentRequest, sender: chrome.runtime.MessageSender, sendResponse: (response: ContentResponse) => void) => boolean;

interface GuardedWindow extends Window {
  __skiAssistantListener?: Listener;
  /** One id per document load; survives re-injection, changes on reload. */
  __skiAssistantLoadId?: string;
  __skiAssistantWatcher?: CardWatcher;
}

/**
 * Injected on demand (activeTab) – runs only DOM work, never calls an LLM.
 * Every injection replaces the previous listener instead of skipping itself, so after the
 * extension is rebuilt/reloaded the page always answers with the current code.
 */
function main(): void {
  const guarded = window as GuardedWindow;
  const previous = guarded.__skiAssistantListener;
  if (previous) {
    try {
      chrome.runtime.onMessage.removeListener(previous);
    } catch {
      // Listener belonged to an orphaned copy of the script; nothing to remove.
    }
  }

  // randomUUID needs a secure context; plain-http pages get a random string instead.
  guarded.__skiAssistantLoadId ??= typeof crypto.randomUUID === "function" && isSecureContext
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const loadId = guarded.__skiAssistantLoadId;
  const sampler = new PageSampler(new CardFinder(), new DomReducer());
  const extractor = new SchemaExtractor();

  const listener: Listener = (message, _sender, sendResponse) => {
    switch (message.type) {
      case "SAMPLE":
        sendResponse({ type: "SAMPLE", sample: sampler.sample(document, new URL(location.href), loadId) });
        break;
      case "EXTRACT":
        sendResponse({ type: "EXTRACT", result: extractor.extract(document, message.schema) });
        break;
      case "WATCH": {
        guarded.__skiAssistantWatcher?.stop();
        const url = location.href;
        const watcher = new CardWatcher(document.body, message.schema.card, message.known, (count) => {
          const note: CardsChangedMessage = { type: "CARDS_CHANGED", count, known: message.known, url };
          try {
            chrome.runtime.sendMessage(note).catch(() => undefined); // side panel may be closed
          } catch {
            watcher.stop(); // extension reloaded: this copy of the script is orphaned
          }
        });
        watcher.start();
        guarded.__skiAssistantWatcher = watcher;
        sendResponse({ type: "WATCH" });
        break;
      }
      case "READ_PAGES": {
        const reader = new SameOriginPageReader(
          (url, init) => fetch(url, init), location.origin, (html) => new DOMParser().parseFromString(html, "text/html"),
        );
        void reader.read(message.urls).then(
          (pages) => sendResponse({ type: "READ_PAGES", pages }),
          () => sendResponse({ type: "READ_PAGES", pages: [] }),
        );
        return true; // answered asynchronously
      }
    }
    return false;
  };
  chrome.runtime.onMessage.addListener(listener);
  guarded.__skiAssistantListener = listener;
}

main();
