import type {
  PublicationRoute,
  PublicationSearchFilters,
  VenueType,
} from "../../lib/desktop-api/publishGuide";

export type PublishGuideTab =
  | "overview"
  | "analysis"
  | "explorer"
  | "directory"
  | "details"
  | "monitor"
  | "readiness"
  | "notifications";

export interface PublishGuideWorkspaceState {
  activeTab: PublishGuideTab;
  selectedAnalysisId: string | null;
  selectedVenueId: string | null;
  selectedGuidelineVersionId: string | null;
  searchQuery: string;
  filters: PublicationSearchFilters;
  leftPaneWidth: number;
  rightPaneWidth: number;
  isLeftPaneCollapsed: boolean;
  isRightPaneCollapsed: boolean;
  aiPromptDraft: string | null;
}

const STORAGE_KEY = "infinity_publish_guide_workspace_v1";
export const PUBLISH_GUIDE_NAVIGATE_EVENT = "infinity:publish-guide-navigate";

const DEFAULT_FILTERS: PublicationSearchFilters = {
  query: "",
  venue_type: null,
  publication_route: null,
  free_to_publish_only: false,
  free_to_read_only: false,
  open_access_only: false,
  verified_only: false,
  scopus_verified_only: false,
  followed_only: false,
  has_bundled_template: false,
  max_apc_usd: null,
  country_code: null,
};

function createDefaultState(): PublishGuideWorkspaceState {
  return {
    activeTab: "overview",
    selectedAnalysisId: null,
    selectedVenueId: null,
    selectedGuidelineVersionId: null,
    searchQuery: "",
    filters: { ...DEFAULT_FILTERS },
    leftPaneWidth: 296,
    rightPaneWidth: 360,
    isLeftPaneCollapsed: false,
    isRightPaneCollapsed: false,
    aiPromptDraft: null,
  };
}

function loadInitialState(): PublishGuideWorkspaceState {
  const defaults = createDefaultState();
  if (typeof window === "undefined") return defaults;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PublishGuideWorkspaceState>;
    return {
      ...defaults,
      ...parsed,
      filters: {
        ...DEFAULT_FILTERS,
        ...(parsed.filters ?? {}),
      },
      leftPaneWidth:
        typeof parsed.leftPaneWidth === "number"
          ? Math.min(Math.max(parsed.leftPaneWidth, 240), 460)
          : defaults.leftPaneWidth,
      rightPaneWidth:
        typeof parsed.rightPaneWidth === "number"
          ? Math.min(Math.max(parsed.rightPaneWidth, 280), 580)
          : defaults.rightPaneWidth,
    };
  } catch {
    return defaults;
  }
}

let state: PublishGuideWorkspaceState = loadInitialState();
const listeners = new Set<() => void>();

function persistState(next: PublishGuideWorkspaceState): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        activeTab: next.activeTab,
        selectedAnalysisId: next.selectedAnalysisId,
        selectedVenueId: next.selectedVenueId,
        selectedGuidelineVersionId: next.selectedGuidelineVersionId,
        searchQuery: next.searchQuery,
        filters: next.filters,
        leftPaneWidth: next.leftPaneWidth,
        rightPaneWidth: next.rightPaneWidth,
        isLeftPaneCollapsed: next.isLeftPaneCollapsed,
        isRightPaneCollapsed: next.isRightPaneCollapsed,
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export const publishGuideStore = {
  getState(): PublishGuideWorkspaceState {
    return state;
  },

  setState(patch: Partial<PublishGuideWorkspaceState>): void {
    state = {
      ...state,
      ...patch,
      filters: patch.filters ? { ...state.filters, ...patch.filters } : state.filters,
    };
    persistState(state);
    listeners.forEach((fn) => fn());
  },

  updateFilters(patch: Partial<PublicationSearchFilters>): void {
    state = {
      ...state,
      filters: {
        ...state.filters,
        ...patch,
      },
    };
    persistState(state);
    listeners.forEach((fn) => fn());
  },

  resetFilters(): void {
    state = {
      ...state,
      searchQuery: "",
      filters: { ...DEFAULT_FILTERS },
    };
    persistState(state);
    listeners.forEach((fn) => fn());
  },

  reset(): void {
    state = createDefaultState();
    persistState(state);
    listeners.forEach((fn) => fn());
  },

  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

export interface PublishGuideDeepLinkOptions {
  venueId?: string | null;
  analysisId?: string | null;
  guidelineVersionId?: string | null;
  prompt?: string | null;
  venueType?: VenueType | null;
  publicationRoute?: PublicationRoute | null;
}

/**
 * Deep-links to a specific Publish Guide sub-screen from anywhere in the shell
 * (persists in sessionStorage + updates store + dispatches custom event).
 */
export function setPublishGuideDeepLink(
  tab: PublishGuideTab,
  options?: PublishGuideDeepLinkOptions
): void {
  const patch: Partial<PublishGuideWorkspaceState> = { activeTab: tab };
  if (options?.venueId !== undefined) patch.selectedVenueId = options.venueId;
  if (options?.analysisId !== undefined) patch.selectedAnalysisId = options.analysisId;
  if (options?.guidelineVersionId !== undefined) {
    patch.selectedGuidelineVersionId = options.guidelineVersionId;
  }
  if (options?.prompt !== undefined) patch.aiPromptDraft = options.prompt;
  if (options?.venueType !== undefined || options?.publicationRoute !== undefined) {
    patch.filters = {
      ...publishGuideStore.getState().filters,
      ...(options.venueType !== undefined ? { venue_type: options.venueType } : {}),
      ...(options.publicationRoute !== undefined
        ? { publication_route: options.publicationRoute }
        : {}),
    };
  }
  publishGuideStore.setState(patch);

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(PUBLISH_GUIDE_NAVIGATE_EVENT, {
        detail: { tab, ...options },
      })
    );
  }
}
