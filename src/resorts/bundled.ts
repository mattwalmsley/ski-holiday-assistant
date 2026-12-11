import type { ResortFactsProvider } from "../shared/resortFacts";
import { CuratedResortFactsProvider } from "./curatedProvider";
import dataset from "./resorts.json";

let shared: CuratedResortFactsProvider | undefined;

/** The provider backed by the resorts.json shipped in the extension bundle (parsed once, lazily). */
export function bundledResortFacts(): ResortFactsProvider {
  shared ??= CuratedResortFactsProvider.fromDataset(dataset as unknown);
  return shared;
}
