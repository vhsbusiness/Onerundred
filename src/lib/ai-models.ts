import OpenAI from "openai";

const PRIMARY = "gpt-6.1-terra";
const RESERVE = "gpt-6-luna";
const LEGACY = "gpt-5-mini";

function modelFamily(model: string) {
  return model.replace(/-\d{4}-\d{2}-\d{2}$/, "");
}

function configuredModel(useImportModel: boolean) {
  const model = (useImportModel && process.env.OPENAI_IMPORT_MODEL?.trim()) || process.env.OPENAI_MODEL?.trim() || PRIMARY;
  // Instalações antigas ainda podem ter o modelo desativado fixado no ambiente.
  return modelFamily(model) === LEGACY ? PRIMARY : model;
}

let client: OpenAI | undefined;
type CompletionRequest = Pick<OpenAI.Chat.ChatCompletionCreateParamsNonStreaming, "messages" | "response_format">;

export async function aiCompletion(request: CompletionRequest, purpose: "analysis" | "import" = "analysis") {
  const primary = configuredModel(purpose === "import");
  const reserve = process.env.OPENAI_FALLBACK_MODEL?.trim() || RESERVE;
  const api = (client ??= new OpenAI());
  async function send(model: string) {
    const completion = await api.chat.completions.create({
      ...request,
      model,
      store: false,
      ...(/^(gpt-[56]|o\d)/.test(model) ? { reasoning_effort: "low" as const } : {}),
    });
    return { completion, model: completion.model || model };
  }
  try {
    return await send(primary);
  } catch (err) {
    if (!(err instanceof OpenAI.APIError) || ![400, 404, 410].includes(err.status ?? 0) ||
        !["model_not_found", "model_deprecated", "model_not_available"].includes(err.code ?? "") ||
        reserve === primary || modelFamily(reserve) === LEGACY) throw err;
    console.warn("Modelo de IA indisponível. Usando reserva.", { primary, reserve, code: err.code });
    return send(reserve);
  }
}

// USD por milhão de tokens. A tarifa histórica acompanha o modelo registrado no uso.
const rates: Record<string, { input: number; output: number }> = {
  [PRIMARY]: { input: 1, output: 5 },
  [RESERVE]: { input: 0.10, output: 0.50 },
  [LEGACY]: { input: 0.25, output: 2 },
};

export function estimateCostUsd(model: string, promptTokens: number, completionTokens: number) {
  const family = modelFamily(model);
  const rate = rates[family] ?? rates[PRIMARY];
  const custom = family === modelFamily(configuredModel(false));
  function price(value: string | undefined, standard: number) {
    const amount = Number(value);
    return custom && value?.trim() && Number.isFinite(amount) && amount >= 0 ? amount : standard;
  }
  const input = price(process.env.AI_PRICE_INPUT_PER_M, rate.input);
  const output = price(process.env.AI_PRICE_OUTPUT_PER_M, rate.output);
  return (promptTokens * input + completionTokens * output) / 1e6;
}
