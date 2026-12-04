// A conversation's topic as layers: "nfse > cancelamento" is the tasks about NFS-e that also talk
// about cancelling. Each follow-up with words of its own adds a layer (question-filters.ts), and
// the text travels with the next question as `topic`, so the server keeps no conversation state:
// it reads the layers again on every question, under the asker's visibility.

/** Between two layers in a topic's text. People never type it into a question. */
const LAYER_SEPARATOR = '>';

/**
 * A conversation keeps its newest layers only. Each layer narrows, so dropping the oldest
 * widens the answer a little; it keeps the topic short enough for the request (SEARCH_QUERY_MAX).
 */
export const TOPIC_LAYERS_MAX = 3;

/** "nfse > cancelamento" → ["nfse", "cancelamento"]; a topic without layers is one layer. */
export function splitTopicLayers(text: string): string[] {
  return text
    .split(LAYER_SEPARATOR)
    .map((layer) => layer.trim())
    .filter(Boolean)
    .slice(-TOPIC_LAYERS_MAX);
}

/** The layers' words as a topic's text, newest last. */
export function joinTopicLayers(layers: string[][]): string {
  return layers
    .filter((words) => words.length > 0)
    .slice(-TOPIC_LAYERS_MAX)
    .map((words) => words.join(' '))
    .join(` ${LAYER_SEPARATOR} `);
}
