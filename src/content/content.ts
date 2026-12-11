import { CardFinder } from "../dom/cardFinder";
import { PageSampler } from "../dom/pageSampler";
import { DomReducer } from "../dom/reducer";
import type { ContentRequest, ContentResponse } from "../messages";
import { SchemaExtractor } from "../schema/extractor";

interface GuardedWindow extends Window {
  __skiAssistantInjected?: boolean;
}

/** Injected on demand (activeTab) – runs only DOM work, never calls an LLM. */
function main(): void {
  const guarded = window as GuardedWindow;
  if (guarded.__skiAssistantInjected) return;
  guarded.__skiAssistantInjected = true;

  const sampler = new PageSampler(new CardFinder(), new DomReducer());
  const extractor = new SchemaExtractor();

  chrome.runtime.onMessage.addListener(
    (message: ContentRequest, _sender, sendResponse: (response: ContentResponse) => void) => {
      switch (message.type) {
        case "SAMPLE":
          sendResponse({ type: "SAMPLE", sample: sampler.sample(document, new URL(location.href)) });
          break;
        case "EXTRACT":
          sendResponse({ type: "EXTRACT", result: extractor.extract(document, message.schema) });
          break;
      }
      return false;
    },
  );
}

main();
