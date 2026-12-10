import { DEFAULT_AI_PROVIDERS } from "../../lib/desktop-api";
import type { AiProvider } from "../../lib/desktop-api/types";

export type OrchestratorModelRole = "writer" | "reflection" | "plotting" | "image";

export const PAPER_ORCHESTRA_ROLE_LABELS: Record<OrchestratorModelRole, string> = {
  writer: "Writer Model",
  reflection: "Reflection / Review Model",
  plotting: "Plotting Model",
  image: "Diagram Image Model",
};

export const PROVIDER_MODEL_PRESETS: Record<string, string[]> = {
  gemini_api: [
    "gemini-3.1-pro-preview",
    "gemini-2.5-pro",
    "gemini-2.5-flash",
    "gemini-2.0-flash",
    "gemini-1.5-pro",
    "gemini-1.5-flash",
  ],
  gemini: [
    "gemini-3.1-pro-preview",
    "gemini-2.5-pro",
    "gemini-2.5-flash",
    "gemini-2.0-flash",
    "gemini-1.5-pro",
    "gemini-1.5-flash",
  ],
  openai: ["gpt-4o", "o3-mini", "o1", "gpt-4.1", "gpt-4o-mini"],
  nvidia_nim: [
    "nvidia/nemotron-3-ultra-550b-a55b",
    "mistralai/mistral-large-4-1t-a52b",
    "meta/llama-3.3-70b-instruct",
    "deepseek-ai/deepseek-r1",
    "nvidia/llama-3.1-nemotron-70b-instruct",
  ],
  in_app_local: [
    "DeepSeek-R1-Distill-Qwen-8B-Q4_K_M.gguf",
    "qwen2.5-7b-instruct-q4_k_m.gguf",
    "Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf",
    "qwen2.5-3b-instruct-q4_k_m.gguf",
    "Mistral-7B-Instruct-v0.3-Q4_K_M.gguf",
  ],
  ollama_local: ["llama3.2:latest", "qwen2.5:latest", "mistral:latest"],
  groq_cloud: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant", "mixtral-8x7b-32768"],
  groqcloud: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant", "mixtral-8x7b-32768"],
  openrouter: [
    "google/gemini-2.0-flash-exp:free",
    "meta-llama/llama-3.2-3b-instruct:free",
  ],
  cerebras: ["llama3.1-8b", "llama3.1-70b"],
  huggingface: [
    "meta-llama/Llama-3.2-3B-Instruct",
    "mistralai/Mistral-7B-Instruct-v0.3",
  ],
};

export const PROVIDER_IMAGE_MODEL_PRESETS: Record<string, string[]> = {
  gemini_api: ["gemini-3-pro-image-preview", "gemini-2.5-flash-image"],
  gemini: ["gemini-3-pro-image-preview", "gemini-2.5-flash-image"],
  openai: ["gpt-image-1", "dall-e-3"],
};

const OPENAI_FALLBACK_PROVIDER: AiProvider = {
  id: "openai",
  display_name: "OpenAI",
  category: "cloud_hosted",
  endpoint_url: "https://api.openai.com/v1",
  doc_url: "https://platform.openai.com/docs",
  auth_type: "api_key",
  access_category: "paid",
  default_model: "gpt-4o",
  timeout_secs: 60,
  max_tokens: 8192,
  temperature: 0.2,
  context_length: 128000,
  streaming_enabled: true,
  is_local: false,
  is_enabled: true,
  priority: 10,
  last_verified_at: "",
  last_health_status: "untested",
  supported_capabilities: ["chat", "vision", "images"],
  created_at: "",
  updated_at: "",
};

/**
 * Merges live SQLite / desktop AI providers with essential PaperOrchestra providers
 * (Gemini, OpenAI, and DEFAULT_AI_PROVIDERS) without duplicates.
 */
export function normalizeOrchestratorProviders(liveProviders: AiProvider[]): AiProvider[] {
  const base = liveProviders.length > 0 ? [...liveProviders] : [...DEFAULT_AI_PROVIDERS];
  const byId = new Map<string, AiProvider>();

  for (const p of base) {
    byId.set(p.id, p);
  }

  for (const fallback of [...DEFAULT_AI_PROVIDERS, OPENAI_FALLBACK_PROVIDER]) {
    if (!byId.has(fallback.id)) {
      if (fallback.id === "gemini_api" && byId.has("gemini")) continue;
      if (fallback.id === "groq_cloud" && byId.has("groqcloud")) continue;
      byId.set(fallback.id, fallback);
    }
  }

  // Order Gemini & OpenAI prominently alongside enabled/configured providers
  const preferredOrder = [
    "gemini_api",
    "gemini",
    "openai",
    "nvidia_nim",
    "groq_cloud",
    "groqcloud",
    "openrouter",
    "ollama_local",
    "lm_studio_local",
  ];
  return Array.from(byId.values()).sort((a, b) => {
    const ai = preferredOrder.indexOf(a.id);
    const bi = preferredOrder.indexOf(b.id);
    if (ai !== -1 && bi !== -1) return ai - bi;
    if (ai !== -1) return -1;
    if (bi !== -1) return 1;
    return a.priority - b.priority;
  });
}

export function getModelsForProviderRole(
  provider: AiProvider | undefined,
  role: OrchestratorModelRole
): string[] {
  if (!provider) {
    return role === "image"
      ? ["gemini-3-pro-image-preview", "gemini-2.5-flash-image", "gpt-image-1", "dall-e-3"]
      : ["gemini-3.1-pro-preview", "gemini-2.5-pro", "gemini-2.5-flash", "gpt-4o"];
  }

  const curated =
    role === "image"
      ? PROVIDER_IMAGE_MODEL_PRESETS[provider.id] ??
        PROVIDER_MODEL_PRESETS[provider.id] ??
        []
      : PROVIDER_MODEL_PRESETS[provider.id] ?? [];

  const list = [...curated];
  if (role !== "image" && provider.default_model && !list.includes(provider.default_model)) {
    list.unshift(provider.default_model);
  } else if (role === "image" && list.length === 0 && provider.default_model) {
    list.push(provider.default_model);
  }
  return Array.from(new Set(list));
}

export function inferProviderIdForModel(
  modelId: string,
  providers: AiProvider[],
  fallbackId = "gemini_api"
): string {
  const clean = modelId.trim();
  const lower = clean.toLowerCase();

  for (const [pid, models] of Object.entries(PROVIDER_IMAGE_MODEL_PRESETS)) {
    if (models.includes(clean)) {
      const match = providers.find((p) => p.id === pid);
      if (match) return match.id;
    }
  }
  for (const [pid, models] of Object.entries(PROVIDER_MODEL_PRESETS)) {
    if (models.includes(clean)) {
      const match = providers.find((p) => p.id === pid);
      if (match) return match.id;
    }
  }

  if (lower.startsWith("gemini")) {
    return (
      providers.find((p) => p.id === "gemini_api" || p.id === "gemini")?.id ?? fallbackId
    );
  }
  if (
    lower.startsWith("gpt") ||
    lower.startsWith("o1") ||
    lower.startsWith("o3") ||
    lower.startsWith("o4") ||
    lower.startsWith("dall-e")
  ) {
    return providers.find((p) => p.id === "openai")?.id ?? fallbackId;
  }

  const byDefault = providers.find((p) => p.default_model === clean);
  if (byDefault) return byDefault.id;

  return providers.find((p) => p.id === fallbackId)?.id ?? providers[0]?.id ?? fallbackId;
}
