import rawCatalog from "./catalog.json";
import {
  type ProviderDefinition,
  type ProviderId,
  validateCatalog,
} from "./schema.js";

export const PROVIDERS = validateCatalog(
  rawCatalog as readonly ProviderDefinition[],
);

const providersById = new Map(PROVIDERS.map((provider) => [provider.id, provider]));

export function providerById(id: ProviderId): ProviderDefinition {
  const provider = providersById.get(id);
  if (!provider) throw new Error(`provider-missing:${id}`);
  return provider;
}
