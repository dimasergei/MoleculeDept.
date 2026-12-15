'use strict';
// Keep packet checks available to offline workers without loading the
// provider registry, model manifests, or native image codecs.
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const SECRET=/(?:-----BEGIN [^-]*PRIVATE KEY|\b(?:bearer|basic)\s+[a-z0-9._~+/-]{16,}|(?:sk-|ghp_|github_pat_|xox[baprs]-)[a-z0-9_-]{16,}|(?:api[_-]?key|access[_-]?token|password|secret)\s*[:=]\s*["']?[^\s"']{8,})/i;
module.exports={UUID,SECRET};
