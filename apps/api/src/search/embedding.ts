// Local CPU inference only. Network access downloads pinned model assets, never text/inference.
import { resolve, join } from 'node:path';
import { access } from 'node:fs/promises';
export const E5_MODEL = {
  name: 'Xenova/multilingual-e5-small',
  revision: '761b726dd34fb83930e26aab4e9ac3899aa1fa78',
  prefix: true,
} as const;
export const ALTERNATIVE_MODEL = {
  name: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
  revision: '2c4055b12046f11709e9df2c122e59ffbdc2f900',
  prefix: false,
} as const;
export type EmbeddingModel = { name: string; revision: string; prefix: boolean };
export interface Embedder {
  readonly model: EmbeddingModel;
  embed(texts: string[], kind: 'query' | 'passage'): Promise<number[][]>;
  close?(): Promise<void>;
}
/**
 * The chunk format in every index version: 220-word passages with 40 overlapping, from the title,
 * description and (since v2) people's comments. Changing it reindexes every task.
 */
const CHUNK_FORMAT = 'chunks220-40+comments:v2';
/** The index version when the database has no pgvector: text passages only. */
export const TEXT_INDEX_VERSION = `text:${CHUNK_FORMAT}`;
/**
 * What the model embeds of each passage: since prose-v1 its prose without pasted code
 * (readable-excerpt.ts). Changing it re-embeds every passage; text-only installs are untouched.
 */
const EMBEDDED_TEXT_FORMAT = 'prose-v1';
export const indexVersion = (model: EmbeddingModel) =>
  `${model.name}@${model.revision}:q8:${CHUNK_FORMAT}:${EMBEDDED_TEXT_FORMAT}`;
export function checkEmbedding(vector: number[]): number[] {
  if (
    vector.length !== 384 ||
    vector.some((value) => !Number.isFinite(value)) ||
    vector.every((value) => value === 0)
  )
    throw new Error('Expected a nonzero finite 384-dimensional embedding');
  return vector;
}
export function createLocalEmbedder(
  options: { model?: EmbeddingModel; modelsDir?: string; offline?: boolean; threads?: number } = {},
): Embedder {
  const model = options.model ?? E5_MODEL;
  let loaded: Promise<import('@huggingface/transformers').FeatureExtractionPipeline> | undefined;
  const load = () =>
    (loaded ??= (async () => {
      const { env, AutoTokenizer, AutoModel, FeatureExtractionPipeline } =
        await import('@huggingface/transformers');
      const cache = resolve(options.modelsDir ?? process.env.RR_MODELS_DIR ?? '.data/models');
      env.cacheDir = cache;
      // Do not allow an environment-configured inference service or a remote model implementation.
      env.remoteHost = 'https://huggingface.co/';
      env.allowRemoteModels = !(options.offline ?? process.env.RR_MODELS_OFFLINE === 'true');
      const settings = {
        revision: model.revision,
        dtype: 'q8' as const,
        device: 'cpu' as const,
        cache_dir: cache,
        local_files_only: !env.allowRemoteModels,
        session_options: { intraOpNumThreads: options.threads ?? 2, interOpNumThreads: 1 },
      };
      // The generic v4 pipeline factory probes unpinned remote file metadata, even with a warm
      // offline cache. Explicit public loaders need only the known pinned text-model assets.
      const pinnedPath = join(cache, model.name, model.revision);
      const cached = await Promise.all(
        ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model_quantized.onnx'].map(
          (file) =>
            access(join(pinnedPath, file)).then(
              () => true,
              () => false,
            ),
        ),
      );
      const location = cached.every(Boolean) ? pinnedPath : model.name;
      const [tokenizer, loadedModel] = await Promise.all([
        AutoTokenizer.from_pretrained(location, settings),
        AutoModel.from_pretrained(location, settings),
      ]);
      return new FeatureExtractionPipeline({
        task: 'feature-extraction',
        tokenizer,
        model: loadedModel,
      });
    })());
  return {
    model,
    async embed(texts, kind) {
      if (!texts.length) return [];
      const extractor = await load();
      const result = await extractor(
        texts.map((text) => (model.prefix ? `${kind}: ${text}` : text)),
        { pooling: 'mean', normalize: true },
      );
      try {
        return (result.tolist() as number[][]).map(checkEmbedding);
      } finally {
        result.dispose();
      }
    },
    async close() {
      if (loaded) await (await loaded).dispose();
    },
  };
}
