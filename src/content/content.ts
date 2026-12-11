import { CardFinder } from "../dom/cardFinder";
import { PageSampler } from "../dom/pageSampler";
import { DomReducer } from "../dom/reducer";
import type { ContentRequest, ContentResponse } from "../messages";
import { SchemaExtractor } from "../schema/extractor";

type Listener = (message: ContentRequest, sender: chrome.runtime.MessageSender, sendResponse: (response: ContentResponse) => void) => boolean;

interface GuardedWindow extends Window {
  __skiAssistantListener?: Listener;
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

  const sampler = new PageSampler(new CardFinder(), new DomReducer());
  const extractor = new SchemaExtractor();

  const listener: Listener = (message, _sender, sendResponse) => {
    switch (message.type) {
      case "SAMPLE":
        sendResponse({ type: "SAMPLE", sample: sampler.sample(document, new URL(location.href)) });
        break;
      case "EXTRACT":
        sendResponse({ type: "EXTRACT", result: extractor.extract(document, message.schema) });
        break;
    }
    return false;
  };
  chrome.runtime.onMessage.addListener(listener);
  guarded.__skiAssistantListener = listener;
}

main();
