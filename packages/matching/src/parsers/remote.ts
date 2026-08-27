import type { ParsedLocation, RemoteType } from '@jobos/shared';

const HYBRID_RE =
  /\bhybrid\b|\b\d\s*(?:-|to)?\s*\d?\s*days?\s+(?:per week\s+)?(?:in|at)\s+(?:the\s+)?office\b|\b\d\s*days?\s+onsite\b|\bin[- ]office\s+\d\s*days?\b|\bflexible\s+hybrid\b|\bpartially\s+remote\b/i;

const ONSITE_RE =
  /\b(?:100%|fully|full[- ]time)\s+(?:on[- ]?site|in[- ]office|in\s+office)\b|\bon[- ]?site\s+(?:only|required|position|role)\b|\bmust\s+(?:be\s+)?(?:work|report)\s+on[- ]?site\b|\bno\s+remote\b|\bnot\s+a\s+remote\b|\bthis\s+is\s+an?\s+on[- ]?site\b|\brelocation\s+(?:is\s+)?required\b|\bin[- ]person\s+(?:role|position|only)\b/i;

const REMOTE_RE =
  /\b(?:fully|100%|completely)\s+remote\b|\bremote[- ](?:first|friendly|eligible|based|position|role|opportunity)\b|\bwork\s+from\s+(?:home|anywhere)\b|\bthis\s+is\s+a\s+remote\b|\bremote\s+\(.*\)|\bfully\s+distributed\b|\banywhere\s+in\s+the\s+(?:us|united states)\b/i;

const WEAK_REMOTE_RE = /\bremote\b|\bwfh\b|\bdistributed\s+team\b/i;

export interface RemoteClassificationInput {
  /** Provider-declared workplace type, when one exists. Highest priority. */
  providerWorkplaceType?: string | null;
  providerIsRemote?: boolean | null;
  locations: ParsedLocation[];
  title: string;
  descriptionText: string;
}

/**
 * Decide how a role is worked.
 *
 * Priority is: the provider's own structured field, then the location strings,
 * then the description prose. Description text is checked last because job ads
 * routinely mention "remote" in benefits boilerplate for an onsite role, and
 * trusting that would flood a remote filter with false positives.
 */
export function classifyRemoteType(input: RemoteClassificationInput): RemoteType {
  const structured = fromProviderField(input.providerWorkplaceType);
  if (structured) return structured;

  const titleLower = input.title.toLowerCase();
  if (HYBRID_RE.test(titleLower)) return 'hybrid';
  if (REMOTE_RE.test(titleLower) || /\bremote\b/.test(titleLower)) return 'remote';
  if (ONSITE_RE.test(titleLower)) return 'onsite';

  const locationText = input.locations
    .map((l) => l.raw)
    .join(' ; ')
    .toLowerCase();
  if (HYBRID_RE.test(locationText)) return 'hybrid';
  const anyRemoteLocation = input.locations.some((l) => l.isRemote);
  const allRemoteLocations = input.locations.length > 0 && input.locations.every((l) => l.isRemote);
  if (allRemoteLocations) return 'remote';

  // Head of the description only: the tail is usually benefits and EEO text
  // where a stray "remote" says nothing about this particular role.
  const head = input.descriptionText.slice(0, 4000).toLowerCase();
  if (HYBRID_RE.test(head)) return 'hybrid';
  if (ONSITE_RE.test(head)) return 'onsite';
  if (REMOTE_RE.test(head))
    return anyRemoteLocation || input.locations.length === 0 ? 'remote' : 'hybrid';

  if (anyRemoteLocation) return 'hybrid';
  if (input.providerIsRemote === true) return 'remote';

  if (input.locations.length > 0) {
    // A concrete city with no remote language anywhere reads as onsite.
    const hasConcreteCity = input.locations.some((l) => l.city !== null);
    if (hasConcreteCity && !WEAK_REMOTE_RE.test(head)) return 'onsite';
    if (hasConcreteCity) return 'hybrid';
  }
  return 'unknown';
}

function fromProviderField(value: string | null | undefined): RemoteType | null {
  if (!value) return null;
  const v = value.toLowerCase().replace(/[_\s-]/g, '');
  if (v === 'remote' || v === 'fullyremote') return 'remote';
  if (v === 'hybrid') return 'hybrid';
  if (v === 'onsite' || v === 'inoffice' || v === 'onlocation') return 'onsite';
  if (v === 'unspecified' || v === 'flexible') return null;
  return null;
}

/** Does this posting accept candidates anywhere in the US? */
export function isUsRemote(remoteType: RemoteType, locations: ParsedLocation[]): boolean {
  if (remoteType !== 'remote') return false;
  if (locations.length === 0) return true;
  return locations.some((l) => l.isRemote && l.country !== 'non-US');
}
