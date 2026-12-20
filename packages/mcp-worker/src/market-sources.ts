/** Official public catalogues. Page rules accept versioned identifiers or explicit model links. */
export interface MarketSource {
  id: string;
  name: string;
  page: string;
  pricing: string;
  docs: string;
  api?: string;
  supplementalApis?: readonly string[];
  disabled?: boolean;
  removable?: boolean;
  aggregator?: boolean;
  catalogueFormat?: "json"|"document";
  documentIds?: readonly string[];
  read?: (address:string)=>Promise<{url:string;body:string}>;
  pattern?: RegExp;
  links?: RegExp;
}
const builtInAggregators=new Set(["openrouter","infron","aws","azure"]);
export const isAggregatorSource=(source:MarketSource)=>source.aggregator===true||builtInAggregators.has(source.id);
export const marketSources: MarketSource[] = [
  { id: "openrouter", name: "OpenRouter", api: "https://openrouter.ai/api/v1/models?output_modalities=all",
    supplementalApis: ["embeddings/models", "images/models", "audio/speech/models", "audio/transcriptions/models", "rerank/models", "videos/models"]
      .map(path => "https://openrouter.ai/api/v1/" + path),
    page: "https://openrouter.ai/models", pricing: "https://openrouter.ai/models", docs: "https://openrouter.ai/docs/api/api-reference/models/get-models" },
  { id: "infron", name: "Infron", api: "https://infron.ai/api/market/all/models", page: "https://infron.ai/models", pricing: "https://infron.ai/models", docs: "https://infron.ai/models/z-ai/glm-4.6v/api-reference", links: /^\/models\/([\w.-]+\/[\w.:-]+)\/?$/ },
  { id: "aws", name: "AWS Bedrock", page: "https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonBedrock/current/region_index.json", pricing: "https://aws.amazon.com/bedrock/pricing/", docs: "https://raw.githubusercontent.com/aws/api-models-aws/main/models/bedrock/service/2023-04-20/bedrock-2023-04-20.json", api: "https://bedrock.{region}.amazonaws.com/foundation-models", pattern: /\b(?:amazon|anthropic|ai21|cohere|deepseek|meta|mistral|nvidia|openai|qwen|stability|writer|twelvelabs)\.[a-z][\w.:-]+/gi },
  { id: "azure", name: "Azure Foundry", page: "https://learn.microsoft.com/en-us/azure/ai-foundry/foundry-models/concepts/models-sold-directly-by-azure", pricing: "https://azure.microsoft.com/en-us/pricing/details/ai-foundry-models/microsoft/", docs: "https://learn.microsoft.com/en-us/rest/api/aifoundry/accountmanagement/accounts/list-models", api: "https://management.azure.com/subscriptions/{subscriptionId}/resourceGroups/{group}/providers/Microsoft.CognitiveServices/accounts/{account}/models?api-version=2025-06-01", pattern: /\b(?:gpt-|o[134](?:-|\b)|DeepSeek-|MAI-|Phi-|Llama-|Mistral-)[\w.-]*/gi },
  { id: "anthropic", name: "Anthropic", api: "https://api.anthropic.com/v1/models", page: "https://platform.claude.com/docs/en/about-claude/model-deprecations", pricing: "https://platform.claude.com/docs/en/about-claude/pricing", docs: "https://platform.claude.com/docs/en/api/models/list", pattern: /\bclaude-(?:fable|mythos|opus|sonnet|haiku|[0-9])[\w.-]*/gi },
  { id: "google", name: "Google", api: "https://generativelanguage.googleapis.com/v1beta/models", page: "https://aistudio.google.com/docs/models.md", links: /^\/docs\/models\/((?:gemini|veo|imagen|lyria|gemma)-[\w.-]+)\/?$/, pricing: "https://ai.google.dev/gemini-api/docs/pricing", docs: "https://ai.google.dev/api/models", pattern: /\b(?:gemini|veo|imagen|lyria|gemma)-[0-9][\w.-]*/gi },
  { id: "openai", name: "OpenAI", api: "https://api.openai.com/v1/models", page: "https://developers.openai.com/api/docs/models/all", pricing: "https://developers.openai.com/api/docs/pricing", docs: "https://developers.openai.com/api/reference/resources/models/methods/list", links: /^\/api\/docs\/models\/((?:gpt-|chatgpt-|o[134]|sora-|text-|whisper-|tts-|omni-|davinci-|babbage-|codex-|computer-use-)[\w.-]*)\/?$/ },
  { id: "xai", name: "xAI", api: "https://api.x.ai/v1/models", page: "https://docs.x.ai/developers/models", pricing: "https://docs.x.ai/developers/pricing", docs: "https://api.x.ai/api-docs/openapi.json", links: /^\/developers\/models\/(grok-[\w.-]+)\/?$/, pattern: /\bgrok-(?:[0-9]|imagine)[\w.-]*/gi },
  { id: "deepseek", name: "DeepSeek", api: "https://api.deepseek.com/models", page: "https://api-docs.deepseek.com/quick_start/pricing/", pricing: "https://api-docs.deepseek.com/quick_start/pricing/", docs: "https://api-docs.deepseek.com/api/list-models/", pattern: /\bdeepseek-(?:v\d[\w.-]*|chat|reasoner|flash|pro)\b/gi },
  { id: "minimax", name: "MiniMax", page: "https://platform.minimax.io/docs/guides/pricing-paygo", pricing: "https://platform.minimax.io/docs/guides/pricing-paygo", docs: "https://platform.minimax.io/docs/llms.txt", pattern: /\b(?:MiniMax-(?:M\d|Hailuo|H\d)|speech-\d|music-\d|image-\d|video-\d|T2A-\d)[\w.-]*/gi },
  { id: "zai", name: "Z.AI", page: "https://docs.z.ai/guides/overview/pricing", pricing: "https://docs.z.ai/guides/overview/pricing", docs: "https://docs.z.ai/llms.txt", pattern: /\b(?:GLM-(?:\d|Image|TTS|ASR)|CogVideoX-|CogView-)[\w.-]*/gi },
  { id: "moonshot", name: "Moonshot AI", api: "https://api.moonshot.ai/v1/models", page: "https://platform.kimi.ai/docs/pricing/chat", pricing: "https://platform.kimi.ai/docs/pricing/chat", docs: "https://platform.kimi.ai/docs/api/list-models", pattern: /\b(?:kimi-k\d|moonshot-v\d)[\w.-]*/gi },
  { id: "byteplus", name: "BytePlus", api: "https://ark.ap-southeast.bytepluses.com/api/v3/models", page: "https://docs.byteplus.com/en/docs/modelark/model-list", pricing: "https://docs.byteplus.com/en/docs/modelark/model-pricing", docs: "https://docs.byteplus.com/en/docs/modelark/models-api", pattern: /\b(?:seedance|seedream|seededit|seed)-[0-9][\w.-]*/gi },
  { id: "alibaba", name: "Alibaba Cloud", api: "https://{workspace}.{region}.maas.aliyuncs.com/api/v1/models", page: "https://www.alibabacloud.com/help/en/model-studio/models", pricing: "https://www.alibabacloud.com/help/en/model-studio/model-pricing", docs: "https://docs.modelstudio.console.alibabacloud.com/en/model-studio/list-models", pattern: /\b(?:qwen(?:[0-9.]+)?-|wan[0-9.]+-|cosyvoice-|paraformer-|text-embedding-v)[a-z0-9][\w.-]*/gi },
  { id: "tencent", name: "Tencent", page: "https://cloud.tencent.com/document/product/1823/130051", pricing: "https://cloud.tencent.com/product/tokenhub", docs: "https://cloud.tencent.com/document/product/1823/130051", pattern: /\b(?:hunyuan-|hy(?:[0-9.]+-|-(?:mt|image|video|3d)))[\w.-]*/gi },
  {id:"kling",name:"Kling AI",page:"https://kling.ai/document-api/llms.txt",pricing:"https://kling.ai/document-api/pricing/base/video.md",docs:"https://kling.ai/document-api/updates/api.md",api:"https://api-singapore.klingai.com"}
];
