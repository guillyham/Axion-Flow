// Transformers imports its optional image adapter even for text-only feature extraction.
// Axion Flow deliberately supports text embeddings only; never load native image libraries.
export default function sharp() {
  throw new Error('Image pipelines are not supported by the text-only embedding runtime');
}
